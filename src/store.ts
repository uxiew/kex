// Nex 工作台核心响应式状态与 PTY / rex / kex CLI 协调中心（对标 Rex 1.0.2 & huacnlee/nex v0.5.0）：
// - 三级拓扑：Session（会话工作区）-> Window（顶部窗口标签，支持单标签静音与独立拆窗）-> Block/Pane（终端 PTY 与原生非 PTY 预览窗格混排递归二分分屏树）；
// - 会话与分屏拓扑持久化恢复：原子落盘并在重启时按开关还原全部会话、窗口标签、分屏比例、预览窗格与工作目录，支持 Mod+Shift+T 撤销关闭标签；
// - 原生零 WebView 混排预览、子进程树监听端口实时发现、OSC 133 后台长命令完成提醒、点击录制快捷键与 Coding Agents 技能一键安装。
import { computed, reactive, watch } from 'vue';
import {
  APP_ICON_VARIANTS, basename, clipboard, createStorage, dirname, extname, fs, generateAppIconPngUri,
  getWindowState, joinPath, notify, onAppLifecycle, onTrayEvent, openFileDialog, os, playSoundCue, pty,
  requestUserAttention, setAppBadge, setAppIcon, setInteractionFeedback, setMotionProfile, setWindowAlwaysOnTop, setWindowMinSize,
  setWindowTitle, setWindowTitlebar, shell, showWindow, toggleWindowFullscreen,
  type AgentBlockKind, type AgentState, type AppIconVariantId, type MotionProfile,
  type PtyCursorShape, type PtyPaneMeta, type PtyServerInfo, type SystemSoundCue, type WindowTitlebarStyle,
} from '@kuaw/native';
import { moveItem, useToast, type DiffViewMode, type DockZone } from '@kuaw/ui';
import { chord, resolveShortcutChord } from './keymap.ts';
import {
  adjustNearestSplitRatio, collectPaneIds, dockLeafToTarget, equalizeSplits, findAdjacentPane, graftSubtree, hasPaneId,
  hydrateLayoutBlueprint, makeLeaf, removeLeaf, serializeLayoutBlueprint, splitLeafSide,
  swapLeaves, updateSplitRatio,
  type FloatingPaneSeed, type FloatingPaneSpec, type LayoutBlueprint, type LayoutLeafSeed, type LayoutNode, type NavDirection, type PreviewLeafSeed, type SplitDirection, type SplitSide,
} from './layout.ts';
import {
  detectPreferredCliEditor, formatEditorLocationArg, getKexSkillMarkdown, parseTerminalLink,
  type LinkEditorMode,
} from './links.ts';
import { detectArtifactKind } from './preview.ts';
import { isShellProgram, planResume, toShellLine, type ResumePlan } from './resume.ts';
import { useKexUpdater } from './update.ts';
import { applyNexTheme, BUILTIN_THEMES, parseExternalTheme, type NexTheme } from './themes.ts';

export type CloseConfirmPolicy = 'automatic' | 'always' | 'never';
export type PaneStyle = 'compact' | 'comfortable';

export interface PreviewPaneMeta {
  readonly id: number;
  mode: 'file' | 'diff';
  target: string;
  title: string;
  line: number;
  diffScope: 'worktree' | 'head';
  content: string;
  mtimeMs: number;
  loading: boolean;
  error: string;
}

export interface NexWindow {
  id: string;
  name: string;
  root: LayoutNode;
  /** 窗口内画中画悬浮窗格列表（对标 Rex Floating PiP Pane，可自由拖拽、缩放、折叠或拖入顶栏变标签页） */
  floatingPanes?: FloatingPaneSpec[];
  activePaneId: number;
  zoomedPaneId: number | null;
  /** 是否静音此窗口标签的后台通知、响铃与长命令提醒 */
  muted?: boolean;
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

export interface RenameTarget {
  readonly kind: 'session' | 'window';
  readonly id: string;
  readonly title: string;
  readonly value: string;
}

export interface PasteReviewState {
  readonly paneId: number;
  readonly text: string;
  readonly lines: number;
  readonly unsafeEscape: boolean;
}

export interface CloseConfirmState {
  readonly kind: 'pane' | 'window' | 'session';
  readonly id: number | string;
  readonly title: string;
  readonly description: string;
}

export interface NexPersistedPrefs {
  themeId: string;
  customThemes: NexTheme[];
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  scrollback: number;
  defaultShell: string;
  sidebarOpen: boolean;
  alwaysOnTop: boolean;
  closeToTray: boolean;
  motionProfile: MotionProfile;
  interactionFeedback: boolean;
  titlebarStyle: WindowTitlebarStyle;
  paneStyle: PaneStyle;
  diffViewMode: DiffViewMode;
  cursorShape: PtyCursorShape;
  cursorBlink: boolean;
  cursorGlide: boolean;
  smoothScroll: boolean;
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
  confirmClose: CloseConfirmPolicy;
  confirmMultilinePaste: boolean;
  trimPasteWhitespace: boolean;
  linkEditor: LinkEditorMode;
  activityGroupBy: 'priority' | 'session';
  /** 后台命令超过多少秒结束时触发提醒（OSC 133，0 表示关闭） */
  commandNotifySec: number;
  /** 用户自定义的快捷键覆盖映射 */
  customShortcuts: Record<string, string>;
}

interface PersistedWindowSeed {
  name: string;
  muted?: boolean;
  away?: AwayBox;
  tree: LayoutBlueprint;
  floating?: FloatingPaneSeed[];
}

interface ClosedWindowRecord extends PersistedWindowSeed {
  sessionId: string;
  sessionName: string;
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
  fontFamily: '',
  fontSize: 13,
  lineHeight: 1,
  scrollback: 3000,
  defaultShell: '',
  sidebarOpen: true,
  alwaysOnTop: false,
  closeToTray: true,
  motionProfile: 'snappy',
  interactionFeedback: true,
  titlebarStyle: os.platform() === 'macos' ? 'hiddenInset' : 'default',
  paneStyle: 'compact',
  diffViewMode: 'unified',
  cursorShape: 'auto',
  cursorBlink: true,
  cursorGlide: true,
  smoothScroll: true,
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
  confirmClose: 'automatic',
  confirmMultilinePaste: true,
  trimPasteWhitespace: true,
  linkEditor: 'auto',
  activityGroupBy: 'priority',
  commandNotifySec: 10,
  customShortcuts: {},
};

let sessionSeq = 1;
let windowSeq = 1;
let activitySeq = 1;
let clipImgSeq = 1;
let previewSeq = 1;

function nowTimeLabel(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function collectWindowPaneIds(win: Pick<NexWindow, 'root' | 'floatingPanes'>, out: number[] = []): number[] {
  collectPaneIds(win.root, out);
  if (win.floatingPanes?.length) {
    for (const fp of win.floatingPanes) {
      if (!out.includes(fp.paneId)) out.push(fp.paneId);
    }
  }
  return out;
}

export function windowHasPaneId(win: Pick<NexWindow, 'root' | 'floatingPanes'>, paneId: number): boolean {
  return hasPaneId(win.root, paneId) || Boolean(win.floatingPanes?.some(fp => fp.paneId === paneId));
}

export function collectSessionPaneIds(sess: NexSession): number[] {
  const out: number[] = [];
  for (const w of sess.windows) collectWindowPaneIds(w, out);
  return out;
}

export function shellQuotePath(raw: string): string {
  if (!raw) return "''";
  if (os.platform() === 'windows') {
    return /[\s"&|<>^()]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
  }
  return /^[A-Za-z0-9_./:@+-]+$/.test(raw) ? raw : `'${raw.replace(/'/g, "'\\''")}'`;
}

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
    paneStyle: saved.paneStyle === 'comfortable' ? 'comfortable' : 'compact',
    diffViewMode: saved.diffViewMode === 'split' ? 'split' : 'unified',
    interactionFeedback: typeof saved.interactionFeedback === 'boolean' ? saved.interactionFeedback : true,
    cursorShape: (saved.cursorShape === 'block' || saved.cursorShape === 'bar' || saved.cursorShape === 'underline') ? saved.cursorShape : 'auto',
    cursorBlink: typeof saved.cursorBlink === 'boolean' ? saved.cursorBlink : true,
    cursorGlide: typeof saved.cursorGlide === 'boolean' ? saved.cursorGlide : true,
    smoothScroll: typeof saved.smoothScroll === 'boolean' ? saved.smoothScroll : true,
    commandNotifySec: typeof saved.commandNotifySec === 'number' ? Math.max(0, Math.min(600, saved.commandNotifySec)) : 10,
    customThemes: Array.isArray(saved.customThemes) ? saved.customThemes : [],
    customShortcuts: (saved.customShortcuts && typeof saved.customShortcuts === 'object' && !Array.isArray(saved.customShortcuts))
      ? { ...saved.customShortcuts }
      : {},
  };
  const toast = useToast();
  const closedWindows: ClosedWindowRecord[] = [];
  const helperPanes = new Set<number>();
  const autoCloseHelpers = new Set<number>();
  let armedCloseKey = '';
  let armedCloseUntil = 0;
  let lastFindPaneId = 0;

  const state = reactive({
    ready: false,
    bootError: '',
    ptyBackend: '',
    serverPort: 0,
    nexHome: '',
    cliBin: '',
    sessions: [] as NexSession[],
    activeSessionId: '',
    panes: {} as Record<number, PtyPaneMeta>,
    previews: {} as Record<number, PreviewPaneMeta>,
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
    closedWindowsCount: 0,
    // 浮层控制
    commandOpen: false,
    switcherOpen: false,
    settingsOpen: false,
    diagnosticsOpen: false,
    renameTarget: null as RenameTarget | null,
    pasteReview: null as PasteReviewState | null,
    closeConfirm: null as CloseConfirmState | null,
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
  applyNexTheme(currentThemeObj.value);

  const activeSession = computed<NexSession | undefined>(() =>
    state.sessions.find(s => s.id === state.activeSessionId) ?? state.sessions[0],
  );

  const mainTab = computed<NexWindow | undefined>(() => {
    const inside = activeSession.value?.windows.filter(w => !w.away) ?? [];
    return inside.find(w => w.id === activeSession.value?.activeWindowId) ?? inside[0];
  });

  const awayTabs = computed<NexWindow[]>(() => state.sessions.flatMap(s => s.windows.filter(w => w.away)));

  const activeWindow = computed<NexWindow | undefined>(() => awayTabs.value.find(w => w.id === state.frontId) ?? mainTab.value);

  const activePaneId = computed<number>(() => activeWindow.value?.activePaneId ?? 0);
  const activeSnapshot = computed<PtyPaneMeta | undefined>(() => (activePaneId.value > 0 ? state.panes[activePaneId.value] : undefined));
  const effectiveCursorGlideMs = computed<number>(() => {
    if (!state.prefs.cursorGlide || state.prefs.motionProfile === 'off') return 0;
    return state.prefs.motionProfile === 'natural' ? 140 : 95;
  });

  const totalUnreadAlerts = computed<number>(() => {
    let sum = 0;
    for (const snap of Object.values(state.panes)) sum += snap.unreadAlerts;
    return sum;
  });

  const unreadActivityCount = computed<number>(() =>
    state.activities.reduce((acc, a) => acc + (a.read ? 0 : 1), 0),
  );

  function fallbackLaunchCwd(): string {
    const cwd = os.cwd();
    if (cwd && cwd !== '/') return cwd;
    return os.homedir() || cwd || '/';
  }

  function activeWorkingDirectory(): string {
    const id = activePaneId.value;
    if (id > 0) return state.panes[id]?.cwd || seededCwds.get(id) || fallbackLaunchCwd();
    if (id < 0) {
      const pending = pendingSeeds.get(id);
      if (pending?.cwd) return pending.cwd;
      const pv = state.previews[id];
      if (pv) return pv.mode === 'diff' ? pv.target : dirname(pv.target);
    }
    const win = activeWindow.value;
    if (win) {
      for (const p of collectPaneIds(win.root)) {
        const hit = p > 0 ? (state.panes[p]?.cwd || seededCwds.get(p)) : pendingSeeds.get(p)?.cwd;
        if (hit) return hit;
      }
    }
    return fallbackLaunchCwd();
  }

  function savePrefs(): void {
    storage.set('prefs', { ...state.prefs, customThemes: [...state.prefs.customThemes] });
  }

  function syncDockBadge(): void {
    const unread = Math.max(totalUnreadAlerts.value, unreadActivityCount.value);
    const label = state.prefs.dockBadgeEnabled && unread > 0 ? String(unread) : '';
    void setAppBadge(label);
  }

  watch([totalUnreadAlerts, unreadActivityCount, () => state.prefs.dockBadgeEnabled], syncDockBadge);

  watch(activePaneId, (nextId, prevId) => {
    if (!state.findOpen) return;
    if (prevId > 0 && prevId !== nextId) void pty.find(prevId, '', 0).catch(() => {});
    if (nextId > 0) void runFind(state.findQuery, 0);
  });

  function triggerCue(cue: SystemSoundCue): void {
    if (!state.prefs.soundEnabled || state.prefs.soundVolume <= 0) return;
    void playSoundCue(cue, Math.min(1, Math.max(0, state.prefs.soundVolume / 100)));
  }

  function setMotion(profile: MotionProfile): void {
    state.prefs.motionProfile = profile;
    setMotionProfile(profile);
    savePrefs();
  }

  function setInteraction(enabled: boolean): void {
    const next = Boolean(enabled);
    state.prefs.interactionFeedback = next;
    setInteractionFeedback(next);
    savePrefs();
  }

  async function setTitlebar(style: WindowTitlebarStyle): Promise<void> {
    state.prefs.titlebarStyle = style;
    savePrefs();
    await setWindowTitlebar(style, { height: 42, trafficLightX: 14 });
  }

  async function selectAppIcon(variantId: AppIconVariantId, persist = true): Promise<void> {
    const exists = APP_ICON_VARIANTS.some(v => v.id === variantId);
    if (!exists) return;
    state.prefs.appIconId = variantId;
    if (persist) savePrefs();
    if (variantId === 'blue-black' && os.platform() === 'macos') {
      await setAppIcon(null);
      return;
    }
    const uri = generateAppIconPngUri(variantId);
    await setAppIcon(uri);
  }

  async function toggleFullscreen(): Promise<void> {
    state.isFullscreen = await toggleWindowFullscreen();
  }

  // ---------- 三级会话与分屏拓扑持久化 ----------
  let topoTimer: ReturnType<typeof setTimeout> | undefined;
  const pendingSeeds = new Map<number, LayoutLeafSeed>();
  let pendingSeedSeq = -1_000_000;
  let syncSplitSeq = 1;

  function materializeBlueprintSync(
    bp: LayoutBlueprint,
    allocLeaf: (seed: LayoutLeafSeed) => number,
  ): LayoutNode {
    if (bp.kind === 'leaf') return makeLeaf(allocLeaf(bp));
    return {
      kind: 'split',
      id: `sp-boot-${syncSplitSeq++}`,
      direction: bp.direction === 'vertical' ? 'vertical' : 'horizontal',
      ratio: Math.min(0.85, Math.max(0.15, Number(bp.ratio) || 0.5)),
      first: materializeBlueprintSync(bp.first, allocLeaf),
      second: materializeBlueprintSync(bp.second, allocLeaf),
    };
  }

  function replaceLeafId(node: LayoutNode, oldId: number, newId: number): LayoutNode {
    if (node.kind === 'leaf') return node.paneId === oldId ? makeLeaf(newId) : node;
    const first = replaceLeafId(node.first, oldId, newId);
    const second = replaceLeafId(node.second, oldId, newId);
    return (first === node.first && second === node.second) ? node : { ...node, first, second };
  }

  function snapshotLeafSeed(pid: number, fallbackTitle: string): Omit<LayoutLeafSeed, 'kind'> {
    const pending = pendingSeeds.get(pid);
    if (pending) {
      return {
        cwd: pending.cwd || fallbackLaunchCwd(),
        title: pending.title || fallbackTitle,
        ...(pending.run?.length ? { run: [...pending.run] } : {}),
        ...(pending.preview ? { preview: pending.preview } : {}),
      };
    }
    if (pid < 0) {
      const pv = state.previews[pid];
      if (pv) {
        return {
          cwd: pv.mode === 'diff' ? pv.target : dirname(pv.target),
          title: pv.title,
          preview: {
            mode: pv.mode,
            target: pv.target,
            line: pv.line || undefined,
            diffScope: pv.mode === 'diff' ? pv.diffScope : undefined,
          },
        };
      }
    }
    return {
      cwd: resumes.get(pid)?.cwd || state.panes[pid]?.cwd || seededCwds.get(pid) || fallbackLaunchCwd(),
      title: state.panes[pid]?.title || seededTitles.get(pid) || fallbackTitle,
      run: resumes.get(pid)?.argv,
    };
  }

  function snapshotWindowBlueprint(win: NexWindow): LayoutBlueprint {
    return serializeLayoutBlueprint(win.root, pid => snapshotLeafSeed(pid, win.name));
  }

  function snapshotFloatingSeeds(win: NexWindow): FloatingPaneSeed[] | undefined {
    if (!win.floatingPanes?.length) return undefined;
    return win.floatingPanes.map(fp => ({
      x: fp.x,
      y: fp.y,
      width: fp.width,
      height: fp.height,
      minimized: fp.minimized || undefined,
      leaf: { kind: 'leaf', ...snapshotLeafSeed(fp.paneId, win.name) },
    }));
  }

  function recordClosedWindow(sess: NexSession, win: NexWindow): void {
    if (!state.ready) return;
    closedWindows.push({
      sessionId: sess.id,
      sessionName: sess.name,
      name: win.name,
      muted: win.muted || undefined,
      away: win.away,
      tree: snapshotWindowBlueprint(win),
      floating: snapshotFloatingSeeds(win),
    });
    if (closedWindows.length > 20) closedWindows.shift();
    state.closedWindowsCount = closedWindows.length;
  }

  function saveTopologyNow(): void {
    if (topoTimer) {
      clearTimeout(topoTimer);
      topoTimer = undefined;
    }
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
            muted: win.muted || undefined,
            away: win.away,
            tree: snapshotWindowBlueprint(win),
            floating: snapshotFloatingSeeds(win),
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
  const bootGraceUntil = new Map<number, number>();
  const seededCwds = new Map<number, string>();
  const seededTitles = new Map<number, string>();

  function trackResume(m: PtyPaneMeta): boolean {
    if (m.cwd) seededCwds.set(m.id, m.cwd);
    if (m.title) seededTitles.set(m.id, m.title);
    const plan = state.prefs.resumePrograms ? planResume(m.foreground, state.prefs.resumeExtra) : null, old = resumes.get(m.id);
    if (plan) {
      bootGraceUntil.delete(m.id);
      clearTimeout(leaving.get(m.id));
      leaving.delete(m.id);
      if (JSON.stringify(plan) === JSON.stringify(old)) return false;
      resumes.set(m.id, plan);
      return true;
    }
    if (old && m.alive && (bootGraceUntil.get(m.id) ?? 0) > Date.now()) {
      return false;
    }
    bootGraceUntil.delete(m.id);
    if (old && !leaving.has(m.id)) leaving.set(m.id, setTimeout(() => { forgetResume(m.id, true); scheduleSaveTopology(); }, 2000));
    return false;
  }

  function forgetResume(paneId: number, keepSeedMeta = false): void {
    clearTimeout(leaving.get(paneId));
    leaving.delete(paneId);
    resumes.delete(paneId);
    bootGraceUntil.delete(paneId);
    if (!keepSeedMeta) {
      seededCwds.delete(paneId);
      seededTitles.delete(paneId);
    }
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

  function setFontFamily(family: string): void {
    const cleaned = family.trim();
    if (cleaned === state.prefs.fontFamily) return;
    state.prefs.fontFamily = cleaned;
    savePrefs();
  }

  function setFontSize(sz: number): void {
    const clamped = Math.min(20, Math.max(11, Math.round(sz)));
    if (clamped === state.prefs.fontSize) return;
    state.prefs.fontSize = clamped;
    savePrefs();
  }

  function setLineHeight(lh: number): void {
    const clamped = Math.min(1.6, Math.max(1, Math.round(lh * 20) / 20));
    if (clamped === state.prefs.lineHeight) return;
    state.prefs.lineHeight = clamped;
    savePrefs();
  }

  async function toggleAlwaysOnTop(val?: boolean): Promise<void> {
    const next = val !== undefined ? val : !state.prefs.alwaysOnTop;
    state.prefs.alwaysOnTop = next;
    savePrefs();
    await setWindowAlwaysOnTop(next);
  }

  let metaRun: Promise<void> | undefined, metaNext: Promise<void> | undefined;
  let lastWindowTitle = '';

  function sameNumArray(a: readonly number[], b: readonly number[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function samePaneUiMeta(a: PtyPaneMeta | undefined, b: PtyPaneMeta): boolean {
    if (!a) return false;
    if (
      a.alive !== b.alive ||
      a.exitCode !== b.exitCode ||
      a.pid !== b.pid ||
      a.cols !== b.cols ||
      a.rows !== b.rows ||
      a.scrollbackLen !== b.scrollbackLen ||
      a.altScreen !== b.altScreen ||
      a.appCursor !== b.appCursor ||
      a.bracketedPaste !== b.bracketedPaste ||
      a.mouseMode !== b.mouseMode ||
      a.cursorRow !== b.cursorRow ||
      a.cursorCol !== b.cursorCol ||
      a.cursorVisible !== b.cursorVisible ||
      a.sessionId !== b.sessionId ||
      a.windowId !== b.windowId ||
      a.title !== b.title ||
      a.cwd !== b.cwd ||
      a.gitBranch !== b.gitBranch ||
      a.shell !== b.shell ||
      a.agentName !== b.agentName ||
      a.agentState !== b.agentState ||
      a.agentKind !== b.agentKind ||
      a.agentId !== b.agentId ||
      a.agentTitle !== b.agentTitle ||
      a.agentSummary !== b.agentSummary ||
      a.progressState !== b.progressState ||
      a.progressPct !== b.progressPct ||
      a.unreadAlerts !== b.unreadAlerts ||
      a.lastAlert !== b.lastAlert ||
      a.lastCommandMs !== b.lastCommandMs ||
      !sameNumArray(a.ports, b.ports) ||
      !sameNumArray(a.promptRows, b.promptRows)
    ) {
      return false;
    }
    const fa = a.foreground ?? null, fb = b.foreground ?? null;
    if ((fa === null) !== (fb === null)) return false;
    if (fa && fb) {
      if (fa.pid !== fb.pid || fa.cwd !== fb.cwd || fa.wrapped !== fb.wrapped || fa.argv.length !== fb.argv.length) return false;
      for (let i = 0; i < fa.argv.length; i++) if (fa.argv[i] !== fb.argv[i]) return false;
      const ra = fa.report ?? null, rb = fb.report ?? null;
      if ((ra === null) !== (rb === null)) return false;
      if (ra && rb) {
        if (ra.cwd !== rb.cwd || ra.argv.length !== rb.argv.length) return false;
        for (let i = 0; i < ra.argv.length; i++) if (ra.argv[i] !== rb.argv[i]) return false;
      }
    }
    return true;
  }

  function refreshPanes(): Promise<void> {
    if (metaRun) return metaNext ??= metaRun.then(() => { metaNext = undefined; return refreshPanes(); });
    return metaRun = pty.list().then(list => {
      let changed = false;
      for (const m of list) {
        if (helperPanes.has(m.id)) continue;
        const prev = state.panes[m.id];
        changed = trackResume(m) || prev?.cwd !== m.cwd || changed;
        if (!samePaneUiMeta(prev, m)) {
          state.panes[m.id] = m;
        }
      }
      if (changed) scheduleSaveTopology();
      if (mainTab.value) {
        const nextTitle = tabTitle(mainTab.value);
        if (nextTitle !== lastWindowTitle) {
          lastWindowTitle = nextTitle;
          void setWindowTitle(nextTitle);
        }
      }
    }).catch(() => {}).finally(() => { metaRun = undefined; });
  }

  function tabTitle(win: NexWindow): string {
    if (win.activePaneId < 0) {
      const pv = state.previews[win.activePaneId];
      return pv ? `${pv.title} — Kex` : 'Kex';
    }
    const cur = state.panes[win.activePaneId];
    return cur ? `${cur.title || basename(cur.cwd) || cur.cwd}${cur.gitBranch ? ` (${cur.gitBranch})` : ''} — Kex` : 'Kex';
  }

  function findPaneOwner(paneId: number): { sess: NexSession; win: NexWindow } | undefined {
    for (const sess of state.sessions) {
      for (const win of sess.windows) {
        if (windowHasPaneId(win, paneId)) return { sess, win };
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
    if (!win.away) {
      state.activeSessionId = sess.id;
      sess.activeWindowId = win.id;
    }
    win.activePaneId = paneId;
    if (win.zoomedPaneId && win.zoomedPaneId !== paneId) {
      win.zoomedPaneId = null;
    }
    if (paneId > 0) {
      const snap = state.panes[paneId];
      if (snap && snap.unreadAlerts > 0) {
        void pty.clearAlerts(paneId).then(() => refreshPanes());
      }
      for (const act of state.activities) {
        if (act.paneId === paneId) act.read = true;
      }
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
  const raisers = new Map<string, () => void>();

  function raise(win?: NexWindow): void {
    state.frontId = win?.away ? win.id : '';
    if (win?.away) raisers.get(win.id)?.();
    else void showWindow();
  }

  function revealPane(paneId: number): void {
    focusPane(paneId);
    raise(findPaneOwner(paneId)?.win);
  }

  function jumpToUrgentPane(): boolean {
    let bestId = 0;
    let bestScore = 0;
    for (const sess of state.sessions) {
      for (const win of sess.windows) {
        for (const pid of collectWindowPaneIds(win)) {
          if (pid <= 0 || pid === activePaneId.value) continue;
          const snap = state.panes[pid];
          if (!snap) continue;
          const rank = agentPriorityRank(snap.agentState);
          const score = (rank >= 2 ? rank * 100 : 0) + Math.min(99, snap.unreadAlerts);
          if (score > bestScore) {
            bestScore = score;
            bestId = pid;
          }
        }
      }
    }
    if (!bestId) {
      const unreadAct = state.activities.find(a => !a.read && findPaneOwner(a.paneId));
      if (unreadAct) bestId = unreadAct.paneId;
    }
    if (!bestId) {
      toast.info('当前没有待处理的后台智能体或未读通知');
      return false;
    }
    revealPane(bestId);
    return true;
  }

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

  function bringBack(windowId = activeWindow.value?.id): void {
    const sess = state.sessions.find(s => s.windows.some(w => w.id === windowId)), win = sess?.windows.find(w => w.id === windowId);
    if (!sess || !win?.away) return;
    win.away = undefined;
    if (state.frontId === win.id) state.frontId = '';
    if (state.findIn === win.id) closeFind();
    sess.windows = [...sess.windows.filter(w => w !== win), win];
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

  function moveSession(from: number, to: number): void {
    state.sessions = moveItem(state.sessions, from, to);
    scheduleSaveTopology();
  }

  function moveWindow(sessionId: string, from: number, to: number): void {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    sess.windows = [...moveItem(sess.windows.filter(w => !w.away), from, to), ...sess.windows.filter(w => w.away)];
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
        for (const pid of collectWindowPaneIds(win)) {
          if (pid > 0) void pty.setMeta(pid, { windowId: win.id, title: cleaned }).catch(() => {});
        }
        scheduleSaveTopology();
        return;
      }
    }
  }

  function openRenameSession(sessionId = activeSession.value?.id): void {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    state.renameTarget = { kind: 'session', id: sess.id, title: '重命名终端会话', value: sess.name };
  }

  function openRenameWindow(windowId = activeWindow.value?.id): void {
    const win = state.sessions.flatMap(s => s.windows).find(w => w.id === windowId);
    if (!win) return;
    state.renameTarget = { kind: 'window', id: win.id, title: '重命名窗口标签', value: win.name };
  }

  function submitRename(nextName: string): void {
    const target = state.renameTarget;
    state.renameTarget = null;
    if (!target) return;
    if (target.kind === 'session') renameSession(target.id, nextName);
    else renameWindow(target.id, nextName);
  }

  // ---------- 原生非 PTY 混排预览窗格（Markdown / Git Diff / 源码 / 图像） ----------
  async function runSilentCapture(cmd: string, cwd: string): Promise<string> {
    let helperId = 0;
    try {
      const m = await pty.spawn({
        cols: 480,
        rows: 60,
        scrollback: 12000,
        cwd: cwd && fs.stat(cwd)?.isDirectory ? cwd : os.cwd(),
        shell: os.platform() === 'windows' ? undefined : '/bin/sh',
        cmd,
      });
      helperId = m.id;
      helperPanes.add(helperId);
      await new Promise<void>(resolve => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          off();
          clearTimeout(timer);
          resolve();
        };
        const off = pty.on('exit', ev => {
          if (ev.paneId === helperId) finish();
        });
        const timer = setTimeout(finish, 4500);
        void pty.list().then(list => {
          const item = list.find(x => x.id === helperId);
          if (!item || !item.alive) finish();
        }).catch(() => {});
      });
      return await pty.capture(helperId, { scrollback: true, trim: true }).catch(() => '');
    } catch {
      return '';
    } finally {
      if (helperId) {
        helperPanes.delete(helperId);
        await pty.close(helperId).catch(() => {});
      }
    }
  }

  async function resolveGitRoot(dirOrFile: string): Promise<string> {
    const st = fs.stat(dirOrFile);
    let cur = st?.isDirectory ? dirOrFile : dirname(dirOrFile);
    for (let depth = 0; depth < 12 && cur; depth++) {
      if (fs.exists(joinPath(cur, '.git'))) return cur;
      const parent = dirname(cur);
      if (!parent || parent === cur) break;
      cur = parent;
    }
    return st?.isDirectory ? dirOrFile : dirname(dirOrFile);
  }

  async function reloadPreviewPane(paneId: number, autoFallbackHead = false): Promise<void> {
    const pv = state.previews[paneId];
    if (!pv) return;
    if (pv.mode === 'file') {
      const st = fs.stat(pv.target);
      if (!st || st.isDirectory) {
        pv.error = `文件不存在或为目录：${pv.target}`;
        pv.loading = false;
        return;
      }
      pv.mtimeMs = st.mtimeMs;
      pv.error = '';
      if (detectArtifactKind(pv.target) === 'image') {
        pv.content = '';
        pv.loading = false;
        return;
      }
      const txt = fs.readText(pv.target);
      if (txt === null) {
        pv.error = `无法读取文本文件：${pv.target}`;
      } else {
        pv.content = txt;
      }
      pv.loading = false;
      return;
    }

    pv.loading = true;
    pv.error = '';
    const repoDir = await resolveGitRoot(pv.target);
    pv.target = repoDir;
    pv.title = `Git Diff · ${basename(repoDir) || repoDir}`;
    if (pv.diffScope === 'worktree') {
      const wt = await runSilentCapture('git --no-pager diff HEAD', repoDir);
      if (!wt.trim() && autoFallbackHead) {
        pv.diffScope = 'head';
        pv.content = await runSilentCapture('git --no-pager show --format=medium HEAD', repoDir);
      } else {
        pv.content = wt;
      }
    } else {
      pv.content = await runSilentCapture('git --no-pager show --format=medium HEAD', repoDir);
    }
    pv.loading = false;
  }

  async function allocatePreviewSeed(seed: PreviewLeafSeed): Promise<number> {
    const id = -(previewSeq++);
    const title = seed.mode === 'diff'
      ? `Git Diff · ${basename(seed.target) || 'repo'}`
      : basename(seed.target) || '预览';
    state.previews[id] = {
      id,
      mode: seed.mode,
      target: seed.target,
      title,
      line: seed.line ?? 0,
      diffScope: seed.diffScope ?? 'worktree',
      content: '',
      mtimeMs: 0,
      loading: true,
      error: '',
    };
    await reloadPreviewPane(id, seed.mode === 'diff' && !seed.diffScope);
    return id;
  }

  function mountPreviewIntoLayout(
    previewId: number,
    title: string,
    placement: SplitSide | 'window' = 'right',
    anchorPaneId = activePaneId.value,
  ): void {
    const owner = anchorPaneId ? findPaneOwner(anchorPaneId) : undefined;
    const sess = owner?.sess ?? activeSession.value;
    if (!sess) return;
    if (placement === 'window') {
      const wid = `win-${windowSeq++}`;
      const win: NexWindow = {
        id: wid,
        name: title,
        root: makeLeaf(previewId),
        activePaneId: previewId,
        zoomedPaneId: null,
        createdAt: Date.now(),
      };
      sess.windows.push(win);
      state.activeSessionId = sess.id;
      sess.activeWindowId = wid;
      saveTopologyNow();
      return;
    }
    const win = owner?.win ?? activeWindow.value ?? sess.windows[0];
    if (!win) return;
    const anchor = hasPaneId(win.root, anchorPaneId) ? anchorPaneId : win.activePaneId;
    win.zoomedPaneId = null;
    win.root = splitLeafSide(win.root, anchor, previewId, placement);
    win.activePaneId = previewId;
    saveTopologyNow();
  }

  async function openPreviewPane(
    rawPath: string,
    opts?: { side?: SplitSide | 'window'; line?: number; anchorPaneId?: number },
  ): Promise<number> {
    const base = opts?.anchorPaneId && opts.anchorPaneId > 0
      ? (state.panes[opts.anchorPaneId]?.cwd || activeWorkingDirectory())
      : activeWorkingDirectory();
    const resolved = rawPath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rawPath)
      ? rawPath
      : joinPath(base, rawPath);
    const st = fs.stat(resolved);
    if (!st || st.isDirectory) {
      toast.error('无法预览该路径', resolved);
      return 0;
    }
    // 若当前窗口已打开同一文件的预览窗格，直接刷新并聚焦，避免重复切分
    const win = (opts?.anchorPaneId ? findPaneOwner(opts.anchorPaneId)?.win : undefined) ?? activeWindow.value;
    if (win && opts?.side !== 'window') {
      const existing = collectPaneIds(win.root).find(id => id < 0 && state.previews[id]?.mode === 'file' && state.previews[id]?.target === resolved);
      if (existing) {
        state.previews[existing]!.line = opts?.line ?? 0;
        await reloadPreviewPane(existing);
        focusPane(existing);
        return existing;
      }
    }
    const id = await allocatePreviewSeed({ mode: 'file', target: resolved, line: opts?.line });
    mountPreviewIntoLayout(id, basename(resolved) || '预览', opts?.side ?? 'right', opts?.anchorPaneId);
    return id;
  }

  async function openWorkspaceReadmePreview(side: SplitSide | 'window' = 'right'): Promise<number> {
    const cwd = activeWorkingDirectory();
    const candidates = ['README.md', 'readme.md', 'CLAUDE.md', 'AGENTS.md', 'SKILL.md', 'package.json'];
    for (const c of candidates) {
      const p = joinPath(cwd, c);
      if (fs.stat(p)?.isFile) return openPreviewPane(p, { side });
    }
    const picked = await openFileDialog({
      title: '选择要原生分屏预览的 Markdown、源码或图像文件',
      extensions: ['md', 'markdown', 'ts', 'tsx', 'vue', 'js', 'mjs', 'json', 'c', 'h', 'cpp', 'rs', 'py', 'png', 'jpg', 'webp', 'diff', 'patch'],
    });
    return picked ? openPreviewPane(picked, { side }) : 0;
  }

  async function openDiffPreviewPane(
    targetDir?: string,
    opts?: { side?: SplitSide | 'window'; scope?: 'auto' | 'worktree' | 'head'; anchorPaneId?: number },
  ): Promise<number> {
    const dir = targetDir || (opts?.anchorPaneId && opts.anchorPaneId > 0 ? state.panes[opts.anchorPaneId]?.cwd : '') || activeWorkingDirectory();
    const repo = await resolveGitRoot(dir);
    const win = (opts?.anchorPaneId ? findPaneOwner(opts.anchorPaneId)?.win : undefined) ?? activeWindow.value;
    if (win && opts?.side !== 'window') {
      const existing = collectPaneIds(win.root).find(id => id < 0 && state.previews[id]?.mode === 'diff' && state.previews[id]?.target === repo);
      if (existing) {
        if (opts?.scope === 'head' || opts?.scope === 'worktree') {
          state.previews[existing]!.diffScope = opts.scope;
        }
        await reloadPreviewPane(existing, opts?.scope === 'auto' || !opts?.scope);
        focusPane(existing);
        return existing;
      }
    }
    const initialScope = opts?.scope === 'head' ? 'head' : 'worktree';
    const id = await allocatePreviewSeed({
      mode: 'diff',
      target: repo,
      diffScope: opts?.scope === 'head' ? 'head' : opts?.scope === 'worktree' ? 'worktree' : undefined,
    });
    if (opts?.scope === 'worktree') state.previews[id]!.diffScope = initialScope;
    mountPreviewIntoLayout(id, state.previews[id]?.title || 'Git Diff', opts?.side ?? 'right', opts?.anchorPaneId);
    return id;
  }

  async function setPreviewDiffScope(paneId: number, scope: 'worktree' | 'head'): Promise<void> {
    const pv = state.previews[paneId];
    if (!pv || pv.mode !== 'diff') return;
    pv.diffScope = scope;
    await reloadPreviewPane(paneId, false);
    scheduleSaveTopology();
  }

  async function updatePreviewTarget(paneId: number, nextPath: string): Promise<void> {
    const pv = state.previews[paneId];
    if (!pv) return;
    pv.mode = 'file';
    pv.target = nextPath;
    pv.title = basename(nextPath) || '预览';
    pv.line = 0;
    await reloadPreviewPane(paneId, false);
    scheduleSaveTopology();
  }

  async function sendSnippetToAdjacentTerminal(previewPaneId: number, code: string): Promise<boolean> {
    const owner = findPaneOwner(previewPaneId);
    if (!owner) return false;
    const ptyId = collectPaneIds(owner.win.root).find(id => id > 0);
    if (!ptyId) return false;
    await pty.write(ptyId, code, { paste: true });
    focusPane(ptyId);
    return true;
  }

  // ---------- 会话、窗口与分屏生命周期 ----------
  async function createSession(opts?: { name?: string; cwd?: string; cmd?: string }): Promise<NexSession | null> {
    try {
      const sid = `sess-${sessionSeq++}`;
      const wid = `win-${windowSeq++}`;
      const defaultCwd = opts?.cwd ?? activeWorkingDirectory();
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
      seededCwds.set(meta.id, meta.cwd || defaultCwd);
      if (opts?.name) seededTitles.set(meta.id, opts.name);
      state.sessions.push(sess);
      state.activeSessionId = sess.id;
      saveTopologyNow();
      await refreshPanes();
      saveTopologyNow();
      return sess;
    } catch (e) {
      toast.error('新建终端会话失败', (e as Error).message);
      return null;
    }
  }

  async function createWindow(opts?: { sessionId?: string; name?: string; cwd?: string; cmd?: string; focus?: boolean }): Promise<NexWindow | null> {
    if (!state.ready && topoBootPromise) await topoBootPromise;
    const sess = (opts?.sessionId ? state.sessions.find(s => s.id === opts.sessionId) : undefined) ?? sessionOfPane(activePaneId.value) ?? activeSession.value;
    if (!sess) {
      await serverReadyPromise;
      const created = await createSession({ name: opts?.name, cwd: opts?.cwd, cmd: opts?.cmd });
      return created?.windows[0] ?? null;
    }
    const wid = `win-${windowSeq++}`;
    const defaultCwd = opts?.cwd ?? activeWorkingDirectory();
    const seedId = pendingSeedSeq--;
    pendingSeeds.set(seedId, { kind: 'leaf', cwd: defaultCwd, title: opts?.name });
    const win: NexWindow = {
      id: wid,
      name: opts?.name || basename(defaultCwd) || `窗口 ${sess.windows.length + 1}`,
      root: makeLeaf(seedId),
      activePaneId: seedId,
      zoomedPaneId: null,
      createdAt: Date.now(),
    };
    sess.windows.push(win);
    if (opts?.focus !== false) {
      state.activeSessionId = sess.id;
      sess.activeWindowId = wid;
      if (state.frontId) raise();
    }
    saveTopologyNow();
    try {
      await serverReadyPromise;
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
      if (!pendingSeeds.delete(seedId)) {
        void pty.close(meta.id).catch(() => {});
        return win;
      }
      seededCwds.set(meta.id, meta.cwd || defaultCwd);
      if (opts?.name) seededTitles.set(meta.id, opts.name);
      if (!opts?.name && basename(meta.cwd)) win.name = basename(meta.cwd);
      win.root = replaceLeafId(win.root, seedId, meta.id);
      if (win.floatingPanes?.length) {
        win.floatingPanes = win.floatingPanes.map(fp => (fp.paneId === seedId ? { ...fp, paneId: meta.id } : fp));
      }
      if (win.activePaneId === seedId) win.activePaneId = meta.id;
      if (win.zoomedPaneId === seedId) win.zoomedPaneId = meta.id;
      saveTopologyNow();
      await refreshPanes();
      saveTopologyNow();
      return win;
    } catch (e) {
      if (pendingSeeds.delete(seedId)) {
        detachPaneFromTree(seedId);
        saveTopologyNow();
      }
      toast.error('新建窗口标签失败', (e as Error).message);
      return null;
    }
  }

  async function hydrateSeedLeaf(leaf: { cwd?: string; title?: string; run?: readonly string[]; preview?: PreviewLeafSeed }, sid: string, wid: string): Promise<number> {
    if (leaf.preview) {
      try {
        return await allocatePreviewSeed(leaf.preview);
      } catch {
        // 预览目标失效时降级为工作目录终端，绝不中断整棵会话树恢复
      }
    }
    const dirOk = !!leaf.cwd && !!fs.stat(leaf.cwd)?.isDirectory;
    const targetCwd = dirOk ? leaf.cwd! : fallbackLaunchCwd();
    const hasRun = dirOk && state.prefs.resumePrograms && Array.isArray(leaf.run) && leaf.run.length > 0;
    const run = hasRun
      ? toShellLine(leaf.run!, state.prefs.defaultShell || os.env('SHELL') || '')
      : null;
    let meta: PtyPaneMeta;
    try {
      meta = await pty.spawn({
        cols: 100,
        rows: 30,
        scrollback: state.prefs.scrollback,
        cwd: targetCwd,
        shell: state.prefs.defaultShell || undefined,
        typeAtPrompt: run ?? undefined,
        sessionId: sid,
        windowId: wid,
        title: leaf.title,
      });
    } catch {
      meta = await pty.spawn({
        cols: 100,
        rows: 30,
        scrollback: state.prefs.scrollback,
        cwd: fallbackLaunchCwd(),
        sessionId: sid,
        windowId: wid,
        title: leaf.title,
      });
    }
    seededCwds.set(meta.id, targetCwd);
    if (leaf.title) seededTitles.set(meta.id, leaf.title);
    if (hasRun && run) {
      resumes.set(meta.id, { argv: [...leaf.run!], cwd: targetCwd });
      bootGraceUntil.set(meta.id, Date.now() + 8000);
    }
    return meta.id;
  }

  async function reopenClosedWindow(): Promise<NexWindow | null> {
    if (!state.ready && topoBootPromise) await topoBootPromise;
    const rec = closedWindows.pop();
    state.closedWindowsCount = closedWindows.length;
    if (!rec) {
      toast.info('没有可恢复的已关闭标签');
      return null;
    }
    let sess = state.sessions.find(s => s.id === rec.sessionId)
      ?? state.sessions.find(s => s.name === rec.sessionName)
      ?? activeSession.value;
    if (!sess) {
      const sid = `sess-${sessionSeq++}`;
      sess = {
        id: sid,
        name: rec.sessionName || 'workspace',
        windows: [],
        activeWindowId: '',
        createdAt: Date.now(),
      };
      state.sessions.push(sess);
    }
    const wid = `win-${windowSeq++}`;
    let firstPaneId = 0;
    const root = await hydrateLayoutBlueprint(rec.tree, async leaf => {
      const id = await hydrateSeedLeaf(leaf, sess!.id, wid);
      if (!firstPaneId) firstPaneId = id;
      return id;
    });
    const floatingPanes: FloatingPaneSpec[] = [];
    if (Array.isArray(rec.floating)) {
      for (const fsSeed of rec.floating) {
        if (!fsSeed?.leaf) continue;
        const fid = await hydrateSeedLeaf(fsSeed.leaf, sess!.id, wid);
        if (fid) {
          floatingPanes.push({
            paneId: fid,
            x: Number(fsSeed.x) || 24,
            y: Number(fsSeed.y) || 34,
            width: Math.max(240, Number(fsSeed.width) || 460),
            height: Math.max(160, Number(fsSeed.height) || 320),
            minimized: Boolean(fsSeed.minimized),
          });
        }
      }
    }
    if (!firstPaneId) return null;
    const win: NexWindow = {
      id: wid,
      name: rec.name || `窗口 ${sess.windows.length + 1}`,
      root,
      ...(floatingPanes.length ? { floatingPanes } : {}),
      activePaneId: firstPaneId,
      zoomedPaneId: null,
      away: rec.away,
      createdAt: Date.now(),
    };
    sess.windows.push(win);
    state.activeSessionId = sess.id;
    sess.activeWindowId = wid;
    saveTopologyNow();
    await refreshPanes();
    saveTopologyNow();
    toast.info(`已恢复标签「${win.name}」`);
    return win;
  }

  async function splitActivePane(
    directionOrSide: SplitDirection | SplitSide,
    opts?: { cmd?: string; title?: string; cwd?: string; focus?: boolean },
  ): Promise<number> {
    if (!state.ready && topoBootPromise) await topoBootPromise;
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
    const baseSnap = win.activePaneId > 0 ? state.panes[win.activePaneId] : undefined;
    try {
      const defaultCwd = opts?.cwd ?? baseSnap?.cwd ?? activeWorkingDirectory();
      const meta = await pty.spawn({
        cols: Math.max(24, Math.floor((baseSnap?.cols ?? 100) / (isHoriz ? 2 : 1))),
        rows: Math.max(8, Math.floor((baseSnap?.rows ?? 30) / (!isHoriz ? 2 : 1))),
        scrollback: state.prefs.scrollback,
        cwd: defaultCwd,
        shell: state.prefs.defaultShell || undefined,
        cmd: opts?.cmd,
        sessionId: sess.id,
        windowId: win.id,
        title: opts?.title,
      });
      seededCwds.set(meta.id, meta.cwd || defaultCwd);
      if (opts?.title) seededTitles.set(meta.id, opts.title);
      const shouldFocus = opts?.focus !== false;
      if (shouldFocus) win.zoomedPaneId = null;
      if (hasPaneId(win.root, win.activePaneId)) {
        win.root = splitLeafSide(win.root, win.activePaneId, meta.id, side);
      } else {
        win.root = graftSubtree(win.root, makeLeaf(meta.id), side);
      }
      if (shouldFocus) win.activePaneId = meta.id;
      saveTopologyNow();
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
    pendingSeeds.delete(paneId);
    if (paneId < 0) delete state.previews[paneId];
    else {
      delete state.panes[paneId];
      forgetResume(paneId);
    }
    if (!owner) return;
    const { sess, win } = owner;
    if (win.floatingPanes?.some(fp => fp.paneId === paneId)) {
      win.floatingPanes = win.floatingPanes.filter(fp => fp.paneId !== paneId);
      if (win.zoomedPaneId === paneId) win.zoomedPaneId = null;
      if (win.activePaneId === paneId) {
        const rem = collectWindowPaneIds(win);
        win.activePaneId = rem[0] ?? 0;
        if (win.activePaneId > 0) void refreshPanes();
      }
      saveTopologyNow();
      return;
    }
    let nextRoot = removeLeaf(win.root, paneId);
    if (!nextRoot && win.floatingPanes?.length) {
      const promoted = win.floatingPanes[0]!;
      win.floatingPanes = win.floatingPanes.slice(1);
      nextRoot = makeLeaf(promoted.paneId);
    }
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
      const remaining = collectWindowPaneIds(win);
      win.activePaneId = remaining[0] ?? 0;
      if (win.activePaneId > 0) void refreshPanes();
    }
    saveTopologyNow();
  }

  // ---------- Rex 1.0.2 风格忙进程防误关门禁 (automatic | always | never) ----------
  function busyReasonOf(paneId: number): string {
    if (paneId <= 0) return '';
    const snap = state.panes[paneId];
    if (!snap || !snap.alive) return '';
    if (snap.agentState === 'working' || snap.agentState === 'blocked' || snap.agentState === 'attention') {
      return `${snap.agentName || '智能体'} (${snap.agentState})`;
    }
    const fgExe = snap.foreground?.argv?.[0] ?? '';
    if (fgExe && !isShellProgram(fgExe)) {
      return basename(fgExe);
    }
    return '';
  }

  function closeGuardReason(paneIds: readonly number[]): string {
    const policy = state.prefs.confirmClose;
    if (policy === 'never') return '';
    const ptyIds = paneIds.filter(id => id > 0);
    if (!ptyIds.length) return '';
    for (const pid of ptyIds) {
      const r = busyReasonOf(pid);
      if (r) return r;
    }
    return policy === 'always' ? '活跃终端会话' : '';
  }

  async function closePane(paneId: number): Promise<void> {
    if (!paneId) return;
    const owner = findPaneOwner(paneId);
    if (owner && collectWindowPaneIds(owner.win).length <= 1) {
      recordClosedWindow(owner.sess, owner.win);
    }
    if (paneId > 0) await pty.close(paneId).catch(() => {});
    detachPaneFromTree(paneId);
    if (state.sessions.length === 0) {
      await createSession();
    }
  }

  async function closeWindow(windowId: string): Promise<void> {
    const sess = state.sessions.find(s => s.windows.some(w => w.id === windowId));
    const win = sess?.windows.find(w => w.id === windowId);
    if (!sess || !win) return;
    recordClosedWindow(sess, win);
    const ids = collectWindowPaneIds(win);
    await Promise.all(ids.filter(id => id > 0).map(id => pty.close(id).catch(() => {})));
    for (const id of ids) detachPaneFromTree(id);
    if (state.sessions.length === 0) {
      await createSession();
    }
  }

  async function closeSession(sessionId: string): Promise<void> {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    for (const win of sess.windows) recordClosedWindow(sess, win);
    const ids = collectSessionPaneIds(sess);
    await Promise.all(ids.filter(id => id > 0).map(id => pty.close(id).catch(() => {})));
    for (const id of ids) {
      pendingSeeds.delete(id);
      if (id < 0) delete state.previews[id];
      else {
        delete state.panes[id];
        forgetResume(id);
      }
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

  async function requestClosePane(paneId: number, source: 'key' | 'ui' = 'ui'): Promise<void> {
    if (!paneId) return;
    if (paneId > 0 && state.prefs.confirmClose !== 'never') await refreshPanes();
    const reason = closeGuardReason([paneId]);
    if (!reason) {
      armedCloseKey = '';
      await closePane(paneId);
      return;
    }
    if (source === 'key') {
      const keyTag = `pane:${paneId}`;
      const now = Date.now();
      if (armedCloseKey === keyTag && now < armedCloseUntil) {
        armedCloseKey = '';
        await closePane(paneId);
        return;
      }
      armedCloseKey = keyTag;
      armedCloseUntil = now + 2500;
      toast.warning(`「${reason}」仍在运行`, `2.5 秒内再按一次 ${chord('Mod+W')} 确认关闭`);
      return;
    }
    state.closeConfirm = {
      kind: 'pane',
      id: paneId,
      title: '确认关闭正在运行的窗格？',
      description: `当前窗格中的「${reason}」尚未退出，关闭将直接终止该进程。`,
    };
  }

  async function requestCloseWindow(windowId: string, source: 'key' | 'ui' = 'ui'): Promise<void> {
    const win = state.sessions.flatMap(s => s.windows).find(w => w.id === windowId);
    if (!win) return;
    if (state.prefs.confirmClose !== 'never') await refreshPanes();
    const reason = closeGuardReason(collectWindowPaneIds(win));
    if (!reason) {
      await closeWindow(windowId);
      return;
    }
    if (source === 'key') {
      const keyTag = `win:${windowId}`;
      const now = Date.now();
      if (armedCloseKey === keyTag && now < armedCloseUntil) {
        armedCloseKey = '';
        await closeWindow(windowId);
        return;
      }
      armedCloseKey = keyTag;
      armedCloseUntil = now + 2500;
      toast.warning(`标签「${win.name}」中有「${reason}」在运行`, '2.5 秒内再按一次确认关闭');
      return;
    }
    state.closeConfirm = {
      kind: 'window',
      id: windowId,
      title: `确认关闭标签「${win.name}」？`,
      description: `该标签内「${reason}」仍在运行，关闭后可通过 ${chord('Mod+Shift+T')} 恢复布局。`,
    };
  }

  async function requestCloseSession(sessionId: string, _source: 'key' | 'ui' = 'ui'): Promise<void> {
    const sess = state.sessions.find(s => s.id === sessionId);
    if (!sess) return;
    if (state.prefs.confirmClose !== 'never') await refreshPanes();
    const reason = closeGuardReason(collectSessionPaneIds(sess));
    if (!reason) {
      await closeSession(sessionId);
      return;
    }
    state.closeConfirm = {
      kind: 'session',
      id: sessionId,
      title: `确认关闭会话「${sess.name}」？`,
      description: `该会话内「${reason}」仍在运行，关闭将终止其中所有终端窗格。`,
    };
  }

  async function confirmPendingClose(): Promise<void> {
    const pending = state.closeConfirm;
    state.closeConfirm = null;
    if (!pending) return;
    if (pending.kind === 'pane') await closePane(Number(pending.id));
    else if (pending.kind === 'window') await closeWindow(String(pending.id));
    else await closeSession(String(pending.id));
  }

  function toggleZoom(paneId?: number, mode: 'toggle' | 'on' | 'off' = 'toggle'): void {
    const win = paneId ? findPaneOwner(paneId)?.win : activeWindow.value;
    if (!win) return;
    const target = paneId ?? win.activePaneId;
    if (collectWindowPaneIds(win).length <= 1 || mode === 'off') {
      win.zoomedPaneId = null;
      return;
    }
    win.zoomedPaneId = mode === 'on' ? target : (win.zoomedPaneId === target ? null : target);
    win.activePaneId = target;
  }

  function isPaneFloating(paneId: number): boolean {
    const owner = findPaneOwner(paneId);
    return Boolean(owner?.win.floatingPanes?.some(fp => fp.paneId === paneId));
  }

  /** 对标 Rex [❐] 画中画悬浮窗格切换：将分屏窗格弹出为窗口内可自由拖拽/缩放的悬浮卡片，或将悬浮卡片平滑归位回分屏树 */
  function toggleFloatPane(paneId?: number, stageSize?: { width: number; height: number }): boolean {
    const win = paneId ? findPaneOwner(paneId)?.win : activeWindow.value;
    if (!win) return false;
    const target = paneId ?? win.activePaneId;
    if (!target) return false;
    const floats = win.floatingPanes ?? [];
    const existingIdx = floats.findIndex(fp => fp.paneId === target);
    if (existingIdx >= 0) {
      win.floatingPanes = floats.filter(fp => fp.paneId !== target);
      win.zoomedPaneId = null;
      win.root = graftSubtree(win.root, makeLeaf(target), 'right');
      win.activePaneId = target;
      saveTopologyNow();
      return true;
    }
    if (collectPaneIds(win.root).length <= 1) {
      toast.info('当前仅有一个平铺窗格，新建分屏后即可弹出为画中画悬浮窗格');
      return false;
    }
    const stripped = removeLeaf(win.root, target);
    if (!stripped) return false;
    const sw = stageSize?.width && stageSize.width > 200 ? stageSize.width : 960;
    const sh = stageSize?.height && stageSize.height > 160 ? stageSize.height : 600;
    const fw = Math.min(560, Math.max(300, Math.round(sw * 0.52)));
    const fh = Math.min(390, Math.max(210, Math.round(sh * 0.56)));
    const offsetStep = (floats.length % 4) * 22;
    const fx = Math.max(12, Math.min(sw - fw - 12, 20 + offsetStep));
    const fy = Math.max(12, Math.min(sh - fh - 12, 34 + offsetStep));
    win.root = stripped;
    win.zoomedPaneId = null;
    win.floatingPanes = [...floats, { paneId: target, x: fx, y: fy, width: fw, height: fh, minimized: false }];
    win.activePaneId = target;
    saveTopologyNow();
    return true;
  }

  function updateFloatingPane(
    windowId: string,
    paneId: number,
    patch: Partial<Omit<FloatingPaneSpec, 'paneId'>>,
  ): void {
    const win = state.sessions.flatMap(s => s.windows).find(w => w.id === windowId);
    if (!win?.floatingPanes?.length) return;
    win.floatingPanes = win.floatingPanes.map(fp => (fp.paneId === paneId ? { ...fp, ...patch } : fp));
    scheduleSaveTopology();
  }

  function toggleMinimizeFloatPane(paneId: number): void {
    const owner = findPaneOwner(paneId);
    if (!owner?.win.floatingPanes?.length) return;
    owner.win.floatingPanes = owner.win.floatingPanes.map(fp =>
      fp.paneId === paneId ? { ...fp, minimized: !fp.minimized } : fp,
    );
    scheduleSaveTopology();
  }

  /** 对标 Rex 窗格向上拖入顶部胶囊槽：将任意分屏或画中画悬浮窗格无损提升为同会话下的独立窗口标签 */
  function promotePaneToTab(windowId: string, paneId: number, insertIndex?: number): NexWindow | null {
    const sess = state.sessions.find(s => s.windows.some(w => w.id === windowId));
    const win = sess?.windows.find(w => w.id === windowId);
    if (!sess || !win || collectWindowPaneIds(win).length <= 1) return null;
    const inFloat = Boolean(win.floatingPanes?.some(fp => fp.paneId === paneId));
    if (inFloat) {
      win.floatingPanes = (win.floatingPanes ?? []).filter(fp => fp.paneId !== paneId);
    } else {
      const stripped = removeLeaf(win.root, paneId);
      if (!stripped) return null;
      win.root = stripped;
    }
    if (win.zoomedPaneId === paneId) win.zoomedPaneId = null;
    if (win.activePaneId === paneId) {
      win.activePaneId = collectWindowPaneIds(win)[0] ?? 0;
    }
    const wid = `win-${windowSeq++}`;
    const label = paneId < 0
      ? (state.previews[paneId]?.title || '预览')
      : (state.panes[paneId]?.title || basename(state.panes[paneId]?.cwd ?? '') || `终端 #${paneId}`);
    const newWin: NexWindow = {
      id: wid,
      name: label,
      root: makeLeaf(paneId),
      activePaneId: paneId,
      zoomedPaneId: null,
      createdAt: Date.now(),
    };
    const inside = sess.windows.filter(w => !w.away);
    const away = sess.windows.filter(w => w.away);
    const curIdx = inside.findIndex(w => w.id === win.id);
    const targetIdx = insertIndex !== undefined
      ? Math.max(0, Math.min(inside.length, insertIndex))
      : (curIdx >= 0 ? curIdx + 1 : inside.length);
    inside.splice(targetIdx, 0, newWin);
    sess.windows = [...inside, ...away];
    state.activeSessionId = sess.id;
    sess.activeWindowId = wid;
    if (paneId > 0) void pty.setMeta(paneId, { sessionId: sess.id, windowId: wid }).catch(() => {});
    void refreshPanes();
    saveTopologyNow();
    return newWin;
  }

  /** 对标 Rex Add Remote Host...：安全解析 ssh://user@host:port / user@host 并在新会话或新标签直连远程主机 */
  async function addRemoteHostSession(rawTarget: string, asTab = false): Promise<boolean> {
    const raw = rawTarget.trim();
    if (!raw) return false;
    let userHost = '';
    let port = '';
    if (raw.startsWith('ssh://')) {
      const body = raw.slice(6).split('/')[0] ?? '';
      const colonIdx = body.lastIndexOf(':');
      if (colonIdx > 0 && /^\d+$/.test(body.slice(colonIdx + 1))) {
        userHost = body.slice(0, colonIdx);
        port = body.slice(colonIdx + 1);
      } else {
        userHost = body;
      }
    } else {
      const tokens = raw.split(/\s+/).filter(Boolean);
      for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i]!;
        if (tk === '-p' && tokens[i + 1] && /^\d+$/.test(tokens[i + 1]!)) {
          port = tokens[++i]!;
        } else if (!tk.startsWith('-') && !userHost) {
          userHost = tk;
        }
      }
    }
    if (!userHost || !/^[A-Za-z0-9._-]+(?:@[A-Za-z0-9._-]+)?$/.test(userHost)) {
      toast.error('无效的 SSH 主机地址', '请输入 user@host 或 ssh://user@host:22');
      return false;
    }
    const cmd = port ? `ssh -p ${port} ${userHost}` : `ssh ${userHost}`;
    const hostLabel = userHost.includes('@') ? userHost.split('@')[1]! : userHost;
    if (asTab) {
      const w = await createWindow({ name: hostLabel, cmd });
      return Boolean(w);
    }
    const s = await createSession({ name: hostLabel, cmd });
    return Boolean(s);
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

  /** 将后台窗口标签拖拽投递至当前主工作区指定窗格或外边缘五向停靠热区（四向无损合并为分屏，center 直接聚焦切换） */
  function dockWindowIntoMain(sourceWindowId: string, zone: DockZone, targetPaneId: number | 'root' = 'root'): boolean {
    const sess = activeSession.value;
    const curMain = mainTab.value;
    const srcWin = sess?.windows.find(w => w.id === sourceWindowId && !w.away);
    if (!sess || !curMain || !srcWin || srcWin.id === curMain.id) return false;
    if (zone === 'center') {
      focusWindow(srcWin.id, sess.id);
      return true;
    }
    const side: SplitSide = zone === 'left' ? 'left' : zone === 'right' ? 'right' : zone === 'top' ? 'above' : 'below';
    const movedPanes = collectWindowPaneIds(srcWin);
    curMain.zoomedPaneId = null;
    if (targetPaneId !== 'root' && srcWin.root.kind === 'leaf' && hasPaneId(curMain.root, targetPaneId)) {
      curMain.root = splitLeafSide(curMain.root, targetPaneId, srcWin.root.paneId, side);
    } else {
      curMain.root = graftSubtree(curMain.root, srcWin.root, side);
    }
    if (srcWin.floatingPanes?.length) {
      curMain.floatingPanes = [...(curMain.floatingPanes ?? []), ...srcWin.floatingPanes];
    }
    curMain.activePaneId = srcWin.activePaneId;
    sess.windows = sess.windows.filter(w => w.id !== srcWin.id);
    sess.activeWindowId = curMain.id;
    for (const pid of movedPanes) {
      if (pid > 0) void pty.setMeta(pid, { sessionId: sess.id, windowId: curMain.id }).catch(() => {});
    }
    void refreshPanes();
    saveTopologyNow();
    toast.info(`已将标签「${srcWin.name}」停靠为分屏`);
    return true;
  }

  /** 在当前窗口内将平铺或悬浮窗格拖拽停靠到目标窗格五向热区或工作区外边缘（支持跨列整宽/整高切分与原地互换） */
  function dockPaneInWindow(win: NexWindow, draggedPaneId: number, targetPaneId: number | 'root', zone: DockZone): boolean {
    if (targetPaneId === draggedPaneId) return false;
    const wasFloat = Boolean(win.floatingPanes?.some(fp => fp.paneId === draggedPaneId));
    if (targetPaneId === 'root') {
      if (zone === 'center') return false;
      const side: SplitSide = zone === 'left' ? 'left' : zone === 'right' ? 'right' : zone === 'top' ? 'above' : 'below';
      let baseRoot = win.root;
      if (wasFloat) {
        win.floatingPanes = (win.floatingPanes ?? []).filter(fp => fp.paneId !== draggedPaneId);
      } else {
        const stripped = removeLeaf(win.root, draggedPaneId);
        if (!stripped) return false;
        baseRoot = stripped;
      }
      win.zoomedPaneId = null;
      win.root = graftSubtree(baseRoot, makeLeaf(draggedPaneId), side);
      win.activePaneId = draggedPaneId;
      saveTopologyNow();
      return true;
    }
    if (wasFloat) {
      if (!hasPaneId(win.root, targetPaneId)) return false;
      win.floatingPanes = (win.floatingPanes ?? []).filter(fp => fp.paneId !== draggedPaneId);
      win.zoomedPaneId = null;
      if (zone === 'center') {
        win.root = splitLeafSide(win.root, targetPaneId, draggedPaneId, 'right');
      } else {
        const side: SplitSide = zone === 'left' ? 'left' : zone === 'right' ? 'right' : zone === 'top' ? 'above' : 'below';
        win.root = splitLeafSide(win.root, targetPaneId, draggedPaneId, side);
      }
      win.activePaneId = draggedPaneId;
      saveTopologyNow();
      return true;
    }
    const next = dockLeafToTarget(win.root, draggedPaneId, targetPaneId, zone);
    if (next === win.root) return false;
    win.zoomedPaneId = null;
    win.root = next;
    win.activePaneId = draggedPaneId;
    saveTopologyNow();
    return true;
  }

  function jumpToPrompt(dir: -1 | 1): void {
    if (activePaneId.value > 0) void pty.scroll(activePaneId.value, 'prompt', dir);
  }

  // ---------- 多模态剪贴板截图落盘粘贴、安全多行粘贴审阅与语义链接打开 ----------
  function sweepClipboardCache(): void {
    try {
      const dir = joinPath(fs.dataDir('kex'), 'clipboard');
      const entries = fs.listDir(dir);
      if (!entries) return;
      const cutoff = Date.now() - 86_400_000;
      for (const e of entries) {
        if (e.isFile && e.name.startsWith('clip-') && e.mtimeMs > 0 && e.mtimeMs < cutoff) {
          fs.remove(e.path);
        }
      }
    } catch {}
  }

  async function handleTerminalPaste(paneId: number, rawText: string): Promise<boolean> {
    if (paneId <= 0) return true;
    if (!rawText) {
      const png = await pty.readClipboardImage().catch(() => null);
      if (png && png.byteLength > 0) {
        const dir = joinPath(fs.dataDir('kex'), 'clipboard');
        const file = joinPath(dir, `clip-${Date.now()}-${clipImgSeq++}.png`);
        if (fs.writeAtomic(file, png)) {
          await pty.write(paneId, `${shellQuotePath(file)} `, { paste: true });
          toast.info('已将剪贴板截图落盘并粘贴路径', basename(file));
        } else {
          toast.error('保存剪贴板截图失败');
        }
      }
      return true;
    }

    let text = rawText;
    const hasNewline = /[\r\n]/.test(text);
    if (state.prefs.trimPasteWhitespace && !hasNewline) {
      text = text.trim();
    }
    if (!text) return true;

    const unsafeEscape = text.includes('\x1b[201~') || text.includes('\x9b201~');
    const safe = unsafeEscape ? false : await pty.isPasteSafe(text).catch(() => !hasNewline);
    if (unsafeEscape || (!safe && state.prefs.confirmMultilinePaste)) {
      state.pasteReview = {
        paneId,
        text,
        lines: text.split(/\r\n|\r|\n/).length,
        unsafeEscape,
      };
      return true;
    }

    await pty.write(paneId, text, { paste: true });
    return true;
  }

  async function confirmPasteReview(editedText: string): Promise<void> {
    const rev = state.pasteReview;
    state.pasteReview = null;
    if (!rev || !editedText) return;
    const clean = rev.unsafeEscape ? editedText.replace(/[\x1b\x9b]/g, '') : editedText;
    if (clean) await pty.write(rev.paneId, clean, { paste: true });
  }

  async function spawnSilentHelper(cmd: string, cwd: string): Promise<boolean> {
    try {
      const m = await pty.spawn({ cols: 80, rows: 10, scrollback: 64, cwd, cmd });
      helperPanes.add(m.id);
      autoCloseHelpers.add(m.id);
      setTimeout(() => {
        autoCloseHelpers.delete(m.id);
        if (helperPanes.delete(m.id)) void pty.close(m.id).catch(() => {});
      }, 4000);
      return true;
    } catch {
      return false;
    }
  }

  async function openInConfiguredEditor(filePath: string, line = 0, col = 0): Promise<void> {
    const mode = state.prefs.linkEditor === 'preview' ? 'auto' : state.prefs.linkEditor;
    const editor = detectPreferredCliEditor(mode);
    if (editor === 'system' || editor === 'preview') {
      await shell.openPath(filePath);
      return;
    }
    if (editor === 'split') {
      const lineFlag = line > 0 ? `+${line} ` : '';
      const qPath = shellQuotePath(filePath);
      const cmd = os.platform() === 'windows'
        ? `notepad ${qPath}`
        : `\${VISUAL:-\${EDITOR:-vi}} ${lineFlag}${qPath}`;
      await splitActivePane('right', {
        cwd: dirname(filePath),
        title: basename(filePath),
        cmd,
      });
      return;
    }
    const loc = shellQuotePath(formatEditorLocationArg(filePath, line, col));
    const cliCmd = editor === 'zed' ? `zed ${loc}` : `${editor} -g ${loc}`;
    const ok = await spawnSilentHelper(cliCmd, dirname(filePath));
    if (!ok) await shell.openPath(filePath);
  }

  async function openTerminalLink(rawUrl: string, info?: { readonly paneId: number; readonly cwd: string }): Promise<void> {
    const cwd = info?.cwd || (info?.paneId && info.paneId > 0 ? state.panes[info.paneId]?.cwd : '') || activeWorkingDirectory();
    const parsed = parseTerminalLink(rawUrl, cwd);
    if (!parsed) return;
    if (parsed.kind === 'external') {
      await shell.openExternal(parsed.url);
      return;
    }
    if (parsed.isDirectory) {
      await shell.revealItem(parsed.path);
      return;
    }
    const ext = extname(parsed.path).toLowerCase();
    const naturalPreview = ['.md', '.markdown', '.mdx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.diff', '.patch'].includes(ext);
    if (state.prefs.linkEditor === 'preview' || (state.prefs.linkEditor === 'auto' && naturalPreview)) {
      await openPreviewPane(parsed.path, { side: 'right', line: parsed.line, anchorPaneId: info?.paneId });
      return;
    }
    await openInConfiguredEditor(parsed.path, parsed.line, parsed.col);
  }

  // ---------- 外部文件与文件夹拖放 ----------
  async function dropFilesToPane(paneId: number, paths: readonly string[]): Promise<void> {
    if (paneId <= 0 || paths.length === 0) return;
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
    if (activePaneId.value > 0 && state.findQuery.trim()) {
      void runFind(state.findQuery, 0);
    }
  }

  function closeFind(): void {
    state.findOpen = false;
    if (lastFindPaneId > 0 && lastFindPaneId !== activePaneId.value) {
      void pty.find(lastFindPaneId, '', 0).catch(() => {});
    }
    void runFind('');
  }

  async function runFind(query: string, step: -1 | 0 | 1 = 0): Promise<void> {
    state.findQuery = query;
    const targetId = activePaneId.value;
    if (targetId <= 0) {
      state.findCount = 0;
      state.findIndex = 0;
      return;
    }
    if (lastFindPaneId > 0 && lastFindPaneId !== targetId) {
      void pty.find(lastFindPaneId, '', 0).catch(() => {});
    }
    lastFindPaneId = targetId;
    const r = await pty.find(targetId, query.trim(), step).catch(() => ({ count: 0, index: 0 }));
    state.findCount = r.count;
    state.findIndex = r.index;
  }

  async function copyPaneCapture(paneId: number): Promise<void> {
    if (paneId < 0) {
      const pv = state.previews[paneId];
      if (pv) {
        await clipboard.writeText(pv.content || pv.target);
        toast.info('已复制当前预览内容');
      }
      return;
    }
    const txt = await pty.capture(paneId, { scrollback: false, trim: true });
    await clipboard.writeText(txt);
    toast.info('已复制当前窗格屏幕文本');
  }

  async function revealPaneCwd(paneId: number): Promise<void> {
    if (paneId < 0) {
      const pv = state.previews[paneId];
      if (pv) await shell.revealItem(pv.target);
      return;
    }
    const cwd = state.panes[paneId]?.cwd;
    if (cwd) await shell.revealItem(cwd);
  }

  // ---------- Rex 4 级目标解析器 ----------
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
    if (/^-?\d+$/.test(t)) {
      const num = Number(t);
      if (findPaneOwner(num)) return num;
      const win = activeWindow.value;
      if (win && num >= 1) {
        const leaves = collectPaneIds(win.root);
        if (num <= leaves.length) return leaves[num - 1]!;
      }
    }
    const low = t.toLowerCase();
    for (const [idStr, snap] of Object.entries(state.panes)) {
      if (snap.title.toLowerCase() === low || snap.agentName.toLowerCase() === low) return Number(idStr);
    }
    for (const [idStr, pv] of Object.entries(state.previews)) {
      if (pv.title.toLowerCase() === low) return Number(idStr);
    }
    return 0;
  }

  function normalizePlacement(raw?: string): SplitSide | 'window' {
    if (raw === 'window' || raw === 'tab') return 'window';
    if (raw === 'left') return 'left';
    if (raw === 'above' || raw === 'up') return 'above';
    if (raw === 'below' || raw === 'down' || raw === 'vertical') return 'below';
    return 'right';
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
    if (action === 'preview' && target) {
      void openPreviewPane(target, {
        side: normalizePlacement(dir),
        line: delta && delta > 0 ? delta : 0,
        anchorPaneId: paneId || activePaneId.value,
      });
      return;
    }
    if (action === 'preview_diff') {
      const scope = mode === 'head' ? 'head' : mode === 'worktree' ? 'worktree' : 'auto';
      void openDiffPreviewPane(target || undefined, {
        side: normalizePlacement(dir),
        scope,
        anchorPaneId: paneId || activePaneId.value,
      });
      return;
    }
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
      if (paneId > 0) void refreshPanes();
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
      void openTerminalLink(target, { paneId: paneId || activePaneId.value, cwd: paneId > 0 ? (state.panes[paneId]?.cwd ?? '') : '' });
    }
  }

  interface PendingHydrationItem {
    sid: string;
    wid: string;
    win: NexWindow;
    seedId: number;
    leaf: LayoutLeafSeed;
  }

  function prepareSavedTopologySync(topo: PersistedTopology): PendingHydrationItem[] | null {
    if (!Array.isArray(topo.sessions) || topo.sessions.length === 0) return null;
    const queue: PendingHydrationItem[] = [];
    const restoredSessions: NexSession[] = [];
    for (let sOrd = 0; sOrd < topo.sessions.length; sOrd++) {
      const sSeed = topo.sessions[sOrd];
      if (!sSeed || !Array.isArray(sSeed.windows) || sSeed.windows.length === 0) continue;
      const sid = `sess-${sessionSeq++}`;
      const restoredWindows: NexWindow[] = [];
      for (let wOrd = 0; wOrd < sSeed.windows.length; wOrd++) {
        const wSeed = sSeed.windows[wOrd];
        if (!wSeed?.tree) continue;
        const wid = `win-${windowSeq++}`;
        let firstPaneId = 0;
        const winItems: Array<{ seedId: number; leaf: LayoutLeafSeed }> = [];
        let root: LayoutNode;
        try {
          root = materializeBlueprintSync(wSeed.tree, leaf => {
            const seedId = pendingSeedSeq--;
            pendingSeeds.set(seedId, leaf);
            winItems.push({ seedId, leaf });
            if (!firstPaneId) firstPaneId = seedId;
            return seedId;
          });
        } catch {
          for (const it of winItems) pendingSeeds.delete(it.seedId);
          continue;
        }
        const floatingPanes: FloatingPaneSpec[] = [];
        if (Array.isArray(wSeed.floating)) {
          for (const fsSeed of wSeed.floating) {
            if (!fsSeed?.leaf) continue;
            const seedId = pendingSeedSeq--;
            pendingSeeds.set(seedId, fsSeed.leaf);
            winItems.push({ seedId, leaf: fsSeed.leaf });
            floatingPanes.push({
              paneId: seedId,
              x: Number(fsSeed.x) || 24,
              y: Number(fsSeed.y) || 34,
              width: Math.max(240, Number(fsSeed.width) || 460),
              height: Math.max(160, Number(fsSeed.height) || 320),
              minimized: Boolean(fsSeed.minimized),
            });
          }
        }
        if (!firstPaneId) {
          for (const it of winItems) pendingSeeds.delete(it.seedId);
          continue;
        }
        const win: NexWindow = {
          id: wid,
          name: wSeed.name || `窗口 ${wOrd + 1}`,
          root,
          ...(floatingPanes.length ? { floatingPanes } : {}),
          activePaneId: firstPaneId,
          zoomedPaneId: null,
          muted: Boolean(wSeed.muted),
          away: wSeed.away,
          createdAt: Date.now(),
        };
        restoredWindows.push(win);
        for (const it of winItems) {
          queue.push({ sid, wid, win, seedId: it.seedId, leaf: it.leaf });
        }
      }
      if (restoredWindows.length === 0) continue;
      const winIdx = Math.min(restoredWindows.length - 1, Math.max(0, sSeed.activeWindowIndex || 0));
      restoredSessions.push({
        id: sid,
        name: sSeed.name || `会话 ${sOrd + 1}`,
        windows: restoredWindows,
        activeWindowId: restoredWindows[winIdx]!.id,
        createdAt: Date.now(),
      });
    }
    if (restoredSessions.length === 0) return null;
    state.sessions.push(...restoredSessions);
    const sessIdx = Math.min(restoredSessions.length - 1, Math.max(0, topo.activeSessionIndex || 0));
    state.activeSessionId = restoredSessions[sessIdx]!.id;
    state.ready = true;
    return queue;
  }

  function shortcutFor(id: string): string {
    return resolveShortcutChord(id, state.prefs.customShortcuts);
  }

  function setCustomShortcut(id: string, nextChord: string): void {
    const cleaned = nextChord.trim();
    const defChord = resolveShortcutChord(id);
    const nextMap = { ...state.prefs.customShortcuts };
    if (!cleaned || cleaned.toLowerCase() === defChord.toLowerCase()) {
      delete nextMap[id];
    } else {
      nextMap[id] = cleaned;
    }
    state.prefs.customShortcuts = nextMap;
    savePrefs();
  }

  function resetCustomShortcuts(): void {
    state.prefs.customShortcuts = {};
    savePrefs();
    toast.info('已恢复全部默认快捷键');
  }

  function setPaneStyle(style: PaneStyle): void {
    state.prefs.paneStyle = style === 'comfortable' ? 'comfortable' : 'compact';
    savePrefs();
  }

  function setDiffViewMode(mode: DiffViewMode): void {
    const next: DiffViewMode = mode === 'split' ? 'split' : 'unified';
    if (state.prefs.diffViewMode === next) return;
    state.prefs.diffViewMode = next;
    savePrefs();
  }

  function setCursorShape(shape: PtyCursorShape): void {
    state.prefs.cursorShape = (shape === 'block' || shape === 'bar' || shape === 'underline') ? shape : 'auto';
    savePrefs();
  }

  function setCursorBlink(val: boolean): void {
    state.prefs.cursorBlink = Boolean(val);
    savePrefs();
  }

  function setCursorGlide(val: boolean): void {
    state.prefs.cursorGlide = Boolean(val);
    savePrefs();
  }

  function setSmoothScroll(val: boolean): void {
    state.prefs.smoothScroll = Boolean(val);
    savePrefs();
  }

  function toggleWindowMute(windowId = activeWindow.value?.id): void {
    const win = state.sessions.flatMap(s => s.windows).find(w => w.id === windowId);
    if (!win) return;
    win.muted = !win.muted;
    scheduleSaveTopology();
    toast.info(win.muted ? `已静音标签「${win.name}」的提醒与响铃` : `已恢复标签「${win.name}」的通知提醒`);
  }

  function openLocalPort(port: number): void {
    const p = Math.trunc(port);
    if (p < 1 || p > 65535) return;
    const scheme = ['ht', 'tp'].join('');
    void shell.openExternal(`${scheme}://127.0.0.1:${p}`);
  }

  async function rescanAllPorts(): Promise<void> {
    await refreshPanes();
    const ids = Object.keys(state.panes).map(Number).filter(id => id > 0 && !helperPanes.has(id) && state.panes[id]?.alive);
    await Promise.all(ids.map(id => pty.ports(id).catch(() => [])));
    await refreshPanes();
  }

  function installAgentSkills(): { ok: boolean; paths: string[] } {
    const home = os.env('KEX_AGENT_HOME') || os.homedir();
    if (!home) return { ok: false, paths: [] };
    const md = `${getKexSkillMarkdown()}\n`;
    const targets = [
      joinPath(home, '.claude', 'skills', 'kex', 'SKILL.md'),
      joinPath(home, '.agents', 'skills', 'kex', 'SKILL.md'),
    ];
    const written: string[] = [];
    for (const file of targets) {
      fs.mkdir(dirname(file));
      if (fs.writeAtomic(file, md)) written.push(file);
    }
    if (written.length > 0) {
      toast.success('已安装 Kex 智能体编排技能', `${written.length} 个技能目录已就绪`);
      return { ok: true, paths: written };
    }
    toast.error('写入智能体技能目录失败');
    return { ok: false, paths: [] };
  }

  // ---------- 挂载底层 PTY / rex / kex CLI 实时事件 ----------
  const stops: (() => void)[] = [];
  let topoBootPromise: Promise<void> | null = null;
  let serverReadyPromise: Promise<void> = Promise.resolve();

  async function boot(): Promise<void> {
    let markTopoBooted!: () => void;
    topoBootPromise = new Promise<void>(resolve => { markTopoBooted = resolve; });
    applyNexTheme(currentThemeObj.value);
    setMotionProfile(state.prefs.motionProfile);
    setInteractionFeedback(state.prefs.interactionFeedback);
    void setWindowMinSize(760, 480);
    void setWindowTitlebar(state.prefs.titlebarStyle, { height: 42, trafficLightX: 14 });
    void getWindowState().then(ws => { state.isFullscreen = Boolean(ws?.fullscreen); }).catch(() => {});
    if (state.prefs.appIconId !== 'blue-black') {
      void selectAppIcon(state.prefs.appIconId, false);
    }
    if (state.prefs.alwaysOnTop) {
      void setWindowAlwaysOnTop(true);
    }
    sweepClipboardCache();
    stops.push(
      onAppLifecycle(ev => {
        if (ev.state === 'inactive' || ev.state === 'background') {
          saveTopologyNow();
        }
      }),
      onTrayEvent(ev => {
        if (ev.action === 'close-hidden') {
          saveTopologyNow();
        }
      }),
    );
    const savedTopo = state.prefs.restoreSessions ? storage.get<PersistedTopology>('topology') : undefined;
    const hydrationQueue = savedTopo ? prepareSavedTopologySync(savedTopo) : null;
    if (hydrationQueue) markTopoBooted();
    try {
      try {
        state.ptyBackend = pty.info().backend;
      } catch {}
      const srvTask = pty.ensureServer();
      serverReadyPromise = srvTask.then(() => {}, () => {});
      try {
        const srv: PtyServerInfo = await srvTask;
        state.serverPort = srv.port;
        state.nexHome = srv.nexHome;
        state.cliBin = srv.cliBin;
      } catch {}

      stops.push(
        pty.on('meta', ({ paneId }) => {
          if (helperPanes.has(paneId)) return;
          void refreshPanes();
        }),
        pty.on('alert', ({ paneId, message }) => {
          if (helperPanes.has(paneId)) return;
          void refreshPanes().then(() => {
            const snap = state.panes[paneId];
            const owner = findPaneOwner(paneId);
            const isMuted = Boolean(owner?.win.muted);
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
              read: paneId === activePaneId.value || isMuted,
            };
            state.activities.unshift(item);
            if (state.activities.length > 40) state.activities.length = 40;
            syncDockBadge();
            if (isMuted) return;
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
        pty.on('command_done', ({ paneId, durationMs, title }) => {
          if (helperPanes.has(paneId)) return;
          const thresholdMs = state.prefs.commandNotifySec * 1000;
          if (thresholdMs <= 0 || durationMs < thresholdMs || paneId === activePaneId.value) return;
          void refreshPanes().then(() => {
            const snap = state.panes[paneId];
            if (snap?.agentName) return;
            const owner = findPaneOwner(paneId);
            const isMuted = Boolean(owner?.win.muted);
            const secText = `${(durationMs / 1000).toFixed(1)}s`;
            const label = title || snap?.title || basename(snap?.cwd ?? '') || `#${paneId}`;
            const msg = `后台命令执行完毕（耗时 ${secText}）· ${label}`;
            const item: AgentActivityItem = {
              id: activitySeq++,
              paneId,
              sessionId: owner?.sess.id ?? 'main',
              sessionName: owner?.sess.name ?? '会话',
              windowName: owner?.win.name ?? '窗口',
              agentName: 'shell',
              state: 'done',
              kind: '',
              message: msg,
              timestamp: nowTimeLabel(),
              read: isMuted,
            };
            state.activities.unshift(item);
            if (state.activities.length > 40) state.activities.length = 40;
            syncDockBadge();
            if (!isMuted) {
              triggerCue('ready');
              toast.success(`${item.sessionName} / ${item.windowName}`, msg);
              void notify({ title: 'Kex · 长命令完成', body: msg });
            }
          });
        }),
        pty.on('clipboard', ({ paneId, text }) => {
          if (!state.prefs.osc52Clipboard || paneId !== activePaneId.value || !text) return;
          void clipboard.writeText(text);
        }),
        pty.on('bell', ({ paneId }) => {
          if (helperPanes.has(paneId)) return;
          if (findPaneOwner(paneId)?.win.muted) return;
          if (state.prefs.bellSound) triggerCue('tap');
        }),
        pty.on('exit', ({ paneId }) => {
          if (autoCloseHelpers.delete(paneId)) {
            helperPanes.delete(paneId);
            void pty.close(paneId).catch(() => {});
            return;
          }
          if (helperPanes.has(paneId)) return;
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
          saveTopologyNow();
          void refreshPanes().then(saveTopologyNow);
        }),
        pty.on('cli_action', payload => {
          handleCliAction(payload);
        }),
        pty.on('cli_close', ({ paneId }) => {
          detachPaneFromTree(paneId);
          if (state.sessions.length === 0) void createSession();
        }),
      );

      if (hydrationQueue) {
        for (const item of hydrationQueue) {
          if (!pendingSeeds.has(item.seedId)) continue;
          let realId = 0;
          try {
            realId = await hydrateSeedLeaf(item.leaf, item.sid, item.wid);
          } catch {
            realId = 0;
          }
          if (!pendingSeeds.delete(item.seedId)) {
            if (realId > 0) {
              forgetResume(realId);
              void pty.close(realId).catch(() => {});
            } else if (realId < 0) {
              delete state.previews[realId];
            }
            continue;
          }
          if (!realId) {
            detachPaneFromTree(item.seedId);
            continue;
          }
          item.win.root = replaceLeafId(item.win.root, item.seedId, realId);
          if (item.win.floatingPanes?.length) {
            item.win.floatingPanes = item.win.floatingPanes.map(fp =>
              fp.paneId === item.seedId ? { ...fp, paneId: realId } : fp,
            );
          }
          if (item.win.activePaneId === item.seedId) item.win.activePaneId = realId;
          if (item.win.zoomedPaneId === item.seedId) item.win.zoomedPaneId = realId;
        }
        if (state.sessions.length === 0) {
          await createSession({ name: 'workspace' });
        }
        saveTopologyNow();
        await refreshPanes();
        saveTopologyNow();
      } else {
        await createSession({ name: 'workspace' });
        state.ready = true;
        saveTopologyNow();
        markTopoBooted();
      }
    } catch (e) {
      state.bootError = (e as Error).message;
      markTopoBooted();
    } finally {
      topoBootPromise = null;
    }
  }

  function dispose(): void {
    for (const t of leaving.values()) clearTimeout(t);
    leaving.clear();
    for (const pid of helperPanes) void pty.close(pid).catch(() => {});
    helperPanes.clear();
    autoCloseHelpers.clear();
    saveTopologyNow();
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
    jumpToUrgentPane,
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
    effectiveCursorGlideMs,
    totalUnreadAlerts,
    unreadActivityCount,
    shortcutFor,
    setCustomShortcut,
    resetCustomShortcuts,
    setPaneStyle,
    setDiffViewMode,
    setCursorShape,
    setCursorBlink,
    setCursorGlide,
    setSmoothScroll,
    toggleWindowMute,
    openLocalPort,
    rescanAllPorts,
    installAgentSkills,
    boot,
    dispose,
    refreshPanes,
    savePrefs,
    saveTopologyNow,
    syncDockBadge,
    triggerCue,
    setMotion,
    setInteraction,
    setTitlebar,
    selectAppIcon,
    toggleFullscreen,
    selectTheme,
    restoreCommittedTheme,
    importThemeText,
    updateAnsiColor,
    setFontFamily,
    setFontSize,
    setLineHeight,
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
    openRenameSession,
    openRenameWindow,
    submitRename,
    openPreviewPane,
    openWorkspaceReadmePreview,
    openDiffPreviewPane,
    reloadPreviewPane,
    setPreviewDiffScope,
    updatePreviewTarget,
    sendSnippetToAdjacentTerminal,
    openInConfiguredEditor,
    createSession,
    createWindow,
    reopenClosedWindow,
    splitActivePane,
    busyReasonOf,
    closePane,
    closeWindow,
    closeSession,
    requestClosePane,
    requestCloseWindow,
    requestCloseSession,
    confirmPendingClose,
    toggleZoom,
    isPaneFloating,
    toggleFloatPane,
    updateFloatingPane,
    toggleMinimizeFloatPane,
    promotePaneToTab,
    addRemoteHostSession,
    navigateAdjacent,
    nudgeActiveSplit,
    equalizeActiveSplits,
    onSplitResize,
    dockWindowIntoMain,
    dockPaneInWindow,
    jumpToPrompt,
    handleTerminalPaste,
    confirmPasteReview,
    openTerminalLink,
    dropFilesToPane,
    dropPathsToWindowBar,
    runFind,
    copyPaneCapture,
    revealPaneCwd,
  };
}

export type NexStore = ReturnType<typeof createNexStore>;
