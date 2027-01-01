// 快捷键和 Ctrl+B 前缀（支持在偏好设置中动态录制重映射并即时热生效）。
// 主窗口和每个单独窗口各登记一份：useHotkey 只在组件所在的窗口里响。
import { useHotkey, useWindow, type KeyEvent } from '@kuaw/vue';
import { formatRecordedChord } from './keymap.ts';
import type { NexStore } from './store.ts';

/** me：所在窗口的标签编号，主窗口是空串。返回根节点上要挂的 onKeydown（前缀键按下之后的那一下归它管） */
export function useKexKeys(store: NexStore, me: string) {
  const st = store.state, win = useWindow();
  const inMain = (fn: () => void) => () => { if (me) store.raise(); fn(); };

  const actions = new Map<string, () => void>([
    ['window.new', () => { void store.createWindow(); }],
    ['window.reopen', inMain(() => { void store.reopenClosedWindow(); })],
    ['session.new', inMain(() => { void store.createSession(); })],
    ['pane.jumpUrgent', () => { store.jumpToUrgentPane(); }],
    ['pane.leader', () => { st.keyMode = 'leader'; }],
    ['pane.splitRight', () => { void store.splitActivePane('right'); }],
    ['pane.splitDown', () => { void store.splitActivePane('below'); }],
    ['pane.zoom', () => store.toggleZoom()],
    ['pane.close', () => { void store.requestClosePane(store.activePaneId.value, 'key'); }],
    ['pane.prevPrompt', () => store.jumpToPrompt(-1)],
    ['pane.nextPrompt', () => store.jumpToPrompt(1)],
    ['view.sidebar', inMain(() => {
      st.prefs.sidebarOpen = !st.prefs.sidebarOpen;
      store.savePrefs();
    })],
    ['view.fullscreen', () => { void (me ? win.setFullscreen() : store.toggleFullscreen()); }],
    ['session.switcher', inMain(() => { st.switcherOpen = true; })],
    ['view.commandPalette', inMain(() => { st.commandOpen = true; })],
    ['view.find', () => store.openFind(me)],
    ['view.settings', inMain(() => { st.settingsOpen = true; })],
    ['font.zoomIn', () => store.setFontSize(st.prefs.fontSize + 1)],
    ['font.zoomOut', () => store.setFontSize(st.prefs.fontSize - 1)],
    ['font.zoomReset', () => store.setFontSize(13)],
    ['pane.focusLeft', () => store.navigateAdjacent('left')],
    ['pane.focusRight', () => store.navigateAdjacent('right')],
    ['pane.focusUp', () => store.navigateAdjacent('up')],
    ['pane.focusDown', () => store.navigateAdjacent('down')],
    ['view.diagnostics', inMain(() => { st.diagnosticsOpen = true; })],
    ['tab.mute', () => { store.toggleWindowMute(); }],
  ]);

  const initialChords = new Map<string, string>();
  for (const [id, fn] of actions) {
    const initial = store.shortcutFor(id);
    initialChords.set(id, initial);
    if (!initial || initial.includes(' ')) continue;
    useHotkey(
      initial,
      e => {
        e.stopPropagation();
        st.frontId = me;
        fn();
      },
      {
        allowInInput: true,
        enabled: () => store.shortcutFor(id).toLowerCase() === initial.toLowerCase(),
      },
    );
  }

  // 当前焦点在无输入节点的原生预览分屏（Markdown / Git Diff / Image）时，EV_KEY 无冒泡目标节点（id=0），
  // 由窗口级 useHotkey 兜底接管 Ctrl+B 前缀后续按键与 resize 连续调尺寸按键。
  const alpha = 'abcdefghijklmnopqrstuvwxyz'.split('');
  const modalFollowerKeys: readonly string[] = [
    ...alpha,
    ...alpha.map(ch => `Shift+${ch}`),
    ...'0123456789'.split(''),
    '%', '"', ',', '$', '=', '-', '[', ']', ';', '\'', '/', '.', '`',
    'Escape', 'Enter', 'Space', 'Backspace', 'Tab',
    'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  ];
  useHotkey(
    modalFollowerKeys,
    e => onKeydown(e),
    {
      allowInInput: true,
      enabled: () => st.keyMode !== '' && st.frontId === me,
    },
  );

  function onKeydown(e: KeyEvent): void {
    const mode = st.keyMode;
    if (!mode) {
      // 运行期刚刚在偏好设置里录制修改过的快捷键在此即时命中
      if (!st.settingsOpen) {
        const pressed = formatRecordedChord(e);
        if (pressed) {
          for (const [id, fn] of actions) {
            const cur = store.shortcutFor(id);
            if (cur.toLowerCase() !== (initialChords.get(id) ?? '').toLowerCase() && cur.toLowerCase() === pressed.toLowerCase()) {
              e.stopPropagation();
              st.frontId = me;
              fn();
              return;
            }
          }
        }
      }
      return;
    }
    if (st.frontId !== me) return;
    e.stopPropagation();
    const k = e.key, low = k.toLowerCase();

    if (mode === 'leader') {
      st.keyMode = '';
      if (k === '%' || low === 'v') void store.splitActivePane('right');
      else if (k === '"' || low === 's') void store.splitActivePane('below');
      else if (low === 'c') void store.createWindow();
      else if (low === 'n') store.cycleWindow(1);
      else if (low === 'p') store.cycleWindow(-1);
      else if (low === 'w') store.toggleAway();
      else if (low === 'z') store.toggleZoom();
      else if (low === 'f') store.toggleFloatPane();
      else if (low === 'x') void store.requestClosePane(store.activePaneId.value, 'key');
      else if (low === 'r') st.keyMode = 'resize';
      else if (low === 'u') store.jumpToUrgentPane();
      else if (low === 'm') void store.openWorkspaceReadmePreview();
      else if (low === 'd') void store.openDiffPreviewPane();
      else if (low === 'i') { if (me) store.raise(); st.diagnosticsOpen = true; }
      else if (low === 'q') store.toggleWindowMute();
      else if (k === ',') { if (me) store.raise(); store.openRenameWindow(store.activeWindow.value?.id); }
      else if (k === '$') { if (me) store.raise(); store.openRenameSession(store.activeSession.value?.id); }
      else if (k === 'ArrowLeft' || low === 'h') store.navigateAdjacent('left');
      else if (k === 'ArrowRight' || low === 'l') store.navigateAdjacent('right');
      else if (k === 'ArrowUp' || low === 'k') store.navigateAdjacent('up');
      else if (k === 'ArrowDown' || low === 'j') store.navigateAdjacent('down');
      return;
    }
    if (k === 'Escape' || k === 'Enter' || low === 'q') st.keyMode = '';
    else if (k === 'ArrowLeft' || low === 'h') store.nudgeActiveSplit('left');
    else if (k === 'ArrowRight' || low === 'l') store.nudgeActiveSplit('right');
    else if (k === 'ArrowUp' || low === 'k') store.nudgeActiveSplit('up');
    else if (k === 'ArrowDown' || low === 'j') store.nudgeActiveSplit('down');
    else if (k === '=') store.equalizeActiveSplits();
  }
  return { onKeydown };
}
