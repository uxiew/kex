// 递归二分分屏树渲染器（<SplitTree>）：支持任意深度水平/垂直分屏嵌套、终端与原生预览窗格（Markdown / Diff / 代码 / 图片）混排、分隔条实时拖拽与单窗格最大化（Zoom）。
import { defineComponent, type VNodeChild } from 'vue';
import { Split, View } from '@kuaw/vue';
import { Empty, UiButton } from '@kuaw/ui';
import type { LayoutNode } from './layout.ts';
import { PreviewPane } from './PreviewPane.tsx';
import type { NexStore, NexWindow } from './store.ts';
import { TerminalPane } from './TerminalPane.tsx';

const SplitBranch = defineComponent({
  name: 'SplitBranch',
  props: {
    node: { type: Object as () => LayoutNode, required: true },
    tab: { type: Object as () => NexWindow, required: true },
    store: { type: Object as () => NexStore, required: true },
  },
  setup(p) {
    return (): VNodeChild => {
      const n = p.node;
      if (n.kind === 'leaf') {
        const isSplit = p.tab.root.kind !== 'leaf';
        if (n.paneId < 0) {
          return <PreviewPane key={`prev-${n.paneId}`} paneId={n.paneId} store={p.store} tab={p.tab} split={isSplit} />;
        }
        return <TerminalPane key={`pane-${n.paneId}`} paneId={n.paneId} store={p.store} tab={p.tab} split={isSplit} />;
      }
      return (
        <Split
          key={n.id}
          direction={n.direction}
          size={n.ratio}
          min={140}
          minSecond={140}
          barSize={1}
          class="grow"
          onUpdate:size={(ratio: number) => p.store.onSplitResize(p.tab, n.id, ratio)}
        >
          {{
            first: () => <SplitBranch node={n.first} tab={p.tab} store={p.store} />,
            second: () => <SplitBranch node={n.second} tab={p.tab} store={p.store} />,
          }}
        </Split>
      );
    };
  },
});

export const SplitTree = defineComponent({
  name: 'SplitTree',
  props: {
    store: { type: Object as () => NexStore, required: true },
    tab: { type: Object as () => NexWindow, required: true },
  },
  setup(p) {
    return () => {
      const win = p.tab;
      if (win.zoomedPaneId) {
        return (
          <View class="col grow bg-termBg">
            {win.zoomedPaneId < 0 ? (
              <PreviewPane
                key={`zoom-${win.zoomedPaneId}`}
                paneId={win.zoomedPaneId}
                store={p.store}
                tab={win}
                zoomed
              />
            ) : (
              <TerminalPane
                key={`zoom-${win.zoomedPaneId}`}
                paneId={win.zoomedPaneId}
                store={p.store}
                tab={win}
                zoomed
              />
            )}
          </View>
        );
      }
      return (
        <View class="col grow bg-termBg">
          <SplitBranch node={win.root} tab={win} store={p.store} />
        </View>
      );
    };
  },
});

/** 主窗口的终端区：显示当前标签。这个会话的标签全搬出去了，就给个放回来的按钮，不留一片空白 */
export const MainArea = defineComponent({
  name: 'MainArea',
  props: {
    store: { type: Object as () => NexStore, required: true },
  },
  setup(p) {
    return () => {
      const tab = p.store.mainTab.value, away = p.store.activeSession.value?.windows.filter(w => w.away) ?? [];
      if (tab) return <SplitTree store={p.store} tab={tab} />;
      if (!away.length) return <View class="col grow bg-surface" />;
      return (
        <View class="col grow items-center justify-center gap-10 bg-surface">
          <Empty icon="terminal" title="这个会话的标签都在单独的窗口里" description="关掉那些窗口，标签就会回到这里，程序不会停" />
          <UiButton variant="outline" size="sm" label="全部放回来" onClick={() => { for (const w of away) p.store.bringBack(w.id); }} />
        </View>
      );
    };
  },
});
