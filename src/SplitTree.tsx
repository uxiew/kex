// 递归二分分屏树渲染器（<SplitTree>）：支持任意深度水平/垂直分屏嵌套、分隔条实时拖拽与单窗格最大化（Zoom）。
import { defineComponent, type VNodeChild } from 'vue';
import { Split, View } from '@kuaw/vue';
import type { LayoutNode } from './layout.ts';
import type { NexStore } from './store.ts';
import { TerminalPane } from './TerminalPane.tsx';

const SplitBranch = defineComponent({
  name: 'SplitBranch',
  props: {
    node: { type: Object as () => LayoutNode, required: true },
    store: { type: Object as () => NexStore, required: true },
  },
  setup(p) {
    return (): VNodeChild => {
      const n = p.node;
      if (n.kind === 'leaf') {
        return <TerminalPane key={`pane-${n.paneId}`} paneId={n.paneId} store={p.store} split={p.store.activeWindow.value?.root.kind !== 'leaf'} />;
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
          onUpdate:size={(ratio: number) => p.store.onSplitResize(n.id, ratio)}
        >
          {{
            first: () => <SplitBranch node={n.first} store={p.store} />,
            second: () => <SplitBranch node={n.second} store={p.store} />,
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
  },
  setup(p) {
    return () => {
      const win = p.store.activeWindow.value;
      if (!win) return <View class="col grow bg-surface" />;
      if (win.zoomedPaneId) {
        return (
          <View class="col grow bg-termBg">
            <TerminalPane
              key={`zoom-${win.zoomedPaneId}`}
              paneId={win.zoomedPaneId}
              store={p.store}
              zoomed
            />
          </View>
        );
      }
      return (
        <View class="col grow bg-termBg">
          <SplitBranch node={win.root} store={p.store} />
        </View>
      );
    };
  },
});
