// 扁平空间舞台分屏与画中画浮窗渲染器（<SplitTree> + <MainArea>，对标 Superlogical Rex 120Hz 空间连续动效）：
// - 所有窗格（平铺分屏 + 窗口内画中画悬浮 PiP + 单窗格最大化 Zoom）在同一扁平相对舞台中按稳定 paneId 常驻挂载，零组件卸载重挂；
// - 分屏切分、关闭坍缩、五向互换/重排、外边缘跨列整宽停靠、标签拖入分屏、画中画弹出/归位、最大化展开与缩回全程由 C11 120Hz VSync OP_ANIM 零重排复合通道 (x, y, scale, opacity) 驱动，避免逐帧 Yoga 重排与 PTY SIGWINCH 风暴；
// - 单窗格最大化展开落地后通过 NF_HIDE 隐藏底层被遮挡窗格以消除后台光标重绘开销，单例 <DockDropOverlay> 跨目标窗格与外边缘平滑形变磁吸。
import {
  computed, defineComponent, nextTick, onBeforeUnmount, onMounted, queuePostFlushCb,
  ref, shallowRef, watch, withDirectives, type PropType,
} from 'vue';
import { resolveMotionTiming } from '@kuaw/runtime';
import { useAnimate, useViewport, View, vShow, type DragEvent, type NodeHandle } from '@kuaw/vue';
import { DockDropOverlay, Empty, resolveDockDropZone, UiButton, type DockZone } from '@kuaw/ui';
import { computeTiledLayout, type SplitGutter, type StageRect } from './layout.ts';
import { PreviewPane } from './PreviewPane.tsx';
import { collectWindowPaneIds, type NexStore, type NexWindow } from './store.ts';
import { TerminalPane } from './TerminalPane.tsx';

const STAGE_PAD = 4;
const OUTER_EDGE_BAND = 18;
const TOPBAR_PROMOTE_Y = 44;

export interface WorkspaceDropTarget {
  readonly targetPaneId: number | 'root';
  readonly zone: DockZone;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
  readonly height: number;
}

interface RenderPaneBox extends StageRect {
  readonly paneId: number;
  readonly floating: boolean;
  readonly minimized: boolean;
  readonly zoomed: boolean;
  readonly zIndex: number;
}

export function resolveWorkspaceDropTarget(
  stageOrigin: { readonly x: number; readonly y: number },
  stageW: number,
  stageH: number,
  leaves: ReadonlyMap<number, StageRect>,
  pointerX: number,
  pointerY: number,
  excludePaneId = 0,
): WorkspaceDropTarget | null {
  const lx = pointerX - stageOrigin.x;
  const ly = pointerY - stageOrigin.y;
  if (lx < 0 || ly < 0 || lx > stageW || ly > stageH) return null;

  const innerW = Math.max(80, stageW - STAGE_PAD * 2);
  const innerH = Math.max(60, stageH - STAGE_PAD * 2);

  // 多窗格下靠近工作区最外圈边缘（18px）时触发跨列/跨行整宽或整高外边缘停靠（对标 rex01.mp4 t=30.0s）
  if (leaves.size >= 2) {
    if (lx <= OUTER_EDGE_BAND) {
      return { targetPaneId: 'root', zone: 'left', offsetX: STAGE_PAD, offsetY: STAGE_PAD, width: innerW, height: innerH };
    }
    if (lx >= stageW - OUTER_EDGE_BAND) {
      return { targetPaneId: 'root', zone: 'right', offsetX: STAGE_PAD, offsetY: STAGE_PAD, width: innerW, height: innerH };
    }
    if (ly <= OUTER_EDGE_BAND) {
      return { targetPaneId: 'root', zone: 'top', offsetX: STAGE_PAD, offsetY: STAGE_PAD, width: innerW, height: innerH };
    }
    if (ly >= stageH - OUTER_EDGE_BAND) {
      return { targetPaneId: 'root', zone: 'bottom', offsetX: STAGE_PAD, offsetY: STAGE_PAD, width: innerW, height: innerH };
    }
  }

  for (const [pid, r] of leaves) {
    if (pid === excludePaneId) continue;
    const absRect = {
      x: stageOrigin.x + STAGE_PAD + r.x,
      y: stageOrigin.y + STAGE_PAD + r.y,
      width: r.width,
      height: r.height,
    };
    const zone = resolveDockDropZone(absRect, pointerX, pointerY, 0.28);
    if (!zone) continue;
    return {
      targetPaneId: pid,
      zone,
      offsetX: STAGE_PAD + r.x,
      offsetY: STAGE_PAD + r.y,
      width: r.width,
      height: r.height,
    };
  }
  return null;
}

export const SplitTree = defineComponent({
  name: 'SplitTree',
  props: {
    store: { type: Object as () => NexStore, required: true },
    tab: { type: Object as () => NexWindow, required: true },
    externalPointer: {
      type: Object as PropType<{ readonly x: number; readonly y: number; readonly sourceWinId: string } | null>,
      default: null,
    },
    onPromoteHover: { type: Function as PropType<(hovering: boolean) => void>, default: undefined },
  },
  setup(p, { expose }) {
    const vp = useViewport();
    const anim = useAnimate();
    const stageRef = ref<NodeHandle | null>(null);
    const measuredStage = shallowRef<StageRect | null>(null);
    const paneEls = new Map<number, NodeHandle>();
    const internalDrop = shallowRef<WorkspaceDropTarget | null>(null);
    const unzoomingId = shallowRef<number>(0);
    const zoomFlightActive = shallowRef<boolean>(false);

    let unzoomTimer: ReturnType<typeof setTimeout> | undefined;
    let zoomFlightTimer: ReturnType<typeof setTimeout> | undefined;
    let prevBoxes = new Map<number, RenderPaneBox>();
    let prevTabId = p.tab.id;
    let prevStageW = 0;
    let prevStageH = 0;

    // 实时交互状态（悬浮窗格拖拽、悬浮窗格缩放、分栏线拖拽期间跳过该窗格 FLIP 动画以保证 0ms 跟手）
    let activeLivePaneId = 0;
    let activeGutterId = '';
    let dragKind: '' | 'tiled-dock' | 'float-move' | 'float-resize' = '';
    let dragPaneId = 0;
    let floatStartX = 0;
    let floatStartY = 0;
    let floatStartW = 0;
    let floatStartH = 0;
    let gutterStartFirst = 0;

    function fallbackStage(): StageRect {
      if (p.tab.away) {
        const findH = p.store.state.findOpen && p.store.state.findIn === p.tab.id ? 36 : 0;
        const w = Math.max(240, vp.width || p.tab.away.width || 800);
        const h = Math.max(160, (vp.height || p.tab.away.height || 520) - findH);
        return { x: 0, y: findH, width: w, height: h };
      }
      const sideW = p.store.state.prefs.sidebarOpen && !vp.compact ? 241 : 6;
      const topH = 42 + (p.store.state.findOpen && p.store.state.findIn === '' ? 36 : 0);
      return {
        x: sideW,
        y: topH,
        width: Math.max(240, (vp.width || 1080) - sideW - 8),
        height: Math.max(160, (vp.height || 680) - topH - 8),
      };
    }

    const stageRect = computed<StageRect>(() => measuredStage.value ?? fallbackStage());

    function refreshStageMeasure(): void {
      void stageRef.value?.measure().then(r => {
        if (!r || r.width <= 40 || r.height <= 40) return;
        const cur = measuredStage.value;
        if (!cur || Math.abs(cur.x - r.x) > 0.5 || Math.abs(cur.y - r.y) > 0.5 || Math.abs(cur.width - r.width) > 0.5 || Math.abs(cur.height - r.height) > 0.5) {
          measuredStage.value = { x: r.x, y: r.y, width: r.width, height: r.height };
        }
      });
    }

    onMounted(() => {
      refreshStageMeasure();
    });

    onBeforeUnmount(() => {
      if (unzoomTimer) clearTimeout(unzoomTimer);
      if (zoomFlightTimer) clearTimeout(zoomFlightTimer);
    });

    watch(
      () => [vp.width, vp.height, p.store.state.prefs.sidebarOpen, p.store.state.findOpen, p.tab.id] as const,
      () => { void nextTick(refreshStageMeasure); },
    );

    // 监听 zoomedPaneId 切换：展开飞行期间保留底层可见并在 220ms 落地后隐藏底层窗格消除后台 CPU 重绘；退出最大化时立即恢复底层可见并保留高 zIndex 悬浮缩回
    watch(
      () => p.tab.zoomedPaneId,
      (now, was) => {
        if (unzoomTimer) {
          clearTimeout(unzoomTimer);
          unzoomTimer = undefined;
        }
        if (zoomFlightTimer) {
          clearTimeout(zoomFlightTimer);
          zoomFlightTimer = undefined;
        }
        if (now) {
          unzoomingId.value = 0;
          zoomFlightActive.value = true;
          zoomFlightTimer = setTimeout(() => {
            zoomFlightActive.value = false;
          }, 220);
        } else {
          zoomFlightActive.value = false;
          if (was) {
            unzoomingId.value = was;
            unzoomTimer = setTimeout(() => {
              unzoomingId.value = 0;
            }, 220);
          } else {
            unzoomingId.value = 0;
          }
        }
      },
      { flush: 'sync' },
    );

    const tiledLayout = computed(() => {
      const st = stageRect.value;
      const innerW = Math.max(80, st.width - STAGE_PAD * 2);
      const innerH = Math.max(60, st.height - STAGE_PAD * 2);
      return computeTiledLayout(p.tab.root, innerW, innerH, 5, 110);
    });

    const allPaneIds = computed<number[]>(() => collectWindowPaneIds(p.tab));

    const paneBoxes = computed<RenderPaneBox[]>(() => {
      const st = stageRect.value;
      const innerW = Math.max(80, st.width - STAGE_PAD * 2);
      const innerH = Math.max(60, st.height - STAGE_PAD * 2);
      const leaves = tiledLayout.value.leaves;
      const floats = p.tab.floatingPanes ?? [];
      const floatMap = new Map(floats.map((f, idx) => [f.paneId, { spec: f, idx }]));
      const zId = p.tab.zoomedPaneId;

      return allPaneIds.value.map(paneId => {
        const fEntry = floatMap.get(paneId);
        const isFloat = Boolean(fEntry);
        if (zId === paneId) {
          return {
            paneId,
            x: STAGE_PAD,
            y: STAGE_PAD,
            width: innerW,
            height: innerH,
            floating: isFloat,
            minimized: false,
            zoomed: true,
            zIndex: 30,
          };
        }
        if (fEntry) {
          const { spec, idx } = fEntry;
          const fw = Math.min(Math.max(240, spec.width), Math.max(240, st.width - 16));
          const fh = spec.minimized ? 28 : Math.min(Math.max(150, spec.height), Math.max(150, st.height - 16));
          const fx = Math.max(6, Math.min(spec.x, Math.max(6, st.width - fw - 6)));
          const fy = Math.max(6, Math.min(spec.y, Math.max(6, st.height - fh - 6)));
          const baseZ = p.tab.activePaneId === paneId ? 18 : 12 + idx;
          return {
            paneId,
            x: Math.round(fx),
            y: Math.round(fy),
            width: Math.round(fw),
            height: Math.round(fh),
            floating: true,
            minimized: Boolean(spec.minimized),
            zoomed: false,
            zIndex: unzoomingId.value === paneId ? 26 : baseZ,
          };
        }
        const leaf = leaves.get(paneId) ?? { x: 0, y: 0, width: innerW, height: innerH };
        const baseZ = p.tab.activePaneId === paneId ? 3 : 2;
        return {
          paneId,
          x: STAGE_PAD + leaf.x,
          y: STAGE_PAD + leaf.y,
          width: leaf.width,
          height: leaf.height,
          floating: false,
          minimized: false,
          zoomed: false,
          zIndex: unzoomingId.value === paneId ? 25 : baseZ,
        };
      });
    });

    // C11 120Hz VSync 空间 FLIP 几何插值引擎
    watch(
      () => ({
        tabId: p.tab.id,
        sw: stageRect.value.width,
        sh: stageRect.value.height,
        boxes: paneBoxes.value,
      }),
      ({ tabId, sw, sh, boxes }) => {
        const nextMap = new Map<number, RenderPaneBox>();
        for (const b of boxes) nextMap.set(b.paneId, b);

        // 切换顶部标签页或首次测得窗口真实尺寸：直接贴合，不做跨标签乱飞
        const tabChanged = tabId !== prevTabId;
        const firstMeasure = prevStageW === 0 || prevStageH === 0;
        const stageResized = !firstMeasure && (Math.abs(sw - prevStageW) > 0.5 || Math.abs(sh - prevStageH) > 0.5);
        const samePaneSet = prevBoxes.size === nextMap.size && [...nextMap.keys()].every(k => prevBoxes.has(k));

        prevTabId = tabId;
        prevStageW = sw;
        prevStageH = sh;

        if (tabChanged || firstMeasure || (stageResized && samePaneSet) || activeGutterId !== '') {
          prevBoxes = nextMap;
          return;
        }

        const oldBoxes = prevBoxes;
        prevBoxes = nextMap;
        const { duration } = resolveMotionTiming(195);
        if (duration <= 0) return;

        queuePostFlushCb(() => {
          for (const box of boxes) {
            if (box.paneId === activeLivePaneId) continue;
            const hdl = paneEls.get(box.paneId);
            if (!hdl) continue;
            const was = oldBoxes.get(box.paneId);
            if (!was) {
              if (oldBoxes.size > 0) {
                void anim(hdl, {
                  from: { opacity: 0, scale: 0.965 },
                  to: { opacity: 1, scale: 1 },
                  duration: Math.round(duration * 0.88),
                  easing: 'ease-out',
                });
              }
              continue;
            }
            const cx0 = was.x + was.width * 0.5;
            const cy0 = was.y + was.height * 0.5;
            const cx1 = box.x + box.width * 0.5;
            const cy1 = box.y + box.height * 0.5;
            const centerDx = cx0 - cx1;
            const centerDy = cy0 - cy1;
            const dw = Math.abs(was.width - box.width);
            const dh = Math.abs(was.height - box.height);
            if (Math.abs(centerDx) < 1.5 && Math.abs(centerDy) < 1.5 && dw < 1.5 && dh < 1.5) continue;
            const sx = was.width / Math.max(1, box.width);
            const sy = was.height / Math.max(1, box.height);
            const s0 = sx <= 1.001 && sy <= 1.001
              ? Math.max(0.42, Math.min(1, Math.sqrt(sx * sy)))
              : sx >= 0.999 && sy >= 0.999
                ? Math.min(2.4, Math.max(1, Math.min(sx, sy)))
                : 0.94;
            void anim(hdl, {
              from: { x: centerDx, y: centerDy, scale: s0 },
              to: { x: 0, y: 0, scale: 1 },
              duration,
              easing: 'ease-out',
              fromCurrent: true,
            });
          }
        });
      },
      { immediate: true },
    );

    const externalDrop = computed<WorkspaceDropTarget | null>(() => {
      const ep = p.externalPointer;
      if (!ep) return null;
      const st = stageRect.value;
      return resolveWorkspaceDropTarget(st, st.width, st.height, tiledLayout.value.leaves, ep.x, ep.y, 0);
    });

    const activeDropOverlay = computed<WorkspaceDropTarget | null>(() => internalDrop.value ?? externalDrop.value);

    const paneBinders = new Map<number, (el: unknown) => void>();
    function bindPaneEl(paneId: number, el: unknown) {
      if (el && typeof (el as NodeHandle).measure === 'function') {
        paneEls.set(paneId, el as NodeHandle);
      } else {
        paneEls.delete(paneId);
        paneBinders.delete(paneId);
        prevBoxes.delete(paneId);
      }
    }

    function binderForPane(paneId: number) {
      let fn = paneBinders.get(paneId);
      if (!fn) {
        fn = (el: unknown) => bindPaneEl(paneId, el);
        paneBinders.set(paneId, fn);
      }
      return fn;
    }

    function onHeaderDrag(paneId: number, e: DragEvent) {
      const win = p.tab;
      const floatSpec = win.floatingPanes?.find(fp => fp.paneId === paneId);

      if (e.phase === 0) {
        refreshStageMeasure();
        dragPaneId = paneId;
        internalDrop.value = null;
        if (floatSpec) {
          dragKind = 'float-move';
          activeLivePaneId = paneId;
          floatStartX = floatSpec.x;
          floatStartY = floatSpec.y;
          p.store.focusPane(paneId);
        } else {
          dragKind = 'tiled-dock';
          activeLivePaneId = 0;
        }
        return;
      }

      if (e.phase === 1) {
        if (!dragPaneId) return;
        const st = stageRect.value;
        const overTopTabBar = !win.away && e.y < TOPBAR_PROMOTE_Y && allPaneIds.value.length > 1;
        p.onPromoteHover?.(overTopTabBar);
        if (overTopTabBar) {
          internalDrop.value = null;
          if (dragKind === 'float-move') {
            p.store.updateFloatingPane(win.id, paneId, {
              x: Math.round(floatStartX + e.dx),
              y: 6,
            });
          }
          return;
        }

        if (dragKind === 'float-move') {
          const curSpec = win.floatingPanes?.find(fp => fp.paneId === paneId);
          const fw = curSpec?.width ?? 420;
          const fh = curSpec?.minimized ? 28 : (curSpec?.height ?? 280);
          const nx = Math.max(4, Math.min(st.width - fw - 4, Math.round(floatStartX + e.dx)));
          const ny = Math.max(4, Math.min(st.height - fh - 4, Math.round(floatStartY + e.dy)));
          p.store.updateFloatingPane(win.id, paneId, { x: nx, y: ny });

          // 画中画浮窗拖到工作区四边外缘 18px 内时显示磁吸归位预览
          const lx = e.x - st.x;
          const ly = e.y - st.y;
          if (lx >= 0 && ly >= 0 && lx <= st.width && ly <= st.height &&
              (lx <= OUTER_EDGE_BAND || lx >= st.width - OUTER_EDGE_BAND || ly <= OUTER_EDGE_BAND || ly >= st.height - OUTER_EDGE_BAND)) {
            const innerW = Math.max(80, st.width - STAGE_PAD * 2);
            const innerH = Math.max(60, st.height - STAGE_PAD * 2);
            const zone: DockZone = lx <= OUTER_EDGE_BAND
              ? 'left'
              : lx >= st.width - OUTER_EDGE_BAND
                ? 'right'
                : ly <= OUTER_EDGE_BAND
                  ? 'top'
                  : 'bottom';
            internalDrop.value = {
              targetPaneId: 'root',
              zone,
              offsetX: STAGE_PAD,
              offsetY: STAGE_PAD,
              width: innerW,
              height: innerH,
            };
          } else {
            internalDrop.value = null;
          }
          return;
        }

        internalDrop.value = resolveWorkspaceDropTarget(
          st,
          st.width,
          st.height,
          tiledLayout.value.leaves,
          e.x,
          e.y,
          paneId,
        );
        return;
      }

      // phase 2 (drop) or phase 3 (cancel)
      const commit = e.phase === 2;
      const overTopTabBar = commit && !win.away && e.y < TOPBAR_PROMOTE_Y && allPaneIds.value.length > 1;
      const dropTarget = internalDrop.value;
      p.onPromoteHover?.(false);
      internalDrop.value = null;
      activeLivePaneId = 0;
      dragKind = '';
      dragPaneId = 0;

      if (overTopTabBar) {
        p.store.promotePaneToTab(win.id, paneId);
        return;
      }
      if (commit && dropTarget) {
        p.store.dockPaneInWindow(win, paneId, dropTarget.targetPaneId, dropTarget.zone);
      }
    }

    function onResizeDrag(paneId: number, e: DragEvent) {
      const win = p.tab;
      const floatSpec = win.floatingPanes?.find(fp => fp.paneId === paneId);
      if (!floatSpec) return;
      if (e.phase === 0) {
        dragKind = 'float-resize';
        activeLivePaneId = paneId;
        floatStartW = floatSpec.width;
        floatStartH = floatSpec.height;
        return;
      }
      if (e.phase === 1 && dragKind === 'float-resize') {
        const st = stageRect.value;
        const nw = Math.max(240, Math.min(st.width - floatSpec.x - 6, Math.round(floatStartW + e.dx)));
        const nh = Math.max(160, Math.min(st.height - floatSpec.y - 6, Math.round(floatStartH + e.dy)));
        p.store.updateFloatingPane(win.id, paneId, { width: nw, height: nh });
        return;
      }
      activeLivePaneId = 0;
      dragKind = '';
    }

    function onGutterDrag(g: SplitGutter, e: DragEvent) {
      if (e.phase === 0) {
        activeGutterId = g.id;
        gutterStartFirst = (g.direction === 'horizontal' ? g.spanW : g.spanH) * g.ratio;
        return;
      }
      if (e.phase === 1 && activeGutterId === g.id) {
        const span = g.direction === 'horizontal' ? g.spanW : g.spanH;
        if (span <= 40) return;
        const delta = g.direction === 'horizontal' ? e.dx : e.dy;
        const nextRatio = (gutterStartFirst + delta) / span;
        p.store.onSplitResize(p.tab, g.id, nextRatio);
        return;
      }
      activeGutterId = '';
    }

    function commitExternalTabDrop(sourceWinId: string, pointerX: number, pointerY: number): boolean {
      const st = stageRect.value;
      const target = resolveWorkspaceDropTarget(st, st.width, st.height, tiledLayout.value.leaves, pointerX, pointerY, 0);
      if (!target) return false;
      return p.store.dockWindowIntoMain(sourceWinId, target.zone, target.targetPaneId);
    }

    expose({ commitExternalTabDrop, refreshStageMeasure });

    return () => {
      const win = p.tab;
      const boxes = paneBoxes.value;
      const isMulti = boxes.length > 1;
      const gutters = win.zoomedPaneId ? [] : tiledLayout.value.gutters;
      const ov = activeDropOverlay.value;

      return (
        <View ref={stageRef as any} class="relative col grow bg-chromeBg">
          {boxes.map(box => {
            const paneShown = !win.zoomedPaneId || box.paneId === win.zoomedPaneId || zoomFlightActive.value;
            return withDirectives(
              <View
                key={`stage-pane-${box.paneId}`}
                ref={binderForPane(box.paneId)}
                class="absolute col"
                style={{
                  left: box.x,
                  top: box.y,
                  width: box.width,
                  height: box.height,
                  zIndex: box.zIndex,
                }}
              >
                {box.paneId < 0 && p.store.state.previews[box.paneId] ? (
                  <PreviewPane
                    key={`prev-${box.paneId}`}
                    paneId={box.paneId}
                    store={p.store}
                    tab={win}
                    split={isMulti}
                    floating={box.floating}
                    minimized={box.minimized}
                    zoomed={box.zoomed}
                    onHeaderDrag={onHeaderDrag}
                    onResizeDrag={onResizeDrag}
                  />
                ) : box.paneId > 0 ? (
                  <TerminalPane
                    key={`pane-${box.paneId}`}
                    paneId={box.paneId}
                    store={p.store}
                    tab={win}
                    split={isMulti}
                    floating={box.floating}
                    minimized={box.minimized}
                    zoomed={box.zoomed}
                    onHeaderDrag={onHeaderDrag}
                    onResizeDrag={onResizeDrag}
                  />
                ) : (
                  <View class="col grow rounded-8 bg-field" />
                )}
              </View>,
              [[vShow as any, paneShown]],
            );
          })}

          {gutters.map(g => (
            <View
              key={g.id}
              role="splitter"
              ariaLabel={g.direction === 'horizontal' ? '左右分栏器' : '上下分栏器'}
              class="absolute rounded-2"
              hoverClass="bg-accent"
              style={{
                left: STAGE_PAD + g.x,
                top: STAGE_PAD + g.y,
                width: g.width,
                height: g.height,
                zIndex: 6,
              }}
              onDrag={(e: DragEvent) => onGutterDrag(g, e)}
            />
          ))}

          {ov ? (
            <DockDropOverlay
              zone={ov.zone}
              offsetX={ov.offsetX}
              offsetY={ov.offsetY}
              width={ov.width}
              height={ov.height}
              minimal
            />
          ) : null}
        </View>
      );
    };
  },
});

export interface MainAreaHandle {
  commitExternalTabDrop: (sourceWinId: string, x: number, y: number) => boolean;
}

/** 主窗口终端舞台：承载扁平 FLIP 分屏树、顶部标签拖入分屏磁吸预览与窗格上拖变标签页联动 */
export const MainArea = defineComponent({
  name: 'MainArea',
  props: {
    store: { type: Object as () => NexStore, required: true },
    externalPointer: {
      type: Object as PropType<{ readonly x: number; readonly y: number; readonly sourceWinId: string } | null>,
      default: null,
    },
    onBindArea: { type: Function as PropType<(el: unknown) => void>, default: undefined },
    onPromoteHover: { type: Function as PropType<(hovering: boolean) => void>, default: undefined },
  },
  setup(p, { expose }) {
    const splitTreeRef = ref<{ commitExternalTabDrop?: (sourceWinId: string, x: number, y: number) => boolean } | null>(null);
    const bindRoot = (el: unknown) => p.onBindArea?.(el);

    expose({
      commitExternalTabDrop: (sourceWinId: string, x: number, y: number) =>
        Boolean(splitTreeRef.value?.commitExternalTabDrop?.(sourceWinId, x, y)),
    });

    return () => {
      const tab = p.store.mainTab.value;
      const away = p.store.activeSession.value?.windows.filter(w => w.away) ?? [];
      if (tab) {
        return (
          <View ref={bindRoot} class="col grow">
            <SplitTree
              ref={splitTreeRef as any}
              store={p.store}
              tab={tab}
              externalPointer={p.externalPointer}
              onPromoteHover={p.onPromoteHover}
            />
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
