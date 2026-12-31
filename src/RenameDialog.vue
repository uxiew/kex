<script setup lang="ts">
import { nextTick, ref, shallowRef, watch } from 'vue';
import { Dialog, Input, View, type InputHandle } from '@kuaw/vue';
import { Field, UiButton } from '@kuaw/ui';
import type { NexStore } from './store.ts';

const props = defineProps<{ store: NexStore }>();
const inputRef = ref<InputHandle | null>(null);
const draft = shallowRef('');

watch(
  () => props.store.state.renameTarget,
  target => {
    if (!target) return;
    draft.value = target.value;
    void nextTick(() => inputRef.value?.focus());
  },
);

function close() {
  props.store.state.renameTarget = null;
}

function submit() {
  const next = draft.value.trim();
  if (!next) return;
  props.store.submitRename(next);
}
</script>

<template>
  <Dialog
    :open="Boolean(props.store.state.renameTarget)"
    :title="props.store.state.renameTarget?.title ?? '重命名'"
    description="输入新名称后按 Enter 保存，名称将同步至会话拓扑与 kex ls 元数据"
    :width="400"
    @update:open="v => { if (!v) close(); }"
  >
    <Field :label="props.store.state.renameTarget?.kind === 'session' ? '会话名称' : '窗口标签名称'">
      <Input
        ref="inputRef"
        v-model="draft"
        placeholder="输入名称…"
        aria-label="重命名输入框"
        class="h-30 px-10 text-13"
        @enter="submit"
      />
    </Field>
    <template #footer>
      <View class="row items-center justify-end gap-8">
        <UiButton variant="outline" size="sm" label="取消" @click="close" />
        <UiButton variant="primary" size="sm" icon="check" label="保存名称" :disabled="!draft.trim()" @click="submit" />
      </View>
    </template>
  </Dialog>
</template>
