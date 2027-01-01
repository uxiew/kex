/**
 * Application-owned `kuaw` C11 Target UI Adapter for Kex (`createKuawTargetAdapter`),
 * built on `kuav`'s Open Target Adapter SPI (`defineKuavTarget`).
 */

import { encodeStyleTableForKuaw } from './kstyle-encoder.mjs';

const KOP = { CREATE: 1, STYLE: 2, INSERT: 3, REMOVE: 5, HOVER: 16, IMAGE: 21 };
const KKIND = { BOX: 0, TEXT: 1, INPUT: 3, VLIST: 4, SCROLL: 5, IMAGE: 8 };
const KFLAG = {
  CLICK: 1 << 16, HIDE: 2 << 16, CTX: 8 << 16, PASS: 16 << 16,
  MULTI: 32 << 16, FLOAT: 64 << 16, SELECT: 256 << 16,
};
const KSLOT_STATIC = 4;

const toPascalIdent = name => {
  const clean = String(name).replace(/[^A-Za-z0-9_$]/g, '');
  return clean ? clean[0].toUpperCase() + clean.slice(1) : 'Component';
};

function mapPrimitiveToKuawKind(kind) {
  switch (kind) {
    case 'View':
    case 'Overlay': return KKIND.BOX;
    case 'Text':
    case 'Span': return KKIND.TEXT;
    case 'Input': return KKIND.INPUT;
    case 'VirtualList': return KKIND.VLIST;
    case 'ScrollView': return KKIND.SCROLL;
    case 'Image': return KKIND.IMAGE;
    default: return KKIND.BOX;
  }
}

function computeStaticNodeFlags(node, hasPressListener, hasContextListener) {
  let flags = 0;
  const attrs = node.staticAttrs ?? {};
  if (hasPressListener) flags |= KFLAG.CLICK;
  if (hasContextListener) flags |= KFLAG.CTX;
  if (node.kind === 'Overlay') {
    flags |= KFLAG.FLOAT;
    if (String(attrs.mode ?? 'modal') !== 'popover') flags |= KFLAG.CLICK;
  }
  if (attrs.selectable) flags |= KFLAG.SELECT;
  if (node.kind === 'Input') {
    if (attrs.password) flags |= KFLAG.PASS;
    if (attrs.multiline) flags |= KFLAG.MULTI;
  }
  return flags;
}

function canUseNativeDefBp(bp) {
  if (bp.nodes.length < 1 || bp.nodes.length > 256) return false;
  for (let i = 0; i < bp.nodes.length; i++) {
    const n = bp.nodes[i];
    if (mapPrimitiveToKuawKind(n.kind) > KKIND.VLIST) return false;
    if (i > 0) {
      const pIdx = n.parentId;
      if (pIdx < 0 || pIdx >= i || mapPrimitiveToKuawKind(bp.nodes[pIdx].kind) !== KKIND.BOX) return false;
    }
  }
  return true;
}

function unwrapPropDefaultFactory(defaultExpr, tsType) {
  const d = String(defaultExpr).trim();
  const isFnProp = /=>|\bFunction\b/i.test(String(tsType));
  return !isFnProp && /^\(\s*\)\s*=>/.test(d) ? `(${d})()` : d;
}

function buildPropsDefaultsCode(ir) {
  const entries = ir.props
    .filter(p => p.defaultExpr !== undefined)
    .map(p => `${JSON.stringify(p.name)}: ${unwrapPropDefaultFactory(p.defaultExpr, p.tsType)}`);
  return entries.length === 0
    ? '  const props = rawProps;'
    : `  const props = withPropDefaults(rawProps, { ${entries.join(', ')} });`;
}

function emitSetupBindingsCode(ir, extractSetupAstBindings) {
  const extracted = extractSetupAstBindings(ir);
  const lines = [];
  const declaredNames = new Set([
    ...ir.setupScript.signals,
    ...ir.setupScript.computeds,
    ...extracted.constants.map(c => c.name),
    ...extracted.functions.map(f => f.name),
    ...(ir.setupScript.injects ?? []).map(i => i.localName),
  ]);
  if (!declaredNames.has('slots')) lines.push('  const slots = __slots;');
  if (!declaredNames.has('toRef') && /\btoRef\s*\(/.test(ir.setupScript.code)) {
    lines.push("  const toRef = (o, k) => ({ get value() { return typeof o === 'function' ? o() : k ? o?.[k] : o?.value ?? o; } });");
  }
  for (const inj of ir.setupScript.injects ?? []) {
    lines.push(`  const ${inj.localName} = inject(${inj.keyExpr}, ${inj.defaultExpr ?? 'undefined'});`);
  }
  for (const decl of extracted.orderedDecls) {
    if (decl.kind === 'constant') {
      lines.push(`  const ${decl.name} = ${decl.initCode};`);
    } else if (decl.kind === 'signal') {
      const s = decl.name;
      const model = extracted.signalModels.get(s);
      if (model) {
        const modelDef = model.defaultExpr !== undefined ? unwrapPropDefaultFactory(model.defaultExpr, model.tsType) : 'undefined';
        lines.push(
          `  const ${s} = (() => {`,
          `    let _prev = rawProps[${JSON.stringify(model.name)}];`,
          `    const _inner = shallowRef(_prev !== undefined ? _prev : (${modelDef}));`,
          `    effect(() => { const _cur = rawProps[${JSON.stringify(model.name)}]; if (_cur !== _prev) { _prev = _cur; if (_cur !== undefined) _inner.value = _cur; } });`,
          `    return {`,
          `      get value() { return _inner.value; },`,
          `      set value(v) { _inner.value = v; rawProps[${JSON.stringify('onUpdate:' + model.name)}]?.(v); }`,
          `    };`,
          `  })();`,
        );
      } else {
        lines.push(`  const ${s} = shallowRef(${extracted.signalInits.get(s) ?? 'null'});`);
      }
    } else {
      lines.push(`  const ${decl.name} = computed(${extracted.computedGetters.get(decl.name) ?? '() => null'});`);
    }
  }
  for (const prov of ir.setupScript.provides ?? []) {
    lines.push(`  provide(${prov.keyExpr}, ${prov.valueExpr});`);
  }
  for (const fn of extracted.functions) {
    lines.push(`  ${fn.async ? 'async ' : ''}function ${fn.name}(${fn.paramsCode}) ${fn.bodyCode}`);
  }
  return lines.join('\n');
}

export function createKuawTargetAdapter({ defineKuavTarget, extractSetupAstBindings, indexBlockOperations, substituteInlineProps }) {
  return defineKuavTarget({
    name: 'kuaw',
    fileExtension: '.mjs',
    defaultRuntimeImport: './runtime.mjs',
    emitComponent(ir, targetCtx) {
      const compIdent = toPascalIdent(ir.name);
      const exportName = `mount${compIdent}`;
      const runtimeImport = targetCtx.runtimeImport ?? './runtime.mjs';

      const styleVarByComp = new Map();
      const styleDecls = [];
      const bpLazyLines = [];
      const externalChildImports = new Map();
      let bpDeclCounter = 0;
      let localVarSeq = 0;

      const ensureCompStyleVar = targetIr => {
        const hit = styleVarByComp.get(targetIr.name);
        if (hit) return hit;
        const varName = `__ST_${styleVarByComp.size}`;
        styleVarByComp.set(targetIr.name, varName);
        const encoded = encodeStyleTableForKuaw(targetIr.styles);
        styleDecls.push(
          `const ${varName} = /* @__PURE__ */ createStyleTableRuntime(${JSON.stringify(encoded.statics)}, ${JSON.stringify(encoded.groups)});`,
        );
        return varName;
      };

      ensureCompStyleVar(ir);

      const emitNodeInitAndEffects = (n, nodeIdExpr, staticFlags, iOps, rOps, ctx, stmts) => {
        if (n.hoverStyleId !== undefined) {
          stmts.push(`  kBatch.op(${KOP.HOVER}, ${nodeIdExpr}, ${ctx.styleVar}.sid(${n.hoverStyleId}));`);
        }
        const attrs = n.staticAttrs ?? {};
        if (n.kind === 'Input') {
          if (attrs.placeholder !== undefined) stmts.push(`  kBatch.hint(${nodeIdExpr}, ${JSON.stringify(String(attrs.placeholder))});`);
          if (attrs.value !== undefined) stmts.push(`  setKuawInputValue(${nodeIdExpr}, ${JSON.stringify(String(attrs.value))});`);
        } else if (n.kind === 'Image' && attrs.src !== undefined) {
          const fitNum = attrs.fit === 'cover' ? 1 : attrs.fit === 'fill' ? 2 : 0;
          const iw = Number(attrs.intrinsicWidth ?? 0) || 0;
          const ih = Number(attrs.intrinsicHeight ?? 0) || 0;
          stmts.push(`  kBatch.words(${KOP.IMAGE}, [${nodeIdExpr}, ${fitNum}, f32Bits(${iw}), f32Bits(${ih}), ${JSON.stringify(String(attrs.src))}]);`);
        }

        let overlayEscArg = '';
        if (n.kind === 'Overlay') {
          const openChangeOp = iOps.find(o => o.type === 'listen' && o.event === 'openChange');
          if (openChangeOp && attrs.closeOnEscape !== false) {
            const mapped = substituteInlineProps(openChangeOp.handlerExpr, ctx.propSubst);
            const body = /^[A-Za-z_$][\w$]*$/.test(mapped) ? `${mapped}($event)` : mapped;
            overlayEscArg = `, () => { const $event = { open: false, reason: 'escape' }; ${body}; }`;
          }
          stmts.push(`  __disposers.push(() => { syncKuawOverlay(${nodeIdExpr}, false); });`);
        }

        for (const iop of iOps) {
          if (iop.type !== 'listen') continue;
          if (!['press', 'contextMenu', 'input', 'submit', 'scroll'].includes(iop.event)) continue;
          const mapped = substituteInlineProps(iop.handlerExpr, ctx.propSubst);
          const body = /^[A-Za-z_$][\w$]*$/.test(mapped) ? `${mapped}($event)` : mapped;
          stmts.push(`  listenKuawNode(${nodeIdExpr}, ${JSON.stringify(iop.event)}, ($event) => { ${body}; });`);
        }

        let hasDynamicOverlayOpen = false;
        for (const rop of rOps) {
          if (rop.type === 'setText') {
            stmts.push(`  effect(() => { kBatch.text(${nodeIdExpr}, [${substituteInlineProps(rop.expr, ctx.propSubst)}].join('')); });`);
          } else if (rop.type === 'setStyleMask') {
            stmts.push(
              `  effect(() => { kBatch.op(${KOP.STYLE}, ${nodeIdExpr}, ${ctx.styleVar}.variantSid(${rop.variantGroupId}, (${substituteInlineProps(rop.maskExpr, ctx.propSubst)}) | 0) | ${staticFlags}); });`,
            );
          } else if (rop.type === 'setProp') {
            const expr = substituteInlineProps(rop.expr, ctx.propSubst);
            if (n.kind === 'Input' && (rop.key === 'value' || rop.key === 'modelValue')) {
              stmts.push(`  effect(() => { setKuawInputValue(${nodeIdExpr}, [${expr}].join('')); });`);
            } else if (n.kind === 'Input' && rop.key === 'placeholder') {
              stmts.push(`  effect(() => { kBatch.hint(${nodeIdExpr}, [${expr}].join('')); });`);
            } else if (n.kind === 'Image' && rop.key === 'src') {
              const fitNum = attrs.fit === 'cover' ? 1 : attrs.fit === 'fill' ? 2 : 0;
              stmts.push(`  effect(() => { kBatch.words(${KOP.IMAGE}, [${nodeIdExpr}, ${fitNum}, 0, 0, [${expr}].join('')]); });`);
            } else if (n.kind === 'Overlay' && rop.key === 'open') {
              hasDynamicOverlayOpen = true;
              const modalTrap = String(attrs.mode ?? 'modal') !== 'popover';
              stmts.push(`  effect(() => { syncKuawOverlay(${nodeIdExpr}, Boolean(${expr}), ${ctx.styleVar}.sid(${n.baseStyleId}) | ${staticFlags}, ${modalTrap}${overlayEscArg}); });`);
            }
          }
        }
        if (n.kind === 'Overlay' && !hasDynamicOverlayOpen) {
          const modalTrap = String(attrs.mode ?? 'modal') !== 'popover';
          stmts.push(`  syncKuawOverlay(${nodeIdExpr}, ${Boolean(attrs.open)}, ${ctx.styleVar}.sid(${n.baseStyleId}) | ${staticFlags}, ${modalTrap}${overlayEscArg});`);
        }
      };

      const emitBlockFnBody = (block, parentVar, anchorVar, ctx, preambleCode) => {
        const bpMap = new Map(ctx.compIr.blueprints.map(b => [b.id, b]));
        const { initByTarget, reactiveByTarget } = indexBlockOperations(block);
        const nodeExprByRef = new Map();
        const stmts = [
          'const __roots = [];',
          'const __disposers = [];',
          'const __scope = createEffectScope();',
          '__scope.run(() => {',
          ...(preambleCode ? [preambleCode] : []),
        ];

        for (const entry of block.roots) {
          if (entry.kind === 'blueprint') {
            const bp = bpMap.get(entry.blueprintId);
            if (!bp || bp.nodes.length === 0) continue;
            if (canUseNativeDefBp(bp)) {
              const bpHandleVar = `__BP_${bpDeclCounter++}`;
              const nodeSpecs = [];
              const flagsByLocalId = new Map();
              for (let idx = 0; idx < bp.nodes.length; idx++) {
                const n = bp.nodes[idx];
                const tRef = `${entry.instanceVar}:${idx}`;
                const iOps = initByTarget.get(tRef) ?? [];
                const fl = computeStaticNodeFlags(
                  n,
                  iOps.some(o => o.type === 'listen' && o.event === 'press'),
                  iOps.some(o => o.type === 'listen' && o.event === 'contextMenu'),
                );
                flagsByLocalId.set(idx, fl);
                nodeSpecs.push(
                  `[${mapPrimitiveToKuawKind(n.kind)}, ${idx === 0 ? 0 : n.parentId}, ${ctx.styleVar}.sid(${n.baseStyleId}) | ${fl}, ${n.staticText ? KSLOT_STATIC : 0}, ${JSON.stringify(n.staticText ?? '')}]`,
                );
              }
              bpLazyLines.push(`let ${bpHandleVar} = null;`);
              const baseVar = `__b${localVarSeq++}`;
              stmts.push(
                `  if (!${bpHandleVar}) ${bpHandleVar} = createBlueprintHandle([${nodeSpecs.join(', ')}]);`,
                `  const ${baseVar} = mountBlueprint(${bpHandleVar}, ${parentVar}, ${anchorVar});`,
                `  __roots.push(${baseVar});`,
                `  __disposers.push(() => { kBatch.op(${KOP.REMOVE}, ${baseVar}); releaseNodeSpan(${baseVar}, ${bp.nodes.length}); });`,
              );
              for (let idx = 0; idx < bp.nodes.length; idx++) {
                const n = bp.nodes[idx];
                const nodeIdExpr = idx === 0 ? baseVar : `(${baseVar} + ${idx})`;
                const tRef = `${entry.instanceVar}:${idx}`;
                nodeExprByRef.set(tRef, nodeIdExpr);
                emitNodeInitAndEffects(n, nodeIdExpr, flagsByLocalId.get(idx) ?? 0, initByTarget.get(tRef) ?? [], reactiveByTarget.get(tRef) ?? [], ctx, stmts);
              }
            } else {
              const idVarByIdx = new Map();
              const textHostByIdx = new Map();
              const textPartsByHost = new Map();
              for (let idx = 0; idx < bp.nodes.length; idx++) {
                const n = bp.nodes[idx];
                const tRef = `${entry.instanceVar}:${idx}`;
                const parentTextHost =
                  idx > 0
                    ? textHostByIdx.get(n.parentId) ?? (mapPrimitiveToKuawKind(bp.nodes[n.parentId].kind) === KKIND.TEXT ? n.parentId : undefined)
                    : undefined;
                if (parentTextHost !== undefined) {
                  textHostByIdx.set(idx, parentTextHost);
                  const list = textPartsByHost.get(parentTextHost) ?? [];
                  if (n.staticText) list.push(JSON.stringify(n.staticText));
                  for (const rop of reactiveByTarget.get(tRef) ?? []) {
                    if (rop.type === 'setText') list.push(`[${substituteInlineProps(rop.expr, ctx.propSubst)}].join('')`);
                  }
                  textPartsByHost.set(parentTextHost, list);
                  continue;
                }
                const nVar = `__n${localVarSeq++}`;
                idVarByIdx.set(idx, nVar);
                nodeExprByRef.set(tRef, nVar);
                const iOps = initByTarget.get(tRef) ?? [];
                const fl = computeStaticNodeFlags(
                  n,
                  iOps.some(o => o.type === 'listen' && o.event === 'press'),
                  iOps.some(o => o.type === 'listen' && o.event === 'contextMenu'),
                );
                const k = mapPrimitiveToKuawKind(n.kind);
                stmts.push(
                  `  const ${nVar} = allocNodeSpan(1);`,
                  `  kBatch.op(${KOP.CREATE}, ${nVar}, ${k}, ${ctx.styleVar}.sid(${n.baseStyleId}) | ${fl});`,
                  `  kBatch.op(${KOP.INSERT}, ${idx === 0 ? parentVar : idVarByIdx.get(n.parentId)}, ${nVar}, ${idx === 0 ? anchorVar : '0'});`,
                );
                if (idx === 0) {
                  stmts.push(`  __roots.push(${nVar});`, `  __disposers.push(() => { kBatch.op(${KOP.REMOVE}, ${nVar}); releaseNodeSpan(${nVar}, 1); });`);
                } else {
                  stmts.push(`  __disposers.push(() => { releaseNodeSpan(${nVar}, 1); });`);
                }
                if (k === KKIND.TEXT) {
                  const parts = [];
                  if (n.staticText) parts.push(JSON.stringify(n.staticText));
                  for (const rop of reactiveByTarget.get(tRef) ?? []) {
                    if (rop.type === 'setText') parts.push(`[${substituteInlineProps(rop.expr, ctx.propSubst)}].join('')`);
                  }
                  textPartsByHost.set(idx, parts);
                }
                emitNodeInitAndEffects(
                  n,
                  nVar,
                  fl,
                  iOps,
                  (reactiveByTarget.get(tRef) ?? []).filter(o => !(k === KKIND.TEXT && o.type === 'setText')),
                  ctx,
                  stmts,
                );
              }
              for (const [hostIdx, parts] of textPartsByHost.entries()) {
                if (parts.length === 0) continue;
                const hostVar = idVarByIdx.get(hostIdx);
                stmts.push(parts.every(p => p.startsWith('"'))
                  ? `  kBatch.text(${hostVar}, ${parts.join(' + ')});`
                  : `  effect(() => { kBatch.text(${hostVar}, ${parts.join(' + ')}); });`);
              }
            }
          } else {
            const nestedParent = entry.parentRef ? nodeExprByRef.get(entry.parentRef) : undefined;
            const targetParent = nestedParent ?? parentVar;
            const targetAnchor = nestedParent ? '0' : anchorVar;
            const isTopRoot = !nestedParent;
            if (entry.kind === 'if') {
              const condExpr = substituteInlineProps(entry.conditionExpr, ctx.propSubst);
              const posFn = `(p, a) => {\n${emitBlockFnBody(entry.positive, 'p', 'a', ctx)}\n  }`;
              const negFn = entry.negative ? `, (p, a) => {\n${emitBlockFnBody(entry.negative, 'p', 'a', ctx)}\n  }` : '';
              const ifVar = `__if${localVarSeq++}`;
              stmts.push(`  const ${ifVar} = mountConditionalBlock(${targetParent}, ${targetAnchor}, () => Boolean(${condExpr}), ${posFn}${negFn});`);
              if (isTopRoot) stmts.push(`  __roots.push(...${ifVar}.rootIds);`);
              stmts.push(`  __disposers.push(() => ${ifVar}.dispose());`);
            } else if (entry.kind === 'for') {
              const srcExpr = substituteInlineProps(entry.sourceExpr, ctx.propSubst);
              const idxParam = entry.indexVar ?? '__idx';
              const forVar = `__for${localVarSeq++}`;
              const listGetter = `() => { const __s = (${srcExpr}); return typeof __s === 'number' ? Array.from({ length: __s > 0 ? __s | 0 : 0 }, (_, __i) => __i + 1) : (__s || []); }`;
              stmts.push(
                `  const ${forVar} = mountForBlock(${targetParent}, ${targetAnchor}, ${listGetter}, (${entry.itemVar}, ${idxParam}) => (${entry.keyExpr}), (${entry.itemVar}, ${idxParam}, p, a) => {\n${emitBlockFnBody(entry.body, 'p', 'a', ctx)}\n  });`,
              );
              if (isTopRoot) stmts.push(`  __roots.push(...${forVar}.rootIds);`);
              stmts.push(`  __disposers.push(() => ${forVar}.dispose());`);
            } else if (entry.kind === 'slotOutlet') {
              const inlineFnExpr = ctx.inlineSlots.get(entry.slotName);
              if (inlineFnExpr) {
                const sVar = `__sl${localVarSeq++}`;
                stmts.push(`  const ${sVar} = (${inlineFnExpr})(${targetParent}, ${targetAnchor}, ${entry.slotPropsExpr ?? '{}'});`);
                if (isTopRoot) stmts.push(`  __roots.push(...${sVar}.rootIds);`);
                stmts.push(`  __disposers.push(() => ${sVar}.dispose());`);
              } else {
                const fbExpr = entry.fallback
                  ? `(() => {\n${emitBlockFnBody(entry.fallback, targetParent, targetAnchor, ctx)}\n  })()`
                  : '{ rootIds: [], dispose() {} }';
                const outVar = `__out${localVarSeq++}`;
                stmts.push(`  const ${outVar} = __slots[${JSON.stringify(entry.slotName)}] ? __slots[${JSON.stringify(entry.slotName)}](${targetParent}, ${targetAnchor}, ${entry.slotPropsExpr ?? '{}'}) : ${fbExpr};`);
                if (isTopRoot) stmts.push(`  __roots.push(...${outVar}.rootIds);`);
                stmts.push(`  __disposers.push(() => ${outVar}.dispose());`);
              }
            } else if (entry.kind === 'component') {
              const inlineTarget = targetCtx.inlineRegistry.get(entry.tag);
              if (inlineTarget && inlineTarget.inlineMode) {
                const childStyleVar = ensureCompStyleVar(inlineTarget);
                const childSubst = new Map();
                for (const pd of inlineTarget.props) if (pd.defaultExpr !== undefined) childSubst.set(pd.name, pd.defaultExpr);
                for (const pb of entry.props) if (pb.key !== 'class' && pb.key !== 'style') childSubst.set(pb.key, substituteInlineProps(pb.expr, ctx.propSubst));
                const childInlineSlots = new Map();
                for (const [sName, sBlk] of Object.entries(entry.slots)) {
                  childInlineSlots.set(sName, `(p, a, ${sBlk.paramExpr || '_sp'}) => {\n${emitBlockFnBody(sBlk.block, 'p', 'a', ctx)}\n  }`);
                }
                const inlinedVar = `__inl${localVarSeq++}`;
                stmts.push(`  const ${inlinedVar} = (() => {\n${emitBlockFnBody(inlineTarget.rootBlock, targetParent, targetAnchor, { compIr: inlineTarget, styleVar: childStyleVar, propSubst: childSubst, inlineSlots: childInlineSlots })}\n  })();`);
                if (isTopRoot) stmts.push(`  __roots.push(...${inlinedVar}.rootIds);`);
                stmts.push(`  __disposers.push(() => ${inlinedVar}.dispose());`);
              } else {
                const childMountFn = `mount${toPascalIdent(entry.tag)}`;
                externalChildImports.set(childMountFn, targetCtx.componentImports[entry.tag] ?? entry.importSource);
                const propGetters = entry.props.map(pb => {
                  const mapped = substituteInlineProps(pb.expr, ctx.propSubst);
                  if (/^on[A-Z]/.test(pb.key)) {
                    const fnBody = /^[A-Za-z_$][\w$]*$/.test(mapped) ? `${mapped}($event)` : mapped;
                    return `${JSON.stringify(pb.key)}: ($event) => { ${fnBody}; }`;
                  }
                  return `get ${JSON.stringify(pb.key)}() { return ${mapped}; }`;
                });
                const slotFns = Object.entries(entry.slots).map(
                  ([sName, sBlk]) => `${JSON.stringify(sName)}: (p, a, ${sBlk.paramExpr || '_sp'}) => {\n${emitBlockFnBody(sBlk.block, 'p', 'a', ctx)}\n  }`,
                );
                const cVar = `__cmp${localVarSeq++}`;
                stmts.push(`  const ${cVar} = ${childMountFn}({ ${propGetters.join(', ')} }, ${targetParent}, ${targetAnchor}, { ${slotFns.join(', ')} });`);
                if (isTopRoot) stmts.push(`  __roots.push(...${cVar}.rootIds);`);
                stmts.push(`  __disposers.push(() => ${cVar}.dispose());`);
              }
            }
          }
        }
        stmts.push('});', 'return { rootIds: __roots, dispose() { __scope.stop(); for (let i = __disposers.length - 1; i >= 0; i--) __disposers[i](); } };');
        return stmts.join('\n');
      };

      const rootPreamble = [buildPropsDefaultsCode(ir), emitSetupBindingsCode(ir, extractSetupAstBindings)].filter(Boolean).join('\n');
      const rootBody = emitBlockFnBody(
        ir.rootBlock,
        'parentId',
        'anchorId',
        { compIr: ir, styleVar: styleVarByComp.get(ir.name), propSubst: new Map(), inlineSlots: new Map() },
        rootPreamble,
      );

      const childImportLines = [...externalChildImports.entries()].map(
        ([fn, src]) => `import { ${fn} } from ${JSON.stringify(src)};`,
      );

      const code = [
        'import {',
        '  allocNodeSpan, computed, createBlueprintHandle, createEffectScope, createStyleTableRuntime,',
        '  effect, f32Bits, inject, kBatch, KUAW_ROOT, listenKuawNode, mountBlueprint,',
        '  mountConditionalBlock, mountForBlock, provide, releaseNodeSpan, setKuawInputValue,',
        '  shallowRef, syncKuawOverlay, withPropDefaults,',
        `} from ${JSON.stringify(runtimeImport)};`,
        ...childImportLines,
        '',
        ...styleDecls,
        ...bpLazyLines,
        '',
        `export function ${exportName}(rawProps = {}, parentId = KUAW_ROOT, anchorId = 0, __slots = {}) {`,
        '  const emit = (evName, payload) => {',
        "    const propKey = evName.startsWith('update:') ? 'onUpdate:' + evName.slice(7) : 'on' + evName[0].toUpperCase() + evName.slice(1);",
        '    rawProps[propKey]?.(payload);',
        '  };',
        rootBody,
        '}',
        '',
      ].join('\n');

      return { name: ir.name, exportName, code };
    },
  });
}
