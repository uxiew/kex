// 由 @kuaw/kuav-target 的 sync.mjs 生成，不要手改：下次生成会盖掉。
import {
  allocNodeSpan, computed, createBlueprintHandle, createEffectScope, createStyleTableRuntime,
  effect, f32Bits, inject, kBatch, KUAW_ROOT, listenKuawNode, mountBlueprint,
  axKey, bindValue, liveRoots, mountConditionalBlock, mountForBlock, provide, releaseNodeSpan, sendAria, setKuawInputValue, unlisten,
  shallowRef, syncKuawOverlay, withPropDefaults,
} from "./runtime.mjs";

const __ST_0 = /* @__PURE__ */ createStyleTableRuntime([{"words":[67174529,0,0,0,0,0,33687046,0,851968,4059429375,253176575,3419791871]},{"words":[0,0,0,0,0,0,0,0,720896,0,859919871,3806916863]}], [[0,[[1,0,[[6,50530312]]]]]]);
let __BP_0 = null;

export function mountNKbd(rawProps = {}, parentId = KUAW_ROOT, anchorId = 0, __slots = {}) {
  const emit = (evName, payload) => {
    const propKey = evName.startsWith('update:') ? 'onUpdate:' + evName.slice(7) : 'on' + evName[0].toUpperCase() + evName.slice(1);
    rawProps[propKey]?.(payload);
  };
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  const props = withPropDefaults(rawProps, { "size": 'small' });
  const slots = __slots;
  if (!__BP_0) __BP_0 = createBlueprintHandle([[0, 0, __ST_0.sid(0) | 0, 0, ""], [1, 0, __ST_0.sid(1) | 0, 0, ""]]);
  const __b0 = mountBlueprint(__BP_0, parentId, anchorId);
  __roots.push(__b0);
  __disposers.push(__q => { __q || kBatch.op(5, __b0); releaseNodeSpan(__b0, 2); });
  bindValue(() => __ST_0.variantSid(0, ((props.size === 'medium' ? 1 : 0)) | 0) | 0, __t => { kBatch.op(2, __b0, __t); });
  bindValue(() => [props.shortcut].join(''), __t => { kBatch.text((__b0 + 1), __t); });
});
return { get rootIds() { return liveRoots(__roots); }, dispose(__q) { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](__q); } };
}
