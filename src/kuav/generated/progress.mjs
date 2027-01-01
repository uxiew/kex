import {
  allocNodeSpan,
  computed,
  createBlueprintHandle,
  createEffectScope,
  createStyleTableRuntime,
  effect,
  f32Bits,
  inject,
  kBatch,
  KUAW_ROOT,
  listenKuawNode,
  mountBlueprint,
  mountConditionalBlock,
  mountForBlock,
  provide,
  releaseNodeSpan,
  setKuawInputValue,
  shallowRef,
  syncKuawOverlay,
  withPropDefaults,
} from "./runtime.mjs";

const __ST_0 = /* @__PURE__ */ createStyleTableRuntime([{"words":[129,0,0,0,0,0,0,0,851976,0,253176575,3806916863]},{"words":[67108868,0,1090519040,0,0,0,0,0,851968,3806916863,253176575,3806916863]},{"words":[67108864,0,1090519040,0,0,0,0,0,851968,413161727,253176575,3806916863],"tokens":[{"wordIndex":9,"cssName":"--kuav-primary","fallbackRgba":413161727}]},{"words":[0,0,0,0,0,0,0,0,786432,0,859919871,3806916863],"tokens":[{"wordIndex":10,"cssName":"--kuav-text","fallbackRgba":859919871}]}], []);
let __BP_0 = null;
let __BP_1 = null;

export function mountNProgress(rawProps = {}, parentId = KUAW_ROOT, anchorId = 0, __slots = {}) {
  const emit = (evName, payload) => {
    const propKey = evName.startsWith('update:') ? 'onUpdate:' + evName.slice(7) : 'on' + evName[0].toUpperCase() + evName.slice(1);
    rawProps[propKey]?.(payload);
  };
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  const props = withPropDefaults(rawProps, { "type": 'line', "percentage": 0, "status": 'default', "processing": false, "indicatorPlacement": 'outside', "showIndicator": true, "height": 8, "strokeWidth": 7, "color": '#18a058', "railColor": '#e2e8f0', "unit": '%', "gapDegree": 75 });
  const slots = __slots;
  const clamped = computed(() => Math.max(0, Math.min(100, Number(props.percentage) || 0)));
  if (!__BP_0) __BP_0 = createBlueprintHandle([[0, 0, __ST_0.sid(0) | 0, 0, ""], [0, 0, __ST_0.sid(1) | 0, 0, ""], [0, 1, __ST_0.sid(2) | 0, 0, ""]]);
  const __b0 = mountBlueprint(__BP_0, parentId, anchorId);
  __roots.push(__b0);
  __disposers.push(() => { kBatch.op(5, __b0); releaseNodeSpan(__b0, 3); });
  const __if2 = mountConditionalBlock(__b0, 0, () => Boolean(props.showIndicator), (p, a) => {
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  if (!__BP_1) __BP_1 = createBlueprintHandle([[1, 0, __ST_0.sid(3) | 0, 0, ""]]);
  const __b1 = mountBlueprint(__BP_1, p, a);
  __roots.push(__b1);
  __disposers.push(() => { kBatch.op(5, __b1); releaseNodeSpan(__b1, 1); });
  effect(() => { kBatch.text(__b1, [clamped.value + props.unit].join('')); });
});
return { rootIds: __roots, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };
  });
  __disposers.push(() => __if2.dispose());
});
return { rootIds: __roots, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };
}
