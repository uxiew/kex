// 由 @kuaw/kuav-target 的 sync.mjs 生成，不要手改：下次生成会盖掉。
import {
  allocNodeSpan, computed, createBlueprintHandle, createEffectScope, createStyleTableRuntime,
  effect, f32Bits, inject, kBatch, KUAW_ROOT, listenKuawNode, mountBlueprint,
  bindAria, bindStates, bindStyle, bindText, liveRoots, mountConditionalBlock, mountForBlock, provide, releaseNodeSpan, setAria, setKuawInputValue,
  shallowRef, syncKuawOverlay, withPropDefaults,
} from "./runtime.mjs";

const __ST_0 = /* @__PURE__ */ createStyleTableRuntime([{"words":[1,0,0,0,0,0,0,0,851968,0,253176575,3806916863]},{"words":[150994944,0,1099956224,1099956224,0,0,1542,0,851968,3492827391,253176575,3806916863],"more":[768,2143289344,0,0,2143289344],"tokens":[{"wordIndex":9,"cssName":"--fmp-ui-error-color","fallbackRgba":3492827391}]},{"words":[0,0,0,0,0,0,0,0,851968,0,253176575,3806916863],"more":[768,0,0,0,0]},{"words":[2048,0,0,0,0,0,0,0,786432,0,4294967295,3806916863]}], [[1,[[1,0,[]],[2,0,[[0,0],[1,1090519040],[2,1090519040],[3,1090519040],[6,0]],[768,2143289344,1082130432,1082130432,2143289344]],[4,0,[[9,413161727]],null,[{"wordIndex":9,"cssName":"--fmp-ui-success-color","fallbackRgba":413161727}]],[8,0,[[9,545321215]],null,[{"wordIndex":9,"cssName":"--fmp-ui-info-color","fallbackRgba":545321215}]],[16,0,[[9,4037026047]],null,[{"wordIndex":9,"cssName":"--fmp-ui-warning-color","fallbackRgba":4037026047}]],[32,0,[[9,1987871487]]]]]]);
let __BP_0 = null;
let __BP_1 = null;
let __BP_2 = null;
let __BP_3 = null;

export function mountNBadge(rawProps = {}, parentId = KUAW_ROOT, anchorId = 0, __slots = {}) {
  const emit = (evName, payload) => {
    const propKey = evName.startsWith('update:') ? 'onUpdate:' + evName.slice(7) : 'on' + evName[0].toUpperCase() + evName.slice(1);
    rawProps[propKey]?.(payload);
  };
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  const props = withPropDefaults(rawProps, { "value": '', "max": 99, "dot": false, "processing": false, "show": true, "showZero": false, "type": 'error' });
  const slots = __slots;
  const numeric = computed(() => (typeof props.value === 'number' ? props.value : Number(props.value)));
  const display = computed(() => {
  if (
    typeof props.value === 'number' ||
    (props.value !== '' && !Number.isNaN(numeric.value) && String(numeric.value) === String(props.value))
  ) {
    return numeric.value > props.max ? props.max + '+' : String(numeric.value)
  }
  return String(props.value)
});
  const hasPayload = computed(() => {
  if (props.dot) return true
  if (props.value === '' || props.value == null) return false
  return true
});
  const shouldDisplayPayload = computed(() => {
  if (props.dot) return true
  if (props.value === '' || props.value == null) return false
  if ((props.value === 0 || props.value === '0') && !props.showZero) return false
  return true
});
  const visible = computed(() => Boolean(props.show) && shouldDisplayPayload.value);
  if (!__BP_0) __BP_0 = createBlueprintHandle([[0, 0, __ST_0.sid(0) | 0, 0, ""]]);
  const __b0 = mountBlueprint(__BP_0, parentId, anchorId);
  __roots.push(__b0);
  __disposers.push(() => { kBatch.op(5, __b0); releaseNodeSpan(__b0, 1); });
  const __out1 = __slots["default"] ? __slots["default"](__b0, 0, {}) : { rootIds: [], dispose() {} };
  __disposers.push(() => __out1.dispose());
  const __if7 = mountConditionalBlock(__b0, 0, () => Boolean(hasPayload.value), (__p, __a) => {
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  if (!__BP_1) __BP_1 = createBlueprintHandle([[0, 0, __ST_0.sid(1) | 0, 0, ""]]);
  const __b2 = mountBlueprint(__BP_1, __p, __a);
  __roots.push(__b2);
  __disposers.push(() => { kBatch.op(5, __b2); releaseNodeSpan(__b2, 1); });
  bindStyle(__b2, () => __ST_0.variantSid(0, (((props.type === 'hidden' || !visible.value ? 1 : 0) | (props.type === 'dot' || props.dot ? 2 : 0) | (props.type === 'success' ? 4 : 0) | (props.type === 'info' ? 8 : 0) | (props.type === 'warning' ? 16 : 0) | (props.type === 'default' ? 32 : 0))) | 0) | 0);
  const __if4 = mountConditionalBlock(__b2, 0, () => Boolean(props.processing && visible.value), (__p, __a) => {
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  if (!__BP_2) __BP_2 = createBlueprintHandle([[0, 0, __ST_0.sid(2) | 0, 0, ""]]);
  const __b3 = mountBlueprint(__BP_2, __p, __a);
  __roots.push(__b3);
  __disposers.push(() => { kBatch.op(5, __b3); releaseNodeSpan(__b3, 1); });
});
return { get rootIds() { return liveRoots(__roots); }, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };
  });
  __disposers.push(() => __if4.dispose());
  const __if6 = mountConditionalBlock(__b2, 0, () => Boolean(!props.dot), (__p, __a) => {
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  if (!__BP_3) __BP_3 = createBlueprintHandle([[1, 0, __ST_0.sid(3) | 0, 0, ""]]);
  const __b5 = mountBlueprint(__BP_3, __p, __a);
  __roots.push(__b5);
  __disposers.push(() => { kBatch.op(5, __b5); releaseNodeSpan(__b5, 1); });
  bindText(__b5, () => [display.value].join(''));
});
return { get rootIds() { return liveRoots(__roots); }, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };
  });
  __disposers.push(() => __if6.dispose());
});
return { get rootIds() { return liveRoots(__roots); }, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };
  });
  __disposers.push(() => __if7.dispose());
});
return { get rootIds() { return liveRoots(__roots); }, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };
}
