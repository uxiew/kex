// Nex 快捷键契约表（对标 Rex 1.0.2 / huacnlee/nex 桌面终端高频热键、Ctrl+B 前缀序列与点击录制重映射）：
import { os } from '@kuaw/native';
import type { KeyEvent } from '@kuaw/vue';

/**
 * 快捷键统一按 macOS 的写法登记，其他系统在这里换算：终端里 Ctrl+字母 要留给程序（Ctrl+C 中断、Ctrl+D 结束输入），
 * 所以 Mod+T 和 Mod+Shift+P 都变成 Ctrl+Shift+字母。换算后会撞车的、或者大家另有习惯的，写在下面这张表里。
 */
const ELSEWHERE: Readonly<Record<string, string>> = {
  'Mod+Shift+D': 'Ctrl+Shift+E', // Ctrl+Shift+D 已经是左右分屏
  'Mod+Shift+T': 'Ctrl+Alt+T',   // Ctrl+Shift+T 已经是新建窗口标签
  'Ctrl+Mod+F': 'F11',
  'Mod+,': 'Ctrl+,',
  'Mod+=': 'Ctrl+=',
  'Mod+-': 'Ctrl+-',
  'Mod+0': 'Ctrl+0',
};
const mac = os.platform() === 'macos';
export const chord = (c: string): string =>
  mac ? c : ELSEWHERE[c] ?? c.replace('Mod+Shift+', 'Ctrl+Shift+').replace('Mod+', 'Ctrl+Shift+');

/** 不是 Ctrl+Shift 开头的，得跟终端说一声是我们的，否则会发给终端里的程序 */
export const APP_KEYS: readonly string[] = mac ? [] : Object.values(ELSEWHERE);

export interface NexShortcutDef {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly chord: string;
  /** 是否支持在偏好设置中点击直接录制单组合热键（带空格的双步前缀序列为 false） */
  readonly customizable?: boolean;
}

export const NEX_SHORTCUTS: readonly NexShortcutDef[] = [
  { id: 'window.new', label: '在当前会话新建窗口标签 (Window)', group: '会话与窗口', chord: 'Mod+T', customizable: true },
  { id: 'window.reopen', label: '恢复最近关闭的窗口标签 (Undo Close)', group: '会话与窗口', chord: 'Mod+Shift+T', customizable: true },
  { id: 'session.new', label: '新建独立终端会话 (Session)', group: '会话与窗口', chord: 'Mod+Shift+N', customizable: true },
  { id: 'session.switcher', label: '快速切换会话与窗口', group: '会话与窗口', chord: 'Mod+K', customizable: true },
  { id: 'pane.jumpUrgent', label: '跳至待处理智能体或未读提醒窗格', group: '导航', chord: 'Mod+Shift+U', customizable: true },
  { id: 'pane.splitRight', label: '向右垂直分屏', group: '分屏', chord: 'Mod+D', customizable: true },
  { id: 'pane.splitDown', label: '向下水平分屏', group: '分屏', chord: 'Mod+Shift+D', customizable: true },
  { id: 'pane.zoom', label: '最大化 / 还原当前分屏', group: '分屏', chord: 'Mod+Shift+Enter', customizable: true },
  { id: 'pane.float', label: '悬浮画中画 (PiP) / 归位当前分屏窗格', group: '分屏', chord: 'Ctrl+B F' },
  { id: 'pane.close', label: '关闭当前分屏窗格（忙进程防误关）', group: '分屏', chord: 'Mod+W', customizable: true },
  { id: 'pane.leader', label: '前缀序列 (分屏 / 预览 / 诊断 / 静音 / 调整尺寸)', group: '分屏', chord: 'Ctrl+B', customizable: true },
  { id: 'preview.doc', label: '右侧分屏原生预览当前目录 README / 文档', group: '预览', chord: 'Ctrl+B M' },
  { id: 'preview.diff', label: '右侧分屏原生预览当前仓库 Git Diff 变更', group: '预览', chord: 'Ctrl+B D' },
  { id: 'view.diagnostics', label: '打开运行时与本地监听端口诊断抽屉', group: '工作台', chord: 'Ctrl+B I' },
  { id: 'tab.mute', label: '静音 / 取消静音当前窗口标签通知', group: '会话与窗口', chord: 'Ctrl+B Q' },
  { id: 'tab.rename', label: '重命名当前窗口标签', group: '会话与窗口', chord: 'Ctrl+B ,' },
  { id: 'session.rename', label: '重命名当前会话', group: '会话与窗口', chord: 'Ctrl+B $' },
  { id: 'tab.away', label: '标签搬到单独的窗口 / 放回主窗口', group: '会话与窗口', chord: 'Ctrl+B W' },
  { id: 'pane.prevPrompt', label: '跳至上一处命令提示符 (OSC 133)', group: '导航', chord: 'Mod+ArrowUp', customizable: true },
  { id: 'pane.nextPrompt', label: '跳至下一处命令提示符 (OSC 133)', group: '导航', chord: 'Mod+ArrowDown', customizable: true },
  { id: 'pane.focusLeft', label: '聚焦左侧分屏', group: '导航', chord: 'Mod+Alt+ArrowLeft', customizable: true },
  { id: 'pane.focusRight', label: '聚焦右侧分屏', group: '导航', chord: 'Mod+Alt+ArrowRight', customizable: true },
  { id: 'pane.focusUp', label: '聚焦上方分屏', group: '导航', chord: 'Mod+Alt+ArrowUp', customizable: true },
  { id: 'pane.focusDown', label: '聚焦下方分屏', group: '导航', chord: 'Mod+Alt+ArrowDown', customizable: true },
  { id: 'view.commandPalette', label: '打开全局命令面板', group: '工作台', chord: 'Mod+Shift+P', customizable: true },
  { id: 'view.sidebar', label: '显示 / 隐藏左侧会话栏', group: '工作台', chord: 'Mod+B', customizable: true },
  { id: 'view.fullscreen', label: '切换窗口全屏模式', group: '工作台', chord: 'Ctrl+Mod+F', customizable: true },
  { id: 'view.find', label: '在终端历史中查找', group: '工作台', chord: 'Mod+F', customizable: true },
  { id: 'view.settings', label: '打开偏好设置与主题工坊', group: '工作台', chord: 'Mod+,', customizable: true },
  { id: 'font.zoomIn', label: '放大终端字号', group: '外观', chord: 'Mod+=', customizable: true },
  { id: 'font.zoomOut', label: '缩小终端字号', group: '外观', chord: 'Mod+-', customizable: true },
  { id: 'font.zoomReset', label: '重置默认字号', group: '外观', chord: 'Mod+0', customizable: true },
];

const DEFAULT_BY_ID = new Map<string, string>(NEX_SHORTCUTS.map(s => [s.id, s.chord]));

export function resolveShortcutChord(id: string, custom?: Readonly<Record<string, string>>): string {
  const override = custom?.[id]?.trim();
  if (override) return override;
  return chord(DEFAULT_BY_ID.get(id) ?? id);
}

const MODIFIER_ONLY = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn']);

/** 将一次真实按键事件格式化为标准快捷键串（用于偏好设置中的点击录制重映射；无效或仅按修饰键时返回 null） */
export function formatRecordedChord(e: KeyEvent): string | null {
  if (!e.key || MODIFIER_ONLY.has(e.key)) return null;
  const isFKey = /^F(?:[1-9]|1\d|2[0-4])$/i.test(e.key);
  if (!e.modKey && !e.ctrlKey && !e.altKey && !e.metaKey && !isFKey) return null;
  const parts: string[] = [];
  if (mac) {
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Mod');
  } else {
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Meta');
  }
  const keyLabel = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(keyLabel);
  return parts.join('+');
}
