<script setup lang="ts">
// 按了 Ctrl+B 之后浮出来的提示：接下来能按什么。只在按下它的那个窗口里显示
import { KeySequenceHud, type KeyHintEntry } from '@kuaw/ui';
import type { NexStore } from './store.ts';

defineProps<{ store: NexStore; me: string }>();
const leader: readonly KeyHintEntry[] = [
  { key: '% / v', label: '向右分屏' },
  { key: '" / s', label: '向下分屏' },
  { key: 'm / d', label: '预览 Markdown / Git Diff' },
  { key: 'i / q', label: '端口诊断 / 标签静音' },
  { key: 'c', label: '新建窗口标签' },
  { key: 'n / p', label: '切换窗口标签' },
  { key: ', / $', label: '重命名标签 / 会话' },
  { key: 'u', label: '跳至待处理智能体' },
  { key: 'w', label: '搬到单独窗口 / 放回' },
  { key: 'z', label: '最大化窗格' },
  { key: 'r', label: '调整尺寸模式' },
  { key: 'x', label: '关闭窗格' },
  { key: 'Esc', label: '取消' },
];
const resize: readonly KeyHintEntry[] = [
  { key: 'H / ←', label: '分隔条左移' },
  { key: 'L / →', label: '分隔条右移' },
  { key: 'K / ↑', label: '分隔条上移' },
  { key: 'J / ↓', label: '分隔条下移' },
  { key: '=', label: '均分全部比例' },
  { key: 'Esc / Enter', label: '完成退出' },
];
</script>

<template>
  <KeySequenceHud
    :open="store.state.keyMode === 'leader' && store.state.frontId === me"
    mode-label="LEADER"
    :chord="store.shortcutFor('pane.leader')"
    title="分屏、窗口与模式引导"
    :hints="leader"
    @cancel="store.state.keyMode = ''"
  />
  <KeySequenceHud
    :open="store.state.keyMode === 'resize' && store.state.frontId === me"
    mode-label="RESIZE"
    chord="H / J / K / L"
    title="连续调整分屏比例"
    :hints="resize"
    @cancel="store.state.keyMode = ''"
  />
</template>
