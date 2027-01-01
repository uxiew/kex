// Kex 零 VDOM (Kuav OP_DEFBP + 48B KStyle + alien-signals) 混合挂载桥与四合一主题同步器：
// - 与 @kuaw/runtime 共享同一 FrameBatch、节点编号回收池与全局蓝图序列号，零帧撕裂、零样式编号冲突（sid >= 32768）；
// - 将父级 @kuaw/vue 响应式属性增量映射至 alien-signals 细粒度信号槽位，跳过子树 VDOM diff；
// - 跟随 Kex 四合一终端主题（Nex Dark / Tokyo Night / Ghostty / iTerm2 / Light）O(1) 原地刷新 48B KStyle 色槽。
import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  type DefineComponent,
} from 'vue';
import { alloc, allocBlueprintId, batch, release } from '@kuaw/runtime';
import type { NexTheme } from '../themes.ts';
import {
  mountKuavTelemetryStrip,
  mountNBadge,
  mountNKbd,
  mountNProgress,
  type KuavMountFn,
} from './generated/index.mjs';
import {
  connectKuawRuntimeBridge,
  defineKuavTheme,
  setKuavTheme,
  shallowRef,
  type KuawRef,
  type MountedBlock,
} from './generated/runtime.mjs';

function toCamelKey(k: string): string {
  return k.includes('-') && !k.startsWith('onUpdate:') && !k.startsWith('aria-')
    ? k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    : k;
}

export function wrapKuavForVue<P extends object>(
  mountFn: KuavMountFn,
  name: string,
): DefineComponent<P> {
  return defineComponent({
    name,
    inheritAttrs: false,
    setup(_p, { attrs }) {
      const hostRef = ref<{ readonly id?: number } | null>(null);
      const cells = new Map<string, KuawRef<unknown>>();
      let mounted: MountedBlock | null = null;

      const syncAttrs = (src: Record<string, unknown>) => {
        const seen = new Set<string>();
        for (const rawKey of Object.keys(src)) {
          if (rawKey === 'class' || rawKey === 'style') continue;
          const k = toCamelKey(rawKey);
          seen.add(k);
          let c = cells.get(k);
          if (!c) cells.set(k, (c = shallowRef(src[rawKey])));
          else if (!Object.is(c.value, src[rawKey])) c.value = src[rawKey];
        }
        for (const [k, c] of cells) {
          if (!seen.has(k) && c.value !== undefined) c.value = undefined;
        }
      };

      const reactiveProps = new Proxy({} as Record<string, unknown>, {
        get(_t, k) {
          if (typeof k !== 'string') return undefined;
          let c = cells.get(k);
          if (!c) {
            const rawVal = k in attrs ? attrs[k] : undefined;
            cells.set(k, (c = shallowRef(rawVal)));
          }
          return c.value;
        },
      });

      onMounted(() => {
        connectKuawRuntimeBridge({ batch, alloc, release, allocBlueprintId });
        syncAttrs(attrs as Record<string, unknown>);
        const parentId = hostRef.value?.id ? hostRef.value.id : 1;
        mounted = mountFn(reactiveProps, parentId, 0, {});
        batch.commit();
      });

      onBeforeUnmount(() => {
        mounted?.dispose();
        mounted = null;
        batch.commit();
      });

      return () => {
        syncAttrs(attrs as Record<string, unknown>);
        return h('View', {
          ref: hostRef,
          class: attrs.class,
          style: attrs.style,
        });
      };
    },
  }) as unknown as DefineComponent<P>;
}

/**
 * 将 Kex 活跃终端主题（含 16 色 ANSI 语义色槽）O(1) 同步至 Kuav 48 字节 KStyle 令牌表。
 */
export function syncKuavNexTheme(theme: NexTheme): void {
  connectKuawRuntimeBridge({ batch, alloc, release, allocBlueprintId });
  const key = `nex:${theme.id}`;
  const success = theme.ansi[2] ?? '#22c55e';
  const warning = theme.ansi[3] ?? '#eab308';
  const danger = theme.ansi[1] ?? '#ef4444';
  const info = theme.ansi[6] ?? theme.accent;
  defineKuavTheme(key, {
    '--kuav-surface': theme.surface,
    '--kuav-panel': theme.panel,
    '--kuav-control': theme.control,
    '--kuav-select': theme.selection,
    '--kuav-text': theme.foreground,
    '--kuav-muted': theme.muted,
    '--kuav-border': theme.line,
    '--kuav-primary': theme.accent,
    '--kuav-success': success,
    '--kuav-warning': warning,
    '--kuav-danger': danger,
    '--fmp-ui-primary-color': theme.accent,
    '--fmp-ui-success-color': success,
    '--fmp-ui-warning-color': warning,
    '--fmp-ui-error-color': danger,
    '--fmp-ui-info-color': info,
  });
  setKuavTheme(key);
}

export interface KuavTelemetryStripProps {
  serverPort?: number;
  sessionCount?: number;
  windowCount?: number;
  paneCount?: number;
  portCount?: number;
  cursorGlideMs?: number;
  themeName?: string;
  onRescan?: () => void;
}

export interface KuavBadgeProps {
  value?: string | number;
  max?: number;
  dot?: boolean;
  processing?: boolean;
  show?: boolean;
  showZero?: boolean;
  type?: 'default' | 'error' | 'info' | 'success' | 'warning';
}

export interface KuavKbdProps {
  shortcut?: string;
}

export interface KuavProgressProps {
  percentage?: number;
  type?: 'line' | 'circle';
  status?: 'default' | 'success' | 'warning' | 'error' | 'info';
  showIndicator?: boolean;
}

export const KuavTelemetryStrip = wrapKuavForVue<KuavTelemetryStripProps>(
  mountKuavTelemetryStrip,
  'KuavTelemetryStrip',
);
export const KuavBadge = wrapKuavForVue<KuavBadgeProps>(mountNBadge, 'KuavBadge');
export const KuavKbd = wrapKuavForVue<KuavKbdProps>(mountNKbd, 'KuavKbd');
export const KuavProgress = wrapKuavForVue<KuavProgressProps>(mountNProgress, 'KuavProgress');
