// 终端窗格组件（<TerminalPane>）：
// - 支持 Compact（沉浸无工具栏，仅在智能体待处理或检测到本地开发监听端口时浮出右上角轻量胶囊）与 Comfortable（顶部 26px 原生状态与端口快捷栏，支持按住跨分屏拖拽停靠）双形态；
// - 屏幕内容、键盘、输入法、选字、滚动全部由 <Terminal> 在 C 微内核里直接渲染处理。
import { computed, defineComponent, nextTick, onMounted, ref, shallowRef, watch, type PropType } from 'vue';
import { basename, pty, type PtyTheme } from '@kuaw/native';
import { Terminal, Text, Tooltip, View, type DragEvent, type TerminalHandle } from '@kuaw/vue';
import { ContextMenu, Progress, Tag, UiIcon, type UiMenuItem } from '@kuaw/ui';
import { APP_KEYS } from './keymap.ts';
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
    onHeaderDrag: { type: Function as PropType<(paneId: number, e: DragEvent) => void>, default: undefined },
  },
  setup(p) {
    const term = ref<TerminalHandle | null>(null);
    const dropOver = shallowRef(false);
    const st = p.store.state;
    const theme = computed<PtyTheme>(() => {
      const t = p.store.currentThemeObj.value;
      return { foreground: t.foreground, background: t.background, cursor: t.cursor, selection: t.selection, palette: t.ansi };
    });
    const active = computed(() => p.tab.activePaneId === p.paneId);
    const covered = computed(() => !p.tab.away && (
      st.commandOpen || st.switcherOpen || st.settingsOpen || st.diagnosticsOpen ||
      Boolean(st.renameTarget) || Boolean(st.pasteReview) || Boolean(st.closeConfirm)
    ));
    const take = () => { if (active.value && !covered.value) void nextTick(() => term.value?.focus()); };
    onMounted(take);
    watch([active, covered], take);
    watch(() => st.findOpen, open => { if (!open) take(); });
    watch(() => st.keyMode !== '' || covered.value, hold => {
      if (p.store.activePaneId.value === p.paneId) void pty.holdKeys(p.paneId, hold);
    }, { flush: 'sync' });

    const on = (fn: () => void) => () => { p.store.focusPane(p.paneId); fn(); };
    const menu = (): UiMenuItem[] => {
      const snap = st.panes[p.paneId];
      const portItems: UiMenuItem[] = (snap?.ports ?? []).map(port => ({
        id: `port-${port}`,
        label: `在浏览器打开本地端口 :${port}`,
        icon: 'externalLink',
        onSelect: () => p.store.openLocalPort(port),
      }));
      return [
        { id: 'copy', label: '复制', icon: 'copy', shortcut: p.store.shortcutFor('view.copy') || 'Mod+C', onSelect: () => { void term.value?.copy().then(ok => { if (!ok) void p.store.copyPaneCapture(p.paneId); }); } },
        { id: 'paste', label: '粘贴（支持剪贴板截图）', icon: 'terminal', shortcut: 'Mod+V', onSelect: () => { void term.value?.paste(); } },
        ...(portItems.length > 0 ? [{ separator: true } as const, ...portItems] : []),
        { separator: true },
        { id: 'split-right', label: '向右分屏', icon: 'splitHorizontal', shortcut: p.store.shortcutFor('pane.splitRight'), onSelect: on(() => { void p.store.splitActivePane('right'); }) },
        { id: 'split-down', label: '向下分屏', icon: 'splitVertical', shortcut: p.store.shortcutFor('pane.splitDown'), onSelect: on(() => { void p.store.splitActivePane('below'); }) },
        { id: 'preview-doc', label: '右侧分屏预览 README / 文档', icon: 'fileCode', shortcut: 'Ctrl+B M', onSelect: on(() => { void p.store.openWorkspaceReadmePreview('right'); }) },
        { id: 'preview-diff', label: '右侧分屏预览 Git Diff', icon: 'gitBranch', shortcut: 'Ctrl+B D', onSelect: on(() => { void p.store.openDiffPreviewPane(undefined, { side: 'right' }); }) },
        { id: 'zoom', label: p.zoomed ? '还原分屏' : '最大化窗格', icon: p.zoomed ? 'minimize' : 'maximize', shortcut: p.store.shortcutFor('pane.zoom'), onSelect: () => p.store.toggleZoom(p.paneId) },
        { separator: true },
        { id: 'prev-prompt', label: '上一条命令', icon: 'chevronUp', shortcut: p.store.shortcutFor('pane.prevPrompt'), onSelect: on(() => p.store.jumpToPrompt(-1)) },
        { id: 'next-prompt', label: '下一条命令', icon: 'chevronDown', shortcut: p.store.shortcutFor('pane.nextPrompt'), onSelect: on(() => p.store.jumpToPrompt(1)) },
        { id: 'reveal', label: '在文件管理器中显示目录', icon: 'folderOpen', onSelect: () => { void p.store.revealPaneCwd(p.paneId); } },
        { id: 'diagnostics', label: '运行时与监听端口诊断…', icon: 'activity', shortcut: 'Ctrl+B I', onSelect: () => { if (p.tab.away) p.store.raise(); st.diagnosticsOpen = true; } },
        { id: 'away', label: p.tab.away ? '标签放回主窗口' : '标签搬到单独的窗口', icon: p.tab.away ? 'minimize' : 'maximize', shortcut: 'Ctrl+B W', onSelect: () => p.store.toggleAway(p.tab.id) },
        { separator: true },
        { id: 'close', label: '关闭窗格', icon: 'trash', shortcut: p.store.shortcutFor('pane.close'), danger: true, onSelect: () => { void p.store.requestClosePane(p.paneId, 'ui'); } },
      ];
    };

    return () => {
      const m = st.panes[p.paneId];
      const who = m?.agentName || '程序';
      const note = !m ? '' : !m.alive ? `进程已退出（${m.exitCode}）`
        : m.agentState === 'blocked' || m.agentState === 'attention' ? `${who} 在等你${m.agentSummary ? `：${m.agentSummary}` : ''}`
          : m.agentState === 'error' ? `${who} 出错了${m.agentSummary ? `：${m.agentSummary}` : ''}` : '';
      const ports = m?.ports ?? [];
      const comfortable = st.prefs.paneStyle === 'comfortable';
      const durSec = m && m.lastCommandMs >= 1000 ? `${(m.lastCommandMs / 1000).toFixed(1)}s` : '';
      const canDragPane = p.split && !p.zoomed && Boolean(p.onHeaderDrag);

      return (
        <ContextMenu items={menu()} class="col grow">
          <View
            class="col grow bg-termBg"
            onFileDragOver={() => { dropOver.value = true; }}
            onFileDragLeave={() => { dropOver.value = false; }}
            onFileDrop={ev => { dropOver.value = false; void p.store.dropFilesToPane(p.paneId, ev.paths); }}
          >
            {comfortable ? (
              <View
                class={`row items-center justify-between gap-8 px-10 h-26 bg-panel border-1 ${p.split && active.value ? 'border-accent' : 'border-line'}`}
                onClick={() => { if (!active.value) p.store.focusPane(p.paneId); }}
              >
                <View
                  draggable={canDragPane}
                  onDrag={canDragPane ? (e: DragEvent) => p.onHeaderDrag?.(p.paneId, e) : undefined}
                  class="row items-center gap-6 grow"
                >
                  <View class={`w-7 h-7 rounded-4 ${m?.alive ? (stateDotClass(m.agentState) || (active.value ? 'bg-accent' : 'bg-muted')) : 'bg-muted'}`} />
                  <Text class="text-11 bold text-text ellipsis max-w-180">
                    {m?.title || basename(m?.cwd ?? '') || `终端 #${p.paneId}`}
                  </Text>
                  {m?.gitBranch ? (
                    <Text class="text-10 mono text-muted ellipsis max-w-120">{m.gitBranch}</Text>
                  ) : null}
                  {durSec ? (
                    <Tag tone="neutral" size="sm" mono label={durSec} />
                  ) : null}
                  {ports.map(port => (
                    <View
                      key={port}
                      role="button"
                      ariaLabel={`打开本地端口 ${port}`}
                      onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.openLocalPort(port); }}
                    >
                      <Tag tone="success" size="sm" mono label={`:${port}`} />
                    </View>
                  ))}
                </View>

                <View class="row items-center gap-4">
                  <Tooltip content="向右分屏">
                    <View
                      role="button"
                      ariaLabel="向右分屏"
                      class="row items-center justify-center w-20 h-20 rounded-4"
                      hoverClass="bg-control"
                      activeClass="bg-select"
                      onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.focusPane(p.paneId); void p.store.splitActivePane('right'); }}
                    >
                      <UiIcon name="splitHorizontal" size={11} class="text-muted" />
                    </View>
                  </Tooltip>
                  <Tooltip content={p.zoomed ? '还原分屏' : '最大化窗格'}>
                    <View
                      role="button"
                      ariaLabel={p.zoomed ? '还原分屏' : '最大化窗格'}
                      class="row items-center justify-center w-20 h-20 rounded-4"
                      hoverClass="bg-control"
                      activeClass="bg-select"
                      onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.toggleZoom(p.paneId); }}
                    >
                      <UiIcon name={p.zoomed ? 'minimize' : 'maximize'} size={11} class="text-muted" />
                    </View>
                  </Tooltip>
                  <Tooltip content="关闭窗格">
                    <View
                      role="button"
                      ariaLabel="关闭窗格"
                      class="row items-center justify-center w-20 h-20 rounded-4"
                      hoverClass="bg-control"
                      activeClass="bg-dangerBg"
                      onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); void p.store.requestClosePane(p.paneId, 'ui'); }}
                    >
                      <UiIcon name="close" size={11} class="text-muted" />
                    </View>
                  </Tooltip>
                </View>
              </View>
            ) : null}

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
              leader={p.store.shortcutFor('pane.leader')}
              appKeys={APP_KEYS}
              cursorShape={st.prefs.cursorShape}
              cursorBlink={st.prefs.cursorBlink}
              cursorGlide={p.store.effectiveCursorGlideMs.value}
              smoothScroll={st.prefs.smoothScroll}
              ariaLabel={`终端 ${p.paneId}`}
              class="grow"
              onFocus={() => { if (!active.value) p.store.focusPane(p.paneId); }}
              onLink={(url, info) => { void p.store.openTerminalLink(url, info); }}
              onPaste={txt => p.store.handleTerminalPaste(p.paneId, txt)}
            />

            {note || dropOver.value || (!comfortable && ports.length > 0) ? (
              <View floating class="row justify-end items-start p-10 gap-6">
                {!comfortable && ports.map(port => (
                  <View
                    key={port}
                    role="button"
                    ariaLabel={`打开本地端口 ${port}`}
                    onClick={() => p.store.openLocalPort(port)}
                  >
                    <Tag tone="success" size="sm" mono label={`:${port}`} />
                  </View>
                ))}
                {note || dropOver.value ? (
                  <View class="row items-center gap-6 px-10 h-26 rounded-6 bg-panel">
                    {dropOver.value ? <UiIcon name="folderOpen" size={12} class="text-accent" /> : <View class={`w-7 h-7 rounded-4 ${m?.alive ? stateDotClass(m.agentState) : 'bg-muted'}`} />}
                    <Text class="text-12 text-text ellipsis max-w-320">{dropOver.value ? '松开后把路径粘贴进来' : note}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </ContextMenu>
      );
    };
  },
});
