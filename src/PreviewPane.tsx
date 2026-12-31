// 分屏树内的原生非 PTY 混排预览窗格（<PreviewPane>）：
// - 支持 Markdown 富文本排版（含标题导航、代码块一键复制或发送到相邻终端、表格、清单、本地图片、相对链接点击跳转）；
// - 支持 Git Diff 双模实时对比（未提交工作区变更 vs HEAD 最近一次提交，点击任意变更行直达编辑器对应行号）；
// - 支持带行号源码着色与剪贴板/本地截图查看，并在磁盘文件修改后自动热重载。
import { computed, defineComponent, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import { basename, clipboard, dirname, extname, fs, joinPath } from '@kuaw/native';
import {
  highlightMatches, Image, Input, RichText, ScrollView, Text, View,
} from '@kuaw/vue';
import { Badge, ContextMenu, Empty, SegmentedControl, UiButton, UiIcon, useToast, type UiMenuItem } from '@kuaw/ui';
import { chord } from './keymap.ts';
import {
  detectArtifactKind, highlightSourceBlock, parseMarkdownDocument, parseUnifiedDiff, segmentDiffHunkLines,
  type DiffLine,
} from './preview.ts';
import type { NexStore, NexWindow } from './store.ts';

export const PreviewPane = defineComponent({
  name: 'PreviewPane',
  props: {
    paneId: { type: Number, required: true },
    tab: { type: Object as () => NexWindow, required: true },
    store: { type: Object as () => NexStore, required: true },
    zoomed: { type: Boolean, default: false },
    split: { type: Boolean, default: false },
  },
  setup(p) {
    const toast = useToast();
    const filterQuery = shallowRef('');
    const fileFilter = shallowRef('');
    const expandedFolds = shallowRef<Record<string, boolean>>({});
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

    const visibleDiffFiles = computed(() => {
      const doc = diffDoc.value;
      if (!doc) return [];
      const q = filterQuery.value.trim().toLowerCase();
      return doc.files.filter(f => {
        if (fileFilter.value && f.path !== fileFilter.value) return false;
        if (!q) return true;
        return f.path.toLowerCase().includes(q) || f.hunks.some(h => h.lines.some(l => l.text.toLowerCase().includes(q)));
      });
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

    watch(() => [meta.value?.target, meta.value?.diffScope], () => {
      fileFilter.value = '';
      expandedFolds.value = {};
    });

    function toggleFold(id: string) {
      expandedFolds.value = { ...expandedFolds.value, [id]: !expandedFolds.value[id] };
    }

    function renderDiffRow(targetDir: string, filePath: string, ln: DiffLine, key: string | number) {
      const rowBg = ln.kind === 'add'
        ? 'bg-#22c55e1f'
        : ln.kind === 'del'
          ? 'bg-#ef44441f'
          : '';
      const sign = ln.kind === 'add' ? '+' : ln.kind === 'del' ? '-' : ' ';
      const textCol = ln.kind === 'add'
        ? 'text-success'
        : ln.kind === 'del'
          ? 'text-danger'
          : 'text-text';
      const jumpLine = ln.newNo ?? ln.oldNo ?? 1;
      const q = filterQuery.value.trim();
      const rowSpans = ln.spans || q
        ? [...(ln.spans ?? []), ...(q && ln.text ? highlightMatches(ln.text, q) : [])]
        : undefined;
      return (
        <View
          key={key}
          role="button"
          hoverClass="bg-select"
          class={`row items-start px-8 py-1 gap-8 ${rowBg}`}
          onClick={() => {
            void p.store.openInConfiguredEditor(joinPath(targetDir, filePath), jumpLine, 1);
          }}
        >
          <Text class="w-36 text-11 mono text-muted">
            {ln.newNo !== null ? String(ln.newNo) : ln.oldNo !== null ? String(ln.oldNo) : ''}
          </Text>
          <Text class={`w-10 text-12 mono bold ${textCol}`}>{sign}</Text>
          {rowSpans && rowSpans.length > 0 ? (
            <RichText text={ln.text || ' '} spans={rowSpans} class={`text-12 mono ${textCol} wrap grow`} />
          ) : (
            <Text class={`text-12 mono ${textCol} wrap grow`}>{ln.text || ' '}</Text>
          )}
        </View>
      );
    }

    const diffScopeOptions = [
      { label: '工作区变更', value: 'worktree' },
      { label: 'HEAD 提交', value: 'head' },
    ];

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
      // 相对 Markdown 链接直接在当前预览窗格内无缝切换阅读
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
      { id: 'zoom', label: p.zoomed ? '还原分屏' : '最大化预览', icon: p.zoomed ? 'minimize' : 'maximize', shortcut: chord('Mod+Shift+Enter'), onSelect: () => p.store.toggleZoom(p.paneId) },
      { id: 'close', label: '关闭预览窗格', icon: 'trash', shortcut: chord('Mod+W'), danger: true, onSelect: () => { void p.store.closePane(p.paneId); } },
    ];

    return () => {
      const m = meta.value;
      if (!m) return <View class="col grow bg-surface" />;

      const baseDir = m.mode === 'diff' ? m.target : dirname(m.target);

      return (
        <ContextMenu items={menu()} class="col grow">
          <View
            ariaLabel={`预览 ${m.title}`}
            class={`col grow bg-surface ${p.split && active.value ? 'border-1 border-accent' : 'border-1 border-line'}`}
            onClick={activate}
          >
            {/* 顶部紧凑预览工具栏 */}
            <View class="row items-center justify-between gap-8 px-10 h-34 bg-panel border-1 border-line">
              <View class="row items-center gap-6 grow">
                <UiIcon
                  name={kind.value === 'diff' ? 'gitBranch' : kind.value === 'markdown' ? 'file' : 'fileCode'}
                  size={13}
                  class="text-accent"
                />
                <Text class="text-12 bold text-text ellipsis max-w-220">{m.title}</Text>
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
                    modelValue={m.diffScope}
                    options={diffScopeOptions}
                    size="xs"
                    onUpdate:modelValue={v => { void p.store.setPreviewDiffScope(p.paneId, v as 'worktree' | 'head'); }}
                  />
                ) : null}
                {kind.value !== 'image' ? (
                  <Input
                    value={filterQuery.value}
                    placeholder="过滤 / 高亮…"
                    ariaLabel="预览内容过滤输入框"
                    class="w-120 h-24 px-7 text-11 mono"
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
              <View class="col grow items-center justify-center p-16 gap-10 bg-termBg">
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
                        <View class="row items-center justify-between px-10 h-26 bg-panel">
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
                        <View class="row items-center px-8 py-6 bg-control gap-8">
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
              <ScrollView selectable class="col grow p-12 gap-10">
                {diffDoc.value.preamble ? (
                  <View class="p-10 rounded-6 bg-panel border-1 border-line">
                    <Text class="text-11 mono text-muted wrap">{diffDoc.value.preamble}</Text>
                  </View>
                ) : null}
                {diffDoc.value.files.length > 1 ? (
                  <View class="row items-center wrap gap-6">
                    <UiButton
                      variant={fileFilter.value === '' ? 'secondary' : 'outline'}
                      size="xs"
                      label={`全部文件 (${diffDoc.value.files.length})`}
                      onClick={() => { fileFilter.value = ''; }}
                    />
                    {diffDoc.value.files.map(f => (
                      <UiButton
                        key={f.path}
                        variant={fileFilter.value === f.path ? 'secondary' : 'outline'}
                        size="xs"
                        label={`${basename(f.path)} (+${f.adds}/-${f.dels})`}
                        onClick={() => { fileFilter.value = fileFilter.value === f.path ? '' : f.path; }}
                      />
                    ))}
                  </View>
                ) : null}
                {visibleDiffFiles.value.length === 0 ? (
                  <Empty
                    icon="checkCircle"
                    title={m.diffScope === 'worktree' ? '当前工作区干净，无未提交变更' : '未找到匹配的变更块'}
                    description={m.diffScope === 'worktree' ? '可点击右上角「HEAD 提交」查看最近一次提交的完整代码补丁' : '请调整过滤关键字'}
                  />
                ) : (
                  visibleDiffFiles.value.map(file => (
                    <View key={file.path} class="col rounded-6 border-1 border-line bg-termBg">
                      <View class="row items-center justify-between px-10 h-28 bg-panel">
                        <View class="row items-center gap-6">
                          <Badge
                            tone={file.status === 'added' ? 'success' : file.status === 'deleted' ? 'danger' : 'accent'}
                            mono
                            label={file.status.toUpperCase()}
                          />
                          <Text class="text-12 mono bold text-text">{file.path}</Text>
                        </View>
                        <View class="row items-center gap-6">
                          <Text class="text-11 mono text-success">{`+${file.adds}`}</Text>
                          <Text class="text-11 mono text-danger">{`-${file.dels}`}</Text>
                          <UiButton
                            variant="ghost"
                            size="xs"
                            icon="externalLink"
                            label="打开文件"
                            onClick={() => {
                              const line = file.hunks[0]?.startNewLine ?? 1;
                              void p.store.openInConfiguredEditor(joinPath(m.target, file.path), line, 1);
                            }}
                          />
                        </View>
                      </View>
                      {file.hunks.map((hk, hi) => {
                        const chunks = filterQuery.value.trim()
                          ? hk.lines.map((line, index) => ({ kind: 'line' as const, index, line }))
                          : segmentDiffHunkLines(hk.lines, `${file.path}:${hi}`, 3);
                        return (
                          <View key={hi} class="col">
                            <View class="px-10 py-3 bg-control">
                              <Text class="text-11 mono text-accent">{hk.header}</Text>
                            </View>
                            {chunks.map(chunk => {
                              if (chunk.kind === 'line') {
                                return renderDiffRow(m.target, file.path, chunk.line, chunk.index);
                              }
                              const isOpen = Boolean(expandedFolds.value[chunk.id]);
                              if (!isOpen) {
                                return (
                                  <View
                                    key={chunk.id}
                                    role="button"
                                    ariaLabel={`展开 ${chunk.count} 行未改动上下文`}
                                    hoverClass="bg-select"
                                    class="row items-center gap-8 px-10 py-3 bg-panel border-1 border-line"
                                    onClick={(e: { stopPropagation: () => void }) => {
                                      e.stopPropagation();
                                      toggleFold(chunk.id);
                                    }}
                                  >
                                    <UiIcon name="chevronDown" size={11} class="text-accent" />
                                    <Text class="text-11 mono text-muted">
                                      {`展开 ${chunk.count} 行未改动上下文 (L${chunk.startNewNo}–L${chunk.endNewNo})`}
                                    </Text>
                                  </View>
                                );
                              }
                              return (
                                <View key={chunk.id} class="col">
                                  <View
                                    role="button"
                                    ariaLabel={`收起 ${chunk.count} 行未改动上下文`}
                                    hoverClass="bg-select"
                                    class="row items-center gap-8 px-10 py-2 bg-panel border-1 border-line"
                                    onClick={(e: { stopPropagation: () => void }) => {
                                      e.stopPropagation();
                                      toggleFold(chunk.id);
                                    }}
                                  >
                                    <UiIcon name="chevronUp" size={11} class="text-muted" />
                                    <Text class="text-11 mono text-muted">
                                      {`收起 ${chunk.count} 行未改动上下文`}
                                    </Text>
                                  </View>
                                  {chunk.lines.map((ln, fi) => renderDiffRow(m.target, file.path, ln, `${chunk.id}:${fi}`))}
                                </View>
                              );
                            })}
                          </View>
                        );
                      })}
                    </View>
                  ))
                )}
              </ScrollView>
            ) : (
              /* 带定位行高亮与着色富文本的源码查看器 */
              <ScrollView selectable class="col grow p-12 gap-6 bg-termBg">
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
