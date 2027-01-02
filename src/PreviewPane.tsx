// 分屏树内的原生非 PTY 混排预览窗格（<PreviewPane>）：
// - 支持 Markdown 富文本排版（含标题导航、代码块一键复制或发送到相邻终端、表格、清单、本地图片、相对链接点击跳转）；
// - 支持基于 @kuaw/ui <DiffView> 的 Git Diff 双模实时对比（未提交工作区变更 vs HEAD 最近一次提交，支持 单栏 Unified / 双栏 Split 切换与持久化、词元 LCS 词级差异高亮、长上下文折叠及行点击直达编辑器）；
// - 支持带行号源码着色与剪贴板/本地截图查看，并在磁盘文件修改后自动热重载。
import { computed, defineComponent, onBeforeUnmount, onMounted, shallowRef, type PropType } from 'vue';
import { clipboard, dirname, extname, fs, joinPath } from '@kuaw/native';
import {
  highlightMatches, Image, Input, RichText, ScrollView, Text, View, type DragEvent,
} from '@kuaw/vue';
import {
  Badge, ContextMenu, DiffView, Empty, SegmentedControl, UiButton, UiIcon, useToast,
  type DiffViewMode, type SegmentOption, type UiMenuItem,
} from '@kuaw/ui';
import { chord } from './keymap.ts';
import {
  detectArtifactKind, highlightSourceBlock, parseMarkdownDocument, parseUnifiedDiff,
} from './preview.ts';
import type { NexStore, NexWindow } from './store.ts';

const DIFF_SCOPE_OPTIONS: readonly SegmentOption<'worktree' | 'head'>[] = [
  { label: '工作区变更', value: 'worktree' },
  { label: 'HEAD 提交', value: 'head' },
];

const DIFF_MODE_OPTIONS: readonly SegmentOption<DiffViewMode>[] = [
  { label: '单栏', value: 'unified', icon: 'list' },
  { label: '双栏', value: 'split', icon: 'columns' },
];

export const PreviewPane = defineComponent({
  name: 'PreviewPane',
  props: {
    paneId: { type: Number, required: true },
    tab: { type: Object as () => NexWindow, required: true },
    store: { type: Object as () => NexStore, required: true },
    zoomed: { type: Boolean, default: false },
    floating: { type: Boolean, default: false },
    minimized: { type: Boolean, default: false },
    split: { type: Boolean, default: false },
    onHeaderDrag: { type: Function as PropType<(paneId: number, e: DragEvent) => void>, default: undefined },
    onResizeDrag: { type: Function as PropType<(paneId: number, e: DragEvent) => void>, default: undefined },
  },
  setup(p) {
    const toast = useToast();
    const filterQuery = shallowRef('');
    const titleHover = shallowRef(false);
    const titleDragging = shallowRef(false);
    let watchTimer: ReturnType<typeof setInterval> | undefined;

    const meta = computed(() => p.store.state.previews[p.paneId]);
    const active = computed(() => p.tab.activePaneId === p.paneId);
    const kind = computed(() => {
      const m = meta.value;
      if (!m) return 'markdown';
      if (m.mode === 'diff') return 'diff';
      return detectArtifactKind(m.target);
    });

    const mdBlocks = computed(() => {
      const m = meta.value;
      if (!m || kind.value !== 'markdown') return [];
      return parseMarkdownDocument(m.content, filterQuery.value);
    });

    const diffDoc = computed(() => {
      const m = meta.value;
      if (!m || kind.value !== 'diff') return null;
      return parseUnifiedDiff(m.content);
    });

    const codeModel = computed(() => {
      const m = meta.value;
      if (!m || kind.value !== 'code') return { lines: [] as { no: number; text: string }[], fullText: '', spans: [] };
      const raw = m.content.replace(/\r\n/g, '\n');
      const allLines = raw.split('\n').slice(0, 1500);
      const clipped = allLines.join('\n');
      const spans = highlightSourceBlock(clipped, extname(m.target));
      if (filterQuery.value.trim()) spans.push(...highlightMatches(clipped, filterQuery.value.trim()));
      return {
        lines: allLines.map((text, idx) => ({ no: idx + 1, text })),
        fullText: clipped,
        spans,
      };
    });

    onMounted(() => {
      watchTimer = setInterval(() => {
        const m = meta.value;
        if (!m || m.mode !== 'file') return;
        const st = fs.stat(m.target);
        if (st && st.mtimeMs !== m.mtimeMs) {
          void p.store.reloadPreviewPane(p.paneId);
        }
      }, 900);
    });

    onBeforeUnmount(() => {
      if (watchTimer) clearInterval(watchTimer);
    });

    function activate() {
      if (!active.value) p.store.focusPane(p.paneId);
    }

    async function sendSnippetToSiblingTerminal(code: string) {
      const sent = await p.store.sendSnippetToAdjacentTerminal(p.paneId, code);
      if (sent) toast.success('已将代码片段发送至相邻终端');
      else {
        await clipboard.writeText(code);
        toast.info('当前标签无相邻终端，已复制到剪贴板');
      }
    }

    function handleInlineLink(target: string) {
      const m = meta.value;
      if (!m) return;
      const baseDir = m.mode === 'diff' ? m.target : dirname(m.target);
      if (!/^[a-zA-Z]+:\/\//.test(target) && /\.(md|markdown|png|jpg|jpeg|webp|diff|patch)(#.*)?$/i.test(target)) {
        const clean = target.split('#')[0]!;
        const nextPath = clean.startsWith('/') ? clean : joinPath(baseDir, clean);
        if (fs.exists(nextPath)) {
          void p.store.updatePreviewTarget(p.paneId, nextPath);
          return;
        }
      }
      void p.store.openTerminalLink(target, { paneId: 0, cwd: baseDir });
    }

    const menu = (): UiMenuItem[] => [
      { id: 'refresh', label: '刷新预览内容', icon: 'refresh', onSelect: () => { void p.store.reloadPreviewPane(p.paneId, true); } },
      { id: 'copy', label: '复制全文内容', icon: 'copy', shortcut: chord('Mod+C'), onSelect: () => { void p.store.copyPaneCapture(p.paneId); } },
      ...(kind.value === 'diff'
        ? [{
            id: 'diff-mode',
            label: p.store.state.prefs.diffViewMode === 'split' ? '切换为单栏 Unified 对比' : '切换为双栏 Split 并排对比',
            icon: 'columns' as const,
            onSelect: () => p.store.setDiffViewMode(p.store.state.prefs.diffViewMode === 'split' ? 'unified' : 'split'),
          }]
        : []),
      {
        id: 'edit',
        label: '在外部编辑器中打开',
        icon: 'externalLink',
        disabled: meta.value?.mode === 'diff',
        onSelect: () => {
          const m = meta.value;
          if (m && m.mode === 'file') void p.store.openInConfiguredEditor(m.target, m.line || 0, 0);
        },
      },
      { id: 'reveal', label: '在文件管理器中显示', icon: 'folderOpen', onSelect: () => { void p.store.revealPaneCwd(p.paneId); } },
      { separator: true },
      { id: 'float', label: p.floating ? '归位至平铺分屏' : '弹出为画中画浮窗 (PiP)', icon: 'copy', shortcut: 'Ctrl+B F', onSelect: () => { p.store.toggleFloatPane(p.paneId); } },
      { id: 'zoom', label: p.zoomed ? '还原分屏' : '最大化预览', icon: p.zoomed ? 'minimize' : 'maximize', shortcut: chord('Mod+Shift+Enter'), onSelect: () => p.store.toggleZoom(p.paneId) },
      { id: 'close', label: '关闭预览窗格', icon: 'trash', shortcut: chord('Mod+W'), danger: true, onSelect: () => { void p.store.closePane(p.paneId); } },
    ];

    return () => {
      const m = meta.value;
      if (!m) return <View class="col grow bg-surface" />;

      const baseDir = m.mode === 'diff' ? m.target : dirname(m.target);
      const canDragPane = !p.zoomed && Boolean(p.onHeaderDrag);
      const interactOn = p.store.state.prefs.interactionFeedback;
      const showDragCue = canDragPane && interactOn && (titleHover.value || titleDragging.value);
      const showMultiControls = p.split || p.floating || p.zoomed;

      return (
        <ContextMenu items={menu()} class="col grow">
          <View
            ariaLabel={`预览 ${m.title}`}
            class={`relative col grow rounded-8 bg-surface ${p.floating ? 'border-1 border-line shadow-lg' : 'border-1 border-line'}`}
            onClick={activate}
          >
            {/* 顶部紧凑预览工具栏（按住左侧紧凑标题胶囊 [✥ + 标题] 即可跨窗格拖拽停靠或上拖变标签页） */}
            <View class="row items-center justify-between gap-8 pl-4 pr-10 h-32 rounded-t-7 bg-panel border-b border-line">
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
                  hoverClass={canDragPane && interactOn ? 'bg-tabHover' : undefined}
                  class={`row items-center gap-5 px-8 h-22 rounded-11 ${titleDragging.value && interactOn ? 'bg-tabHover' : ''}`}
                >
                  <UiIcon
                    name={showDragCue ? 'move' : kind.value === 'diff' ? 'gitBranch' : kind.value === 'markdown' ? 'file' : 'fileCode'}
                    size={showDragCue ? 12 : 13}
                    class={showDragCue ? 'text-text' : 'text-accent'}
                  />
                  <Text class="text-12 bold text-text ellipsis max-w-200">{m.title}</Text>
                </View>
                <Badge
                  tone={kind.value === 'diff' ? 'warning' : 'accent'}
                  mono
                  label={kind.value === 'diff' ? 'GIT DIFF' : kind.value.toUpperCase()}
                />
                {kind.value === 'diff' && diffDoc.value ? (
                  <View class="row items-center gap-4">
                    <Badge tone="success" mono label={`+${diffDoc.value.totalAdds}`} />
                    <Badge tone="danger" mono label={`-${diffDoc.value.totalDels}`} />
                  </View>
                ) : null}
              </View>

              <View class="row items-center gap-6">
                {kind.value === 'diff' ? (
                  <SegmentedControl
                    modelValue={p.store.state.prefs.diffViewMode}
                    options={DIFF_MODE_OPTIONS}
                    size="xs"
                    ariaLabel="Diff 单栏或双栏切换"
                    onUpdate:modelValue={v => p.store.setDiffViewMode(v as DiffViewMode)}
                  />
                ) : null}
                {kind.value === 'diff' ? (
                  <SegmentedControl
                    modelValue={m.diffScope}
                    options={DIFF_SCOPE_OPTIONS}
                    size="xs"
                    onUpdate:modelValue={v => { void p.store.setPreviewDiffScope(p.paneId, v as 'worktree' | 'head'); }}
                  />
                ) : null}
                {kind.value !== 'image' ? (
                  <Input
                    value={filterQuery.value}
                    placeholder="过滤 / 高亮…"
                    ariaLabel="预览内容过滤输入框"
                    class="w-116 h-24 px-7 text-11 mono"
                    onInput={(v: string) => { filterQuery.value = v; }}
                  />
                ) : null}
                {m.mode === 'file' ? (
                  <UiButton
                    variant="ghost"
                    size="xs"
                    icon="externalLink"
                    label="编辑"
                    onClick={() => { void p.store.openInConfiguredEditor(m.target, m.line || 0, 0); }}
                  />
                ) : null}
                <UiButton
                  variant="ghost"
                  size="xs"
                  icon="refresh"
                  ariaLabel="刷新预览"
                  onClick={() => { void p.store.reloadPreviewPane(p.paneId, true); }}
                />
                {showMultiControls ? (
                  <UiButton
                    variant={p.floating ? 'secondary' : 'ghost'}
                    size="xs"
                    icon="copy"
                    ariaLabel={p.floating ? '归位至平铺分屏' : '弹出为画中画浮窗'}
                    onClick={() => { p.store.toggleFloatPane(p.paneId); }}
                  />
                ) : null}
                {showMultiControls ? (
                  <UiButton
                    variant={p.zoomed ? 'secondary' : 'ghost'}
                    size="xs"
                    icon={p.zoomed ? 'minimize' : 'maximize'}
                    ariaLabel={p.zoomed ? '还原分屏' : '最大化预览'}
                    onClick={() => { p.store.toggleZoom(p.paneId); }}
                  />
                ) : null}
                <UiButton
                  variant="ghost"
                  size="xs"
                  icon="close"
                  ariaLabel="关闭预览窗格"
                  onClick={() => { void p.store.closePane(p.paneId); }}
                />
              </View>
            </View>

            {/* 内容主体区 */}
            {m.loading ? (
              <View class="col grow items-center justify-center p-20">
                <Text class="text-12 text-muted">正在加载预览内容…</Text>
              </View>
            ) : m.error ? (
              <View class="col grow items-center justify-center p-20">
                <Empty icon="alertTriangle" title="无法读取预览目标" description={m.error} />
              </View>
            ) : kind.value === 'image' ? (
              <View class="col grow items-center justify-center p-16 gap-10 rounded-b-7 bg-termBg">
                <Image src={m.target} fit="contain" alt={m.title} class="grow" />
                <Text selectable class="text-11 mono text-muted">{m.target}</Text>
              </View>
            ) : kind.value === 'markdown' ? (
              <ScrollView selectable class="col grow p-16 gap-10">
                {mdBlocks.value.map((blk, idx) => {
                  if (blk.kind === 'frontmatter') {
                    return (
                      <View key={idx} class="col gap-4 p-10 rounded-6 bg-panel border-1 border-line">
                        {blk.entries.map((e, ei) => (
                          <View key={ei} class="row items-baseline gap-8">
                            <Text class="text-11 mono bold text-accent">{`${e.key}:`}</Text>
                            <Text class="text-12 text-text wrap grow">{e.value}</Text>
                          </View>
                        ))}
                      </View>
                    );
                  }
                  if (blk.kind === 'heading') {
                    const cls = blk.level === 1
                      ? 'text-18 bold text-text pt-6'
                      : blk.level === 2
                        ? 'text-15 bold text-text pt-6'
                        : 'text-13 bold text-accent pt-4';
                    return (
                      <View key={idx} class="col gap-4">
                        <RichText text={blk.content.text} spans={blk.content.spans} class={`${cls} wrap`} />
                        {blk.level <= 2 ? <View class="h-1 bg-line" /> : null}
                      </View>
                    );
                  }
                  if (blk.kind === 'quote') {
                    return (
                      <View key={idx} class="row gap-10 px-10 py-6 rounded-5 bg-panel border-1 border-line">
                        <View class="w-3 rounded-2 bg-accent" />
                        <RichText text={blk.content.text} spans={blk.content.spans} class="text-12 text-muted wrap grow" />
                      </View>
                    );
                  }
                  if (blk.kind === 'code') {
                    return (
                      <View key={idx} class="col rounded-6 border-1 border-line bg-termBg">
                        <View class="row items-center justify-between px-10 h-26 rounded-t-5 bg-panel">
                          <Text class="text-11 mono text-muted">{blk.lang || 'code'}</Text>
                          <View class="row items-center gap-6">
                            <UiButton
                              variant="ghost"
                              size="xs"
                              icon="terminal"
                              label="发至终端"
                              onClick={() => { void sendSnippetToSiblingTerminal(blk.code); }}
                            />
                            <UiButton
                              variant="ghost"
                              size="xs"
                              icon="copy"
                              label="复制"
                              onClick={() => {
                                void clipboard.writeText(blk.code);
                                toast.info('已复制代码块');
                              }}
                            />
                          </View>
                        </View>
                        <View class="p-10">
                          <RichText text={blk.code} spans={blk.spans} class="text-12 mono text-text wrap" />
                        </View>
                      </View>
                    );
                  }
                  if (blk.kind === 'list') {
                    return (
                      <View key={idx} class="col gap-5 pl-4">
                        {blk.items.map((it, li) => (
                          <View key={li} class="col gap-3">
                            <View class="row items-start gap-8">
                              {it.checked !== null ? (
                                <UiIcon
                                  name={it.checked ? 'checkCircle' : 'clock'}
                                  size={13}
                                  class={it.checked ? 'text-success' : 'text-muted'}
                                />
                              ) : (
                                <Text class="text-12 mono text-accent w-16">{it.bullet}</Text>
                              )}
                              <RichText text={it.content.text} spans={it.content.spans} class="text-13 text-text wrap grow" />
                            </View>
                            {it.content.links.length > 0 ? (
                              <View class="row items-center wrap gap-6 pl-22">
                                {it.content.links.map((lk, ki) => (
                                  <UiButton
                                    key={ki}
                                    variant="outline"
                                    size="xs"
                                    icon="externalLink"
                                    label={lk.label}
                                    onClick={() => handleInlineLink(lk.target)}
                                  />
                                ))}
                              </View>
                            ) : null}
                          </View>
                        ))}
                      </View>
                    );
                  }
                  if (blk.kind === 'table') {
                    return (
                      <View key={idx} class="col rounded-6 border-1 border-line bg-panel">
                        <View class="row items-center px-8 py-6 rounded-t-5 bg-control gap-8">
                          {blk.headers.map((hCell, hi) => (
                            <View key={hi} class="grow">
                              <RichText text={hCell.text} spans={hCell.spans} class="text-12 bold text-text wrap" />
                            </View>
                          ))}
                        </View>
                        {blk.rows.map((rCells, ri) => (
                          <View key={ri} class="row items-start px-8 py-6 border-1 border-line gap-8">
                            {rCells.map((cCell, ci) => (
                              <View key={ci} class="grow">
                                <RichText text={cCell.text} spans={cCell.spans} class="text-12 text-text wrap" />
                              </View>
                            ))}
                          </View>
                        ))}
                      </View>
                    );
                  }
                  if (blk.kind === 'image') {
                    const resolvedImg = /^[a-zA-Z]+:\/\//.test(blk.src) ? blk.src : joinPath(baseDir, blk.src);
                    return (
                      <View key={idx} class="col items-center gap-4 p-8 rounded-6 border-1 border-line bg-termBg">
                        <Image src={resolvedImg} fit="contain" alt={blk.alt || 'image'} class="h-220" />
                        {blk.alt ? <Text class="text-11 text-muted">{blk.alt}</Text> : null}
                      </View>
                    );
                  }
                  return (
                    <View key={idx} class="col gap-4">
                      <RichText text={blk.content.text} spans={blk.content.spans} class="text-13 text-text wrap" />
                      {blk.content.links.length > 0 ? (
                        <View class="row items-center wrap gap-6">
                          {blk.content.links.map((lk, ki) => (
                            <UiButton
                              key={ki}
                              variant="outline"
                              size="xs"
                              icon="externalLink"
                              label={lk.label}
                              onClick={() => handleInlineLink(lk.target)}
                            />
                          ))}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </ScrollView>
            ) : kind.value === 'diff' && diffDoc.value ? (
              <DiffView
                document={diffDoc.value}
                mode={p.store.state.prefs.diffViewMode}
                showModeSwitch={false}
                searchQuery={filterQuery.value}
                openFileLabel="打开文件"
                emptyTitle={m.diffScope === 'worktree' ? '当前工作区干净，无未提交变更' : '未找到匹配的变更块'}
                emptyDescription={m.diffScope === 'worktree' ? '可点击右上角「HEAD 提交」查看最近一次提交的完整代码补丁' : '请调整过滤关键字'}
                class="mx-2 mb-3 bg-termBg"
                onUpdate:mode={next => p.store.setDiffViewMode(next)}
                onLine-click={({ file, lineNumber }) => {
                  void p.store.openInConfiguredEditor(joinPath(m.target, file.path), lineNumber, 1);
                }}
                onOpen-file={file => {
                  const line = file.hunks[0]?.startNewLine ?? 1;
                  void p.store.openInConfiguredEditor(joinPath(m.target, file.path), line, 1);
                }}
              />
            ) : (
              /* 带定位行高亮与着色富文本的源码查看器 */
              <ScrollView selectable class="col grow p-12 gap-6 rounded-b-7 bg-termBg">
                {m.line && m.line > 0 ? (
                  <View class="row items-center justify-between px-10 py-5 rounded-5 bg-select border-1 border-accent">
                    <Text class="text-12 mono text-accent">
                      {`定位行 #${m.line}：${codeModel.value.lines[m.line - 1]?.text?.trim() ?? ''}`}
                    </Text>
                    <UiButton
                      variant="outline"
                      size="xs"
                      icon="externalLink"
                      label="在外部编辑器打开此行"
                      onClick={() => { void p.store.openInConfiguredEditor(m.target, m.line, 1); }}
                    />
                  </View>
                ) : null}
                <RichText
                  text={codeModel.value.fullText}
                  spans={codeModel.value.spans}
                  class="text-12 mono text-text wrap"
                />
              </ScrollView>
            )}
          </View>
        </ContextMenu>
      );
    };
  },
});
