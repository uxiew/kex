// 不可变递归二分分屏树模型（对标 Rex / Nex 四向任意嵌套分屏、空间几何寻路、窗格交换、键盘调宽与拓扑持久化）：
export type SplitDirection = 'horizontal' | 'vertical';
export type SplitSide = 'left' | 'right' | 'above' | 'below';
export type NavDirection = 'left' | 'right' | 'up' | 'down';

export interface PaneLeaf {
  readonly kind: 'leaf';
  readonly paneId: number;
}

export interface PaneSplit {
  readonly kind: 'split';
  readonly id: string;
  readonly direction: SplitDirection;
  /** 首栏像素尺寸（由 <Split> 拖拽动态更新；默认按 0.5 比例在渲染层自适应） */
  readonly ratio: number;
  readonly first: LayoutNode;
  readonly second: LayoutNode;
}

export type LayoutNode = PaneLeaf | PaneSplit;

export interface PreviewLeafSeed {
  readonly mode: 'file' | 'diff';
  readonly target: string;
  readonly line?: number;
  readonly diffScope?: 'worktree' | 'head';
}

export interface LayoutLeafSeed {
  readonly kind: 'leaf';
  readonly cwd?: string;
  readonly title?: string;
  /** 重启后要接着跑的命令，见 resume.ts */
  readonly run?: readonly string[];
  /** 非 PTY 原生预览叶子（Markdown / Git Diff / 代码 / 图像） */
  readonly preview?: PreviewLeafSeed;
}

export interface LayoutSplitSeed {
  readonly kind: 'split';
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly first: LayoutBlueprint;
  readonly second: LayoutBlueprint;
}

export type LayoutBlueprint = LayoutLeafSeed | LayoutSplitSeed;

export interface StageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FloatingPaneSpec extends StageRect {
  readonly paneId: number;
  readonly minimized?: boolean;
}

export interface FloatingPaneSeed extends StageRect {
  readonly leaf: LayoutLeafSeed;
  readonly minimized?: boolean;
}

export interface SplitGutter extends StageRect {
  readonly id: string;
  readonly direction: SplitDirection;
  readonly spanX: number;
  readonly spanY: number;
  readonly spanW: number;
  readonly spanH: number;
  readonly ratio: number;
}

let nextSplitSeq = 1;

export function makeLeaf(paneId: number): PaneLeaf {
  return { kind: 'leaf', paneId };
}

export function collectPaneIds(node: LayoutNode, out: number[] = []): number[] {
  if (node.kind === 'leaf') {
    out.push(node.paneId);
  } else {
    collectPaneIds(node.first, out);
    collectPaneIds(node.second, out);
  }
  return out;
}

export function hasPaneId(node: LayoutNode, paneId: number): boolean {
  if (node.kind === 'leaf') return node.paneId === paneId;
  return hasPaneId(node.first, paneId) || hasPaneId(node.second, paneId);
}

export function splitLeafSide(
  node: LayoutNode,
  targetPaneId: number,
  newPaneId: number,
  side: SplitSide,
): LayoutNode {
  if (node.kind === 'leaf') {
    if (node.paneId !== targetPaneId) return node;
    const direction: SplitDirection = (side === 'left' || side === 'right') ? 'horizontal' : 'vertical';
    const putFirst = side === 'left' || side === 'above';
    return {
      kind: 'split',
      id: `sp-${nextSplitSeq++}`,
      direction,
      ratio: 0.5,
      first: putFirst ? makeLeaf(newPaneId) : node,
      second: putFirst ? node : makeLeaf(newPaneId),
    };
  }
  const f = splitLeafSide(node.first, targetPaneId, newPaneId, side);
  if (f !== node.first) return { ...node, first: f };
  const s = splitLeafSide(node.second, targetPaneId, newPaneId, side);
  if (s !== node.second) return { ...node, second: s };
  return node;
}

export function splitLeaf(
  node: LayoutNode,
  targetPaneId: number,
  newPaneId: number,
  direction: SplitDirection,
): LayoutNode {
  return splitLeafSide(node, targetPaneId, newPaneId, direction === 'horizontal' ? 'right' : 'below');
}

/** 将整棵分屏子树嫁接到目标布局树的四向边缘（拖拽整个窗口标签并入当前主工作区时保持全部 PTY 实例不断连） */
export function graftSubtree(
  targetRoot: LayoutNode,
  subtree: LayoutNode,
  side: SplitSide,
): LayoutNode {
  const direction: SplitDirection = (side === 'left' || side === 'right') ? 'horizontal' : 'vertical';
  const putFirst = side === 'left' || side === 'above';
  return {
    kind: 'split',
    id: `sp-${nextSplitSeq++}`,
    direction,
    ratio: 0.5,
    first: putFirst ? subtree : targetRoot,
    second: putFirst ? targetRoot : subtree,
  };
}

/** 在同一分屏树内将某个叶子窗格重新停靠至目标窗格的五向热区（center 为原地互换位置，四向为摘除后重新切分） */
export function dockLeafToTarget(
  root: LayoutNode,
  draggedPaneId: number,
  targetPaneId: number,
  zone: 'left' | 'right' | 'top' | 'bottom' | 'center',
): LayoutNode {
  if (draggedPaneId === targetPaneId || !hasPaneId(root, draggedPaneId) || !hasPaneId(root, targetPaneId)) {
    return root;
  }
  if (zone === 'center') {
    return swapLeaves(root, draggedPaneId, targetPaneId);
  }
  const stripped = removeLeaf(root, draggedPaneId);
  if (!stripped) return root;
  const side: SplitSide = zone === 'left' ? 'left' : zone === 'right' ? 'right' : zone === 'top' ? 'above' : 'below';
  return splitLeafSide(stripped, targetPaneId, draggedPaneId, side);
}

export function swapLeaves(node: LayoutNode, paneA: number, paneB: number): LayoutNode {
  if (paneA === paneB || !hasPaneId(node, paneA) || !hasPaneId(node, paneB)) return node;
  const mapLeaf = (cur: LayoutNode): LayoutNode => {
    if (cur.kind === 'leaf') {
      if (cur.paneId === paneA) return makeLeaf(paneB);
      if (cur.paneId === paneB) return makeLeaf(paneA);
      return cur;
    }
    return { ...cur, first: mapLeaf(cur.first), second: mapLeaf(cur.second) };
  };
  return mapLeaf(node);
}

export function equalizeSplits(node: LayoutNode): LayoutNode {
  if (node.kind === 'leaf') return node;
  return {
    ...node,
    ratio: 0.5,
    first: equalizeSplits(node.first),
    second: equalizeSplits(node.second),
  };
}

export function adjustNearestSplitRatio(
  node: LayoutNode,
  targetPaneId: number,
  dir: NavDirection,
  step = 0.05,
): LayoutNode {
  const wantAxis: SplitDirection = (dir === 'left' || dir === 'right') ? 'horizontal' : 'vertical';
  const delta = (dir === 'left' || dir === 'up') ? -Math.abs(step) : Math.abs(step);

  const walk = (cur: LayoutNode): { next: LayoutNode; handled: boolean; contains: boolean } => {
    if (cur.kind === 'leaf') {
      return { next: cur, handled: false, contains: cur.paneId === targetPaneId };
    }
    const rf = walk(cur.first);
    if (rf.handled) return { next: { ...cur, first: rf.next }, handled: true, contains: true };
    const rs = walk(cur.second);
    if (rs.handled) return { next: { ...cur, second: rs.next }, handled: true, contains: true };
    const contains = rf.contains || rs.contains;
    if (contains && cur.direction === wantAxis) {
      const clamped = Math.min(0.85, Math.max(0.15, cur.ratio + delta));
      return { next: { ...cur, ratio: clamped }, handled: true, contains: true };
    }
    return { next: cur, handled: false, contains };
  };
  return walk(node).next;
}

export function serializeLayoutBlueprint(
  node: LayoutNode,
  resolveLeaf: (paneId: number) => Omit<LayoutLeafSeed, 'kind'>,
): LayoutBlueprint {
  if (node.kind === 'leaf') {
    return { kind: 'leaf', ...resolveLeaf(node.paneId) };
  }
  return {
    kind: 'split',
    direction: node.direction,
    ratio: node.ratio,
    first: serializeLayoutBlueprint(node.first, resolveLeaf),
    second: serializeLayoutBlueprint(node.second, resolveLeaf),
  };
}

export async function hydrateLayoutBlueprint(
  bp: LayoutBlueprint,
  spawnLeaf: (seed: LayoutLeafSeed) => Promise<number>,
): Promise<LayoutNode> {
  if (bp.kind === 'leaf') {
    const paneId = await spawnLeaf(bp);
    return makeLeaf(paneId);
  }
  const first = await hydrateLayoutBlueprint(bp.first, spawnLeaf);
  const second = await hydrateLayoutBlueprint(bp.second, spawnLeaf);
  return {
    kind: 'split',
    id: `sp-${nextSplitSeq++}`,
    direction: bp.direction === 'vertical' ? 'vertical' : 'horizontal',
    ratio: Math.min(0.85, Math.max(0.15, Number(bp.ratio) || 0.5)),
    first,
    second,
  };
}

export function removeLeaf(node: LayoutNode, targetPaneId: number): LayoutNode | null {
  if (node.kind === 'leaf') {
    return node.paneId === targetPaneId ? null : node;
  }
  const f = removeLeaf(node.first, targetPaneId);
  const s = removeLeaf(node.second, targetPaneId);
  if (!f && !s) return null;
  if (!f) return s;
  if (!s) return f;
  if (f === node.first && s === node.second) return node;
  return { ...node, first: f, second: s };
}

export function updateSplitRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.kind === 'leaf') return node;
  const clamped = Math.min(0.85, Math.max(0.15, ratio));
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  const f = updateSplitRatio(node.first, splitId, clamped);
  if (f !== node.first) return { ...node, first: f };
  const s = updateSplitRatio(node.second, splitId, clamped);
  if (s !== node.second) return { ...node, second: s };
  return node;
}

interface NormBox {
  readonly paneId: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function projectBoxes(node: LayoutNode, x = 0, y = 0, w = 1, h = 1, out: NormBox[] = []): NormBox[] {
  if (node.kind === 'leaf') {
    out.push({ paneId: node.paneId, x, y, w, h });
    return out;
  }
  if (node.direction === 'horizontal') {
    const w1 = w * node.ratio;
    projectBoxes(node.first, x, y, w1, h, out);
    projectBoxes(node.second, x + w1, y, w - w1, h, out);
  } else {
    const h1 = h * node.ratio;
    projectBoxes(node.first, x, y, w, h1, out);
    projectBoxes(node.second, x, y + h1, w, h - h1, out);
  }
  return out;
}

/** 归一化空间几何邻接寻路：按方向（左/右/上/下）定位距离最近的目标分屏窗格 */
export function findAdjacentPane(root: LayoutNode, currentPaneId: number, dir: NavDirection): number | null {
  const boxes = projectBoxes(root);
  const cur = boxes.find(b => b.paneId === currentPaneId);
  if (!cur || boxes.length <= 1) return null;

  const cx = cur.x + cur.w * 0.5;
  const cy = cur.y + cur.h * 0.5;
  let bestId: number | null = null;
  let bestDist = Infinity;

  for (const cand of boxes) {
    if (cand.paneId === currentPaneId) continue;
    const tx = cand.x + cand.w * 0.5;
    const ty = cand.y + cand.h * 0.5;
    if (dir === 'left' && tx >= cur.x + 1e-4) continue;
    if (dir === 'right' && tx <= cur.x + cur.w - 1e-4) continue;
    if (dir === 'up' && ty >= cur.y + 1e-4) continue;
    if (dir === 'down' && ty <= cur.y + cur.h - 1e-4) continue;

    const primary = (dir === 'left' || dir === 'right') ? Math.abs(tx - cx) : Math.abs(ty - cy);
    const cross = (dir === 'left' || dir === 'right') ? Math.abs(ty - cy) * 2.2 : Math.abs(tx - cx) * 2.2;
    const score = primary + cross;
    if (score < bestDist) {
      bestDist = score;
      bestId = cand.paneId;
    }
  }
  return bestId;
}

/**
 * 将递归二分分屏树确定性投影为扁平舞台像素坐标（leaves + gutters）：
 * 所有窗格可在同一扁平容器中以稳定 key 常驻挂载，分屏、关闭、互换、悬浮与最大化均可直接走 C11 120Hz FLIP 几何插值而不触发组件卸载重挂。
 */
export function computeTiledLayout(
  root: LayoutNode,
  stageW: number,
  stageH: number,
  gap = 5,
  minPane = 110,
): { leaves: Map<number, StageRect>; gutters: SplitGutter[] } {
  const leaves = new Map<number, StageRect>();
  const gutters: SplitGutter[] = [];
  const W = Math.max(120, Math.round(stageW));
  const H = Math.max(80, Math.round(stageH));

  const walk = (node: LayoutNode, x: number, y: number, w: number, h: number) => {
    if (node.kind === 'leaf') {
      leaves.set(node.paneId, {
        x: Math.round(x),
        y: Math.round(y),
        width: Math.max(40, Math.round(w)),
        height: Math.max(32, Math.round(h)),
      });
      return;
    }
    const horiz = node.direction === 'horizontal';
    const span = horiz ? w : h;
    const g = Math.min(gap, Math.max(1, Math.floor(span * 0.08)));
    const usable = Math.max(40, span - g);
    const rawRatio = node.ratio > 0 && node.ratio < 1
      ? node.ratio
      : (node.ratio >= 1 && usable > 0 ? node.ratio / usable : 0.5);
    const ratio = Math.min(0.85, Math.max(0.15, rawRatio));
    const minEff = Math.min(minPane, Math.floor(usable * 0.45));
    const firstSpan = Math.min(usable - minEff, Math.max(minEff, Math.round(usable * ratio)));
    const secondSpan = Math.max(20, usable - firstSpan);

    if (horiz) {
      walk(node.first, x, y, firstSpan, h);
      gutters.push({
        id: node.id,
        direction: 'horizontal',
        x: Math.round(x + firstSpan),
        y: Math.round(y),
        width: Math.max(5, g),
        height: Math.round(h),
        spanX: x,
        spanY: y,
        spanW: usable,
        spanH: h,
        ratio: firstSpan / usable,
      });
      walk(node.second, x + firstSpan + g, y, secondSpan, h);
    } else {
      walk(node.first, x, y, w, firstSpan);
      gutters.push({
        id: node.id,
        direction: 'vertical',
        x: Math.round(x),
        y: Math.round(y + firstSpan),
        width: Math.round(w),
        height: Math.max(5, g),
        spanX: x,
        spanY: y,
        spanW: w,
        spanH: usable,
        ratio: firstSpan / usable,
      });
      walk(node.second, x, y + firstSpan + g, w, secondSpan);
    }
  };

  walk(root, 0, 0, W, H);
  return { leaves, gutters };
}
