<script setup lang="ts">
// 设置里的“版本与更新”。状态放在 store 里：下载到一半关掉设置窗口，不能把下载也掐了
import { computed } from 'vue';
import { Text, View } from '@kuaw/vue';
import { UiButton } from '@kuaw/ui';
import { KuavProgress } from './kuav/index.ts';
import type { NexStore } from './store.ts';
import { VERSION } from './update.ts';

const props = defineProps<{ store: NexStore }>();
const up = props.store.updater;
const kb = (n: number) => `${Math.round(n / 1024)} KB`;
const note = computed(() => {
  if (!up) return '';
  const next = up.latest.value?.latestVersion ?? '';
  switch (up.status.value) {
    case 'checking': return '正在检查…';
    case 'up-to-date': return '已经是最新的';
    case 'available': return `有新版本 ${next}`;
    case 'downloading': return `正在下载 ${next}：${Math.round(up.progress.value?.percent ?? 0)}%`;
    case 'ready': return `${next} 下好了（${kb(up.staged.value?.downloaded ?? 0)}），重启后生效`;
    case 'installing': return '正在重启…';
    case 'error': return `没更新成：${up.error.value?.message ?? ''}`;
    default: return '';
  }
});
/** 一颗按钮走到底：检查 → 下载 → 重启。重启那一下要用户自己点，不能趁他打字时突然重启 */
const next = computed(() => {
  if (!up) return null;
  const s = up.status.value;
  if (s === 'available') return { label: '下载', go: (): void => { void up.download(); } };
  if (s === 'ready') return { label: '重启并更新', go: (): void => { void up.install(); } };
  return { label: '检查更新', go: (): void => { void up.check(); }, busy: s === 'checking' || s === 'downloading' || s === 'installing' };
});
</script>

<template>
  <View class="col gap-6 p-10 rounded-7 bg-control border-1 border-line">
    <View class="row items-center justify-between gap-12">
      <View class="col gap-2 grow">
        <Text class="text-12 bold text-text">Kex {{ VERSION }}</Text>
        <Text v-if="note" class="text-11 text-muted wrap">{{ note }}</Text>
      </View>
      <UiButton v-if="next" variant="outline" size="xs" :label="next.label" :disabled="next.busy" @click="next.go" />
    </View>
    <KuavProgress
      v-if="up && up.status.value === 'downloading'"
      :percentage="Math.round(up.progress.value?.percent ?? 0)"
      status="info"
    />
  </View>
</template>
