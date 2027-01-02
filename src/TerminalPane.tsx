// 终端窗格组件（<TerminalPane>）：
// - 对标 Superlogical Rex 1:1 圆角卡片窗格与内联微型动作栏（向右分屏 / 向下分屏 / 画中画悬浮 PiP / 最大化缩放 / 关闭），
//   支持 Compact（无分割线沉浸内联顶栏）与 Comfortable（带分支、耗时、端口状态条）双形态；
// - 支持按住窗格标题栏跨分屏五向磁吸停靠、外边缘跨列切分、画中画自由拖拽/右下角缩放以及向上拖入顶部胶囊栏变身为独立标签页。
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type PropType } from 'vue';
import { basename, pty, type PtyTheme } from '@kuaw/native';
import { Terminal, Text, View, type DragEvent, type TerminalHandle } from '@kuaw/vue';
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
    floating: { type: Boolean, default: false },
    minimized: { type: Boolean, default: false },
    /** 当前窗口存在多个窗格时为 true（支持拖拽重排并对非活跃平铺窗格做柔和暗化） */
    split: { type: Boolean, default: false },
    onHeaderDrag: { type: Function as PropType<(paneId: number, e: DragEvent) => void>, default: undefined },
    onResizeDrag: { type: Function as PropType<(paneId: number, e: DragEvent) => void>, default: undefined },
  },
  setup(p) {
    const term = ref<TerminalHandle | null>(null);
    const dropOver = shallowRef(false);
    const titleHover = shallowRef(false);
    const titleDragging = shallowRef(false);
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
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
    const take = (delayMs = 0) => {
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = undefined;
      }
      if (active.value && !covered.value && !p.minimized) {
        if (delayMs > 0) {
          focusTimer = setTimeout(() => {
            focusTimer = undefined;
            if (active.value && !covered.value && !p.minimized && !st.findOpen) term.value?.focus();
          }, delayMs);
        } else {
          void nextTick(() => term.value?.focus());
        }
      }
    };
    onMounted(() => take(0));
    onBeforeUnmount(() => {
      if (focusTimer) clearTimeout(focusTimer);
    });
    watch(
      [active, covered, () => p.minimized, () => st.settingsOpen] as const,
      ([, nowCovered, , nowSettings], oldVal) => {
        // 仅在关闭大型设置弹窗时延后 115ms 恢复终端焦点，避开弹窗 105ms 离场动画；其余浮层（命令面板/查找栏）保持即时焦点切换
        const fromSettingsClose = Boolean(oldVal && oldVal[3] && !nowSettings && !nowCovered);
        take(fromSettingsClose ? 115 : 0);
      },
    );
    watch(() => st.findOpen, open => {
      if (open) {
        if (focusTimer) {
          clearTimeout(focusTimer);
          focusTimer = undefined;
        }
      } else {
        take(0);
      }
    });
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
        { id: 'float', label: p.floating ? '归位至平铺分屏' : '弹出为画中画悬浮窗格 (PiP)', icon: 'copy', shortcut: 'Ctrl+B F', onSelect: () => { p.store.toggleFloatPane(p.paneId); } },
        ...(p.split || p.floating
          ? [{ id: 'promote-tab', label: '提升为独立顶部标签页', icon: 'arrowUp' as const, onSelect: () => { p.store.promotePaneToTab(p.tab.id, p.paneId); } }]
          : []),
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
      const canDragPane = !p.zoomed && Boolean(p.onHeaderDrag);
      const showDragCue = canDragPane && st.prefs.interactionFeedback && (titleHover.value || titleDragging.value);
      const showMultiControls = p.split || p.floating || p.zoomed;
      const borderCls = p.floating ? 'border-1 border-line shadow-lg' : 'border-1 border-line';
      const headerCls = comfortable
        ? 'row items-center justify-between gap-6 pl-4 pr-10 h-26 rounded-t-7 bg-panel'
        : 'row items-center justify-between gap-6 pl-4 pr-10 h-26';

      return (
        <ContextMenu items={menu()} class="col grow">
          <View
            class={`relative col grow rounded-8 bg-termBg ${borderCls}`}
            onFileDragOver={() => { dropOver.value = true; }}
            onFileDragLeave={() => { dropOver.value = false; }}
            onFileDrop={ev => { dropOver.value = false; void p.store.dropFilesToPane(p.paneId, ev.paths); }}
          >
            {/* Rex 风格内联窗格顶栏（左侧紧凑标题拖拽胶囊 [✥ + 标题]，右侧分屏 / 悬浮 PiP / 缩放 / 关闭微型按钮） */}
            <View
              class={headerCls}
              onClick={() => { if (!active.value) p.store.focusPane(p.paneId); }}
            >
              <View
                class="row items-center gap-6 grow"
                style={{ width: 0 }}
              >
                <View
                  draggable={canDragPane}
                  onMouseenter={() => { titleHover.value = true; }}
                  onMouseleave={() => { titleHover.value = false; }}
                  onDrag={canDragPane ? (e: DragEvent) => {
                    if (e.phase === 0) titleDragging.value = true;
                    else if (e.phase === 2 || e.phase === 3) titleDragging.value = false;
                    p.onHeaderDrag?.(p.paneId, e);
                  } : undefined}
                  hoverClass={canDragPane && st.prefs.interactionFeedback ? 'bg-tabHover' : undefined}
                  class={`row items-center gap-5 px-7 h-20 rounded-10 ${titleDragging.value && st.prefs.interactionFeedback ? 'bg-tabHover' : ''}`}
                >
                  {showDragCue ? (
                    <UiIcon name="move" size={12} class="text-text" />
                  ) : comfortable ? (
                    <View class={`w-7 h-7 rounded-4 ${m?.alive ? (stateDotClass(m.agentState) || (active.value ? 'bg-accent' : 'bg-muted')) : 'bg-muted'}`} />
                  ) : (
                    <UiIcon
                      name="terminal"
                      size={12}
                      class={m?.agentState === 'blocked' || m?.agentState === 'attention' ? 'text-warning' : active.value ? 'text-text' : 'text-muted'}
                    />
                  )}
                  <Text class={`text-11 ${showDragCue || active.value ? 'bold text-text' : 'text-muted'} ellipsis max-w-220`}>
                    {m?.title || basename(m?.cwd ?? '') || `终端 #${p.paneId}`}
                  </Text>
                </View>
                {comfortable && m?.gitBranch ? (
                  <Text class="text-10 mono text-muted ellipsis max-w-120">{m.gitBranch}</Text>
                ) : null}
                {comfortable && durSec ? (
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

              <View class="row items-center gap-2">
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
                <View
                  role="button"
                  ariaLabel="向下分屏"
                  class="row items-center justify-center w-20 h-20 rounded-4"
                  hoverClass="bg-control"
                  activeClass="bg-select"
                  onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.focusPane(p.paneId); void p.store.splitActivePane('below'); }}
                >
                  <UiIcon name="splitVertical" size={11} class="text-muted" />
                </View>
                {showMultiControls ? (
                  <View
                    role="button"
                    ariaLabel={p.floating ? '归位至平铺分屏' : '弹出为画中画浮窗'}
                    class={`row items-center justify-center w-20 h-20 rounded-4 ${p.floating ? 'bg-select' : ''}`}
                    hoverClass="bg-control"
                    activeClass="bg-select"
                    onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.toggleFloatPane(p.paneId); }}
                  >
                    <UiIcon name="copy" size={11} class={p.floating ? 'text-accent' : 'text-muted'} />
                  </View>
                ) : null}
                {showMultiControls ? (
                  <View
                    role="button"
                    ariaLabel={p.zoomed ? '还原分屏' : '最大化窗格'}
                    class={`row items-center justify-center w-20 h-20 rounded-4 ${p.zoomed ? 'bg-select' : ''}`}
                    hoverClass="bg-control"
                    activeClass="bg-select"
                    onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.toggleZoom(p.paneId); }}
                  >
                    <UiIcon name={p.zoomed ? 'minimize' : 'maximize'} size={11} class={p.zoomed ? 'text-accent' : 'text-muted'} />
                  </View>
                ) : null}
                {p.floating && !p.zoomed ? (
                  <View
                    role="button"
                    ariaLabel={p.minimized ? '展开画中画浮窗' : '折叠画中画浮窗'}
                    class="row items-center justify-center w-20 h-20 rounded-4"
                    hoverClass="bg-control"
                    activeClass="bg-select"
                    onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.toggleMinimizeFloatPane(p.paneId); }}
                  >
                    <UiIcon name={p.minimized ? 'chevronUp' : 'minus'} size={11} class="text-muted" />
                  </View>
                ) : null}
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
              </View>
            </View>

            {comfortable ? <View class="h-1 bg-line" /> : null}

            {!p.minimized && m && m.progressState > 0 ? (
              <Progress value={m.progressState === 3 ? 65 : m.progressPct} height={2} tone={m.progressState === 2 ? 'danger' : m.progressState === 4 ? 'warning' : 'accent'} />
            ) : null}

            {!p.minimized ? (
              <Terminal
                ref={term as any}
                paneId={p.paneId}
                fontFamily={st.prefs.fontFamily}
                fontSize={st.prefs.fontSize}
                lineHeight={st.prefs.lineHeight}
                padding={8}
                dim={p.split && !p.floating && !p.zoomed && !active.value ? 0.32 : 0}
                theme={theme.value}
                leader={p.store.shortcutFor('pane.leader')}
                appKeys={APP_KEYS}
                cursorShape={st.prefs.cursorShape}
                cursorBlink={st.prefs.cursorBlink}
                cursorGlide={p.store.effectiveCursorGlideMs.value}
                smoothScroll={st.prefs.smoothScroll}
                ariaLabel={`终端 ${p.paneId}`}
                class="grow mx-2 mb-3"
                onFocus={() => { if (!active.value) p.store.focusPane(p.paneId); }}
                onLink={(url, info) => { void p.store.openTerminalLink(url, info); }}
                onPaste={txt => p.store.handleTerminalPaste(p.paneId, txt)}
              />
            ) : null}

            {!p.minimized && (note || dropOver.value) ? (
              <View floating class="row justify-end items-start p-10 gap-6">
                <View class="row items-center gap-6 px-10 h-26 rounded-6 bg-panel border-1 border-line shadow-sm">
                  {dropOver.value ? <UiIcon name="folderOpen" size={12} class="text-accent" /> : <View class={`w-7 h-7 rounded-4 ${m?.alive ? stateDotClass(m.agentState) : 'bg-muted'}`} />}
                  <Text class="text-12 text-text ellipsis max-w-320">{dropOver.value ? '松开后把路径粘贴进来' : note}</Text>
                </View>
              </View>
            ) : null}

            {/* 画中画悬浮窗格右下角无级缩放手柄 */}
            {p.floating && !p.minimized && !p.zoomed && p.onResizeDrag ? (
              <View
                draggable
                role="button"
                ariaLabel="缩放画中画悬浮窗格"
                class="absolute row items-end justify-end p-2 w-16 h-16"
                style={{ right: 1, bottom: 1, zIndex: 5 }}
                onDrag={(e: DragEvent) => p.onResizeDrag?.(p.paneId, e)}
              >
                <View class="w-6 h-6 rounded-2 border-1 border-muted" />
              </View>
            ) : null}
          </View>
        </ContextMenu>
      );
    };
  },
});
