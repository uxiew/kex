// 快捷键和 Ctrl+B 前缀。主窗口和每个单独窗口各登记一份：useHotkey 只在组件所在的窗口里响。
import { useHotkey, useWindow, type KeyEvent } from '@kuaw/vue';
import { chord } from './keymap.ts';
import type { NexStore } from './store.ts';

/** me：所在窗口的标签编号，主窗口是空串。返回根节点上要挂的 onKeydown（前缀键按下之后的那一下归它管） */
export function useKexKeys(store: NexStore, me: string) {
  const st = store.state, win = useWindow();
  const on = (c: string, fn: () => void) => useHotkey(chord(c), e => {
    e.stopPropagation();
    st.frontId = me; // 系统的焦点通知可能还在路上，按键在哪个窗口响的，操作就冲着哪个窗口
    fn();
  }, { allowInInput: true });
  /** 面板、设置、侧边栏只有主窗口有，先把它叫到前面 */
  const inMain = (fn: () => void) => () => { if (me) store.raise(); fn(); };

  on('Mod+T', () => { void store.createWindow(); });
  on('Mod+Shift+T', inMain(() => { void store.reopenClosedWindow(); }));
  on('Mod+Shift+N', inMain(() => { void store.createSession(); }));
  on('Mod+Shift+U', () => { store.jumpToUrgentPane(); });
  on('Ctrl+B', () => { st.keyMode = 'leader'; });
  on('Mod+D', () => { void store.splitActivePane('right'); });
  on('Mod+Shift+D', () => { void store.splitActivePane('below'); });
  on('Mod+Shift+Enter', () => store.toggleZoom());
  on('Mod+W', () => { void store.requestClosePane(store.activePaneId.value, 'key'); });
  on('Mod+ArrowUp', () => store.jumpToPrompt(-1));
  on('Mod+ArrowDown', () => store.jumpToPrompt(1));
  on('Mod+B', inMain(() => {
    st.prefs.sidebarOpen = !st.prefs.sidebarOpen;
    store.savePrefs();
  }));
  on('Ctrl+Mod+F', () => { void (me ? win.setFullscreen() : store.toggleFullscreen()); });
  on('Mod+K', inMain(() => { st.switcherOpen = true; }));
  on('Mod+Shift+P', inMain(() => { st.commandOpen = true; }));
  on('Mod+F', () => store.openFind(me));
  on('Mod+,', inMain(() => { st.settingsOpen = true; }));
  on('Mod+=', () => store.setFontSize(st.prefs.fontSize + 1));
  on('Mod+-', () => store.setFontSize(st.prefs.fontSize - 1));
  on('Mod+0', () => store.setFontSize(13));
  on('Mod+Alt+ArrowLeft', () => store.navigateAdjacent('left'));
  on('Mod+Alt+ArrowRight', () => store.navigateAdjacent('right'));
  on('Mod+Alt+ArrowUp', () => store.navigateAdjacent('up'));
  on('Mod+Alt+ArrowDown', () => store.navigateAdjacent('down'));

  function onKeydown(e: KeyEvent): void {
    const mode = st.keyMode;
    if (!mode || st.frontId !== me) return;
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
      else if (low === 'x') void store.requestClosePane(store.activePaneId.value, 'key');
      else if (low === 'r') st.keyMode = 'resize';
      else if (low === 'u') store.jumpToUrgentPane();
      else if (low === 'm') void store.openWorkspaceReadmePreview();
      else if (low === 'd') void store.openDiffPreviewPane();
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
