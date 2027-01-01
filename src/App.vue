<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import {
  APP_ICON_VARIANTS, basename, clipboard, onAppMenu, onLaunch,
  quitApp, setAppMenu, showWindow, type AgentState,
} from '@kuaw/native';
import {
  Popover, ScrollView, Split, Text, Tooltip,
  useAnimate, useTray, useViewport, useWindowPersist, View,
  type DragEvent, type NodeHandle,
} from '@kuaw/vue';
import {
  Alert, AlertDialog, Badge, CommandPalette, ContextMenu, Empty, resolveDockDropZone,
  SegmentedControl, Sortable, Spinner, Tag, ToastHost,
  UiButton, UiIcon, WindowTitlebar,
  type CommandItem, type DockZone, type UiMenuItem, type UiTone,
} from '@kuaw/ui';
import { AwayWindow } from './AwayWindow.tsx';
import DiagnosticsSheet from './DiagnosticsSheet.vue';
import FindBar from './FindBar.vue';
import KeyHud from './KeyHud.vue';
import { collectPaneIds } from './layout.ts';
import PasteConfirmDialog from './PasteConfirmDialog.vue';
import RenameDialog from './RenameDialog.vue';
import SettingsDialog from './SettingsDialog.vue';
import { Sidebar } from './Sidebar.tsx';
import { MainArea } from './SplitTree.tsx';
import { useKexKeys } from './keys.ts';
import { placesOf } from './open.ts';
import { agentPriorityRank, collectSessionPaneIds, createNexStore, stateDotClass, type AgentActivityItem, type NexWindow } from './store.ts';

const vp = useViewport();
const store = createNexStore();
const tabDropOver = shallowRef(false);
const tabDockZone = shallowRef<DockZone | null>(null);
const tabDockWidth = shallowRef(0);
const tabDockHeight = shallowRef(0);

let mainAreaHandle: NodeHandle | null = null;
let mainAreaRect: { x: number; y: number; width: number; height: number } | null = null;

function refreshMainAreaRect(): void {
  void mainAreaHandle?.measure().then(r => {
    if (r && r.width > 0 && r.height > 0) mainAreaRect = r;
  });
}

function resolveMainAreaRect(): { x: number; y: number; width: number; height: number } | null {
  if (mainAreaRect && mainAreaRect.width > 0 && mainAreaRect.height > 0) return mainAreaRect;
  if (vp.width <= 0 || vp.height <= 38) return null;
  const sideW = store.state.prefs.sidebarOpen && !vp.compact ? 241 : 0;
  const topH = 38 + (store.state.findOpen && store.state.findIn === '' ? 36 : 0);
  const width = vp.width - sideW;
  const height = vp.height - topH;
  return width > 40 && height > 40 ? { x: sideW, y: topH, width, height } : null;
}

function bindMainArea(el: unknown): void {
  if (el && typeof (el as NodeHandle).measure === 'function') {
    mainAreaHandle = el as NodeHandle;
    void nextTick(refreshMainAreaRect);
  } else {
    mainAreaHandle = null;
  }
}

watch(
  () => [vp.width, vp.height, store.state.prefs.sidebarOpen, store.state.findOpen, store.mainTab.value?.id],
  () => { void nextTick(refreshMainAreaRect); },
);

function onTabItemDrag(win: NexWindow, e: DragEvent): void {
  if (e.phase === 0) {
    refreshMainAreaRect();
    return;
  }
  if (e.phase === 3 || win.id === store.mainTab.value?.id) {
    if (tabDockZone.value !== null) tabDockZone.value = null;
    return;
  }
  refreshMainAreaRect();
  const rect = resolveMainAreaRect();
  if (!rect) return;
  const zone = resolveDockDropZone(rect, e.x, e.y);
  if (tabDockZone.value !== zone) {
    tabDockZone.value = zone;
    tabDockWidth.value = rect.width;
    tabDockHeight.value = rect.height;
  }
}

function onTabExternalDrop(win: NexWindow, e: DragEvent): boolean {
  const rect = resolveMainAreaRect();
  tabDockZone.value = null;
  if (!rect || win.id === store.mainTab.value?.id) return false;
  const zone = resolveDockDropZone(rect, e.x, e.y);
  if (!zone) return false;
  return store.dockWindowIntoMain(win.id, zone);
}

useWindowPersist({ appName: 'kex' });

useTray(() => ({
  title: 'Kex',
  tooltip: 'Kex 原生终端与智能体协作工作台',
  closeToTray: store.state.prefs.closeToTray,
  items: [
    { id: 'show', label: '显示 Kex 主窗口' },
    { id: 'new-win', label: '新建窗口标签' },
    { id: 'new-sess', label: '新建终端会话' },
    { id: 'diag', label: '监听端口与运行时诊断' },
    { separator: true },
    { id: 'quit', label: '退出 Kex' },
  ],
  onMenu: id => {
    if (id === 'show') void showWindow();
    else if (id === 'new-win') {
      void showWindow();
      void store.createWindow();
    } else if (id === 'new-sess') {
      void showWindow();
      void store.createSession();
    } else if (id === 'diag') {
      void showWindow();
      store.state.diagnosticsOpen = true;
    }
  },
}));

let stopAppMenu: (() => void) | undefined, stopLaunch: (() => void) | undefined;
let leaderTimer: ReturnType<typeof setTimeout> | undefined;

watch(
  () => store.state.keyMode,
  mode => {
    if (leaderTimer) {
      clearTimeout(leaderTimer);
      leaderTimer = undefined;
    }
    if (mode === 'leader') {
      leaderTimer = setTimeout(() => {
        if (store.state.keyMode === 'leader') store.state.keyMode = '';
      }, 4500);
    }
  },
);

onMounted(() => {
  const booted = store.boot();
  stopLaunch = onLaunch(l => { void booted.then(() => store.openPlaces(placesOf(l))); });
  void setAppMenu([
    {
      title: 'Kex',
      items: [
        { id: 'menu.settings', label: '偏好设置与主题工坊…', shortcut: store.shortcutFor('view.settings') },
        { id: 'menu.diagnostics', label: '运行时与本地监听端口诊断…', shortcut: 'Ctrl+B I' },
        { separator: true },
        { role: 'quit', label: '退出 Kex', shortcut: 'Mod+Q' },
      ],
    },
    {
      title: '会话与窗口',
      items: [
        { id: 'menu.newWindow', label: '新建窗口标签', shortcut: store.shortcutFor('window.new') },
        { id: 'menu.reopenWindow', label: '恢复最近关闭的窗口标签', shortcut: store.shortcutFor('window.reopen') },
        { id: 'menu.newSession', label: '新建独立会话', shortcut: store.shortcutFor('session.new') },
        { id: 'menu.renameWindow', label: '重命名当前窗口标签…' },
        { id: 'menu.renameSession', label: '重命名当前会话…' },
        { id: 'menu.muteWindow', label: '静音 / 取消静音当前窗口标签', shortcut: 'Ctrl+B Q' },
        { id: 'menu.switcher', label: '快速切换会话与窗口…', shortcut: store.shortcutFor('session.switcher') },
        { id: 'menu.moveTab', label: '标签搬到单独的窗口 / 放回主窗口' },
        { separator: true },
        { id: 'menu.closePane', label: '关闭当前窗格', shortcut: store.shortcutFor('pane.close') },
      ],
    },
    {
      title: '分屏与导航',
      items: [
        { id: 'menu.splitRight', label: '向右垂直分屏', shortcut: store.shortcutFor('pane.splitRight') },
        { id: 'menu.splitDown', label: '向下水平分屏', shortcut: store.shortcutFor('pane.splitDown') },
        { id: 'menu.previewDoc', label: '右侧分屏预览 README / 文档', shortcut: 'Ctrl+B M' },
        { id: 'menu.previewDiff', label: '右侧分屏预览 Git Diff', shortcut: 'Ctrl+B D' },
        { id: 'menu.zoomPane', label: '最大化 / 还原当前分屏', shortcut: store.shortcutFor('pane.zoom') },
        { id: 'menu.resizeMode', label: '进入键盘调整分屏比例模式' },
        { separator: true },
        { id: 'menu.jumpUrgent', label: '跳至待处理智能体窗格', shortcut: store.shortcutFor('pane.jumpUrgent') },
        { id: 'menu.prevPrompt', label: '跳至上一处命令提示符', shortcut: store.shortcutFor('pane.prevPrompt') },
        { id: 'menu.nextPrompt', label: '跳至下一处命令提示符', shortcut: store.shortcutFor('pane.nextPrompt') },
      ],
    },
    {
      title: '编辑',
      items: [
        { id: 'menu.copyScreen', label: '复制当前屏幕文本' },
        { id: 'menu.paste', label: '粘贴到当前终端（支持剪贴板截图）', shortcut: 'Mod+V' },
        { id: 'menu.find', label: '在终端历史中查找…', shortcut: store.shortcutFor('view.find') },
      ],
    },
    {
      title: '视图',
      items: [
        { id: 'menu.commandPalette', label: '全局命令面板…', shortcut: store.shortcutFor('view.commandPalette') },
        { id: 'menu.togglePaneStyle', label: '切换窗格形态 (Compact / Comfortable)' },
        { id: 'menu.toggleDiffMode', label: '切换 Diff 视图 (Unified 单栏 / Split 双栏)' },
        { id: 'menu.toggleSidebar', label: '显示 / 隐藏左侧会话栏', shortcut: store.shortcutFor('view.sidebar') },
        { id: 'menu.toggleFullscreen', label: '切换全屏模式', shortcut: store.shortcutFor('view.fullscreen') },
      ],
    },
  ]);

  stopAppMenu = onAppMenu(id => {
    if (id === 'menu.settings') store.state.settingsOpen = true;
    else if (id === 'menu.diagnostics') store.state.diagnosticsOpen = true;
    else if (id === 'menu.quit') quitApp();
    else if (id === 'menu.newWindow') void store.createWindow();
    else if (id === 'menu.reopenWindow') void store.reopenClosedWindow();
    else if (id === 'menu.newSession') void store.createSession();
    else if (id === 'menu.renameWindow') store.openRenameWindow();
    else if (id === 'menu.renameSession') store.openRenameSession();
    else if (id === 'menu.muteWindow') store.toggleWindowMute();
    else if (id === 'menu.switcher') store.state.switcherOpen = true;
    else if (id === 'menu.closePane') void store.requestClosePane(store.activePaneId.value, 'ui');
    else if (id === 'menu.splitRight') void store.splitActivePane('right');
    else if (id === 'menu.splitDown') void store.splitActivePane('below');
    else if (id === 'menu.previewDoc') void store.openWorkspaceReadmePreview();
    else if (id === 'menu.previewDiff') void store.openDiffPreviewPane();
    else if (id === 'menu.zoomPane') store.toggleZoom();
    else if (id === 'menu.resizeMode') store.state.keyMode = 'resize';
    else if (id === 'menu.jumpUrgent') store.jumpToUrgentPane();
    else if (id === 'menu.prevPrompt') store.jumpToPrompt(-1);
    else if (id === 'menu.nextPrompt') store.jumpToPrompt(1);
    else if (id === 'menu.copyScreen') void store.copyPaneCapture(store.activePaneId.value);
    else if (id === 'menu.paste') {
      void clipboard.readText().then(txt => {
        if (store.activePaneId.value) void store.handleTerminalPaste(store.activePaneId.value, txt);
      });
    } else if (id === 'menu.find') store.openFind(store.state.frontId);
    else if (id === 'menu.moveTab') store.toggleAway();
    else if (id === 'menu.commandPalette') store.state.commandOpen = true;
    else if (id === 'menu.togglePaneStyle') {
      store.setPaneStyle(store.state.prefs.paneStyle === 'compact' ? 'comfortable' : 'compact');
    } else if (id === 'menu.toggleDiffMode') {
      store.setDiffViewMode(store.state.prefs.diffViewMode === 'split' ? 'unified' : 'split');
    } else if (id === 'menu.toggleSidebar') {
      store.state.prefs.sidebarOpen = !store.state.prefs.sidebarOpen;
      store.savePrefs();
    } else if (id === 'menu.toggleFullscreen') void store.toggleFullscreen();
  });
});

onBeforeUnmount(() => {
  if (leaderTimer) clearTimeout(leaderTimer);
  stopAppMenu?.();
  stopLaunch?.();
  store.dispose();
});

const { onKeydown } = useKexKeys(store, '');

const agentCommand = (bin: string) =>
  `if command -v ${bin} >/dev/null 2>&1; then ${bin}; else printf '没有找到 ${bin} 命令，装好后再试。\\n'; fi; exec "\${SHELL:-/bin/sh}" -i`;

const activeListeningPorts = computed<number[]>(() => {
  const s = new Set<number>();
  for (const snap of Object.values(store.state.panes)) {
    for (const p of snap.ports ?? []) s.add(p);
  }
  return [...s].sort((a, b) => a - b);
});

// ---------- 命令面板与会话/窗口快速切换器条目 ----------
const commandItems = computed<CommandItem[]>(() => {
  const curWin = store.activeWindow.value;
  const base: CommandItem[] = [
    {
      id: 'cmd.newWindow',
      group: '会话与分屏',
      label: 'New Window Tab: 在当前会话新建窗口标签',
      icon: 'plus',
      shortcut: store.shortcutFor('window.new'),
      keywords: ['new', 'tab', 'window', 'terminal'],
      onSelect: () => { void store.createWindow(); },
    },
    {
      id: 'cmd.reopenWindow',
      group: '会话与分屏',
      label: 'Reopen Closed Tab: 恢复最近关闭的窗口标签',
      icon: 'refresh',
      shortcut: store.shortcutFor('window.reopen'),
      badge: store.state.closedWindowsCount > 0 ? `${store.state.closedWindowsCount}` : undefined,
      keywords: ['undo', 'reopen', 'closed', 'tab', 'restore'],
      onSelect: () => { void store.reopenClosedWindow(); },
    },
    {
      id: 'cmd.newSession',
      group: '会话与分屏',
      label: 'New Session: 新建独立终端会话',
      icon: 'folder',
      shortcut: store.shortcutFor('session.new'),
      keywords: ['new', 'session', 'workspace'],
      onSelect: () => { void store.createSession(); },
    },
    {
      id: 'cmd.renameWindow',
      group: '会话与分屏',
      label: 'Rename Active Tab: 重命名当前窗口标签',
      icon: 'fileCode',
      shortcut: 'Ctrl+B ,',
      keywords: ['rename', 'tab', 'window', 'title'],
      onSelect: () => store.openRenameWindow(),
    },
    {
      id: 'cmd.muteWindow',
      group: '会话与分屏',
      label: curWin?.muted ? 'Unmute Active Tab: 取消当前窗口标签通知静音' : 'Mute Active Tab: 静音当前窗口标签后台提醒与响铃',
      icon: curWin?.muted ? 'bell' : 'bellOff',
      shortcut: 'Ctrl+B Q',
      badge: curWin?.muted ? '已静音' : undefined,
      keywords: ['mute', 'unmute', 'quiet', 'bell', 'notification', 'tab'],
      onSelect: () => store.toggleWindowMute(),
    },
    {
      id: 'cmd.renameSession',
      group: '会话与分屏',
      label: 'Rename Active Session: 重命名当前会话',
      icon: 'folderOpen',
      shortcut: 'Ctrl+B $',
      keywords: ['rename', 'session', 'workspace'],
      onSelect: () => store.openRenameSession(),
    },
    {
      id: 'cmd.splitRight',
      group: '会话与分屏',
      label: 'Split Pane Right: 向右垂直分屏',
      icon: 'splitHorizontal',
      shortcut: store.shortcutFor('pane.splitRight'),
      keywords: ['split', 'right', 'vertical', 'pane'],
      onSelect: () => { void store.splitActivePane('right'); },
    },
    {
      id: 'cmd.splitDown',
      group: '会话与分屏',
      label: 'Split Pane Down: 向下水平分屏',
      icon: 'splitVertical',
      shortcut: store.shortcutFor('pane.splitDown'),
      keywords: ['split', 'down', 'horizontal', 'pane'],
      onSelect: () => { void store.splitActivePane('below'); },
    },
    {
      id: 'cmd.previewDoc',
      group: '会话与分屏',
      label: 'Preview Markdown / File in Split: 右侧分屏原生预览文档或源码',
      icon: 'fileCode',
      shortcut: 'Ctrl+B M',
      keywords: ['preview', 'markdown', 'readme', 'doc', 'code', 'image'],
      onSelect: () => { void store.openWorkspaceReadmePreview(); },
    },
    {
      id: 'cmd.previewDiff',
      group: '会话与分屏',
      label: 'Preview Git Diff in Split: 右侧分屏原生预览仓库变更对比',
      icon: 'gitBranch',
      shortcut: 'Ctrl+B D',
      keywords: ['preview', 'git', 'diff', 'patch', 'review', 'head'],
      onSelect: () => { void store.openDiffPreviewPane(); },
    },
    {
      id: 'cmd.toggleDiffMode',
      group: '会话与分屏',
      label: `Toggle Diff Layout: 切换 Git Diff 对比布局 (当前 ${store.state.prefs.diffViewMode === 'split' ? 'Split 双栏' : 'Unified 单栏'})`,
      icon: 'columns',
      keywords: ['diff', 'split', 'unified', 'side', 'layout'],
      onSelect: () => {
        store.setDiffViewMode(store.state.prefs.diffViewMode === 'split' ? 'unified' : 'split');
      },
    },
    {
      id: 'cmd.resizeMode',
      group: '会话与分屏',
      label: 'Resize Pane Mode: 键盘连续调整分屏比例',
      icon: 'sliders',
      shortcut: 'Ctrl+B R',
      keywords: ['resize', 'ratio', 'split', 'mode'],
      onSelect: () => { store.state.keyMode = 'resize'; },
    },
    {
      id: 'cmd.zoomPane',
      group: '会话与分屏',
      label: 'Toggle Pane Zoom: 最大化 / 还原当前分屏',
      icon: 'maximize',
      shortcut: store.shortcutFor('pane.zoom'),
      keywords: ['zoom', 'maximize', 'fullscreen'],
      onSelect: () => store.toggleZoom(),
    },
    {
      id: 'cmd.closePane',
      group: '会话与分屏',
      label: 'Close Active Pane: 关闭当前分屏窗格',
      icon: 'trash',
      shortcut: store.shortcutFor('pane.close'),
      keywords: ['close', 'kill', 'pane'],
      onSelect: () => { void store.requestClosePane(store.activePaneId.value, 'ui'); },
    },
    {
      id: 'cmd.moveTab',
      group: '会话与分屏',
      label: 'Move Tab to New Window: 标签搬到单独的窗口',
      icon: 'maximize',
      shortcut: 'Ctrl+B W',
      keywords: ['detach', 'window', 'tab', 'move'],
      onSelect: () => store.moveAway(),
    },
    {
      id: 'cmd.jumpUrgent',
      group: '编程智能体',
      label: 'Jump to Waiting Agent: 跳至待处理智能体窗格',
      icon: 'bell',
      shortcut: store.shortcutFor('pane.jumpUrgent'),
      keywords: ['urgent', 'blocked', 'unread', 'agent', 'attention'],
      onSelect: () => { store.jumpToUrgentPane(); },
    },
    {
      id: 'cmd.installSkill',
      group: '编程智能体',
      label: 'Install Kex Agent Skill: 一键写入 ~/.claude/skills/kex 与 ~/.agents/skills/kex',
      icon: 'download',
      keywords: ['skill', 'install', 'claude', 'codex', 'agents', 'kex'],
      onSelect: () => { store.installAgentSkills(); },
    },
    {
      id: 'cmd.agentClaude',
      group: '编程智能体',
      label: 'Launch Claude Code in Split: 右侧启动 Claude 协作分屏',
      icon: 'bot',
      keywords: ['claude', 'agent', 'ai', 'split'],
      onSelect: () => {
        void store.splitActivePane('right', {
          title: 'Claude Code',
          cmd: agentCommand('claude'),
        });
      },
    },
    {
      id: 'cmd.agentCodex',
      group: '编程智能体',
      label: 'Launch Codex in Split: 右侧启动 Codex 协作分屏',
      icon: 'spark',
      keywords: ['codex', 'agent', 'ai', 'split'],
      onSelect: () => {
        void store.splitActivePane('right', {
          title: 'Codex',
          cmd: agentCommand('codex'),
        });
      },
    },
    {
      id: 'cmd.agentGemini',
      group: '编程智能体',
      label: 'Launch Gemini CLI in Split: 右侧启动 Gemini 协作分屏',
      icon: 'spark',
      keywords: ['gemini', 'agent', 'ai', 'split'],
      onSelect: () => {
        void store.splitActivePane('right', {
          title: 'Gemini CLI',
          cmd: agentCommand('gemini'),
        });
      },
    },
    {
      id: 'cmd.diagnostics',
      group: '工作台',
      label: 'Runtime & Listening Ports Diagnostics: 查看运行时与本地监听端口抽屉',
      icon: 'activity',
      shortcut: 'Ctrl+B I',
      badge: activeListeningPorts.value.length > 0 ? `${activeListeningPorts.value.length} 端口` : undefined,
      keywords: ['port', 'listen', 'diagnostics', 'runtime', 'server', 'dev'],
      onSelect: () => { store.state.diagnosticsOpen = true; },
    },
    {
      id: 'cmd.paneStyle',
      group: '工作台',
      label: `Toggle Pane Style: 切换窗格头部形态 (当前 ${store.state.prefs.paneStyle === 'comfortable' ? 'Comfortable' : 'Compact'})`,
      icon: 'columns',
      keywords: ['pane', 'style', 'compact', 'comfortable', 'header', 'toolbar'],
      onSelect: () => {
        store.setPaneStyle(store.state.prefs.paneStyle === 'compact' ? 'comfortable' : 'compact');
      },
    },
    {
      id: 'cmd.cursorGlide',
      group: '工作台',
      label: `Toggle Cursor Spring Glide: ${store.state.prefs.cursorGlide ? '关闭' : '开启'}终端光标 120Hz 临界阻尼弹簧滑行`,
      icon: 'spark',
      badge: store.effectiveCursorGlideMs.value > 0 ? `${store.effectiveCursorGlideMs.value}ms` : 'Off',
      keywords: ['cursor', 'glide', 'spring', 'smooth', 'animation'],
      onSelect: () => {
        store.setCursorGlide(!store.state.prefs.cursorGlide);
      },
    },
    {
      id: 'cmd.find',
      group: '工作台',
      label: 'Find in Terminal: 搜索终端历史回滚',
      icon: 'search',
      shortcut: store.shortcutFor('view.find'),
      keywords: ['find', 'search', 'scrollback'],
      onSelect: () => store.openFind(store.state.frontId),
    },
    {
      id: 'cmd.toggleSidebar',
      group: '工作台',
      label: 'Toggle Sidebar: 切换左侧会话栏',
      icon: 'panelLeft',
      shortcut: store.shortcutFor('view.sidebar'),
      keywords: ['sidebar', 'panel'],
      onSelect: () => {
        store.state.prefs.sidebarOpen = !store.state.prefs.sidebarOpen;
        store.savePrefs();
      },
    },
    {
      id: 'cmd.toggleFullscreen',
      group: '工作台',
      label: 'Toggle Fullscreen: 切换窗口全屏模式',
      icon: 'maximize',
      shortcut: store.shortcutFor('view.fullscreen'),
      keywords: ['fullscreen', 'window'],
      onSelect: () => { void store.toggleFullscreen(); },
    },
    {
      id: 'cmd.copyScreen',
      group: '工作台',
      label: 'Copy Pane Output: 复制当前终端屏幕文本',
      icon: 'copy',
      keywords: ['copy', 'capture'],
      onSelect: () => { void store.copyPaneCapture(store.activePaneId.value); },
    },
    {
      id: 'cmd.revealCwd',
      group: '工作台',
      label: 'Reveal Working Directory: 在文件管理器打开当前目录',
      icon: 'folderOpen',
      keywords: ['finder', 'explorer', 'folder', 'cwd'],
      onSelect: () => { void store.revealPaneCwd(store.activePaneId.value); },
    },
    {
      id: 'cmd.settings',
      group: '工作台',
      label: 'Preferences & Theme Studio: 打开偏好设置与主题工坊',
      icon: 'settings',
      shortcut: store.shortcutFor('view.settings'),
      keywords: ['settings', 'preferences', 'theme', 'import', 'sound', 'icon', 'font', 'shortcut'],
      onSelect: () => { store.state.settingsOpen = true; },
    },
  ];

  for (const port of activeListeningPorts.value) {
    base.push({
      id: `port:${port}`,
      group: '活跃本地开发监听端口',
      label: `Open Local Port :${port} in Browser`,
      icon: 'externalLink',
      badge: `127.0.0.1:${port}`,
      keywords: ['port', 'localhost', String(port)],
      onSelect: () => store.openLocalPort(port),
    });
  }

  for (const th of store.allThemes.value) {
    base.push({
      id: `theme:${th.id}`,
      group: '切换主题（上下键实时预览）',
      label: `Theme: ${th.name}`,
      subtitle: th.dark ? 'Dark' : 'Light',
      icon: th.dark ? 'moon' : 'sun',
      badge: th.id === store.state.prefs.themeId ? '当前' : undefined,
      keywords: ['theme', th.name, th.id],
      onSelect: () => store.selectTheme(th.id, true),
    });
  }

  for (const ic of APP_ICON_VARIANTS) {
    base.push({
      id: `icon:${ic.id}`,
      group: '切换动态应用图标 (15 配色)',
      label: `App Icon: ${ic.label}`,
      icon: 'palette',
      badge: ic.id === store.state.prefs.appIconId ? '当前' : undefined,
      keywords: ['icon', ic.id, ic.label],
      onSelect: () => { void store.selectAppIcon(ic.id); },
    });
  }
  return base;
});

function handleCommandPreview(item: CommandItem | null) {
  if (!item) {
    store.restoreCommittedTheme();
    return;
  }
  if (item.id.startsWith('theme:')) {
    store.selectTheme(item.id.slice(6), false);
  } else {
    store.restoreCommittedTheme();
  }
}

const switcherItems = computed<CommandItem[]>(() => {
  const out: CommandItem[] = [];
  store.state.sessions.forEach((sess, sIdx) => {
    const sIds = collectSessionPaneIds(sess);
    const activeWin = sess.windows.find(w => w.id === sess.activeWindowId) ?? sess.windows[0];
    const snap = activeWin && activeWin.activePaneId > 0 ? store.state.panes[activeWin.activePaneId] : undefined;
    const prev = activeWin && activeWin.activePaneId < 0 ? store.state.previews[activeWin.activePaneId] : undefined;
    out.push({
      id: `sess:${sess.id}`,
      group: '活跃终端会话 (Session)',
      label: `${sIdx + 1}. ${sess.name}`,
      subtitle: prev ? `预览 · ${prev.title}` : snap?.cwd ? `${basename(snap.cwd)}${snap.gitBranch ? ` · ${snap.gitBranch}` : ''}` : undefined,
      icon: 'folder',
      badge: `${sess.windows.length} 页 · ${sIds.length} 窗`,
      keywords: [sess.name, snap?.cwd ?? '', snap?.gitBranch ?? '', snap?.agentName ?? '', prev?.title ?? ''],
      onSelect: () => store.focusSession(sess.id),
    });
    sess.windows.forEach((win, wIdx) => {
      const wIds = collectPaneIds(win.root);
      const wSnap = win.activePaneId > 0 ? store.state.panes[win.activePaneId] : undefined;
      const wPrev = win.activePaneId < 0 ? store.state.previews[win.activePaneId] : undefined;
      out.push({
        id: `win:${win.id}`,
        group: `窗口标签 (${sess.name})`,
        label: `${sess.name} / ${wIdx + 1}. ${win.name}`,
        subtitle: wPrev ? `预览 · ${wPrev.title}` : wSnap?.cwd ? `${basename(wSnap.cwd)}${wSnap.gitBranch ? ` · ${wSnap.gitBranch}` : ''}` : undefined,
        icon: wPrev ? (wPrev.mode === 'diff' ? 'gitBranch' : 'fileCode') : 'terminal',
        badge: win.away ? '单独窗口' : `${wIds.length} 窗`,
        keywords: [sess.name, win.name, wSnap?.cwd ?? '', wSnap?.gitBranch ?? '', wPrev?.title ?? ''],
        onSelect: () => store.revealPane(win.activePaneId),
      });
    });
  });
  return out;
});

const activityGroupOptions = [
  { label: '按优先级', value: 'priority' },
  { label: '按会话', value: 'session' },
];

function activityTone(act: AgentActivityItem): UiTone {
  if (act.state === 'error') return 'danger';
  if (act.state === 'blocked' || act.state === 'attention') return 'warning';
  if (act.state === 'done') return 'success';
  return 'accent';
}

const sortedActivities = computed<AgentActivityItem[]>(() => {
  const list = [...store.state.activities];
  if (store.state.prefs.activityGroupBy === 'priority') {
    list.sort((a, b) => {
      if (a.read !== b.read) return a.read ? 1 : -1;
      const diff = agentPriorityRank(b.state) - agentPriorityRank(a.state);
      return diff !== 0 ? diff : b.id - a.id;
    });
  } else {
    list.sort((a, b) => {
      const sc = a.sessionName.localeCompare(b.sessionName);
      return sc !== 0 ? sc : b.id - a.id;
    });
  }
  return list;
});

const totalBadges = computed(() => Math.max(store.totalUnreadAlerts.value, store.unreadActivityCount.value));
const activeWindows = computed(() => store.activeSession.value?.windows.filter(w => !w.away) ?? []);
const tabRefs = new Map<string, NodeHandle>();
const tabXs = new Map<string, number>();
const animTab = useAnimate();

function bindTabRef(id: string, el: unknown) {
  if (el && typeof (el as NodeHandle).measure === 'function') {
    const node = el as NodeHandle;
    tabRefs.set(id, node);
    void node.measure().then(r => { if (r) tabXs.set(id, r.x); });
  } else {
    tabRefs.delete(id);
  }
}

watch(
  () => store.mainTab.value?.id ?? '',
  (nowId, oldId) => {
    if (!nowId || !oldId || nowId === oldId || store.state.prefs.motionProfile === 'off' || activeWindows.value.length < 2) return;
    const fromX = tabXs.get(oldId) ?? null;
    void nextTick(async () => {
      for (const [id, n] of tabRefs) {
        void n.measure().then(r => { if (r) tabXs.set(id, r.x); });
      }
      const target = tabRefs.get(nowId);
      const rect = await target?.measure();
      if (rect) tabXs.set(nowId, rect.x);
      if (target && rect && fromX !== null && Math.abs(fromX - rect.x) > 2) {
        const delta = Math.max(-180, Math.min(180, fromX - rect.x));
        void animTab(target, { from: { x: delta }, to: { x: 0 }, duration: 185, easing: 'spring' });
      }
    });
  },
  { flush: 'post' },
);

const tabMenu = (win: NexWindow): UiMenuItem[] => [
  { id: 'rename', label: '重命名标签…', icon: 'fileCode', shortcut: 'Ctrl+B ,', onSelect: () => store.openRenameWindow(win.id) },
  { id: 'mute', label: win.muted ? '取消静音通知' : '静音此标签通知', icon: win.muted ? 'bell' : 'bellOff', shortcut: 'Ctrl+B Q', onSelect: () => store.toggleWindowMute(win.id) },
  ...(win.id !== store.mainTab.value?.id
    ? [
        { id: 'dock-right', label: '并入当前主视图右侧分屏', icon: 'splitHorizontal' as const, onSelect: () => { store.dockWindowIntoMain(win.id, 'right'); } },
        { id: 'dock-bottom', label: '并入当前主视图下方分屏', icon: 'splitVertical' as const, onSelect: () => { store.dockWindowIntoMain(win.id, 'bottom'); } },
      ]
    : []),
  { id: 'away', label: '搬到单独的窗口', icon: 'maximize', shortcut: 'Ctrl+B W', onSelect: () => store.moveAway(win.id) },
  { separator: true },
  { id: 'close', label: '关闭标签', icon: 'trash', danger: true, onSelect: () => { void store.requestCloseWindow(win.id, 'ui'); } },
];

function tabState(win: NexWindow): AgentState {
  if (win.id === store.mainTab.value?.id) return 'idle';
  let top: AgentState = 'idle';
  for (const id of collectPaneIds(win.root)) {
    const st = store.state.panes[id]?.agentState ?? 'idle';
    if (agentPriorityRank(st) > agentPriorityRank(top)) top = st;
  }
  return top;
}

function tabFirstPort(win: NexWindow): number {
  for (const id of collectPaneIds(win.root)) {
    const p = store.state.panes[id]?.ports?.[0];
    if (p) return p;
  }
  return 0;
}
</script>

<template>
  <View class="col grow bg-surface" @keydown="onKeydown">
    <!-- 沉浸式跨平台原生标题栏（macOS hiddenInset 红绿灯自动避让 + 拖拽空白移动窗口 + 双击缩放 + 无边框三键） -->
    <WindowTitlebar
      :titlebar-style="store.state.prefs.titlebarStyle"
      :fullscreen="store.state.isFullscreen"
      :height="38"
      class="bg-surface border-0"
    >
      <template #left>
        <Tooltip :content="`切换会话侧边栏 (${store.shortcutFor('view.sidebar')})`">
          <View
            role="button"
            aria-label="切换左侧会话栏"
            class="row items-center justify-center w-28 h-28 rounded-6"
            hover-class="bg-control"
            active-class="bg-select"
            @click="() => { store.state.prefs.sidebarOpen = !store.state.prefs.sidebarOpen; store.savePrefs(); }"
          >
            <UiIcon name="panelLeft" :size="14" class="text-muted" />
          </View>
        </Tooltip>

        <!-- 当前会话下的窗口标签栏（Session -> Window Tabs；支持水平拖拽排序、向下拖入主工作区五向分屏停靠，以及外部目录拖入开页） -->
        <View
          :class="`row items-center gap-4 rounded-6 px-2 ${tabDropOver ? 'bg-select border-1 border-accent' : ''}`"
          @file-drag-over="tabDropOver = true"
          @file-drag-leave="tabDropOver = false"
          @file-drop="ev => { tabDropOver = false; void store.dropPathsToWindowBar(ev.paths); }"
        >
          <View class="row items-center gap-4">
            <Sortable
              direction="row"
              class="items-center gap-4"
              :items="activeWindows"
              :item-key="w => w.id"
              :disabled="activeWindows.length < 2"
              :on-item-drag="onTabItemDrag"
              :on-external-drop="onTabExternalDrop"
              @move="(from, to) => store.moveWindow(store.activeSession.value?.id ?? '', from, to)"
            >
              <template #default="{ item: win }">
                <ContextMenu :items="tabMenu(win)">
                  <View
                    :ref="el => bindTabRef(win.id, el)"
                    role="button"
                    :aria-label="`标签 ${win.name}`"
                    :class="`row items-center gap-6 px-10 h-26 rounded-6 ${activeWindows.length > 1 && win.id === store.mainTab.value?.id ? 'bg-control' : ''}`"
                    hover-class="bg-control"
                    active-class="bg-select"
                    @click="store.focusWindow(win.id)"
                  >
                    <Spinner v-if="tabState(win) === 'working'" :size="11" />
                    <View v-else-if="stateDotClass(tabState(win))" :class="`w-7 h-7 rounded-4 ${stateDotClass(tabState(win))}`" />
                    <UiIcon v-if="win.muted" name="bellOff" :size="11" class="text-muted" />
                    <Text :class="`text-12 ${win.id === store.mainTab.value?.id ? 'text-text' : 'text-muted'} ellipsis max-w-160`">
                      {{ win.name }}
                    </Text>
                    <Tag
                      v-if="tabFirstPort(win) > 0"
                      tone="success"
                      size="sm"
                      mono
                      :label="`:${tabFirstPort(win)}`"
                    />
                    <View
                      v-if="activeWindows.length > 1 && win.id === store.mainTab.value?.id"
                      role="button"
                      :aria-label="`关闭标签 ${win.name}`"
                      class="row items-center justify-center w-16 h-16 rounded-3"
                      hover-class="bg-panel"
                      active-class="bg-dangerBg"
                      @click="(e) => { e.stopPropagation(); void store.requestCloseWindow(win.id, 'ui'); }"
                    >
                      <UiIcon name="close" :size="10" class="text-muted" />
                    </View>
                  </View>
                </ContextMenu>
              </template>
            </Sortable>

            <Tooltip :content="`在此会话新建窗口标签 (${store.shortcutFor('window.new')}，支持拖入文件夹)`">
              <View
                role="button"
                aria-label="新建窗口标签"
                class="row items-center justify-center w-26 h-26 rounded-6"
                hover-class="bg-control"
                active-class="bg-select"
                @click="() => { void store.createWindow(); }"
              >
                <UiIcon name="plus" :size="13" class="text-muted" />
              </View>
            </Tooltip>
          </View>
        </View>
      </template>

      <template #right>
        <Tooltip v-if="activeListeningPorts.length > 0" content="查看所有活跃监听端口与运行时诊断 (Ctrl+B I)">
          <View
            role="button"
            aria-label="活跃监听端口"
            class="row items-center gap-4 px-7 h-26 rounded-6 bg-control"
            hover-class="bg-select"
            active-class="bg-panel"
            @click="store.state.diagnosticsOpen = true"
          >
            <UiIcon name="activity" :size="12" class="text-success" />
            <Text class="text-11 mono text-success">{{ `:${activeListeningPorts[0]}${activeListeningPorts.length > 1 ? ` +${activeListeningPorts.length - 1}` : ''}` }}</Text>
          </View>
        </Tooltip>

        <Tooltip v-if="totalBadges > 0" :content="`跳至待处理智能体窗格 (${store.shortcutFor('pane.jumpUrgent')})`">
          <View
            role="button"
            aria-label="跳至待处理智能体窗格"
            class="row items-center gap-4 px-8 h-26 rounded-6 bg-select border-1 border-accent"
            hover-class="bg-control"
            active-class="bg-panel"
            @click="() => store.jumpToUrgentPane()"
          >
            <UiIcon name="bot" :size="12" class="text-warning" />
            <Text class="text-11 text-warning">待处理</Text>
          </View>
        </Tooltip>

        <!-- 智能体实时活动与通知中心（支持按阻塞优先级或按会话分组） -->
        <Popover placement="bottom-end" :width="348" popup-class="col p-10 gap-8 rounded-8 border-1 border-line bg-panel">
          <template #trigger="{ toggle }">
            <View
              role="button"
              aria-label="智能体活动通知中心"
              class="row items-center gap-4 px-8 h-28 rounded-6"
              hover-class="bg-control"
              active-class="bg-select"
              @click="toggle"
            >
              <UiIcon name="bell" :size="13" :class="totalBadges > 0 ? 'text-warning' : 'text-muted'" />
              <Text v-if="totalBadges > 0" class="text-11 mono bold text-warning">{{ totalBadges }}</Text>
            </View>
          </template>
          <template #default="{ close }">
            <View class="row items-center justify-between gap-6">
              <Text class="text-13 bold text-text">智能体与命令活动流</Text>
              <View class="row items-center gap-6">
                <SegmentedControl
                  :model-value="store.state.prefs.activityGroupBy"
                  :options="activityGroupOptions"
                  size="xs"
                  @update:model-value="v => { store.state.prefs.activityGroupBy = v as 'priority' | 'session'; store.savePrefs(); }"
                />
                <UiButton
                  v-if="store.state.activities.length > 0"
                  variant="ghost"
                  size="xs"
                  label="全读"
                  @click="() => { for (const a of store.state.activities) a.read = true; store.syncDockBadge(); }"
                />
              </View>
            </View>
            <Empty
              v-if="sortedActivities.length === 0"
              icon="bot"
              title="暂无待处理通知"
              description="后台分屏中的 Claude Code / Codex / Gemini CLI 阻塞或长耗时命令完成时将在此汇总"
            />
            <ScrollView v-else class="col gap-6 pr-10" :style="{ height: Math.min(260, sortedActivities.length * 64) }">
              <View
                v-for="act in sortedActivities"
                :key="act.id"
                role="button"
                :aria-label="act.message"
                :class="`col gap-3 p-8 rounded-6 border-1 ${act.read ? 'bg-surface border-line' : 'bg-select border-accent'}`"
                hover-class="border-accent"
                active-class="bg-control"
                @click="() => { store.revealPane(act.paneId); close(); }"
              >
                <View class="row items-center justify-between gap-6">
                  <View class="row items-center gap-4">
                    <Badge
                      :tone="activityTone(act)"
                      :pulse="!act.read && (act.state === 'blocked' || act.state === 'attention')"
                      :label="`${act.sessionName} / ${act.windowName} · ${act.agentName}`"
                    />
                    <Badge v-if="act.kind" tone="warning" mono :label="act.kind" />
                  </View>
                  <Text class="text-10 mono text-muted">{{ act.timestamp }}</Text>
                </View>
                <Text class="text-12 text-text wrap">{{ act.message }}</Text>
              </View>
            </ScrollView>
          </template>
        </Popover>

        <Tooltip content="运行时与监听端口诊断 (Ctrl+B I)">
          <View
            role="button"
            aria-label="打开运行时与监听端口诊断"
            class="row items-center justify-center w-28 h-28 rounded-6"
            hover-class="bg-control"
            active-class="bg-select"
            @click="store.state.diagnosticsOpen = true"
          >
            <UiIcon name="cpu" :size="14" class="text-muted" />
          </View>
        </Tooltip>

        <Tooltip :content="`偏好设置 (${store.shortcutFor('view.settings')})`">
          <View
            role="button"
            aria-label="打开偏好设置"
            class="row items-center justify-center w-28 h-28 rounded-6"
            hover-class="bg-control"
            active-class="bg-select"
            @click="store.state.settingsOpen = true"
          >
            <UiIcon name="settings" :size="14" class="text-muted" />
          </View>
        </Tooltip>
      </template>
    </WindowTitlebar>

    <FindBar :store="store" me="" />

    <!-- 启动异常横幅 -->
    <View v-if="store.state.bootError" class="p-12">
      <Alert
        tone="danger"
        title="原生 PTY 扩展初始化失败"
        :description="`${store.state.bootError}（请使用 pnpm dev 或 kuaw build . 启动）`"
      />
    </View>

    <!-- 主工作区：可折叠左侧会话栏 + 当前窗口递归分屏树 -->
    <View class="col grow">
      <Split
        v-if="store.state.prefs.sidebarOpen && !vp.compact"
        direction="horizontal"
        :size="240"
        :min="184"
        :min-second="360"
        :bar-size="1"
        bar-class="bg-surface"
        persist-key="nex-sidebar-width"
        class="grow"
      >
        <template #first>
          <Sidebar :store="store" />
        </template>
        <template #second>
          <MainArea
            :store="store"
            :external-drop-zone="tabDockZone"
            :external-drop-width="tabDockWidth"
            :external-drop-height="tabDockHeight"
            :on-bind-area="bindMainArea"
          />
        </template>
      </Split>
      <MainArea
        v-else
        :store="store"
        :external-drop-zone="tabDockZone"
        :external-drop-width="tabDockWidth"
        :external-drop-height="tabDockHeight"
        :on-bind-area="bindMainArea"
      />
    </View>

    <KeyHud :store="store" me="" />

    <!-- 搬到单独窗口里的标签 -->
    <AwayWindow v-for="t in store.awayTabs.value" :key="t.id" :store="store" :tab="t" />

    <!-- 全局命令面板 (Mod+Shift+P，支持主题实时预览与 15 套图标热切) -->
    <CommandPalette
      v-model:open="store.state.commandOpen"
      :items="commandItems"
      placeholder="输入命令、分屏动作、监听端口、应用图标或主题名称（支持首字母缩写如 spr / tht）…"
      :on-preview="handleCommandPreview"
    />

    <!-- 快速会话与窗口切换面板 (Mod+K) -->
    <CommandPalette
      v-model:open="store.state.switcherOpen"
      :items="switcherItems"
      placeholder="输入会话名、窗口标签、目录或 Git 分支快速跳转…"
    />

    <!-- 偏好设置与四合一主题工坊 (Mod+,) -->
    <SettingsDialog v-model:open="store.state.settingsOpen" :store="store" />

    <!-- 运行时与监听端口诊断抽屉 (Ctrl+B I) -->
    <DiagnosticsSheet v-model:open="store.state.diagnosticsOpen" :store="store" />

    <!-- 会话与窗口标签重命名弹窗 -->
    <RenameDialog :store="store" />

    <!-- 多行与高风险粘贴审阅弹窗 -->
    <PasteConfirmDialog :store="store" />

    <!-- 忙进程防误关确认弹窗 -->
    <AlertDialog
      :open="Boolean(store.state.closeConfirm)"
      :title="store.state.closeConfirm?.title ?? '确认关闭？'"
      :description="store.state.closeConfirm?.description"
      confirm-label="确认终止并关闭"
      cancel-label="取消"
      destructive
      @update:open="v => { if (!v) store.state.closeConfirm = null; }"
      @confirm="() => { void store.confirmPendingClose(); }"
      @cancel="() => { store.state.closeConfirm = null; }"
    />

    <!-- 全局轻提示宿主 -->
    <ToastHost />
  </View>
</template>
