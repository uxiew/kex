// 递归二分分屏树渲染器（<SplitTree> + <MainArea>）：
// - 支持任意深度水平/垂直分屏嵌套、终端与原生预览窗格（Markdown / Diff / 代码 / 图片）混排、分隔条实时拖拽与单窗格最大化（Zoom）；
// - 支持窗格标题栏跨分屏五向拖拽停靠（left / right / top / bottom 重新切分，center 互换位置）以及顶部标签拖入主工作区五向分屏停靠高亮预览。
import { defineComponent, shallowRef, type PropType, type VNodeChild } from 'vue';
import { Split, View, type DragEvent, type NodeHandle } from '@kuaw/vue';
import { DockDropOverlay, Empty, resolveDockDropZone, UiButton, type DockZone } from '@kuaw/ui';
import type { LayoutNode } from './layout.ts';
import { PreviewPane } from './PreviewPane.tsx';
import type { NexStore, NexWindow } from './store.ts';
import { TerminalPane } from './TerminalPane.tsx';

interface PaneDockPreview {
  readonly draggedPaneId: number;
  readonly targetPaneId: number;
  readonly zone: DockZone;
  readonly width: number;
  readonly height: number;
}

interface LeafRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const SplitBranch = defineComponent({
  name: 'SplitBranch',
  props: {
    node: { type: Object as () => LayoutNode, required: true },
    tab: { type: Object as () => NexWindow, required: true },
    store: { type: Object as () => NexStore, required: true },
    dockPreview: { type: Object as PropType<PaneDockPreview | null>, default: null },
    onBindLeaf: { type: Function as PropType<(paneId: number, el: unknown) => void>, required: true },
    onHeaderDrag: { type: Function as PropType<(paneId: number, e: DragEvent) => void>, required: true },
  },
  setup(p) {
    const leafBinders = new Map<number, (el: unknown) => void>();
    const binderFor = (paneId: number) => {
      let fn = leafBinders.get(paneId);
      if (!fn) {
        fn = (el: unknown) => p.onBindLeaf(paneId, el);
        leafBinders.set(paneId, fn);
      }
      return fn;
    };
    return (): VNodeChild => {
      const n = p.node;
      if (n.kind === 'leaf') {
        const isSplit = p.tab.root.kind !== 'leaf';
        const pv = p.dockPreview && p.dockPreview.targetPaneId === n.paneId ? p.dockPreview : null;
        return (
          <View
            key={`leaf-${n.paneId}`}
            ref={binderFor(n.paneId)}
            class="col grow"
          >
            {n.paneId < 0 ? (
              <PreviewPane
                key={`prev-${n.paneId}`}
                paneId={n.paneId}
                store={p.store}
                tab={p.tab}
                split={isSplit}
                onHeaderDrag={p.onHeaderDrag}
              />
            ) : (
              <TerminalPane
                key={`pane-${n.paneId}`}
                paneId={n.paneId}
                store={p.store}
                tab={p.tab}
                split={isSplit}
                onHeaderDrag={p.onHeaderDrag}
              />
            )}
            {pv ? (
              <DockDropOverlay
                zone={pv.zone}
                width={pv.width}
                height={pv.height}
                label={pv.zone === 'center' ? '与当前窗格互换位置' : undefined}
              />
            ) : null}
          </View>
        );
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
            first: () => (
              <SplitBranch
                node={n.first}
                tab={p.tab}
                store={p.store}
                dockPreview={p.dockPreview}
                onBindLeaf={p.onBindLeaf}
                onHeaderDrag={p.onHeaderDrag}
              />
            ),
            second: () => (
              <SplitBranch
                node={n.second}
                tab={p.tab}
                store={p.store}
                dockPreview={p.dockPreview}
                onBindLeaf={p.onBindLeaf}
                onHeaderDrag={p.onHeaderDrag}
              />
            ),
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
    const leafHandles = new Map<number, NodeHandle>();
    const dockPreview = shallowRef<PaneDockPreview | null>(null);
    let leafRects = new Map<number, LeafRect>();
    let dragEpoch = 0;
    let draggedId = 0;
    let measuring = false;
    let pendingMove: DragEvent | null = null;
    let pendingCommit: boolean | null = null;

    function bindLeaf(paneId: number, el: unknown) {
      if (el && typeof (el as NodeHandle).measure === 'function') leafHandles.set(paneId, el as NodeHandle);
      else leafHandles.delete(paneId);
    }

    async function beginDrag(paneId: number) {
      const myEpoch = ++dragEpoch;
      draggedId = paneId;
      measuring = true;
      pendingMove = null;
      pendingCommit = null;
      dockPreview.value = null;
      const entries = [...leafHandles.entries()];
      const measured = await Promise.all(entries.map(async ([id, hdl]) => [id, await hdl.measure()] as const));
      if (myEpoch !== dragEpoch) return;
      measuring = false;
      const map = new Map<number, LeafRect>();
      for (const [id, r] of measured) {
        if (r && r.width > 0 && r.height > 0) map.set(id, r);
      }
      leafRects = map;
      if (pendingMove) {
        updateDrag(pendingMove);
        pendingMove = null;
      }
      if (pendingCommit !== null) {
        const c = pendingCommit;
        pendingCommit = null;
        endDrag(c);
      }
    }

    function updateDrag(e: DragEvent) {
      if (!draggedId) return;
      if (measuring) {
        pendingMove = e;
        return;
      }
      let nextPreview: PaneDockPreview | null = null;
      for (const [pid, rect] of leafRects) {
        if (pid === draggedId) continue;
        const zone = resolveDockDropZone(rect, e.x, e.y);
        if (!zone) continue;
        nextPreview = {
          draggedPaneId: draggedId,
          targetPaneId: pid,
          zone,
          width: rect.width,
          height: rect.height,
        };
        break;
      }
      const cur = dockPreview.value;
      if (cur?.targetPaneId !== nextPreview?.targetPaneId || cur?.zone !== nextPreview?.zone) {
        dockPreview.value = nextPreview;
      }
    }

    function endDrag(commit: boolean) {
      if (measuring && draggedId) {
        pendingCommit = commit;
        return;
      }
      dragEpoch++;
      measuring = false;
      pendingMove = null;
      pendingCommit = null;
      const pv = dockPreview.value;
      draggedId = 0;
      dockPreview.value = null;
      leafRects.clear();
      if (commit && pv) {
        p.store.dockPaneInWindow(p.tab, pv.draggedPaneId, pv.targetPaneId, pv.zone);
      }
    }

    function onHeaderDrag(paneId: number, e: DragEvent) {
      if (e.phase === 0) {
        void beginDrag(paneId);
        return;
      }
      if (e.phase === 1) {
        updateDrag(e);
        return;
      }
      endDrag(e.phase === 2);
    }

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
          <SplitBranch
            node={win.root}
            tab={win}
            store={p.store}
            dockPreview={dockPreview.value}
            onBindLeaf={bindLeaf}
            onHeaderDrag={onHeaderDrag}
          />
        </View>
      );
    };
  },
});

/** 主窗口的终端区：显示当前标签，并承载从顶部标签栏拖入分屏停靠的五向高亮预览浮层 */
export const MainArea = defineComponent({
  name: 'MainArea',
  props: {
    store: { type: Object as () => NexStore, required: true },
    externalDropZone: { type: String as PropType<DockZone | null>, default: null },
    externalDropWidth: { type: Number, default: 0 },
    externalDropHeight: { type: Number, default: 0 },
    onBindArea: { type: Function as PropType<(el: unknown) => void>, default: undefined },
  },
  setup(p) {
    const bindRoot = (el: unknown) => p.onBindArea?.(el);
    return () => {
      const tab = p.store.mainTab.value;
      const away = p.store.activeSession.value?.windows.filter(w => w.away) ?? [];
      if (tab) {
        return (
          <View ref={bindRoot} class="col grow">
            <SplitTree store={p.store} tab={tab} />
            {p.externalDropZone ? (
              <DockDropOverlay
                zone={p.externalDropZone}
                width={p.externalDropWidth}
                height={p.externalDropHeight}
                label={p.externalDropZone === 'center' ? '切换至该窗口标签' : undefined}
              />
            ) : null}
          </View>
        );
      }
      if (!away.length) return <View ref={bindRoot} class="col grow bg-surface" />;
      return (
        <View ref={bindRoot} class="col grow items-center justify-center gap-10 bg-surface">
          <Empty icon="terminal" title="这个会话的标签都在单独的窗口里" description="关掉那些窗口，标签就会回到这里，程序不会停" />
          <UiButton variant="outline" size="sm" label="全部放回来" onClick={() => { for (const w of away) p.store.bringBack(w.id); }} />
        </View>
      );
    };
  },
});
