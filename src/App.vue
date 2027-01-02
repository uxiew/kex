<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, queuePostFlushCb, ref, shallowRef, watch } from 'vue';
import {
  APP_ICON_VARIANTS, basename, clipboard, onAppMenu, onLaunch,
  quitApp, setAppMenu, showWindow, type AgentState,
} from '@kuaw/native';
import {
  Input, Overlay, Popover, ScrollView, Split, Text, Tooltip,
  useAnimate, useTray, useViewport, useWindowPersist, View,
  type DragEvent, type InputHandle, type NodeHandle,
} from '@kuaw/vue';
import {
  Alert, AlertDialog, Badge, CommandPalette, ContextMenu, Empty, Kbd,
  SegmentedControl, Separator, Sortable, Tag, ToastHost,
  UiButton, UiIcon, WindowTitlebar,
  type CommandItem, type UiMenuItem, type UiTone,
} from '@kuaw/ui';
import { AwayWindow } from './AwayWindow.tsx';
import DiagnosticsSheet from './DiagnosticsSheet.vue';
import FindBar from './FindBar.vue';
import KeyHud from './KeyHud.vue';
import PasteConfirmDialog from './PasteConfirmDialog.vue';
import RenameDialog from './RenameDialog.vue';
import SettingsDialog from './SettingsDialog.vue';
import { Sidebar } from './Sidebar.tsx';
import { MainArea, type MainAreaHandle } from './SplitTree.tsx';
import TabAppIcon, { type TabAppKind } from './TabAppIcon.vue';
import { useKexKeys } from './keys.ts';
import { placesOf } from './open.ts';
import { agentPriorityRank, collectSessionPaneIds, collectWindowPaneIds, createNexStore, type AgentActivityItem, type NexWindow } from './store.ts';

const vp = useViewport();
const store = createNexStore();
const tabDropOver = shallowRef(false);
const tabDragging = shallowRef(false);
const hoveredTabId = shallowRef('');
const panePromotingToTab = shallowRef(false);
const externalTabPointer = shallowRef<{ readonly x: number; readonly y: number; readonly sourceWinId: string } | null>(null);
const mainAreaCompRef = ref<MainAreaHandle | null>(null);
const commandAnchored = shallowRef(false);
const switcherQuery = shallowRef('');
const switcherFilterInput = ref<InputHandle | null>(null);
const remoteHostOpen = shallowRef(false);
const remoteHostTarget = shallowRef('');
const remoteHostInput = ref<InputHandle | null>(null);
const activityFilterQuery = shallowRef('');

let mainAreaHandle: NodeHandle | null = null;
let mainAreaRect: { x: number; y: number; width: number; height: number } | null = null;

function refreshMainAreaRect(): void {
  void mainAreaHandle?.measure().then(r => {
    if (r && r.width > 0 && r.height > 0) mainAreaRect = r;
  });
}

function resolveMainAreaRect(): { x: number; y: number; width: number; height: number } | null {
  if (mainAreaRect && mainAreaRect.width > 0 && mainAreaRect.height > 0) return mainAreaRect;
  if (vp.width <= 0 || vp.height <= 42) return null;
  const sideW = store.state.prefs.sidebarOpen && !vp.compact ? 241 : 6;
  const topH = 42 + (store.state.findOpen && store.state.findIn === '' ? 36 : 0);
  const width = vp.width - sideW - 6;
  const height = vp.height - topH - 6;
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
    tabDragging.value = true;
    hoveredTabId.value = '';
    externalTabPointer.value = null;
    refreshMainAreaRect();
    return;
  }
  if (e.phase === 2 || e.phase === 3) {
    tabDragging.value = false;
    externalTabPointer.value = null;
    syncTabPill('snap');
    return;
  }
  // 对标 rex01.mp4 (t=13.9s->14.0s)：即便拖拽的是当前活跃标签，只要向下拖离顶栏且会话内还有兄弟标签，立即在底层切换到兄弟标签并展示蓝色磁吸落点预览
  if (e.y <= 48 || activeWindows.value.length < 2) {
    if (externalTabPointer.value !== null) externalTabPointer.value = null;
    return;
  }
  if (win.id === store.mainTab.value?.id) {
    const sibling = activeWindows.value.find(w => w.id !== win.id);
    if (!sibling) return;
    store.focusWindow(sibling.id);
  }
  externalTabPointer.value = { x: e.x, y: e.y, sourceWinId: win.id };
}

function onTabExternalDrop(win: NexWindow, e: DragEvent): boolean {
  tabDragging.value = false;
  externalTabPointer.value = null;
  syncTabPill('snap');
  if (e.y <= 48 || activeWindows.value.length < 2) return false;
  if (win.id === store.mainTab.value?.id) {
    const sibling = activeWindows.value.find(w => w.id !== win.id);
    if (!sibling) return false;
    store.focusWindow(sibling.id);
  }
  return Boolean(mainAreaCompRef.value?.commitExternalTabDrop(win.id, e.x, e.y));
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
    } else if (id === 'quit') {
      store.saveTopologyNow();
      void quitApp();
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
    else if (id === 'menu.quit') { store.saveTopologyNow(); void quitApp(); }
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

let prevListeningPorts: number[] = [];
const activeListeningPorts = computed<number[]>(() => {
  const s = new Set<number>();
  for (const snap of Object.values(store.state.panes)) {
    for (const p of snap.ports ?? []) s.add(p);
  }
  const next = [...s].sort((a, b) => a - b);
  if (next.length === prevListeningPorts.length && next.every((v, i) => v === prevListeningPorts[i])) {
    return prevListeningPorts;
  }
  prevListeningPorts = next;
  return next;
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
      id: 'cmd.floatPane',
      group: '会话与分屏',
      label: 'Float / Dock Active Pane: 弹出为画中画悬浮窗格 (PiP) 或归位平铺',
      icon: 'copy',
      shortcut: 'Ctrl+B F',
      keywords: ['float', 'pip', 'overlay', 'dock', 'pane'],
      onSelect: () => { store.toggleFloatPane(); },
    },
    {
      id: 'cmd.promotePaneToTab',
      group: '会话与分屏',
      label: 'Promote Pane to Tab: 将当前分屏/悬浮窗格提升为独立顶部标签页',
      icon: 'arrowUp',
      keywords: ['promote', 'tab', 'extract', 'pane'],
      onSelect: () => {
        const w = store.activeWindow.value;
        if (w) store.promotePaneToTab(w.id, w.activePaneId);
      },
    },
    {
      id: 'cmd.remoteHost',
      group: '会话与分屏',
      label: 'Add Remote Host...: 通过 SSH 连接远程主机并创建会话',
      icon: 'globe',
      keywords: ['ssh', 'remote', 'host', 'server', 'connect'],
      onSelect: () => {
        store.state.switcherOpen = true;
        remoteHostOpen.value = true;
        void nextTick(() => remoteHostInput.value?.focus());
      },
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
      id: 'cmd.interactionFeedback',
      group: '工作台',
      label: `Toggle Interaction Feedback: ${store.state.prefs.interactionFeedback ? '关闭' : '开启'}默认悬停胶囊与拖拽抓手反馈`,
      icon: 'move',
      badge: store.state.prefs.interactionFeedback ? 'On' : 'Off',
      keywords: ['hover', 'cursor', 'grab', 'interaction', 'feedback', 'pill'],
      onSelect: () => {
        store.setInteraction(!store.state.prefs.interactionFeedback);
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

watch(
  () => store.state.switcherOpen,
  open => {
    if (open) {
      switcherQuery.value = '';
      void nextTick(() => switcherFilterInput.value?.focus());
    } else {
      remoteHostOpen.value = false;
      remoteHostTarget.value = '';
    }
  },
);

watch(
  () => store.state.commandOpen,
  open => {
    if (!open) commandAnchored.value = false;
  },
);

const filteredSwitcherSessions = computed(() => {
  const q = switcherQuery.value.trim().toLowerCase();
  if (!q) return store.state.sessions;
  return store.state.sessions.filter(sess => {
    if (sess.name.toLowerCase().includes(q)) return true;
    return sess.windows.some(w => {
      const snap = w.activePaneId > 0 ? store.state.panes[w.activePaneId] : undefined;
      return w.name.toLowerCase().includes(q) || (snap?.cwd ?? '').toLowerCase().includes(q) || (snap?.gitBranch ?? '').toLowerCase().includes(q);
    });
  });
});

async function submitSwitcherEnter(): Promise<void> {
  const q = switcherQuery.value.trim();
  const hits = filteredSwitcherSessions.value;
  if (hits.length > 0 && (!q || hits[0]!.name.toLowerCase() === q.toLowerCase())) {
    store.focusSession(hits[0]!.id);
    store.state.switcherOpen = false;
    return;
  }
  if (q.startsWith('ssh://') || /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+/.test(q)) {
    const ok = await store.addRemoteHostSession(q);
    if (ok) store.state.switcherOpen = false;
    return;
  }
  if (q) {
    await store.createSession({ name: q });
    store.state.switcherOpen = false;
  }
}

function toggleRemoteHostCard(): void {
  remoteHostOpen.value = !remoteHostOpen.value;
  if (remoteHostOpen.value) {
    void nextTick(() => remoteHostInput.value?.focus());
  }
}

async function submitRemoteHost(): Promise<void> {
  const ok = await store.addRemoteHostSession(remoteHostTarget.value);
  if (ok) {
    remoteHostOpen.value = false;
    remoteHostTarget.value = '';
    store.state.switcherOpen = false;
  }
}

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
  const q = activityFilterQuery.value.trim().toLowerCase();
  const list = store.state.activities.filter(a => {
    if (!q) return true;
    return (
      a.message.toLowerCase().includes(q) ||
      a.agentName.toLowerCase().includes(q) ||
      a.sessionName.toLowerCase().includes(q) ||
      a.windowName.toLowerCase().includes(q)
    );
  });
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
const isDarkTheme = computed(() => store.currentThemeObj.value.dark);

// ---------- 顶栏等宽连续胶囊槽 + 确定性同帧滑块与新建标签丝滑舒展（零字重抖动、零标题跳宽） ----------
interface TabPillGeom {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const TAB_TRACK_PAD = 1;
const TAB_TRACK_GAP = 2;
const TAB_PILL_H = 30;

const tabPillRef = ref<NodeHandle | null>(null);
const knownTabIds = new Set<string>();
const tabPillGeom = shallowRef<TabPillGeom | null>(null);
const anim = useAnimate();
let lastPillGeom: TabPillGeom | null = null;

const tabItemWidth = computed<number>(() => {
  const count = Math.max(1, activeWindows.value.length);
  const avail = Math.max(240, (vp.width > 0 ? vp.width : 1080) - 320);
  const per = Math.floor((avail - TAB_TRACK_PAD * 2 - (count - 1) * TAB_TRACK_GAP) / count);
  return Math.max(114, Math.min(204, per));
});

const activeTabIndex = computed<number>(() => {
  const curId = store.mainTab.value?.id ?? '';
  return activeWindows.value.findIndex(w => w.id === curId);
});

function tabMotionMs(base = 195): number {
  const prof = store.state.prefs.motionProfile;
  if (prof === 'off') return 0;
  return prof === 'natural' ? Math.round(base * 1.3) : base;
}

function computeActiveTabBox(): TabPillGeom | null {
  const idx = activeTabIndex.value;
  if (idx < 0) return null;
  const w = tabItemWidth.value;
  return {
    x: TAB_TRACK_PAD + idx * (w + TAB_TRACK_GAP),
    y: TAB_TRACK_PAD,
    w,
    h: TAB_PILL_H,
  };
}

function driveTabPill(box: TabPillGeom, mode: 'snap' | 'glide'): void {
  const prev = lastPillGeom;
  lastPillGeom = box;
  tabPillGeom.value = box;
  queuePostFlushCb(() => {
    if (!tabPillRef.value) return;
    if (mode === 'snap' || !prev || store.state.prefs.motionProfile === 'off') {
      void anim(tabPillRef, {
        from: { x: box.x, width: box.w, opacity: 1 },
        to: { x: box.x, width: box.w, opacity: 1 },
        duration: 0,
        hold: true,
        force: true,
      });
      return;
    }
    const dur = tabMotionMs(195);
    void anim(tabPillRef, {
      from: { x: prev.x, width: prev.w, opacity: 1 },
      to: { x: box.x, width: box.w, opacity: 1 },
      fromCurrent: true,
      duration: dur,
      easing: 'ease-out',
      hold: true,
    });
  });
}

function syncTabPill(mode: 'snap' | 'glide'): void {
  const box = computeActiveTabBox();
  if (box) driveTabPill(box, mode);
}

function bindTabRef(id: string, el: unknown): void {
  if (el && typeof (el as NodeHandle).measure === 'function') {
    const node = el as NodeHandle;
    const isFresh = !knownTabIds.has(id);
    knownTabIds.add(id);
    if (isFresh && store.state.ready && store.state.prefs.motionProfile !== 'off' && activeWindows.value.length > 1) {
      const targetW = tabItemWidth.value;
      const startW = Math.max(56, Math.round(targetW * 0.42));
      queuePostFlushCb(() => {
        void anim(node, {
          from: { width: startW, opacity: 0 },
          to: { width: targetW, opacity: 1 },
          duration: tabMotionMs(195),
          easing: 'ease-out',
        });
      });
    }
  }
}

watch(
  () => [
    activeWindows.value.map(w => w.id).join(','),
    store.mainTab.value?.id ?? '',
    tabItemWidth.value,
    store.activeSession.value?.id ?? '',
  ] as const,
  ([nowList, nowMainId, nowW, nowSess], oldVal) => {
    const nowIds = nowList ? nowList.split(',') : [];
    if (!store.state.ready) {
      for (const id of nowIds) knownTabIds.add(id);
    }
    if (!oldVal || nowSess !== oldVal[3]) {
      lastPillGeom = null;
      for (const id of nowIds) knownTabIds.add(id);
      syncTabPill('snap');
      return;
    }
    const [, oldMainId, oldW] = oldVal;
    const widthResizedOnly = nowMainId === oldMainId && nowList === oldVal[0] && nowW !== oldW;
    syncTabPill(widthResizedOnly ? 'snap' : 'glide');
  },
  { immediate: true },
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

function tabPaneCount(win: NexWindow): number {
  return collectWindowPaneIds(win).length;
}

function detectPaneAgentKind(paneId: number): TabAppKind {
  if (paneId < 0) {
    const pv = store.state.previews[paneId];
    if (!pv) return 'terminal';
    return pv.mode === 'diff' ? 'diff' : 'doc';
  }
  const snap = store.state.panes[paneId];
  if (!snap) return 'terminal';
  const hay = `${snap.agentName} ${snap.foreground?.argv?.[0] ?? ''} ${snap.title}`.toLowerCase();
  if (hay.includes('claude')) return 'claude';
  if (hay.includes('codex')) return 'codex';
  if (hay.includes('gemini')) return 'gemini';
  return 'terminal';
}

function tabAppKind(win: NexWindow): TabAppKind {
  const primary = detectPaneAgentKind(win.activePaneId);
  if (primary !== 'terminal') return primary;
  for (const pid of collectWindowPaneIds(win)) {
    const k = detectPaneAgentKind(pid);
    if (k !== 'terminal') return k;
  }
  return 'terminal';
}

function tabDisplayLabel(win: NexWindow): string {
  if (win.activePaneId < 0) {
    return store.state.previews[win.activePaneId]?.title || win.name;
  }
  const snap = store.state.panes[win.activePaneId];
  const cwdBase = basename(snap?.cwd ?? '');
  const isDefaultName =
    win.name === 'workspace' ||
    (cwdBase !== '' && win.name === cwdBase) ||
    /^(窗口|终端)\s+\d+$/.test(win.name);
  if (!isDefaultName) return win.name;
  const liveTitle = snap?.title?.trim() ?? '';
  if (liveTitle && liveTitle !== 'workspace') return liveTitle;
  return cwdBase || win.name;
}

function tabState(win: NexWindow): AgentState {
  if (win.id === store.mainTab.value?.id) return 'idle';
  let top: AgentState = 'idle';
  for (const id of collectWindowPaneIds(win)) {
    const st = store.state.panes[id]?.agentState ?? 'idle';
    if (agentPriorityRank(st) > agentPriorityRank(top)) top = st;
  }
  return top;
}

function tabFirstPort(win: NexWindow): number {
  for (const id of collectWindowPaneIds(win)) {
    const p = store.state.panes[id]?.ports?.[0];
    if (p) return p;
  }
  return 0;
}
</script>

<template>
  <View class="col grow bg-chromeBg" @keydown="onKeydown">
    <!-- 沉浸式跨平台原生顶栏（对标 Nex / Rex：无底部分割硬线、左侧双工作区切换按钮、凹陷连续胶囊标签槽与 20×20 应用瓷贴） -->
    <WindowTitlebar
      :titlebar-style="store.state.prefs.titlebarStyle"
      :fullscreen="store.state.isFullscreen"
      :height="42"
      :traffic-light-x="14"
      :bordered="false"
      class="bg-chromeBg"
    >
      <template #left>
        <View class="row items-center gap-2">
          <Tooltip :content="`切换会话侧边栏 (${store.shortcutFor('view.sidebar')})`">
            <View
              role="button"
              aria-label="切换左侧会话栏"
              class="row items-center justify-center w-28 h-28 rounded-7"
              hover-class="bg-tabTrack"
              active-class="bg-select"
              @click="() => { store.state.prefs.sidebarOpen = !store.state.prefs.sidebarOpen; store.savePrefs(); }"
            >
              <UiIcon name="panelLeft" :size="16" class="text-muted" />
            </View>
          </Tooltip>

          <Tooltip :content="`快速切换会话与远程主机 (${store.shortcutFor('session.switcher')})`">
            <View
              role="button"
              aria-label="快速切换会话与窗口"
              :class="`row items-center justify-center w-28 h-28 rounded-7 ${store.state.switcherOpen ? 'bg-tabTrack' : ''}`"
              hover-class="bg-tabTrack"
              active-class="bg-select"
              @click="() => { store.state.switcherOpen = !store.state.switcherOpen; }"
            >
              <UiIcon name="layers" :size="16" :class="store.state.switcherOpen ? 'text-text' : 'text-muted'" />
            </View>
          </Tooltip>
        </View>

        <!-- 连续凹陷胶囊槽标签栏（等宽丝滑舒展；支持拖拽排序、向下拖入五向分屏停靠及外部文件夹拖入开页） -->
        <View
          :class="`row items-center gap-6 ml-2 ${tabDropOver ? 'rounded-16 bg-select border-1 border-accent px-2' : ''}`"
          @file-drag-over="tabDropOver = true"
          @file-drag-leave="tabDropOver = false"
          @file-drop="ev => { tabDropOver = false; void store.dropPathsToWindowBar(ev.paths); }"
        >
          <View
            class="relative row items-center p-1 rounded-16 bg-tabTrack"
            :style="{ height: 32 }"
          >
            <!-- 独立底层活跃标签白/亮色胶囊滑块（确定性同帧滑移，前景图标与标题静止不动，零字重跳宽、零回弹） -->
            <View
              v-if="!tabDragging && tabPillGeom"
              ref="tabPillRef"
              aria-hidden
              class="absolute rounded-15 bg-tabActive border-1 border-tabActiveLine shadow-sm"
              :style="{
                left: 0,
                top: tabPillGeom.y,
                width: tabPillGeom.w,
                height: tabPillGeom.h,
                zIndex: 0,
              }"
            />

            <Sortable
              direction="row"
              class="items-center gap-2"
              :style="{ zIndex: 1 }"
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
                    :class="`row items-center gap-8 pl-6 pr-8 h-30 rounded-15 ${
                      tabDragging && win.id === store.mainTab.value?.id
                        ? 'bg-tabActive border-1 border-tabActiveLine shadow-sm'
                        : ''
                    }`"
                    :style="{ width: tabItemWidth }"
                    :hover-class="win.id === store.mainTab.value?.id || !store.state.prefs.interactionFeedback ? undefined : 'bg-tabHover'"
                    @mouseenter="hoveredTabId = win.id"
                    @mouseleave="() => { if (hoveredTabId === win.id) hoveredTabId = ''; }"
                    @click="store.focusWindow(win.id)"
                  >
                    <TabAppIcon
                      :kind="tabAppKind(win)"
                      :pane-count="tabPaneCount(win)"
                      :agent-state="tabState(win)"
                      :dark-theme="isDarkTheme"
                    />
                    <UiIcon v-if="win.muted" name="bellOff" :size="11" class="text-muted" />
                    <Text
                      :class="`grow text-13 ${
                        win.id === store.mainTab.value?.id || (store.state.prefs.interactionFeedback && hoveredTabId === win.id)
                          ? 'text-text'
                          : 'text-muted'
                      } ellipsis`"
                    >
                      {{ tabDisplayLabel(win) }}
                    </Text>
                    <Tag
                      v-if="tabFirstPort(win) > 0"
                      tone="success"
                      size="sm"
                      mono
                      :label="`:${tabFirstPort(win)}`"
                    />
                    <View v-if="activeWindows.length > 1" class="row items-center justify-center w-16 h-16">
                      <View
                        v-if="win.id === store.mainTab.value?.id || (store.state.prefs.interactionFeedback && hoveredTabId === win.id)"
                        role="button"
                        :aria-label="`关闭标签 ${win.name}`"
                        class="row items-center justify-center w-16 h-16 rounded-8"
                        hover-class="bg-tabTrack"
                        active-class="bg-dangerBg"
                        @click="(e) => { e.stopPropagation(); void store.requestCloseWindow(win.id, 'ui'); }"
                      >
                        <UiIcon name="close" :size="10" :class="hoveredTabId === win.id ? 'text-text' : 'text-muted'" />
                      </View>
                    </View>
                  </View>
                </ContextMenu>
              </template>
            </Sortable>

            <!-- 分屏或画中画浮窗向上拖入顶栏胶囊槽时的实时插入槽位预览（对标 rex01.mp4 t=24.1s..24.8s） -->
            <View
              v-if="panePromotingToTab"
              class="row items-center gap-5 px-10 h-30 ml-2 rounded-15 bg-select border-1 border-accent"
            >
              <UiIcon name="plus" :size="11" class="text-accent" />
              <Text class="text-12 bold text-accent">松开提升为新标签</Text>
            </View>
          </View>

          <Tooltip :content="`在此会话新建窗口标签 (${store.shortcutFor('window.new')}，支持拖入文件夹)`">
            <View
              role="button"
              aria-label="新建窗口标签"
              class="row items-center justify-center w-28 h-28 rounded-14"
              hover-class="bg-tabTrack"
              active-class="bg-select"
              @click="() => { void store.createWindow(); }"
            >
              <UiIcon name="plus" :size="13" class="text-muted" />
            </View>
          </Tooltip>
        </View>
      </template>

      <template #right>
        <Tooltip v-if="activeListeningPorts.length > 0" content="查看所有活跃监听端口与运行时诊断 (Ctrl+B I)">
          <View
            role="button"
            aria-label="活跃监听端口"
            class="row items-center gap-4 px-8 h-26 rounded-13 bg-tabTrack"
            hover-class="bg-select"
            active-class="bg-tabActive"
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
            class="row items-center gap-4 px-8 h-26 rounded-13 bg-select border-1 border-accent"
            hover-class="bg-tabTrack"
            active-class="bg-tabActive"
            @click="() => store.jumpToUrgentPane()"
          >
            <UiIcon name="bot" :size="12" class="text-warning" />
            <Text class="text-11 text-warning">待处理</Text>
          </View>
        </Tooltip>

        <!-- 对标 Rex 右上角活动观测浮层（Eye / Bell 锚点卡片 + 底部 Filter 实时过滤） -->
        <Popover placement="bottom-end" :width="348" popup-class="col p-10 gap-8 rounded-12 border-1 border-line bg-panel shadow-lg">
          <template #trigger="{ toggle }">
            <View
              role="button"
              aria-label="智能体活动通知中心"
              class="row items-center gap-4 px-7 h-28 rounded-7"
              hover-class="bg-tabTrack"
              active-class="bg-select"
              @click="toggle"
            >
              <UiIcon :name="totalBadges > 0 ? 'bell' : 'eye'" :size="14" :class="totalBadges > 0 ? 'text-warning' : 'text-muted'" />
              <Text v-if="totalBadges > 0" class="text-11 mono bold text-warning">{{ totalBadges }}</Text>
            </View>
          </template>
          <template #default="{ close }">
            <View class="row items-center justify-between gap-6">
              <Text class="text-13 bold text-text">智能体与进程活动流</Text>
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
            <View v-if="sortedActivities.length === 0" class="col items-center justify-center py-24 gap-4">
              <Text class="text-12 text-muted">{{ activityFilterQuery.trim() ? '无匹配的活动记录' : '暂无进程上报待处理活动' }}</Text>
            </View>
            <ScrollView v-else class="col gap-6 pr-10" :style="{ height: Math.min(240, sortedActivities.length * 64) }">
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
            <View class="row items-center gap-6 px-8 h-30 rounded-8 bg-surface border-1 border-line">
              <UiIcon name="filter" :size="12" class="text-muted" />
              <Input
                v-model="activityFilterQuery"
                placeholder="Filter 活动进程或关键字…"
                aria-label="活动流过滤输入"
                class="grow h-26 bg-transparent border-0 text-12"
              />
            </View>
          </template>
        </Popover>

        <!-- 对标 Rex 右上角 ⌘ 快捷命令下拉菜单按钮 -->
        <Tooltip :content="`命令与动作菜单 (${store.shortcutFor('view.commandPalette')})`">
          <View
            role="button"
            aria-label="打开全局命令面板"
            :class="`row items-center justify-center w-28 h-28 rounded-7 ${store.state.commandOpen ? 'bg-tabTrack' : ''}`"
            hover-class="bg-tabTrack"
            active-class="bg-select"
            @click="() => { commandAnchored = true; store.state.commandOpen = !store.state.commandOpen; }"
          >
            <UiIcon name="command" :size="14" :class="store.state.commandOpen ? 'text-text' : 'text-muted'" />
          </View>
        </Tooltip>

        <Tooltip content="运行时与监听端口诊断 (Ctrl+B I)">
          <View
            role="button"
            aria-label="打开运行时与监听端口诊断"
            class="row items-center justify-center w-28 h-28 rounded-7"
            hover-class="bg-tabTrack"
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
            class="row items-center justify-center w-28 h-28 rounded-7"
            hover-class="bg-tabTrack"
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
    <View v-if="store.state.bootError" class="px-12 pb-8">
      <Alert
        tone="danger"
        title="原生 PTY 扩展初始化失败"
        :description="`${store.state.bootError}（请使用 pnpm dev 或 kuaw build . 启动）`"
      />
    </View>

    <!-- 主工作区：左侧一体式外壳会话栏 + 扁平 120Hz FLIP 空间舞台 -->
    <View class="col grow">
      <Split
        v-if="store.state.prefs.sidebarOpen && !vp.compact"
        direction="horizontal"
        :size="240"
        :min="184"
        :min-second="360"
        :bar-size="1"
        bar-class="bg-chromeBg"
        persist-key="nex-sidebar-width"
        class="grow"
      >
        <template #first>
          <Sidebar :store="store" />
        </template>
        <template #second>
          <View class="col grow mr-6 mb-6">
            <MainArea
              ref="mainAreaCompRef"
              :store="store"
              :external-pointer="externalTabPointer"
              :on-bind-area="bindMainArea"
              :on-promote-hover="v => { panePromotingToTab = v; }"
            />
          </View>
        </template>
      </Split>
      <View v-else class="col grow mx-6 mb-6">
        <MainArea
          ref="mainAreaCompRef"
          :store="store"
          :external-pointer="externalTabPointer"
          :on-bind-area="bindMainArea"
          :on-promote-hover="v => { panePromotingToTab = v; }"
        />
      </View>
    </View>

    <KeyHud :store="store" me="" />

    <!-- 搬到单独窗口里的标签 -->
    <AwayWindow v-for="t in store.awayTabs.value" :key="t.id" :store="store" :tab="t" />

    <!-- 全局命令菜单（点击右上角 ⌘ 时锚定于顶栏右侧无黑幕弹出，Mod+Shift+P 居中无黑幕轻量弹出） -->
    <CommandPalette
      v-model:open="store.state.commandOpen"
      :items="commandItems"
      :width="460"
      backdrop-class=""
      show-footer
      :anchor-x="commandAnchored ? Math.max(12, (vp.width || 1080) - 474) : undefined"
      :anchor-y="commandAnchored ? 44 : undefined"
      placeholder="Search commands, sessions, themes... (支持首字母缩写)"
      :on-preview="handleCommandPreview"
    />

    <!-- 对标 Rex 左上角锚点 Session 下拉浮层（无全屏黑幕，含 Filter or create...、New Session 与 Add Remote Host SSH 直连） -->
    <Overlay
      v-model:open="store.state.switcherOpen"
      :x="store.state.isFullscreen ? 14 : 112"
      :y="44"
      :backdrop="true"
      backdrop-class=""
      transition="pop"
      :duration="{ enter: 135, leave: 95 }"
      easing="ease-out"
    >
      <View class="row items-start gap-8">
        <View class="col w-256 p-6 gap-4 rounded-12 border-1 border-line bg-panel shadow-lg">
          <View class="row items-center gap-6 px-8 h-30 rounded-8 bg-surface border-1 border-line">
            <UiIcon name="search" :size="13" class="text-muted" />
            <Input
              ref="switcherFilterInput"
              v-model="switcherQuery"
              placeholder="Filter or create..."
              aria-label="过滤或新建会话输入"
              class="grow h-26 bg-transparent border-0 text-12"
              @enter="() => { void submitSwitcherEnter(); }"
            />
          </View>

          <Text class="px-8 pt-4 text-10 bold text-muted">活跃终端会话</Text>

          <ScrollView
            class="col gap-2"
            :style="{ height: Math.min(248, Math.max(1, filteredSwitcherSessions.reduce((n, s) => n + 1 + (switcherQuery.trim() || s.windows.length > 1 || s.windows.some(w => w.away) ? s.windows.length : 0), 0)) * 30 + 6) }"
          >
            <template v-for="(sess, sIdx) in filteredSwitcherSessions" :key="sess.id">
              <View
                role="button"
                :aria-label="`快速切换会话 ${sess.name}`"
                :class="`row items-center justify-between gap-6 px-8 h-30 rounded-7 ${sess.id === store.activeSession.value?.id ? 'bg-accent' : ''}`"
                :hover-class="sess.id === store.activeSession.value?.id ? undefined : 'bg-control'"
                @click="() => { store.focusSession(sess.id); store.state.switcherOpen = false; }"
              >
                <View class="row items-center gap-6 grow">
                  <View class="w-14 row items-center justify-center">
                    <UiIcon
                      v-if="sess.id === store.activeSession.value?.id"
                      name="check"
                      :size="12"
                      class="text-#ffffff"
                    />
                  </View>
                  <Text :class="`text-12 ${sess.id === store.activeSession.value?.id ? 'bold text-#ffffff' : 'text-text'} ellipsis grow`">
                    {{ sess.name }}
                  </Text>
                </View>
                <Text :class="`text-11 mono ${sess.id === store.activeSession.value?.id ? 'text-#ffffffcc' : 'text-muted'}`">
                  {{ sIdx < 9 ? `⌘${sIdx + 1}` : `${sess.windows.length}页` }}
                </Text>
              </View>

              <template v-if="switcherQuery.trim() || sess.windows.length > 1 || sess.windows.some(w => w.away)">
                <View
                  v-for="win in sess.windows"
                  :key="`sw-win-${win.id}`"
                  role="button"
                  :aria-label="`跳转标签 ${win.name}`"
                  class="row items-center justify-between gap-6 pl-24 pr-8 h-26 rounded-6"
                  hover-class="bg-control"
                  @click="() => { store.revealPane(win.activePaneId); store.state.switcherOpen = false; }"
                >
                  <View class="row items-center gap-5 grow">
                    <UiIcon name="terminal" :size="11" class="text-muted" />
                    <Text class="text-11 text-muted ellipsis grow">{{ win.name }}</Text>
                  </View>
                  <Text v-if="win.away" class="text-10 text-accent">单独窗口</Text>
                </View>
              </template>
            </template>
          </ScrollView>

          <Separator class="my-2" />

          <View
            role="button"
            aria-label="新建独立会话"
            class="row items-center justify-between px-8 h-30 rounded-7"
            hover-class="bg-control"
            @click="() => { void store.createSession({ name: switcherQuery.trim() || undefined }); store.state.switcherOpen = false; }"
          >
            <View class="row items-center gap-7">
              <UiIcon name="plus" :size="13" class="text-muted" />
              <Text class="text-12 text-text">New Session</Text>
            </View>
            <Kbd :shortcut="store.shortcutFor('session.new')" />
          </View>

          <View
            role="button"
            aria-label="添加远程 SSH 主机"
            :class="`row items-center justify-between px-8 h-30 rounded-7 ${remoteHostOpen ? 'bg-select' : ''}`"
            hover-class="bg-control"
            @click="toggleRemoteHostCard"
          >
            <View class="row items-center gap-7">
              <UiIcon name="globe" :size="13" :class="remoteHostOpen ? 'text-accent' : 'text-muted'" />
              <Text :class="`text-12 ${remoteHostOpen ? 'bold text-accent' : 'text-text'}`">Add Remote Host...</Text>
            </View>
            <UiIcon name="chevronRight" :size="12" class="text-muted" />
          </View>
        </View>

        <!-- 对标 rex01.mp4 t=3.5s..4.5s 右侧级联弹出的 SSH 远程主机快速直连浮卡 -->
        <View
          v-if="remoteHostOpen"
          class="col w-330 p-10 gap-8 rounded-12 border-1 border-line bg-panel shadow-lg"
        >
          <View class="row items-center gap-7 px-9 h-32 rounded-8 bg-surface border-1 border-accent">
            <UiIcon name="search" :size="13" class="text-accent" />
            <Input
              ref="remoteHostInput"
              v-model="remoteHostTarget"
              placeholder="ssh://me@host:22 或 user@host"
              aria-label="远程 SSH 主机地址输入"
              class="grow h-28 bg-transparent border-0 text-12 mono"
              @enter="() => { void submitRemoteHost(); }"
            />
          </View>
          <View class="row items-center justify-between px-2">
            <Text class="text-11 text-muted">输入 user@host 或 ssh:// 地址回车直连</Text>
            <UiButton variant="primary" size="xs" label="连接" @click="() => { void submitRemoteHost(); }" />
          </View>
        </View>
      </View>
    </Overlay>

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
