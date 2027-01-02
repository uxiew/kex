// 由 @kuaw/kuav-target 的 sync.mjs 生成，不要手改：下次生成会盖掉。
function createReactiveSystem({ update, notify, unwatched }) {
  return {
    link: link2,
    unlink: unlink2,
    propagate: propagate2,
    checkDirty: checkDirty2,
    shallowPropagate: shallowPropagate2
  };
  function link2(dep, sub, version) {
    const prevDep = sub.depsTail;
    if (prevDep !== void 0 && prevDep.dep === dep) {
      return;
    }
    const nextDep = prevDep !== void 0 ? prevDep.nextDep : sub.deps;
    if (nextDep !== void 0 && nextDep.dep === dep) {
      nextDep.version = version;
      sub.depsTail = nextDep;
      return;
    }
    const prevSub = dep.subsTail;
    if (prevSub !== void 0 && prevSub.version === version && prevSub.sub === sub) {
      return;
    }
    const newLink = sub.depsTail = dep.subsTail = {
      version,
      dep,
      sub,
      prevDep,
      nextDep,
      prevSub,
      nextSub: void 0
    };
    if (nextDep !== void 0) {
      nextDep.prevDep = newLink;
    }
    if (prevDep !== void 0) {
      prevDep.nextDep = newLink;
    } else {
      sub.deps = newLink;
    }
    if (prevSub !== void 0) {
      prevSub.nextSub = newLink;
    } else {
      dep.subs = newLink;
    }
  }
  function unlink2(link3, sub = link3.sub) {
    const { dep, prevDep, nextDep, nextSub, prevSub } = link3;
    if (nextDep !== void 0) {
      nextDep.prevDep = prevDep;
    } else {
      sub.depsTail = prevDep;
    }
    if (prevDep !== void 0) {
      prevDep.nextDep = nextDep;
    } else {
      sub.deps = nextDep;
    }
    if (nextSub !== void 0) {
      nextSub.prevSub = prevSub;
    } else {
      dep.subsTail = prevSub;
    }
    if (prevSub !== void 0) {
      prevSub.nextSub = nextSub;
    } else if ((dep.subs = nextSub) === void 0) {
      unwatched(dep);
    }
    return nextDep;
  }
  function propagate2(link3, innerWrite) {
    let next = link3.nextSub;
    let stack;
    top: do {
      const sub = link3.sub;
      let flags = sub.flags;
      if (!(flags & (4 | 8 | 16 | 32))) {
        sub.flags = flags | 32;
        if (innerWrite) {
          sub.flags |= 8;
        }
      } else if (!(flags & (4 | 8))) {
        flags = 0;
      } else if (!(flags & 4)) {
        sub.flags = flags & ~8 | 32;
      } else if (!(flags & (16 | 32)) && isValidLink(link3, sub)) {
        sub.flags = flags | (8 | 32);
        flags &= 1;
      } else {
        flags = 0;
      }
      if (flags & 2) {
        notify(sub);
      }
      if (flags & 1) {
        const subSubs = sub.subs;
        if (subSubs !== void 0) {
          const nextSub = (link3 = subSubs).nextSub;
          if (nextSub !== void 0) {
            stack = { value: next, prev: stack };
            next = nextSub;
          }
          continue;
        }
      }
      if ((link3 = next) !== void 0) {
        next = link3.nextSub;
        continue;
      }
      while (stack !== void 0) {
        link3 = stack.value;
        stack = stack.prev;
        if (link3 !== void 0) {
          next = link3.nextSub;
          continue top;
        }
      }
      break;
    } while (true);
  }
  function checkDirty2(link3, sub) {
    let stack;
    let checkDepth = 0;
    let dirty = false;
    top: do {
      const dep = link3.dep;
      const flags = dep.flags;
      if (sub.flags & 16) {
        dirty = true;
      } else if ((flags & (1 | 16)) === (1 | 16)) {
        const subs = dep.subs;
        if (update(dep)) {
          if (subs.nextSub !== void 0) {
            shallowPropagate2(subs);
          }
          dirty = true;
        }
      } else if ((flags & (1 | 32)) === (1 | 32)) {
        stack = { value: link3, prev: stack };
        link3 = dep.deps;
        sub = dep;
        ++checkDepth;
        continue;
      }
      if (!dirty) {
        const nextDep = link3.nextDep;
        if (nextDep !== void 0) {
          link3 = nextDep;
          continue;
        }
      }
      while (checkDepth--) {
        link3 = stack.value;
        stack = stack.prev;
        if (dirty) {
          const subs = sub.subs;
          if (update(sub)) {
            if (subs.nextSub !== void 0) {
              shallowPropagate2(subs);
            }
            sub = link3.sub;
            continue;
          }
          dirty = false;
        } else {
          sub.flags &= ~32;
        }
        sub = link3.sub;
        const nextDep = link3.nextDep;
        if (nextDep !== void 0) {
          link3 = nextDep;
          continue top;
        }
      }
      return dirty && !!sub.flags;
    } while (true);
  }
  function shallowPropagate2(link3) {
    do {
      const sub = link3.sub;
      const flags = sub.flags;
      if ((flags & (32 | 16)) === 32) {
        sub.flags = flags | 16;
        if ((flags & (2 | 4)) === 2) {
          notify(sub);
        }
      }
    } while ((link3 = link3.nextSub) !== void 0);
  }
  function isValidLink(checkLink, sub) {
    let link3 = sub.depsTail;
    while (link3 !== void 0) {
      if (link3 === checkLink) {
        return true;
      }
      link3 = link3.prevDep;
    }
    return false;
  }
}

var HasChildEffect = 64;
var cycle = 0;
var runDepth = 0;
var batchDepth = 0;
var notifyIndex = 0;
var queuedLength = 0;
var activeSub;
var queued = [];
var { link, unlink, propagate, checkDirty, shallowPropagate } = createReactiveSystem({
  update(node) {
    if ("getter" in node) {
      return updateComputed(node);
    }
    if ("currentValue" in node) {
      return updateSignal(node);
    }
    node.flags = 1;
    return true;
  },
  notify(effect2) {
    let insertIndex = queuedLength;
    let firstInsertedIndex = insertIndex;
    do {
      queued[insertIndex++] = effect2;
      effect2.flags &= ~2;
      effect2 = effect2.subs?.sub;
      if (effect2 === void 0 || !(effect2.flags & 2)) {
        break;
      }
    } while (true);
    queuedLength = insertIndex;
    while (firstInsertedIndex < --insertIndex) {
      const left = queued[firstInsertedIndex];
      queued[firstInsertedIndex++] = queued[insertIndex];
      queued[insertIndex] = left;
    }
  },
  unwatched(node) {
    if ("getter" in node) {
      if (node.depsTail !== void 0) {
        node.flags = 1 | 16;
        disposeAllDepsInReverse(node);
      }
    } else if ("currentValue" in node) {
    } else if ("fn" in node) {
      effectOper.call(node);
    } else {
      effectScopeOper.call(node);
    }
  }
});
function setActiveSub(sub) {
  const prevSub = activeSub;
  activeSub = sub;
  return prevSub;
}
function signal(initialValue) {
  return signalOper.bind({
    currentValue: initialValue,
    pendingValue: initialValue,
    subs: void 0,
    subsTail: void 0,
    flags: 1
  });
}
function computed(getter) {
  return computedOper.bind({
    value: void 0,
    subs: void 0,
    subsTail: void 0,
    deps: void 0,
    depsTail: void 0,
    flags: 0,
    getter
  });
}
function effect(fn) {
  const e = {
    fn,
    cleanup: void 0,
    subs: void 0,
    subsTail: void 0,
    deps: void 0,
    depsTail: void 0,
    flags: 2 | 4
  };
  const prevSub = setActiveSub(e);
  if (prevSub !== void 0) {
    link(e, prevSub, 0);
    prevSub.flags |= HasChildEffect;
  }
  try {
    ++runDepth;
    e.cleanup = e.fn();
  } finally {
    --runDepth;
    activeSub = prevSub;
    e.flags &= ~4;
  }
  return effectOper.bind(e);
}
function effectScope(fn) {
  const e = {
    deps: void 0,
    depsTail: void 0,
    subs: void 0,
    subsTail: void 0,
    flags: 1
  };
  const prevSub = setActiveSub(e);
  if (prevSub !== void 0) {
    link(e, prevSub, 0);
    prevSub.flags |= HasChildEffect;
  }
  try {
    fn();
  } finally {
    activeSub = prevSub;
  }
  return effectScopeOper.bind(e);
}
function updateComputed(c) {
  if (c.flags & HasChildEffect) {
    let link2 = c.depsTail;
    while (link2 !== void 0) {
      const prev = link2.prevDep;
      const dep = link2.dep;
      if (!("getter" in dep) && !("currentValue" in dep)) {
        unlink(link2, c);
      }
      link2 = prev;
    }
  }
  c.depsTail = void 0;
  c.flags = 1 | 4;
  const prevSub = setActiveSub(c);
  try {
    ++cycle;
    const oldValue = c.value;
    return oldValue !== (c.value = c.getter(oldValue));
  } finally {
    activeSub = prevSub;
    c.flags &= ~4;
    purgeDeps(c);
  }
}
function updateSignal(s) {
  s.flags = 1;
  return s.currentValue !== (s.currentValue = s.pendingValue);
}
function run(e) {
  const flags = e.flags;
  if (flags & 16 || flags & 32 && checkDirty(e.deps, e)) {
    if (flags & HasChildEffect) {
      let link2 = e.depsTail;
      while (link2 !== void 0) {
        const prev = link2.prevDep;
        const dep = link2.dep;
        if (!("getter" in dep) && !("currentValue" in dep)) {
          unlink(link2, e);
        }
        link2 = prev;
      }
    }
    if (e.cleanup) {
      runCleanup(e);
      if (!e.flags) {
        return;
      }
    }
    e.depsTail = void 0;
    e.flags = 2 | 4;
    const prevSub = setActiveSub(e);
    try {
      ++cycle;
      ++runDepth;
      e.cleanup = e.fn();
    } finally {
      --runDepth;
      activeSub = prevSub;
      e.flags &= ~4;
      purgeDeps(e);
    }
  } else if (e.deps !== void 0) {
    e.flags = 2 | flags & HasChildEffect;
  }
}
function flush() {
  try {
    while (notifyIndex < queuedLength) {
      const effect2 = queued[notifyIndex];
      queued[notifyIndex++] = void 0;
      run(effect2);
    }
  } finally {
    while (notifyIndex < queuedLength) {
      const effect2 = queued[notifyIndex];
      queued[notifyIndex++] = void 0;
      effect2.flags |= 2 | 8;
    }
    notifyIndex = 0;
    queuedLength = 0;
  }
}
function computedOper() {
  const flags = this.flags;
  if (flags & 16 || flags & 32 && (checkDirty(this.deps, this) || (this.flags = flags & ~32, false))) {
    if (updateComputed(this)) {
      const subs = this.subs;
      if (subs !== void 0) {
        shallowPropagate(subs);
      }
    }
  } else if (!flags) {
    this.flags = 1 | 4;
    const prevSub = setActiveSub(this);
    try {
      this.value = this.getter();
    } finally {
      activeSub = prevSub;
      this.flags &= ~4;
    }
  }
  const sub = activeSub;
  if (sub !== void 0) {
    link(this, sub, cycle);
  }
  return this.value;
}
function signalOper(...value) {
  if (value.length) {
    if (this.pendingValue !== (this.pendingValue = value[0])) {
      this.flags = 1 | 16;
      const subs = this.subs;
      if (subs !== void 0) {
        propagate(subs, !!runDepth);
        if (!batchDepth) {
          flush();
        }
      }
    }
  } else {
    if (this.flags & 16) {
      if (updateSignal(this)) {
        const subs = this.subs;
        if (subs !== void 0) {
          shallowPropagate(subs);
        }
      }
    }
    const sub = activeSub;
    if (sub !== void 0) {
      link(this, sub, cycle);
    }
    return this.currentValue;
  }
}
function runCleanup(e) {
  const cleanup = e.cleanup;
  e.cleanup = void 0;
  const prevSub = activeSub;
  activeSub = void 0;
  try {
    cleanup();
  } finally {
    activeSub = prevSub;
  }
}
function effectOper() {
  effectScopeOper.call(this);
  if (this.cleanup) {
    runCleanup(this);
  }
}
function effectScopeOper() {
  this.flags = 0;
  disposeAllDepsInReverse(this);
  const sub = this.subs;
  if (sub !== void 0) {
    unlink(sub);
  }
}
function disposeAllDepsInReverse(sub) {
  let link2 = sub.depsTail;
  while (link2 !== void 0) {
    const prev = link2.prevDep;
    unlink(link2, sub);
    link2 = prev;
  }
}
function purgeDeps(sub) {
  const depsTail = sub.depsTail;
  let dep = depsTail !== void 0 ? depsTail.nextDep : sub.deps;
  while (dep !== void 0) {
    dep = unlink(dep, sub);
  }
}

// runtime.ts
var KUAW_ROOT = 1;
var HIDE = 2 << 16;
var f32 = new Float32Array(1);
var u32 = new Uint32Array(f32.buffer);
var f32Bits = (v) => (f32[0] = v, u32[0]);
var getHost = () => globalThis.kuaw;
var buf = new ArrayBuffer(1 << 15);
var view = new Uint32Array(buf);
var pos = 4;
var ops = 0;
var strs = [];
var queued2 = false;
var frame = 0;
var ext = null;
var eb;
var nextId = 100;
var pools = [];
var nextBp = 0;
var owned = /* @__PURE__ */ new Set();
var ls = /* @__PURE__ */ new Map();
function grow(min) {
  let n = buf.byteLength;
  if (min > n) {
    while (n < min) n *= 2;
    const nv = new Uint32Array(buf = new ArrayBuffer(n));
    nv.set(view);
    view = nv;
  }
}
function write(o, a) {
  grow((pos + a.length * 2 + 2) * 4);
  if (!queued2) queued2 = true, Promise.resolve().then(flush2);
  ops++;
  view[pos++] = o;
  for (const v of a) {
    if (v !== void 0) typeof v === "string" ? (strs.push(pos, v), pos += 2) : view[pos++] = v;
  }
}
function flush2() {
  queued2 = false;
  if (!ops) return;
  const h = getHost();
  if (h) {
    grow((pos + 5) * 4);
    ops++;
    const at = pos;
    const so = (pos += 5) * 4;
    let n;
    while ((n = h.strs(strs, buf, strs.length, so)) < 0) grow(buf.byteLength * 2);
    const now = h.now();
    view[0] = 1463899467;
    view[1] = 1 << 24 | (frame = frame + 1 & 16777215);
    view[2] = ops;
    view[3] = so;
    view[at] = 9;
    view[at + 1] = now;
    view[at + 2] = now / 2 ** 32;
    view[at + 3] = view[at + 4] = 0;
    h.submit(buf, so + n);
  }
  pos = 4;
  ops = 0;
  strs = [];
}
var kBatch = {
  op: (o, a, b, c) => eb ? eb.op(o, a, b, c) : write(o, [a, b, c]),
  text: (id, s, ack = ~0 >>> 0) => eb ? eb.text(id, s, ack) : write(4, [id, s, ack]),
  hint: (id, s) => eb ? eb.hint(id, s) : write(15, [id, s]),
  words: (o, a) => eb ? eb.words(o, a) : write(o, a),
  commit: () => eb ? eb.commit() : flush2()
};
var allocNodeSpan = (s = 1) => {
  const id = ext ? ext.alloc(s) : pools[s]?.pop() ?? (nextId += s) - s;
  for (let i = 0; i < s; i++) owned.add(id + i);
  return id;
};
var releaseNodeSpan = (id, s = 1) => {
  for (let i = 0; i < s; i++) owned.delete(id + i), ls.delete(id + i);
  ext ? ext.release(id, s) : (pools[s] ??= []).push(id);
};
var withPropDefaults = (raw, defs) => new Proxy(raw, { get: (t, k) => t[k] !== void 0 ? t[k] : defs[k] });
function signal2(v) {
  const s = signal(v);
  const f = (() => s());
  f.set = (x) => s(x);
  f.update = (u) => s(u(s()));
  return f;
}
var shallowRef = (v) => {
  const s = signal(v);
  return { get value() {
    return s();
  }, set value(x) {
    s(x);
  } };
};
var ref = shallowRef;
var computed2 = (g) => {
  const c = computed(g);
  return { get value() {
    return c();
  } };
};
var bindText = (id, get) => {
  let last;
  effect(() => {
    const s = get();
    if (s !== last) kBatch.text(id, last = s);
  });
};
var bindStyle = (id, get) => {
  let last;
  effect(() => {
    const s = get();
    if (s !== last) kBatch.op(2, id, last = s);
  });
};
var bindStates = (id, get) => {
  let last;
  effect(() => {
    const s = get();
    if (s !== last) kBatch.op(16, id, last = s);
  });
};
var AX = { none: 1, presentation: 1, text: 2, button: 3, input: 4, textbox: 4, image: 5, img: 5, splitter: 6, separator: 6 };
var truthy = (v) => v === true || v === "" || v === "true";
var setAria = (id, role, label, hidden) => kBatch.words(20, [id, truthy(hidden) ? 1 : AX[String(role ?? "")] ?? 0, label == null ? "" : String(label)]);
var bindAria = (id, role, label, hidden) => {
  let last;
  effect(() => {
    const r = role(), l = label(), h = hidden(), key = `${r}|${h}|${l}`;
    if (key !== last) last = key, setAria(id, r, l, h);
  });
};
var ctx = { __proto__: null };
var inCtx = (c, f) => {
  const p = ctx;
  ctx = c;
  try {
    return f();
  } finally {
    ctx = p;
  }
};
var detached = (f) => {
  const sub = setActiveSub(void 0);
  try {
    return f();
  } finally {
    setActiveSub(sub);
  }
};
var fx = (f) => {
  const s = ctx;
  effect(() => inCtx(s, f));
};
var provide = (k, v) => {
  ctx[k] = v;
};
var inject = (k, d) => k in ctx ? ctx[k] : d;
function createEffectScope() {
  let sp;
  let r;
  return {
    run: (fn) => inCtx({ __proto__: ctx }, () => (sp = effectScope(() => r = fn()), r)),
    stop: () => (sp?.(), sp = void 0)
  };
}
var themes = {
  light: {},
  dark: {
    "--fmp-ui-primary-color": 1675802623,
    "--kuav-primary": 1675802623,
    "--kuav-surface": 506018815,
    "--kuav-text": 4059429375,
    "--kuav-border": 859919871
  }
};
var curTheme = "light";
var parseHexRgba = (hex) => {
  const s = hex.trim();
  let h = s.slice(1);
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  if (h.length === 6) h += "ff";
  return s[0] === "#" && h.length === 8 ? +`0x${h}` >>> 0 : 0;
};
var nextSid = 1 << 15;
var sidCache = /* @__PURE__ */ new Map();
var themedSids = [];
var s0 = false;
function pushSid([sid, bw, bm, toks]) {
  const w = [...bw];
  const m = bm && [...bm];
  for (const t of toks) {
    const host = ext?.color?.(t.cssName);
    const c = themes[curTheme]?.[t.cssName] ?? themes.light[t.cssName] ?? (host ? parseHexRgba(host) : t.fallbackRgba);
    if (t.wordIndex >= 9) w[t.wordIndex] = c;
    else if (m) m[t.moreIndex] = c;
  }
  kBatch.words(6, [sid, ...w]);
  if (m) kBatch.words(24, [sid, ...m]);
}
function internPreEncodedStyle({ words: w, more: m, tokens: k = [] }) {
  if (!s0 && !ext) s0 = true, kBatch.words(6, [0, 0, 0, 0, 0, 0, 0, 0, 0, 13 << 16, 0, 253176575, 3806916863]);
  const sig = JSON.stringify([w, m, k]);
  let sid = sidCache.get(sig);
  if (sid === void 0) {
    sidCache.set(sig, sid = nextSid++);
    const e = [sid, w, m ?? null, k];
    if (k.length) themedSids.push(e);
    pushSid(e);
  }
  return sid;
}
function createStyleTableRuntime(statics, groups) {
  let sids;
  const getSids = () => sids ??= statics.map(internPreEncodedStyle);
  const cache = /* @__PURE__ */ new Map();
  return {
    sid: (i) => getSids()[i] ?? 0,
    variantSid(gi, mask, pressed = false) {
      const list = getSids();
      const key = `${gi}:${mask}:${pressed}`;
      let out = cache.get(key);
      if (out === void 0) {
        const [baseIdx, rules, down] = groups[gi];
        const b = statics[baseIdx];
        const words = [...b.words];
        let more = b.more && [...b.more];
        let toks = b.tokens ?? [];
        let hit = false;
        for (const [gm, fm, patches, rm, rt] of pressed && down ? [...rules, down] : rules) {
          if ((mask & gm) === gm && !(mask & fm)) {
            hit = true;
            for (const [wi, val] of patches) words[wi] = val, toks = toks.filter((t) => t.wordIndex !== wi);
            if (rm) more = [...rm];
            if (rt) toks = [...toks, ...rt];
          }
        }
        cache.set(
          key,
          out = hit ? internPreEncodedStyle({ words, more, tokens: toks }) : list[baseIdx] ?? 0
        );
      }
      return out;
    }
  };
}
var retheme = () => themedSids.forEach(pushSid);
function defineKuavTheme(name, vars) {
  const dst = themes[name] ??= {};
  for (const k in vars) {
    const v = vars[k];
    dst[k] = typeof v === "number" ? v >>> 0 : parseHexRgba(v);
  }
  if (name === curTheme) retheme();
}
function setKuavTheme(name) {
  if (name !== curTheme) themes[name] ??= {}, curTheme = name, retheme();
}
var currentKuavTheme = () => curTheme;
var createBlueprintHandle = (nodes) => [
  -1,
  nodes
];
function mountBlueprint(h, p, a, slots = []) {
  if (h[0] < 0) kBatch.words(7, [h[0] = ext ? ext.allocBlueprintId() : nextBp++, h[1].length, ...h[1].flat()]);
  const base = allocNodeSpan(h[1].length);
  kBatch.words(8, [h[0], base, p, a, ...slots]);
  return base;
}
var ovs = [];
var csq = 1;
var hooked = null;
function hookHost() {
  const h = getHost();
  if (!h || h.onevent === hooked) return;
  const pe = h.onevent;
  h.onevent = hooked = (k, id, q, txt) => {
    if (k === 13 && txt === "Escape" && ovs.length) return ovs.at(-1)[1]?.();
    const r = ls.get(id);
    if (k === 1) {
      for (let p = id, fn; p > 0 && id - p < 256 && (!ext || owned.has(p)); p--)
        if (fn = ls.get(p)?.press) return fn({ type: "press" });
    } else if (k === 2 && r) return r.q = q, r.t = txt, r.input?.({ value: txt });
    else if (k === 13 && r && txt === "Enter") return r.submit?.({ value: r.t });
    else if (k === 7 && r?.contextMenu) {
      const [x, y] = txt.split(",");
      return r.contextMenu({ x: +x || 0, y: +y || 0 });
    } else if (k === 9 && r?.scroll) return r.scroll({ scrollTop: +txt || 0, scrollLeft: 0 });
    pe?.(k, id, q, txt);
  };
}
function syncKuawOverlay(id, open, sf = -1, modal = true, onEsc) {
  hookHost();
  if (sf >= 0) kBatch.op(2, id, sf | (open ? 0 : HIDE));
  const ix = ovs.findIndex((e) => e[0] === id);
  if (open) ovs[ix < 0 ? ovs.length : ix] = [id, onEsc, modal];
  else if (ix >= 0) ovs.splice(ix, 1);
  else return;
  const m = ovs.findLast((e) => e[2])?.[0] ?? 0;
  kBatch.words(19, [csq++, 12, m, +!m, 0, 0]);
}
function listenKuawNode(id, ev, fn) {
  hookHost();
  const r = ls.get(id) ?? { q: 0, t: "" };
  ls.set(id, (r[ev] = fn, r));
}
function setKuawInputValue(id, val) {
  const r = ls.get(id);
  if (r?.t !== val) r && (r.t = val), kBatch.text(id, val, r ? r.q : ~0 >>> 0);
}
var liveRoots = (roots) => roots.flatMap((r) => typeof r === "number" ? r : r.rootIds);
function mkBlk(p, a, run2) {
  const mk = allocNodeSpan();
  kBatch.op(1, mk, 0, HIDE);
  kBatch.op(3, p, mk, a);
  let inner;
  const stop = effectScope(() => inner = run2(mk));
  return {
    get rootIds() {
      return [...inner.roots(), mk];
    },
    dispose: () => (stop(), inner.clean(), kBatch.op(5, mk), releaseNodeSpan(mk))
  };
}
var mountConditionalBlock = (p, a, cond, pos2, neg) => mkBlk(p, a, (mk) => {
  let br = null;
  let cur = null;
  fx(() => {
    const v = !!cond();
    if (v !== br) detached(() => (br = v, cur?.dispose(), cur = v ? pos2(p, mk) : neg ? neg(p, mk) : null));
  });
  return { roots: () => cur?.rootIds ?? [], clean: () => cur?.dispose() };
});
var mountForBlock = (p, a, list, keyFn, row) => mkBlk(p, a, (mk) => {
  let map = /* @__PURE__ */ new Map(), order = [];
  fx(() => {
    const arr = list() ?? [];
    detached(() => {
      const n = arr.length, next = /* @__PURE__ */ new Map(), keys = new Array(n), rows = new Array(n);
      for (let i = 0; i < n; i++) next.set(keys[i] = keyFn(arr[i], i), void 0);
      if (next.size !== n) throw new Error("v-for 的 key 有重复，没法分清哪一行是哪一行");
      for (const [k, r] of map) if (!next.has(k)) r.blk.dispose();
      let anchor = mk, last = Infinity;
      for (let i = n - 1; i >= 0; i--) {
        const it = arr[i], old = map.get(keys[i]), r = old ?? { blk: row(it, i, p, anchor), item: it, at: i };
        if (old) {
          if (old.at > last) for (const id of old.blk.rootIds) kBatch.op(3, p, id, anchor);
          else last = old.at;
          if (old.item !== it || old.at !== i) old.blk.update?.(old.item = it, i);
        }
        next.set(keys[i], r);
        rows[i] = r;
        anchor = r.blk.rootIds[0] ?? anchor;
      }
      rows.forEach((r, i) => {
        r.at = i;
      });
      map = next;
      order = rows;
    });
  });
  return { roots: () => order.flatMap((r) => r.blk.rootIds), clean: () => order.forEach((r) => r.blk.dispose()) };
});
function connectKuawRuntimeBridge(b) {
  ext = b;
  eb = b?.batch;
  if (b) hookHost();
}
export {
  KUAW_ROOT,
  allocNodeSpan,
  bindAria,
  bindStates,
  bindStyle,
  bindText,
  computed2 as computed,
  connectKuawRuntimeBridge,
  createBlueprintHandle,
  createEffectScope,
  createStyleTableRuntime,
  currentKuavTheme,
  defineKuavTheme,
  effect,
  f32Bits,
  inject,
  internPreEncodedStyle,
  kBatch,
  listenKuawNode,
  liveRoots,
  mountBlueprint,
  mountConditionalBlock,
  mountForBlock,
  parseHexRgba,
  provide,
  ref,
  releaseNodeSpan,
  retheme,
  setAria,
  setKuavTheme,
  setKuawInputValue,
  shallowRef,
  signal2 as signal,
  syncKuawOverlay,
  withPropDefaults
};
