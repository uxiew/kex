// Nex 工作台核心响应式状态与 PTY / rex / kex CLI 协调中心（对标 Rex 1.0.2 & Nex 0.4.0）：
// - 三级拓扑：Session（会话工作区）-> Window（顶部窗口标签）-> Block/Pane（递归二分分屏树 LayoutNode）；
// - 会话与分屏拓扑持久化恢复：原子落盘并在重启时按开关还原全部会话、窗口标签、分屏比例与工作目录；
// - 系统原生能力联动：沉浸式标题栏（hiddenInset / frameless）、Dock 未读角标、后台阻塞 Dock 弹跳、7 种合成状态耳标音、15 套动态应用图标；
// - 完整响应 meta / alert / clipboard (OSC 52) / bell / exit / cli_spawn / cli_action / cli_close 事件。
import { computed, reactive, watch } from 'vue';
import {
  APP_ICON_VARIANTS, basename, clipboard, createStorage, dirname, fs, generateAppIconPngUri,
  getWindowState, notify, os, playSoundCue, pty, requestUserAttention, setAppBadge, setAppIcon,
  setMotionProfile, setWindowAlwaysOnTop, setWindowMinSize, setWindowTitle, setWindowTitlebar,
  shell, showWindow, toggleWindowFullscreen,
  type AgentBlockKind, type AgentState, type AppIconVariantId, type MotionProfile,
  type PtyPaneMeta, type PtyServerInfo, type SystemSoundCue, type WindowTitlebarStyle,
} from '@kuaw/vue';
import { moveItem, useToast } from '@kuaw/ui';
import {
  adjustNearestSplitRatio, collectPaneIds, equalizeSplits, findAdjacentPane, hasPaneId,
  hydrateLayoutBlueprint, makeLeaf, removeLeaf, serializeLayoutBlueprint, splitLeafSide,
  swapLeaves, updateSplitRatio,
  type LayoutBlueprint, type LayoutNode, type NavDirection, type SplitDirection, type SplitSide,
} from './layout.ts';
import { planResume, toShellLine, type ResumePlan } from './resume.ts';
import { useKexUpdater } from './update.ts';
import { applyNexTheme, BUILTIN_THEMES, parseExternalTheme, type NexTheme } from './themes.ts';

export interface NexWindow {
  id: string;
  name: string;
  root: LayoutNode;
  activePaneId: number;
  zoomedPaneId: number | null;
  /** 搬到单独的系统窗口里了。有这一项就是搬出去了，里面记着窗口大小和位置 */
  away?: AwayBox;
  createdAt: number;
}
export interface AwayBox { width: number; height: number; x?: number; y?: number }

export interface NexSession {
  id: string;
  name: string;
  windows: NexWindow[];
  activeWindowId: string;
  createdAt: number;
}

export interface AgentActivityItem {
  readonly id: number;
  readonly paneId: number;
  readonly sessionId: string;
  readonly sessionName: string;
  readonly windowName: string;
  readonly agentName: string;
  readonly state: AgentState;
  readonly kind: AgentBlockKind;
  readonly message: string;
  readonly timestamp: string;
  read: boolean;
}

export interface NexPersistedPrefs {
  themeId: string;
  customThemes: NexTheme[];
  fontSize: number;
  scrollback: number;
  defaultShell: string;
  sidebarOpen: boolean;
  alwaysOnTop: boolean;
  closeToTray: boolean;
  motionProfile: MotionProfile;
  titlebarStyle: WindowTitlebarStyle;
  appIconId: AppIconVariantId;
  soundEnabled: boolean;
  soundVolume: number;
  bellSound: boolean;
  dockBadgeEnabled: boolean;
  dockBounceEnabled: boolean;
  restoreSessions: boolean;
  resumePrograms: boolean;
  /** 除了智能体，重启后还要重新跑起来的程序，逗号隔开 */
  resumeExtra: string;
  osc52Clipboard: boolean;
  activityGroupBy: 'priority' | 'session';
}

interface PersistedWindowSeed {
  name: string;
  away?: AwayBox;
  tree: LayoutBlueprint;
}

interface PersistedSessionSeed {
  name: string;
  activeWindowIndex: number;
  windows: PersistedWindowSeed[];
}

interface PersistedTopology {
  activeSessionIndex: number;
  sessions: PersistedSessionSeed[];
}

const DEFAULT_PREFS: NexPersistedPrefs = {
  themeId: 'nex-dark',
  customThemes: [],
  fontSize: 13,
  scrollback: 3000,
  defaultShell: '',
  sidebarOpen: true,
  alwaysOnTop: false,
  closeToTray: true,
  motionProfile: 'snappy',
  titlebarStyle: os.platform() === 'macos' ? 'hiddenInset' : 'default',
  appIconId: 'blue-black',
  soundEnabled: true,
  soundVolume: 65,
  bellSound: true,
  dockBadgeEnabled: true,
  dockBounceEnabled: true,
  restoreSessions: true,
  resumePrograms: true,
  resumeExtra: '',
  osc52Clipboard: true,
  activityGroupBy: 'priority',
};

let sessionSeq = 1;
let windowSeq = 1;
let activitySeq = 1;

function nowTimeLabel(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function collectSessionPaneIds(sess: NexSession): number[] {
  const out: number[] = [];
  for (const w of sess.windows) collectPaneIds(w.root, out);
  return out;
}

export function shellQuotePath(raw: string): string {
  if (!raw) return "''";
  if (os.platform() === 'windows') {
    return /[\s"&|<>^()]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
  }
  return /^[A-Za-z0-9_./:@+-]+$/.test(raw) ? raw : `'${raw.replace(/'/g, "'\\''")}'`;
}

/** 需要人看一眼的状态才给圆点；空闲和进行中返回空串（进行中用转圈表示） */
export function stateDotClass(st: AgentState): string {
  if (st === 'blocked' || st === 'attention') return 'bg-warning';
  if (st === 'error') return 'bg-danger';
  return st === 'done' ? 'bg-success' : '';
}

export function agentPriorityRank(st: AgentState): number {
  if (st === 'blocked') return 5;
  if (st === 'attention') return 4;
  if (st === 'error') return 3;
  if (st === 'done') return 2;
  if (st === 'working') return 1;
  return 0;
}

export function createNexStore() {
  const storage = createStorage({ appName: 'kex', namespace: 'preferences' });
  const saved = storage.get<Partial<NexPersistedPrefs>>('prefs', {}) ?? {};
  const prefs: NexPersistedPrefs = {
    ...DEFAULT_PREFS,
    ...saved,
    customThemes: Array.isArray(saved.customThemes) ? saved.customThemes : [],
  };
  const toast = useToast();

  const state = reactive({
    ready: false,
    bootError: '',
    serverPort: 0,
    nexHome: '',
    cliBin: '',
    sessions: [] as NexSession[],
    activeSessionId: '',
    panes: {} as Record<number, PtyPaneMeta>,
    activities: [] as AgentActivityItem[],
    prefs,
    previewThemeId: '' as string,
    isFullscreen: false,
    /** 键盘在哪个单独窗口里，是那个标签的编号；空串 = 主窗口 */
    frontId: '',
    /** 查找栏开在哪个窗口，写法同上 */
    findIn: '',
    /** 每按一次查找加一，查找栏看到它变了就把键盘拿过来 */
    findAsk: 0,
    keyMode: '' as '' | 'leader' | 'resize',
    // 浮层控制
    commandOpen: false,
    switcherOpen: false,
    settingsOpen: false,
    findOpen: false,
    findQuery: '',
    findCount: 0,
    findIndex: 0,
  });

  const allThemes = computed<readonly NexTheme[]>(() => [
    ...BUILTIN_THEMES,
    ...state.prefs.customThemes,
  ]);

  const currentThemeObj = computed<NexTheme>(() => {
    const targetId = state.previewThemeId || state.prefs.themeId;
    return allThemes.value.find(t => t.id === targetId) ?? BUILTIN_THEMES[0]!;
  });

  const activeSession = computed<NexSession | undefined>(() =>
    state.sessions.find(s => s.id === state.activeSessionId) ?? state.sessions[0],
  );

  /** 主窗口里显示的标签。这个会话的标签全搬出去了，就是 undefined */
  const mainTab = computed<NexWindow | undefined>(() => {
    const inside = activeSession.value?.windows.filter(w => !w.away) ?? [];
    return inside.find(w => w.id === activeSession.value?.activeWindowId) ?? inside[0];
  });
  /** 搬到单独窗口里的标签，所有会话的都在这儿 */
  const awayTabs = computed<NexWindow[]>(() => state.sessions.flatMap(s => s.windows.filter(w => w.away)));

  /** 键盘所在的标签：分屏、关窗格、调字号这些操作都冲着它来 */
  const activeWindow = computed<NexWindow | undefined>(() => awayTabs.value.find(w => w.id === state.frontId) ?? mainTab.value);

  const activePaneId = computed<number>(() => activeWindow.value?.activePaneId ?? 0);
  const activeSnapshot = computed<PtyPaneMeta | undefined>(() => state.panes[activePaneId.value]);

  const totalUnreadAlerts = computed<number>(() => {
    let sum = 0;
    for (const snap of Object.values(state.panes)) sum += snap.unreadAlerts;
    return sum;
  });

  const unreadActivityCount = computed<number>(() =>
    state.activities.reduce((acc, a) => acc + (a.read ? 0 : 1), 0),
  );

  function savePrefs(): void {
    storage.set('prefs', { ...state.prefs, customThemes: [...state.prefs.customThemes] });
  }

  function syncDockBadge(): void {
    const unread = Math.max(totalUnreadAlerts.value, unreadActivityCount.value);
    const label = state.prefs.dockBadgeEnabled && unread > 0 ? String(unread) : '';
    void setAppBadge(label);
  }

  watch([totalUnreadAlerts, unreadActivityCount, () => state.prefs.dockBadgeEnabled], syncDockBadge);

  function triggerCue(cue: SystemSoundCue): void {
    if (!state.prefs.soundEnabled || state.prefs.soundVolume <= 0) return;
    void playSoundCue(cue, Math.min(1, Math.max(0, state.prefs.soundVolume / 100)));
  }


  function setMotion(profile: MotionProfile): void {
    state.prefs.motionProfile = profile;
    setMotionProfile(profile);
    savePrefs();
  }

  async function setTitlebar(style: WindowTitlebarStyle): Promise<void> {
    state.prefs.titlebarStyle = style;
    savePrefs();
    await setWindowTitlebar(style);
  }

  async function selectAppIcon(variantId: AppIconVariantId, persist = true): Promise<void> {
    const exists = APP_ICON_VARIANTS.some(v => v.id === variantId);
    if (!exists) return;
    state.prefs.appIconId = variantId;
    if (persist) savePrefs();
    const uri = generateAppIconPngUri(variantId);
    await setAppIcon(uri);
  }

  async function toggleFullscreen(): Promise<void> {
    state.isFullscreen = await toggleWindowFullscreen();
  }

  // ---------- 三级会话与分屏拓扑持久化 ----------
  let topoTimer: ReturnType<typeof setTimeout> | undefined;

  function saveTopologyNow(): void {
    if (!state.ready) return;
    if (!state.prefs.restoreSessions) {
      storage.delete('topology');
      return;
    }
    const activeSessIdx = Math.max(0, state.sessions.findIndex(s => s.id === state.activeSessionId));
    const payload: PersistedTopology = {
      activeSessionIndex: activeSessIdx,
      sessions: state.sessions.map(sess => {
        const activeWinIdx = Math.max(0, sess.windows.findIndex(w => w.id === sess.activeWindowId));
        return {
          name: sess.name,
          activeWindowIndex: activeWinIdx,
          windows: sess.windows.map(win => ({
            name: win.name,
            away: win.away,
            tree: serializeLayoutBlueprint(win.root, pid => ({
              cwd: resumes.get(pid)?.cwd || state.panes[pid]?.cwd || os.cwd(),
              title: state.panes[pid]?.title || win.name,
              run: resumes.get(pid)?.argv,
            })),
          })),
        };
      }),
    };
    storage.set('topology', payload);
  }

  function scheduleSaveTopology(): void {
    if (!state.ready) return;
    if (topoTimer) clearTimeout(topoTimer);
    topoTimer = setTimeout(saveTopologyNow, 120);
  }

  const updater = useKexUpdater(saveTopologyNow);

  // ---------- 重启后接着跑程序 ----------
  const resumes = new Map<number, ResumePlan>(), leaving = new Map<number, ReturnType<typeof setTimeout>>();

  /** 更新这个窗格重启后要接着跑的命令，返回要不要存盘 */
  function trackResume(m: PtyPaneMeta): boolean {
    const plan = state.prefs.resumePrograms ? planResume(m.foreground, state.prefs.resumeExtra) : null, old = resumes.get(m.id);
    if (plan) {
      clearTimeout(leaving.get(m.id));
      leaving.delete(m.id);
      if (JSON.stringify(plan) === JSON.stringify(old)) return false;
      resumes.set(m.id, plan);
      return true;
    }
    // 程序退出后等 2 秒才忘掉它：关机、注销时系统会先结束里面的程序再轮到 Kex，立刻忘掉就什么都恢复不了
    if (old && !leaving.has(m.id)) leaving.set(m.id, setTimeout(() => { forgetResume(m.id); scheduleSaveTopology(); }, 2000));
    return false;
  }

  function forgetResume(paneId: number): void {
    clearTimeout(leaving.get(paneId));
    leaving.delete(paneId);
    resumes.delete(paneId);
  }

  function selectTheme(themeId: string, persist = true): void {
    const hit = allThemes.value.find(t => t.id === themeId);
    if (!hit) return;
    if (persist) {
      state.previewThemeId = '';
      state.prefs.themeId = hit.id;
      savePrefs();
    } else {
      state.previewThemeId = hit.id;
    }
    applyNexTheme(hit);
  }

  function restoreCommittedTheme(): void {
    if (!state.previewThemeId) return;
    state.previewThemeId = '';
    const hit = allThemes.value.find(t => t.id === state.prefs.themeId) ?? BUILTIN_THEMES[0]!;
    applyNexTheme(hit);
  }

  function importThemeText(raw: string, fallbackName?: string): NexTheme {
    const parsed = parseExternalTheme(raw, fallbackName);
    const idx = state.prefs.customThemes.findIndex(t => t.id === parsed.id);
    if (idx >= 0) state.prefs.customThemes.splice(idx, 1, parsed);
    else state.prefs.customThemes.push(parsed);
    selectTheme(parsed.id, true);
    toast.success(`已导入并应用主题「${parsed.name}」`);
    return parsed;
  }

  function updateAnsiColor(index: number, hex: string): void {
    if (index < 0 || index >= 16) return;
    const cleaned = hex.trim();
    if (!/^#[\da-fA-F]{6}$/.test(cleaned)) return;
    const cur = currentThemeObj.value;
    const nextAnsi = cur.ansi.map((c, i) => (i === index ? (cleaned.toLowerCase() as `#${string}`) : c));
    const customId = cur.id.startsWith('custom-') ? cur.id : `custom-${cur.id}`;
    const customized: NexTheme = {
      ...cur,
      id: customId,
      name: cur.name.endsWith(' (Custom)') ? cur.name : `${cur.name} (Custom)`,
      ansi: nextAnsi,
    };
    const idx = state.prefs.customThemes.findIndex(t => t.id === customId);
    if (idx >= 0) state.prefs.customThemes.splice(idx, 1, customized);
    else state.prefs.customThemes.push(customized);
    selectTheme(customId, true);
  }

  function setFontSize(sz: number): void {
    const clamped = Math.min(20, Math.max(11, Math.round(sz)));
    if (clamped === state.prefs.fontSize) return;
    state.prefs.fontSize = clamped;
    savePrefs();
  }

  async function toggleAlwaysOnTop(val?: boolean): Promise<void> {
    const next = val !== undefined ? val : !state.prefs.alwaysOnTop;
    state.prefs.alwaysOnTop = next;
    savePrefs();
    await setWindowAlwaysOnTop(next);
  }

  let metaRun: Promise<void> | undefined, metaNext: Promise<void> | undefined;
  /** 重新取全部窗格的标题、目录和智能体状态。屏幕内容由 <Terminal> 自己画，不经过这里。正在取的时候又来要，就排到下一轮，保证拿到的是新的 */
  function refreshPanes(): Promise<void> {
    if (metaRun) return metaNext ??= metaRun.then(() => { metaNext = undefined; return refreshPanes(); });
    return metaRun = pty.list().then(list => {
      let changed = false;
      for (const m of list) {
        changed = trackResume(m) || state.panes[m.id]?.cwd !== m.cwd || changed;
        state.panes[m.id] = m;
      }
      if (changed) scheduleSaveTopology(); // 不能等退出时再存：崩溃、断电都没有机会
      if (mainTab.value) void setWindowTitle(tabTitle(mainTab.value));
    }).catch(() => {}).finally(() => { metaRun = undefined; });
  }

  function tabTitle(win: NexWindow): string {
    const cur = state.panes[win.activePaneId];
    return cur ? `${cur.title || basename(cur.cwd) || cur.cwd}${cur.gitBranch ? ` (${cur.gitBranch})` : ''} — Kex` : 'Kex';
  }

  function findPaneOwner(paneId: number): { sess: NexSession; win: NexWindow } | undefined {
    for (const sess of state.sessions) {
      for (const win of sess.windows) {
        if (hasPaneId(win.root, paneId)) return { sess, win };
      }
    }
    return undefined;
  }

  function sessionOfPane(paneId: number): NexSession | undefined {
    return findPaneOwner(paneId)?.sess;
  }

  function focusPane(paneId: number): void {
    const owner = findPaneOwner(paneId);
    if (!owner) return;
    const { sess, win } = owner;
    if (!win.away) { // 搬出去的标签在自己的窗口里，主窗口接着显示原来那个
      state.activeSessionId = sess.id;
      sess.activeWindowId = win.id;
    }
    win.activePaneId = paneId;
    if (win.zoomedPaneId && win.zoomedPaneId !== paneId) {
      win.zoomedPaneId = null;
    }
    const snap = state.panes[paneId];
    if (snap && snap.unreadAlerts > 0) {
      void pty.clearAlerts(paneId).then(() => refreshPanes());
    }
    for (const act of state.activities) {
      if (act.paneId === paneId) act.read = true;
    }
    void refreshPanes();
    scheduleSaveTopology();
  }

  function focusWindow(windowId: string, sessionId?: string): void {
    const sess = sessionId
      ? state.sessions.find(s => s.id === sessionId)
      : state.sessions.find(s => s.windows.some(w => w.id === windowId));
    if (!sess) return;
    const win = sess.windows.find(w => w.id === windowId);
    if (win) focusPane(win.activePaneId);
  }

  // ---------- 把标签搬到单独的窗口 ----------
  /** 单独窗口挂载时登记“把我弄到前面”的办法，见 TabWindow.vue */
  const raisers = new Map<string, () => void>();

  /** 把某个标签所在的系统窗口弄到前面来，不写就是主窗口 */
  function raise(win?: NexWindow): void {
    state.frontId = win?.away ? win.id : '';
    if (win?.away) raisers.get(win.id)?.();
    else void showWindow();
  }
  /** 用户点了通知、切换面板里的一项：切过去，并且让他看得见 */
  function revealPane(paneId: number): void {
    focusPane(paneId);
    raise(findPaneOwner(paneId)?.win);
  }

  /** 在这些目录里各开一个标签，见 open.ts */
  async function openPlaces({ dirs, bad }: { dirs: readonly string[]; bad: readonly string[] }): Promise<void> {
    for (const d of dirs) await createWindow({ cwd: d, name: basename(d) || d });
    if (bad.length) toast.error('打不开', bad.join('\n'));
  }

  function moveAway(windowId = activeWindow.value?.id): void {
    const win = state.sessions.flatMap(s => s.windows).find(w => w.id === windowId);
    if (!win || win.away) return;
    win.away = { width: 860, height: 560 };
    saveTopologyNow();
  }
  /** 放回主窗口。里面的程序一直在跑，关掉窗口也走这里，不会结束它们 */
  function bringBack(windowId = activeWindow.value?.id): void {
    const sess = state.sessions.find(s => s.windows.some(w => w.id === windowId)), win = sess?.windows.find(w => w.id === windowId);
    if (!sess || !win?.away) return;
    win.away = undefined;
    if (state.frontId === win.id) state.frontId = '';
    if (state.findIn === win.id) closeFind();
    sess.windows = [...sess.windows.filter(w => w !== win), win]; // 排到最后，和新开的标签一样
    saveTopologyNow();
  }
  function toggleAway(windowId = activeWindow.value?.id): void {
    if (awayTabs.value.some(w => w.id === windowId)) bringBack(windowId);
    else moveAway(windowId);
  }

  function cycleWindow(step: 1 | -1): void {
    const tabs = activeSession.value?.windows.filter(w => !w.away) ?? [], cur = mainTab.value;
    if (!cur || tabs.length <= 1) return;
    focusWindow(tabs[(tabs.indexOf(cur) + step + tabs.length) % tabs.length]!.id);
  }

  function focusSession(sessionId: string): void {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    state.activeSessionId = sess.id;
    if (mainTab.value) focusPane(mainTab.value.activePaneId);
    else scheduleSaveTopology();
  }

  /** 拖着换顺序。当前会话、当前标签记的是编号，不是第几个，所以挪了也不会切走 */
  function moveSession(from: number, to: number): void {
    state.sessions = moveItem(state.sessions, from, to);
    scheduleSaveTopology();
  }
  function moveWindow(sessionId: string, from: number, to: number): void {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    sess.windows = [...moveItem(sess.windows.filter(w => !w.away), from, to), ...sess.windows.filter(w => w.away)]; // from、to 数的是标签栏上看得见的
    scheduleSaveTopology();
  }

  function renameSession(sessionId: string, nextName: string): void {
    const cleaned = nextName.trim();
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess || !cleaned) return;
    sess.name = cleaned;
    scheduleSaveTopology();
  }

  function renameWindow(windowId: string, nextName: string): void {
    const cleaned = nextName.trim();
    if (!cleaned) return;
    for (const sess of state.sessions) {
      const win = sess.windows.find(w => w.id === windowId);
      if (win) {
        win.name = cleaned;
        scheduleSaveTopology();
        return;
      }
    }
  }

  async function createSession(opts?: { name?: string; cwd?: string; cmd?: string }): Promise<NexSession | null> {
    try {
      const sid = `sess-${sessionSeq++}`;
      const wid = `win-${windowSeq++}`;
      const defaultCwd = opts?.cwd ?? (activeSnapshot.value?.cwd || os.cwd());
      const meta = await pty.spawn({
        cols: 100,
        rows: 30,
        scrollback: state.prefs.scrollback,
        cwd: defaultCwd,
        shell: state.prefs.defaultShell || undefined,
        cmd: opts?.cmd,
        sessionId: sid,
        windowId: wid,
        title: opts?.name,
      });
      const label = opts?.name || basename(meta.cwd) || `会话 ${state.sessions.length + 1}`;
      const win: NexWindow = {
        id: wid,
        name: opts?.name || basename(meta.cwd) || '终端 1',
        root: makeLeaf(meta.id),
        activePaneId: meta.id,
        zoomedPaneId: null,
        createdAt: Date.now(),
      };
      const sess: NexSession = {
        id: sid,
        name: label,
        windows: [win],
        activeWindowId: wid,
        createdAt: Date.now(),
      };
      state.sessions.push(sess);
      state.activeSessionId = sess.id;
      await refreshPanes();
      saveTopologyNow();
      return sess;
    } catch (e) {
      toast.error('新建终端会话失败', (e as Error).message);
      return null;
    }
  }

  async function createWindow(opts?: { sessionId?: string; name?: string; cwd?: string; cmd?: string; focus?: boolean }): Promise<NexWindow | null> {
    const sess = (opts?.sessionId ? state.sessions.find(s => s.id === opts.sessionId) : undefined) ?? sessionOfPane(activePaneId.value) ?? activeSession.value;
    if (!sess) {
      const created = await createSession({ name: opts?.name, cwd: opts?.cwd, cmd: opts?.cmd });
      return created?.windows[0] ?? null;
    }
    try {
      const wid = `win-${windowSeq++}`;
      const defaultCwd = opts?.cwd ?? (activeSnapshot.value?.cwd || os.cwd());
      const meta = await pty.spawn({
        cols: 100,
        rows: 30,
        scrollback: state.prefs.scrollback,
        cwd: defaultCwd,
        shell: state.prefs.defaultShell || undefined,
        cmd: opts?.cmd,
        sessionId: sess.id,
        windowId: wid,
        title: opts?.name,
      });
      const win: NexWindow = {
        id: wid,
        name: opts?.name || basename(meta.cwd) || `窗口 ${sess.windows.length + 1}`,
        root: makeLeaf(meta.id),
        activePaneId: meta.id,
        zoomedPaneId: null,
        createdAt: Date.now(),
      };
      sess.windows.push(win);
      if (opts?.focus !== false) {
        state.activeSessionId = sess.id;
        sess.activeWindowId = wid;
        if (state.frontId) raise(); // 在单独窗口里按的新建：标签开在主窗口，把它叫到前面
      }
      await refreshPanes();
      saveTopologyNow();
      return win;
    } catch (e) {
      toast.error('新建窗口标签失败', (e as Error).message);
      return null;
    }
  }

  async function splitActivePane(
    directionOrSide: SplitDirection | SplitSide,
    opts?: { cmd?: string; title?: string; cwd?: string; focus?: boolean },
  ): Promise<number> {
    const win = activeWindow.value;
    const sess = sessionOfPane(activePaneId.value);
    if (!sess || !win) {
      const created = await createSession({ cmd: opts?.cmd, cwd: opts?.cwd, name: opts?.title });
      return created?.windows[0]?.activePaneId ?? 0;
    }
    const side: SplitSide = directionOrSide === 'horizontal'
      ? 'right'
      : directionOrSide === 'vertical'
        ? 'below'
        : directionOrSide;
    const isHoriz = side === 'left' || side === 'right';
    const baseSnap = state.panes[win.activePaneId];
    try {
      const meta = await pty.spawn({
        cols: Math.max(24, Math.floor((baseSnap?.cols ?? 100) / (isHoriz ? 2 : 1))),
        rows: Math.max(8, Math.floor((baseSnap?.rows ?? 30) / (!isHoriz ? 2 : 1))),
        scrollback: state.prefs.scrollback,
        cwd: opts?.cwd ?? baseSnap?.cwd ?? os.cwd(),
        shell: state.prefs.defaultShell || undefined,
        cmd: opts?.cmd,
        sessionId: sess.id,
        windowId: win.id,
        title: opts?.title,
      });
      const shouldFocus = opts?.focus !== false;
      // 对齐 Rex Zoomed Split 规则：focus=true 时自动解除当前分屏缩放并切入新窗格，focus=false 时保持原缩放不打断
      if (shouldFocus) win.zoomedPaneId = null;
      win.root = splitLeafSide(win.root, win.activePaneId, meta.id, side);
      const oldActive = win.activePaneId;
      if (shouldFocus) win.activePaneId = meta.id;
      await refreshPanes();
      saveTopologyNow();
      return meta.id;
    } catch (e) {
      toast.error('创建分屏失败', (e as Error).message);
      return 0;
    }
  }

  function detachPaneFromTree(paneId: number): void {
    const owner = findPaneOwner(paneId);
    delete state.panes[paneId];
    forgetResume(paneId); // 用户自己关掉的，不再带回来
    if (!owner) return;
    const { sess, win } = owner;
    const nextRoot = removeLeaf(win.root, paneId);
    if (!nextRoot) {
      const wIdx = sess.windows.findIndex(w => w.id === win.id);
      if (wIdx >= 0) sess.windows.splice(wIdx, 1);
      if (sess.windows.length > 0) {
        const inside = sess.windows.filter(w => !w.away), fallbackWin = inside[Math.min(inside.length - 1, Math.max(0, wIdx - 1))];
        if (sess.activeWindowId === win.id && fallbackWin) {
          sess.activeWindowId = fallbackWin.id;
          if (state.activeSessionId === sess.id) focusPane(fallbackWin.activePaneId);
        }
        saveTopologyNow();
        return;
      }
      const idx = state.sessions.findIndex(s => s.id === sess.id);
      if (idx >= 0) state.sessions.splice(idx, 1);
      if (state.activeSessionId === sess.id) {
        const fallback = state.sessions[Math.max(0, idx - 1)];
        state.activeSessionId = fallback?.id ?? '';
        if (mainTab.value) focusPane(mainTab.value.activePaneId);
      }
      saveTopologyNow();
      return;
    }
    win.root = nextRoot;
    if (win.zoomedPaneId === paneId) win.zoomedPaneId = null;
    if (win.activePaneId === paneId) {
      const remaining = collectPaneIds(nextRoot);
      win.activePaneId = remaining[0] ?? 0;
      if (win.activePaneId) void refreshPanes();
    }
    saveTopologyNow();
  }

  async function closePane(paneId: number): Promise<void> {
    if (!paneId) return;
    await pty.close(paneId).catch(() => {});
    detachPaneFromTree(paneId);
    if (state.sessions.length === 0) {
      await createSession();
    }
  }

  async function closeWindow(windowId: string): Promise<void> {
    const sess = state.sessions.find(s => s.windows.some(w => w.id === windowId));
    const win = sess?.windows.find(w => w.id === windowId);
    if (!sess || !win) return;
    const ids = collectPaneIds(win.root);
    await Promise.all(ids.map(id => pty.close(id).catch(() => {})));
    for (const id of ids) detachPaneFromTree(id);
    if (state.sessions.length === 0) {
      await createSession();
    }
  }

  async function closeSession(sessionId: string): Promise<void> {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    const ids = collectSessionPaneIds(sess);
    await Promise.all(ids.map(id => pty.close(id).catch(() => {})));
    for (const id of ids) {
      delete state.panes[id];
      forgetResume(id);
    }
    const idx = state.sessions.findIndex(s => s.id === sessionId);
    if (idx >= 0) state.sessions.splice(idx, 1);
    if (state.sessions.length === 0) {
      await createSession();
    } else if (state.activeSessionId === sessionId) {
      const next = state.sessions[Math.max(0, idx - 1)]!;
      focusSession(next.id);
    }
    saveTopologyNow();
  }

  function toggleZoom(paneId?: number, mode: 'toggle' | 'on' | 'off' = 'toggle'): void {
    const win = paneId ? findPaneOwner(paneId)?.win : activeWindow.value;
    if (!win) return;
    const target = paneId ?? win.activePaneId;
    if (collectPaneIds(win.root).length <= 1 || mode === 'off') {
      win.zoomedPaneId = null;
      return;
    }
    win.zoomedPaneId = mode === 'on' ? target : (win.zoomedPaneId === target ? null : target);
    win.activePaneId = target;
  }

  function navigateAdjacent(dir: NavDirection): void {
    const win = activeWindow.value;
    if (!win || win.zoomedPaneId) return;
    const next = findAdjacentPane(win.root, win.activePaneId, dir);
    if (next) focusPane(next);
  }

  function nudgeActiveSplit(dir: NavDirection, step = 0.05): void {
    const win = activeWindow.value;
    if (!win) return;
    win.root = adjustNearestSplitRatio(win.root, win.activePaneId, dir, step);
    scheduleSaveTopology();
  }

  function equalizeActiveSplits(): void {
    const win = activeWindow.value;
    if (!win) return;
    win.root = equalizeSplits(win.root);
    scheduleSaveTopology();
  }

  function onSplitResize(win: NexWindow, splitId: string, ratio: number): void {
    win.root = updateSplitRatio(win.root, splitId, ratio);
    scheduleSaveTopology();
  }

  /** 在当前终端里往前 / 往后跳一条命令 */
  function jumpToPrompt(dir: -1 | 1): void {
    if (activePaneId.value) void pty.scroll(activePaneId.value, 'prompt', dir);
  }

  // ---------- 外部文件与文件夹拖放 ----------
  async function dropFilesToPane(paneId: number, paths: readonly string[]): Promise<void> {
    if (!paneId || paths.length === 0) return;
    focusPane(paneId);
    const quoted = paths.map(shellQuotePath).join(' ');
    await pty.write(paneId, `${quoted} `, { paste: true });
  }

  async function dropPathsToWindowBar(paths: readonly string[]): Promise<void> {
    for (const raw of paths) {
      if (!raw) continue;
      const st = fs.stat(raw);
      const dir = st?.isDirectory ? raw : dirname(raw);
      if (dir) {
        await createWindow({ cwd: dir, name: basename(dir) || '目录' });
      }
    }
  }

  function openFind(windowId: string): void {
    state.findIn = windowId;
    state.findOpen = true;
    state.findAsk++;
  }
  function closeFind(): void {
    state.findOpen = false;
    void runFind(''); // 顺带取消高亮
  }

  /** 查找并跳过去。step：0 = 刚改了关键词，1 = 更早的一处，-1 = 更新的一处；空关键词结束查找 */
  async function runFind(query: string, step: -1 | 0 | 1 = 0): Promise<void> {
    state.findQuery = query;
    if (!activePaneId.value) return;
    const r = await pty.find(activePaneId.value, query.trim(), step).catch(() => ({ count: 0, index: 0 }));
    state.findCount = r.count;
    state.findIndex = r.index;
  }

  async function copyPaneCapture(paneId: number): Promise<void> {
    const txt = await pty.capture(paneId, { scrollback: false, trim: true });
    await clipboard.writeText(txt);
    toast.info('已复制当前窗格屏幕文本');
  }

  async function revealPaneCwd(paneId: number): Promise<void> {
    const cwd = state.panes[paneId]?.cwd;
    if (cwd) await shell.revealItem(cwd);
  }

  // ---------- Rex 4 级目标解析器 (1.完整 ID -> 2.不区分大小写名称 -> 3.1-based 序号 -> 4.ID 后缀) ----------
  function resolveSessionByTarget(target: string): NexSession | undefined {
    const t = target.trim();
    if (!t) return activeSession.value;
    const low = t.toLowerCase();
    return state.sessions.find(s => s.id === t)
      ?? state.sessions.find(s => s.name.toLowerCase() === low)
      ?? (/^\d+$/.test(t) ? state.sessions[Number(t) - 1] : undefined)
      ?? state.sessions.find(s => s.id.endsWith(t));
  }

  function resolveWindowByTarget(target: string, sess = activeSession.value): NexWindow | undefined {
    if (!sess) return undefined;
    const t = target.trim();
    if (!t) return activeWindow.value;
    const low = t.toLowerCase();
    return sess.windows.find(w => w.id === t)
      ?? sess.windows.find(w => w.name.toLowerCase() === low)
      ?? (/^\d+$/.test(t) ? sess.windows[Number(t) - 1] : undefined)
      ?? sess.windows.find(w => w.id.endsWith(t));
  }

  function resolvePaneByTarget(target: string): number {
    const t = target.trim();
    if (!t) return activePaneId.value;
    if (/^\d+$/.test(t)) {
      const num = Number(t);
      if (findPaneOwner(num)) return num;
      const win = activeWindow.value;
      if (win) {
        const leaves = collectPaneIds(win.root);
        if (num >= 1 && num <= leaves.length) return leaves[num - 1]!;
      }
    }
    const low = t.toLowerCase();
    for (const [idStr, snap] of Object.entries(state.panes)) {
      if (snap.title.toLowerCase() === low || snap.agentName.toLowerCase() === low) return Number(idStr);
    }
    return 0;
  }

  function handleCliAction(ev: {
    action: string;
    paneId: number;
    target: string;
    name?: string;
    mode?: string;
    dir?: string;
    delta?: number;
  }): void {
    const { action, paneId, target, name, mode, dir, delta } = ev;
    if (action === 'focus') {
      if (target === 'left' || target === 'right' || target === 'up' || target === 'down') {
        if (paneId) focusPane(paneId);
        navigateAdjacent(target);
        return;
      }
      const win = (paneId ? findPaneOwner(paneId)?.win : undefined) ?? activeWindow.value;
      if (win && (target === 'next' || target === 'prev')) {
        const ids = collectPaneIds(win.root);
        const cur = Math.max(0, ids.indexOf(win.activePaneId));
        const step = target === 'prev' ? -1 : 1;
        const nextId = ids[(cur + step + ids.length) % ids.length];
        if (nextId) focusPane(nextId);
        return;
      }
      const resolved = resolvePaneByTarget(target);
      if (resolved) focusPane(resolved);
      return;
    }
    if (action === 'focus_session') {
      const s = resolveSessionByTarget(target);
      if (s) focusSession(s.id);
      return;
    }
    if (action === 'focus_window') {
      const w = resolveWindowByTarget(target);
      if (w) focusWindow(w.id);
      return;
    }
    if (action === 'zoom') {
      const zMode = (mode === 'on' || mode === 'off') ? mode : 'toggle';
      toggleZoom(paneId || activePaneId.value, zMode);
      return;
    }
    if (action === 'swap') {
      const src = paneId || activePaneId.value;
      const dst = resolvePaneByTarget(target);
      const owner = findPaneOwner(src);
      if (owner && dst && hasPaneId(owner.win.root, dst)) {
        owner.win.root = swapLeaves(owner.win.root, src, dst);
        scheduleSaveTopology();
      }
      return;
    }
    if (action === 'resize_split') {
      if (dir === 'left' || dir === 'right' || dir === 'up' || dir === 'down') {
        if (paneId) focusPane(paneId);
        nudgeActiveSplit(dir, Math.min(0.25, Math.max(0.02, (delta ?? 5) * 0.01)));
      }
      return;
    }
    if (action === 'rename_session' && name) {
      const s = resolveSessionByTarget(target);
      if (s) renameSession(s.id, name);
      return;
    }
    if (action === 'rename_window' && name) {
      const w = resolveWindowByTarget(target);
      if (w) renameWindow(w.id, name);
      return;
    }
    if (action === 'rename_block') {
      if (paneId) void refreshPanes();
      scheduleSaveTopology();
      return;
    }
    if (action === 'close_session') {
      const s = resolveSessionByTarget(target);
      if (s) void closeSession(s.id);
      return;
    }
    if (action === 'close_window') {
      const w = resolveWindowByTarget(target);
      if (w) void closeWindow(w.id);
      return;
    }
    if (action === 'open' && target) {
      if (shell.isSafeExternalUrl(target)) void shell.openExternal(target);
      else void shell.openPath(target);
    }
  }

  async function restoreSavedTopology(topo: PersistedTopology): Promise<boolean> {
    if (!Array.isArray(topo.sessions) || topo.sessions.length === 0) return false;
    const restoredSessions: NexSession[] = [];
    for (const sSeed of topo.sessions) {
      if (!Array.isArray(sSeed.windows) || sSeed.windows.length === 0) continue;
      const sid = `sess-${sessionSeq++}`;
      const restoredWindows: NexWindow[] = [];
      for (const wSeed of sSeed.windows) {
        if (!wSeed?.tree) continue;
        const wid = `win-${windowSeq++}`;
        let firstPaneId = 0;
        const root = await hydrateLayoutBlueprint(wSeed.tree, async leaf => {
          const dirOk = !!leaf.cwd && !!fs.stat(leaf.cwd)?.isDirectory;
          // 目录没了就只开 shell：在别的目录里跑，对话找不到，相对路径的参数也全错
          const run = dirOk && state.prefs.resumePrograms && Array.isArray(leaf.run) ? toShellLine(leaf.run, state.prefs.defaultShell || os.env('SHELL') || '') : null;
          const meta = await pty.spawn({
            cols: 100,
            rows: 30,
            scrollback: state.prefs.scrollback,
            cwd: dirOk ? leaf.cwd : os.cwd(),
            shell: state.prefs.defaultShell || undefined,
            typeAtPrompt: run ?? undefined,
            sessionId: sid,
            windowId: wid,
            title: leaf.title,
          });
          if (!firstPaneId) firstPaneId = meta.id;
          await refreshPanes();
          return meta.id;
        });
        if (firstPaneId) {
          restoredWindows.push({
            id: wid,
            name: wSeed.name || `窗口 ${restoredWindows.length + 1}`,
            root,
            activePaneId: firstPaneId,
            zoomedPaneId: null,
            away: wSeed.away,
            createdAt: Date.now(),
          });
        }
      }
      if (restoredWindows.length > 0) {
        const winIdx = Math.min(restoredWindows.length - 1, Math.max(0, sSeed.activeWindowIndex || 0));
        restoredSessions.push({
          id: sid,
          name: sSeed.name || `会话 ${restoredSessions.length + 1}`,
          windows: restoredWindows,
          activeWindowId: restoredWindows[winIdx]!.id,
          createdAt: Date.now(),
        });
      }
    }
    if (restoredSessions.length === 0) return false;
    state.sessions.push(...restoredSessions);
    const sessIdx = Math.min(restoredSessions.length - 1, Math.max(0, topo.activeSessionIndex || 0));
    state.activeSessionId = restoredSessions[sessIdx]!.id;
    return true;
  }

  // ---------- 挂载底层 PTY / rex / kex CLI 实时事件 ----------
  const stops: (() => void)[] = [];
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  async function boot(): Promise<void> {
    applyNexTheme(currentThemeObj.value);
    setMotionProfile(state.prefs.motionProfile);
    void setWindowMinSize(760, 480);
    void setWindowTitlebar(state.prefs.titlebarStyle);
    void getWindowState().then(ws => { state.isFullscreen = Boolean(ws?.fullscreen); }).catch(() => {});
    if (state.prefs.appIconId !== 'blue-black') {
      void selectAppIcon(state.prefs.appIconId, false);
    }
    if (state.prefs.alwaysOnTop) {
      void setWindowAlwaysOnTop(true);
    }
    try {
      const srv: PtyServerInfo = await pty.ensureServer();
      state.serverPort = srv.port;
      state.nexHome = srv.nexHome;
      state.cliBin = srv.cliBin;

      stops.push(
        pty.on('meta', () => {
          void refreshPanes();
          // 安静下来后再核对一次：Claude Code 启动、/clear 之后，会话文件要比标题晚一秒左右才更新
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => void refreshPanes(), 1500);
        }),
        pty.on('alert', ({ paneId, message }) => {
          void refreshPanes().then(() => {
            const snap = state.panes[paneId];
            const owner = findPaneOwner(paneId);
            const agState = snap?.agentState ?? 'attention';
            const item: AgentActivityItem = {
              id: activitySeq++,
              paneId,
              sessionId: owner?.sess.id ?? 'main',
              sessionName: owner?.sess.name ?? '会话',
              windowName: owner?.win.name ?? '窗口',
              agentName: snap?.agentName || 'terminal',
              state: agState,
              kind: snap?.agentKind ?? '',
              message: message || snap?.agentSummary || '终端任务需要关注',
              timestamp: nowTimeLabel(),
              read: paneId === activePaneId.value,
            };
            state.activities.unshift(item);
            if (state.activities.length > 40) state.activities.length = 40;
            syncDockBadge();
            if (agState === 'error') triggerCue('error');
            else if (agState === 'done') triggerCue('success');
            else triggerCue('attention');
            if (paneId !== activePaneId.value) {
              toast.warning(`${item.sessionName} · ${item.agentName}`, item.message);
              void notify({ title: `Kex · ${item.agentName}`, body: item.message });
              if (state.prefs.dockBounceEnabled) {
                void requestUserAttention(agState === 'blocked' || agState === 'error');
              }
            }
          });
        }),
        pty.on('clipboard', ({ paneId, text }) => {
          // 安全门禁：仅当开启 OSC 52 且来源为当前焦点窗格时允许写入宿主机剪贴板
          if (!state.prefs.osc52Clipboard || paneId !== activePaneId.value || !text) return;
          void clipboard.writeText(text);
        }),
        pty.on('bell', () => {
          if (state.prefs.bellSound) triggerCue('tap');
        }),
        pty.on('exit', ({ paneId }) => {
          void refreshPanes();
        }),
        pty.on('cli_spawn', ({ paneId, parentPaneId, split, sessionId, title, focus }) => {
          const shouldFocus = focus !== false;
          if (split === 'session') {
            const wid = `win-${windowSeq++}`;
            const win: NexWindow = {
              id: wid,
              name: title || '窗口 1',
              root: makeLeaf(paneId),
              activePaneId: paneId,
              zoomedPaneId: null,
              createdAt: Date.now(),
            };
            const sess: NexSession = {
              id: `sess-${sessionSeq++}`,
              name: title || `会话 ${state.sessions.length + 1}`,
              windows: [win],
              activeWindowId: wid,
              createdAt: Date.now(),
            };
            state.sessions.push(sess);
            if (shouldFocus) state.activeSessionId = sess.id;
            void pty.setMeta(paneId, { sessionId: sess.id, windowId: wid });
          } else if (split === 'tab' || split === 'window') {
            const targetSess = sessionOfPane(parentPaneId)
              ?? state.sessions.find(s => s.id === sessionId)
              ?? activeSession.value;
            if (targetSess) {
              const wid = `win-${windowSeq++}`;
              const win: NexWindow = {
                id: wid,
                name: title || `kex #${paneId}`,
                root: makeLeaf(paneId),
                activePaneId: paneId,
                zoomedPaneId: null,
                createdAt: Date.now(),
              };
              targetSess.windows.push(win);
              if (shouldFocus) {
                state.activeSessionId = targetSess.id;
                targetSess.activeWindowId = wid;
              }
              void pty.setMeta(paneId, { sessionId: targetSess.id, windowId: wid });
            }
          } else {
            const owner = findPaneOwner(parentPaneId);
            const targetSess = owner?.sess
              ?? state.sessions.find(s => s.id === sessionId)
              ?? activeSession.value;
            const targetWin = owner?.win
              ?? targetSess?.windows.find(w => w.id === targetSess.activeWindowId)
              ?? targetSess?.windows[0];
            if (targetSess && targetWin) {
              const side: SplitSide = split === 'left'
                ? 'left'
                : (split === 'above' || split === 'up')
                  ? 'above'
                  : (split === 'down' || split === 'below' || split === 'vertical')
                    ? 'below'
                    : 'right';
              const anchor = hasPaneId(targetWin.root, parentPaneId) ? parentPaneId : targetWin.activePaneId;
              if (shouldFocus) targetWin.zoomedPaneId = null;
              targetWin.root = splitLeafSide(targetWin.root, anchor, paneId, side);
              if (shouldFocus) {
                state.activeSessionId = targetSess.id;
                targetSess.activeWindowId = targetWin.id;
                targetWin.activePaneId = paneId;
              }
              void pty.setMeta(paneId, { sessionId: targetSess.id, windowId: targetWin.id });
            }
          }
          void refreshPanes();
          scheduleSaveTopology();
        }),
        pty.on('cli_action', payload => {
          handleCliAction(payload);
        }),
        pty.on('cli_close', ({ paneId }) => {
          detachPaneFromTree(paneId);
          if (state.sessions.length === 0) void createSession();
        }),
      );

      const savedTopo = state.prefs.restoreSessions ? storage.get<PersistedTopology>('topology') : undefined;
      const restored = savedTopo ? await restoreSavedTopology(savedTopo) : false;
      if (!restored) {
        await createSession({ name: 'workspace' });
      }
      state.ready = true;
      saveTopologyNow();
    } catch (e) {
      state.bootError = (e as Error).message;
    }
  }

  function dispose(): void {
    clearTimeout(settleTimer);
    for (const t of leaving.values()) clearTimeout(t);
    if (topoTimer) {
      clearTimeout(topoTimer);
      saveTopologyNow();
    }
    while (stops.length) stops.pop()!();
  }

  return {
    state,
    allThemes,
    currentThemeObj,
    activeSession,
    activeWindow,
    mainTab,
    awayTabs,
    raisers,
    tabTitle,
    raise,
    revealPane,
    moveAway,
    bringBack,
    toggleAway,
    openPlaces,
    updater,
    openFind,
    closeFind,
    scheduleSaveTopology,
    activePaneId,
    activeSnapshot,
    totalUnreadAlerts,
    unreadActivityCount,
    boot,
    dispose,
    refreshPanes,
    savePrefs,
    saveTopologyNow,
    syncDockBadge,
    triggerCue,
    setMotion,
    setTitlebar,
    selectAppIcon,
    toggleFullscreen,
    selectTheme,
    restoreCommittedTheme,
    importThemeText,
    updateAnsiColor,
    setFontSize,
    toggleAlwaysOnTop,
    findPaneOwner,
    focusPane,
    focusWindow,
    cycleWindow,
    focusSession,
    moveSession,
    moveWindow,
    renameSession,
    renameWindow,
    createSession,
    createWindow,
    splitActivePane,
    closePane,
    closeWindow,
    closeSession,
    toggleZoom,
    navigateAdjacent,
    nudgeActiveSplit,
    equalizeActiveSplits,
    onSplitResize,
    jumpToPrompt,
    dropFilesToPane,
    dropPathsToWindowBar,
    runFind,
    copyPaneCapture,
    revealPaneCwd,
  };
}

export type NexStore = ReturnType<typeof createNexStore>;
