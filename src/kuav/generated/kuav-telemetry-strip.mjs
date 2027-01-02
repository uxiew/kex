// 由 @kuaw/kuav-target 的 sync.mjs 生成，不要手改：下次生成会盖掉。
import {
  allocNodeSpan, computed, createBlueprintHandle, createEffectScope, createStyleTableRuntime,
  effect, f32Bits, inject, kBatch, KUAW_ROOT, listenKuawNode, mountBlueprint,
  axKey, bindValue, liveRoots, mountConditionalBlock, mountForBlock, provide, releaseNodeSpan, sendAria, setKuawInputValue, unlisten,
  shallowRef, syncKuawOverlay, withPropDefaults,
} from "./runtime.mjs";

const __ST_0 = /* @__PURE__ */ createStyleTableRuntime([{"words":[117506048,0,0,0,0,0,168430604,0,851974,286795775,253176575,640828671],"tokens":[{"wordIndex":9,"cssName":"--kuav-panel","fallbackRgba":286795775},{"wordIndex":11,"cssName":"--kuav-border","fallbackRgba":640828671}]},{"words":[153,0,0,0,0,0,0,0,851976,0,253176575,3806916863]},{"words":[129,0,0,0,0,0,0,0,851974,0,253176575,3806916863]},{"words":[67108864,1088421888,1088421888,0,0,0,0,0,851968,2342237439,253176575,3806916863],"tokens":[{"wordIndex":9,"cssName":"--kuav-muted","fallbackRgba":2342237439}]},{"words":[512,0,0,0,0,0,0,0,786432,0,3806916863,3806916863],"tokens":[{"wordIndex":10,"cssName":"--kuav-text","fallbackRgba":3806916863}]},{"words":[83886209,0,0,0,0,0,33687303,0,851968,522795007,253176575,3806916863],"tokens":[{"wordIndex":9,"cssName":"--kuav-control","fallbackRgba":522795007}]},{"words":[512,0,0,0,0,0,0,0,720896,0,951974143,3806916863],"tokens":[{"wordIndex":10,"cssName":"--kuav-primary","fallbackRgba":951974143}]},{"words":[83951745,0,0,0,0,0,50530312,0,851968,522795007,253176575,640828671],"tokens":[{"wordIndex":9,"cssName":"--kuav-control","fallbackRgba":522795007},{"wordIndex":11,"cssName":"--kuav-border","fallbackRgba":640828671}]},{"words":[83951745,0,0,0,0,0,50530312,0,851968,522795007,253176575,951974143],"tokens":[{"wordIndex":9,"cssName":"--kuav-control","fallbackRgba":522795007},{"wordIndex":11,"cssName":"--kuav-primary","fallbackRgba":951974143}]},{"words":[0,0,0,0,0,0,0,0,720896,0,3806916863,3806916863],"tokens":[{"wordIndex":10,"cssName":"--kuav-text","fallbackRgba":3806916863}]},{"words":[0,0,0,0,0,0,0,0,720896,0,2342237439,3806916863],"tokens":[{"wordIndex":10,"cssName":"--kuav-muted","fallbackRgba":2342237439}]}], [[0,[[1,0,[[11,951974143]],null,[{"wordIndex":11,"cssName":"--kuav-primary","fallbackRgba":951974143}]]]],[3,[[1,0,[[9,583360255]],null,[{"wordIndex":9,"cssName":"--kuav-success","fallbackRgba":583360255}]]]],[5,[[1,0,[[9,507142143]],null,[{"wordIndex":9,"cssName":"--kuav-select","fallbackRgba":507142143}]]]],[7,[]]]);
let __BP_0 = null;

export function mountKuavTelemetryStrip(rawProps = {}, parentId = KUAW_ROOT, anchorId = 0, __slots = {}) {
  const emit = (evName, payload) => {
    const propKey = evName.startsWith('update:') ? 'onUpdate:' + evName.slice(7) : 'on' + evName[0].toUpperCase() + evName.slice(1);
    rawProps[propKey]?.(payload);
  };
const __roots = [];
const __disposers = [];
const __scope = createEffectScope();
__scope.run(() => {
  const props = withPropDefaults(rawProps, { "serverPort": 0, "sessionCount": 1, "windowCount": 1, "paneCount": 1, "portCount": 0, "cursorGlideMs": 95, "themeName": 'Nex Dark' });
  const slots = __slots;
  const online = computed(() => props.serverPort > 0);
  const summaryText = computed(() =>
    `${props.themeName} · ${props.sessionCount} 会话 / ${props.windowCount} 标签 / ${props.paneCount} 窗格 · ${
      props.cursorGlideMs > 0 ? `${props.cursorGlideMs}ms 弹簧光标` : '瞬移光标'
    }`);
  const portBadgeText = computed(() =>
  props.portCount > 0 ? `${props.portCount} 活跃端口` : '0 监听端口');
  function handleRescan() {
  emit('rescan')
}
  if (!__BP_0) __BP_0 = createBlueprintHandle([[0, 0, __ST_0.sid(0) | 0, 0, ""], [0, 0, __ST_0.sid(1) | 0, 0, ""], [0, 1, __ST_0.sid(2) | 0, 0, ""], [0, 2, __ST_0.sid(3) | 0, 0, ""], [1, 2, __ST_0.sid(4) | 0, 4, "Kuav Zero-VDOM 蓝图遥测"], [0, 2, __ST_0.sid(5) | 0, 0, ""], [1, 5, __ST_0.sid(6) | 0, 0, ""], [0, 1, __ST_0.sid(7) | 65536, 0, ""], [1, 7, __ST_0.sid(9) | 0, 4, "刷新扫描"], [1, 0, __ST_0.sid(10) | 0, 0, ""]]);
  const __b0 = mountBlueprint(__BP_0, parentId, anchorId);
  __roots.push(__b0);
  __disposers.push(__q => { __q || kBatch.op(5, __b0); releaseNodeSpan(__b0, 10); });
  bindValue(() => __ST_0.variantSid(0, ((online.value ? 1 : 0)) | 0) | 0, __t => { kBatch.op(2, __b0, __t); });
  bindValue(() => __ST_0.variantSid(1, ((online.value ? 1 : 0)) | 0) | 0, __t => { kBatch.op(2, (__b0 + 3), __t); });
  bindValue(() => __ST_0.variantSid(2, ((props.portCount > 0 ? 1 : 0)) | 0) | 0, __t => { kBatch.op(2, (__b0 + 5), __t); });
  bindValue(() => [portBadgeText.value].join(''), __t => { kBatch.text((__b0 + 6), __t); });
  kBatch.op(16, (__b0 + 7), __ST_0.sid(8));
  __disposers.push(() => { unlisten((__b0 + 7)); });
  listenKuawNode((__b0 + 7), "press", ($event) => { handleRescan($event); });
  bindValue(() => [summaryText.value].join(''), __t => { kBatch.text((__b0 + 9), __t); });
});
return { get rootIds() { return liveRoots(__roots); }, dispose(__q) { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](__q); } };
}
