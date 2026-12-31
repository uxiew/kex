// 一个终端窗格：整块都是终端本身，没有工具栏。操作在右键菜单、快捷键和命令面板里；状态只在需要人注意时浮出来一小条。
// 屏幕内容、键盘、输入法、选字、滚动都由 <Terminal> 在 C 里处理，这里只管焦点、菜单和提示。
import { computed, defineComponent, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import { pty, Terminal, Text, View, type PtyTheme, type TerminalHandle } from '@kuaw/vue';
import { ContextMenu, Progress, UiIcon, type UiMenuItem } from '@kuaw/ui';
import { APP_KEYS, chord } from './keymap.ts';
import { stateDotClass, type NexStore, type NexWindow } from './store.ts';

export const TerminalPane = defineComponent({
  name: 'TerminalPane',
  props: {
    paneId: { type: Number, required: true },
    tab: { type: Object as () => NexWindow, required: true },
    store: { type: Object as () => NexStore, required: true },
    zoomed: { type: Boolean, default: false },
    /** 旁边还有别的窗格：没焦点的要压暗，不然看不出按键会进哪一个 */
    split: { type: Boolean, default: false },
  },
  setup(p) {
    const term = ref<TerminalHandle | null>(null);
    const dropOver = shallowRef(false);
    const st = p.store.state;
    const theme = computed<PtyTheme>(() => {
      const t = p.store.currentThemeObj.value;
      return { foreground: t.foreground, background: t.background, cursor: t.cursor, selection: t.selection, palette: t.ansi };
    });
    const active = computed(() => p.tab.activePaneId === p.paneId); // 每个窗口各有一个
    const covered = computed(() => !p.tab.away && (
      st.commandOpen || st.switcherOpen || st.settingsOpen ||
      Boolean(st.renameTarget) || Boolean(st.pasteReview) || Boolean(st.closeConfirm)
    )); // 弹窗都开在主窗口，挡不到单独窗口
    const take = () => { if (active.value && !covered.value) void nextTick(() => term.value?.focus()); };
    onMounted(take);
    watch([active, covered], take); // 切到这个窗格，或者挡着它的弹窗关了：键盘还给终端
    watch(() => st.findOpen, open => { if (!open) take(); }); // 查找栏不挡终端：开着时照样能分屏、切窗格，只在关掉时把键盘还回来
    // 前缀键和调尺寸期间键盘归应用。必须同步触发：按键来得快时，模式可能在同一拍里开了又关，攒着处理就漏掉"还回去"那次
    watch(() => st.keyMode, m => { if (p.store.activePaneId.value === p.paneId) void pty.holdKeys(p.paneId, m !== ''); }, { flush: 'sync' });

    const on = (fn: () => void) => () => { p.store.focusPane(p.paneId); fn(); };
    const menu = (): UiMenuItem[] => [
      { id: 'copy', label: '复制', icon: 'copy', shortcut: chord('Mod+C'), onSelect: () => { void term.value?.copy().then(ok => { if (!ok) void p.store.copyPaneCapture(p.paneId); }); } },
      { id: 'paste', label: '粘贴（支持剪贴板截图）', icon: 'terminal', shortcut: chord('Mod+V'), onSelect: () => { void term.value?.paste(); } },
      { separator: true },
      { id: 'split-right', label: '向右分屏', icon: 'splitHorizontal', shortcut: chord('Mod+D'), onSelect: on(() => { void p.store.splitActivePane('right'); }) },
      { id: 'split-down', label: '向下分屏', icon: 'splitVertical', shortcut: chord('Mod+Shift+D'), onSelect: on(() => { void p.store.splitActivePane('below'); }) },
      { id: 'preview-doc', label: '右侧分屏预览 README / 文档', icon: 'fileCode', shortcut: 'Ctrl+B M', onSelect: on(() => { void p.store.openWorkspaceReadmePreview('right'); }) },
      { id: 'preview-diff', label: '右侧分屏预览 Git Diff', icon: 'gitBranch', shortcut: 'Ctrl+B D', onSelect: on(() => { void p.store.openDiffPreviewPane(undefined, { side: 'right' }); }) },
      { id: 'zoom', label: p.zoomed ? '还原分屏' : '最大化窗格', icon: p.zoomed ? 'minimize' : 'maximize', shortcut: chord('Mod+Shift+Enter'), onSelect: () => p.store.toggleZoom(p.paneId) },
      { separator: true },
      { id: 'prev-prompt', label: '上一条命令', icon: 'chevronUp', shortcut: chord('Mod+↑'), onSelect: on(() => p.store.jumpToPrompt(-1)) },
      { id: 'next-prompt', label: '下一条命令', icon: 'chevronDown', shortcut: chord('Mod+↓'), onSelect: on(() => p.store.jumpToPrompt(1)) },
      { id: 'reveal', label: '在文件管理器中显示目录', icon: 'folderOpen', onSelect: () => { void p.store.revealPaneCwd(p.paneId); } },
      { id: 'away', label: p.tab.away ? '标签放回主窗口' : '标签搬到单独的窗口', icon: p.tab.away ? 'minimize' : 'maximize', shortcut: 'Ctrl+B W', onSelect: () => p.store.toggleAway(p.tab.id) },
      { separator: true },
      { id: 'close', label: '关闭窗格', icon: 'trash', shortcut: chord('Mod+W'), danger: true, onSelect: () => { void p.store.requestClosePane(p.paneId, 'ui'); } },
    ];

    return () => {
      const m = st.panes[p.paneId];
      const who = m?.agentName || '程序';
      const note = !m ? '' : !m.alive ? `进程已退出（${m.exitCode}）`
        : m.agentState === 'blocked' || m.agentState === 'attention' ? `${who} 在等你${m.agentSummary ? `：${m.agentSummary}` : ''}`
          : m.agentState === 'error' ? `${who} 出错了${m.agentSummary ? `：${m.agentSummary}` : ''}` : '';
      return (
        <ContextMenu items={menu()} class="col grow">
          <View
            class="col grow bg-termBg"
            onFileDragOver={() => { dropOver.value = true; }}
            onFileDragLeave={() => { dropOver.value = false; }}
            onFileDrop={ev => { dropOver.value = false; void p.store.dropFilesToPane(p.paneId, ev.paths); }}
          >
            {m && m.progressState > 0 ? (
              <Progress value={m.progressState === 3 ? 65 : m.progressPct} height={2} tone={m.progressState === 2 ? 'danger' : m.progressState === 4 ? 'warning' : 'accent'} />
            ) : null}
            <Terminal
              ref={term as any}
              paneId={p.paneId}
              fontFamily={st.prefs.fontFamily}
              fontSize={st.prefs.fontSize}
              lineHeight={st.prefs.lineHeight}
              padding={10}
              dim={p.split && !active.value ? 0.4 : 0}
              theme={theme.value}
              leader="Ctrl+B"
              appKeys={APP_KEYS}
              ariaLabel={`终端 ${p.paneId}`}
              class="grow"
              onFocus={() => { if (!active.value) p.store.focusPane(p.paneId); }}
              onLink={(url, info) => { void p.store.openTerminalLink(url, info); }}
              onPaste={txt => p.store.handleTerminalPaste(p.paneId, txt)}
            />
            {note || dropOver.value ? (
              <View floating class="row justify-end items-start p-10">{/* 铺满整个窗格只为靠右；没有事件处理，点击会穿过去落到终端上 */}
                <View class="row items-center gap-6 px-10 h-26 rounded-6 bg-panel">
                {dropOver.value ? <UiIcon name="folderOpen" size={12} class="text-accent" /> : <View class={`w-7 h-7 rounded-4 ${m?.alive ? stateDotClass(m.agentState) : 'bg-muted'}`} />}
                <Text class="text-12 text-text ellipsis max-w-320">{dropOver.value ? '松开后把路径粘贴进来' : note}</Text>
                </View>
              </View>
            ) : null}
          </View>
        </ContextMenu>
      );
    };
  },
});
