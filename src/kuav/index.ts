// Kex 零 VDOM (Kuav OP_DEFBP + 48B KStyle + alien-signals) 混合挂载桥与四合一主题同步器：
// - 与 @kuaw/runtime 共享同一 FrameBatch、节点编号回收池与全局蓝图序列号，零帧撕裂、零样式编号冲突（sid >= 32768）；
// - 将父级 @kuaw/vue 响应式属性增量映射至 alien-signals 细粒度信号槽位，跳过子树 VDOM diff；
// - 跟随 Kex 四合一终端主题（Nex Dark / Tokyo Night / Ghostty / iTerm2 / Light）O(1) 原地刷新 48B KStyle 色槽。
import type { NexTheme } from '../themes.ts';
import * as rt from './generated/runtime.mjs';
import { mountKuavTelemetryStrip, mountNBadge, mountNKbd } from './generated/index.mjs';
import { connectKuav, kuavWrapper } from './generated/vue.ts';

const { defineKuavTheme, setKuavTheme } = rt;
const wrapKuavForVue = kuavWrapper(rt);

/**
 * 将 Kex 活跃终端主题（含 16 色 ANSI 语义色槽）O(1) 同步至 Kuav 48 字节 KStyle 令牌表。
 */
export function syncKuavNexTheme(theme: NexTheme): void {
  connectKuav(rt);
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

export const KuavTelemetryStrip = wrapKuavForVue<KuavTelemetryStripProps>(
  mountKuavTelemetryStrip,
  'KuavTelemetryStrip',
);
export const KuavBadge = wrapKuavForVue<KuavBadgeProps>(mountNBadge, 'KuavBadge');
export const KuavKbd = wrapKuavForVue<KuavKbdProps>(mountNKbd, 'KuavKbd');
