<script setup lang="ts">
import { computed } from 'vue';
import type { AgentState } from '@kuaw/native';
import { Svg, View } from '@kuaw/vue';

export type TabAppKind = 'claude' | 'codex' | 'gemini' | 'diff' | 'doc' | 'terminal';

const {
  kind = 'terminal',
  paneCount = 1,
  agentState = 'idle',
  darkTheme = true,
} = defineProps<{
  kind?: TabAppKind;
  paneCount?: number;
  agentState?: AgentState;
  darkTheme?: boolean;
}>();

const CLAUDE_STARBURST = 'M12 4.4v15.2M4.4 12h15.2M6.65 6.65l10.7 10.7M17.35 6.65l-10.7 10.7';
const TERMINAL_PROMPT = 'M5.4 16.3l4.7-4.3-4.7-4.3M12.2 16.6h6.2';
const SPARK_PATH = 'M12 3.2l2.2 6.6L20.8 12l-6.6 2.2L12 20.8l-2.2-6.6L3.2 12l6.6-2.2z';
const DIFF_PATH = 'M7 4v11M17 9a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2zM7 20a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2zM17 9a8 8 0 0 1-8 8';
const DOC_PATH = 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9.5 13l-1.8 1.8 1.8 1.8M14.5 13l1.8 1.8-1.8 1.8';

interface TileVisual {
  readonly bg: `#${string}`;
  readonly fg: `#${string}`;
  readonly path: string;
  readonly strokeWidth: number;
  readonly fill?: boolean;
}

const visual = computed<TileVisual>(() => {
  switch (kind) {
    case 'claude':
      return { bg: '#d97757', fg: '#ffffff', path: CLAUDE_STARBURST, strokeWidth: 2.05 };
    case 'codex':
      return { bg: '#132a25', fg: '#34d399', path: TERMINAL_PROMPT, strokeWidth: 2.15 };
    case 'gemini':
      return { bg: '#2563eb', fg: '#ffffff', path: SPARK_PATH, strokeWidth: 1.9 };
    case 'diff':
      return { bg: '#2a203b', fg: '#d8b4fe', path: DIFF_PATH, strokeWidth: 1.95 };
    case 'doc':
      return { bg: '#1e293b', fg: '#7dd3fc', path: DOC_PATH, strokeWidth: 1.9 };
    default:
      return { bg: '#232832', fg: '#4ade80', path: TERMINAL_PROMPT, strokeWidth: 2.2 };
  }
});

const cardRimColor = computed<`#${string}`>(() => (darkTheme ? '#ffffff2e' : '#ffffff'));
const peekFillColor = computed<`#${string}`>(() => (darkTheme ? '#4b5563' : '#434a54'));

const statusDotClass = computed<string>(() => {
  if (agentState === 'blocked' || agentState === 'attention') return 'bg-warning';
  if (agentState === 'error') return 'bg-danger';
  if (agentState === 'done') return 'bg-success';
  if (agentState === 'working') return 'bg-accent';
  return '';
});
</script>

<template>
  <View class="relative row items-center justify-center w-22 h-24" aria-hidden>
    <!-- 多窗格分屏时在图标顶部露出的带白边层叠背卡（1:1 复刻 Nex 分屏叠卡卡片感） -->
    <View
      v-if="paneCount > 1"
      class="absolute w-16 h-7 rounded-4 border-1"
      :style="{
        left: 3,
        top: 0,
        backgroundColor: peekFillColor,
        borderColor: cardRimColor,
        zIndex: 0,
      }"
    />
    <!-- 22×20 白边包裹圆角方形应用瓷贴 -->
    <View
      class="row items-center justify-center w-22 h-20 rounded-6 border-1 shadow-sm"
      :style="{
        marginTop: paneCount > 1 ? 3 : 0,
        backgroundColor: visual.bg,
        borderColor: cardRimColor,
        zIndex: 1,
      }"
    >
      <Svg
        class="w-12 h-12"
        :style="{ color: visual.fg }"
        :d="visual.path"
        :view-box="[24, 24]"
        :stroke-width="visual.strokeWidth"
        :fill="visual.fill"
        aria-hidden
      />
    </View>
    <!-- 后台智能体状态角标圆点 -->
    <View
      v-if="statusDotClass"
      :class="`absolute w-6 h-6 rounded-3 border-1 border-tabActive ${statusDotClass}`"
      :style="{ right: -1, bottom: 0, zIndex: 2 }"
    />
  </View>
</template>
