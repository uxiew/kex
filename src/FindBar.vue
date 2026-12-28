<script setup lang="ts">
// Mod+F 查找栏。主窗口和单独窗口各放一份，只在按下查找的那个窗口里出现
import { nextTick, ref, watch } from 'vue';
import { Input, KuawTransition, useHotkey, View, type InputHandle } from '@kuaw/vue';
import { Badge, UiButton, UiIcon } from '@kuaw/ui';
import type { NexStore } from './store.ts';

/** me：所在窗口的标签编号，主窗口是空串 */
const props = defineProps<{ store: NexStore; me: string }>();
const box = ref<InputHandle | null>(null);
const open = () => props.store.state.findOpen && props.store.state.findIn === props.me;
watch(() => props.store.state.findAsk, () => { if (open()) void nextTick(() => box.value?.focus()); });
useHotkey('Escape', e => { e.stopPropagation(); props.store.closeFind(); }, { allowInInput: true, enabled: open }); // 键盘在终端里时 Esc 归终端，走不到这儿
</script>

<template>
  <KuawTransition preset="collapse">
    <View
      v-if="open()"
      class="row items-center justify-between gap-8 px-12 h-34 bg-panel border-1 border-line"
    >
      <View class="row items-center gap-6 grow">
        <UiIcon name="search" :size="13" class="text-accent" />
        <Input
          ref="box"
          :model-value="store.state.findQuery"
          placeholder="搜索当前终端全部回滚历史与可见屏幕…"
          aria-label="终端全文查找输入"
          class="w-280 h-26 px-8 text-12 mono"
          @update:model-value="v => { void store.runFind(v); }"
          @enter="() => store.runFind(store.state.findQuery, 1)"
        />
        <Badge
          :tone="store.state.findCount > 0 ? 'accent' : 'neutral'"
          mono
          :label="`${store.state.findIndex} / ${store.state.findCount}`"
        />
        <UiButton variant="outline" size="xs" icon="chevronUp" label="上一处" @click="() => store.runFind(store.state.findQuery, 1)" />
        <UiButton variant="outline" size="xs" icon="chevronDown" label="下一处" @click="() => store.runFind(store.state.findQuery, -1)" />
      </View>
      <UiButton
        variant="ghost"
        size="xs"
        icon="close"
        aria-label="关闭查找栏"
        @click="store.closeFind"
      />
    </View>
  </KuawTransition>
</template>
