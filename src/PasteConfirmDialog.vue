<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { Dialog, Text, View } from '@kuaw/vue';
import { Alert, Badge, Textarea, UiButton } from '@kuaw/ui';
import type { NexStore } from './store.ts';

const props = defineProps<{ store: NexStore }>();
const draft = shallowRef('');

watch(
  () => props.store.state.pasteReview,
  rev => {
    draft.value = rev ? rev.text : '';
  },
);

const lineCount = computed(() => (draft.value ? draft.value.split(/\r\n|\r|\n/).length : 0));

function cancel() {
  props.store.state.pasteReview = null;
}

function confirm() {
  void props.store.confirmPasteReview(draft.value);
}
</script>

<template>
  <Dialog
    :open="Boolean(props.store.state.pasteReview)"
    title="确认多行或高风险终端粘贴"
    description="粘贴含换行的文本可能在未启用括号粘贴的终端中立即执行，请核对或编辑后再发送"
    :width="540"
    @update:open="v => { if (!v) cancel(); }"
  >
    <View class="col gap-10">
      <Alert
        v-if="props.store.state.pasteReview?.unsafeEscape"
        tone="danger"
        title="检测到括号粘贴逃逸控制序列 (ESC [ 201 ~)"
        description="确认粘贴时将自动剥离原始 ESC 控制字节，防止恶意网页剪贴板注入自动执行命令"
      />
      <View class="row items-center justify-between">
        <Text class="text-12 text-muted">可在下方直接修改待发送的命令文本（Compose Paste）：</Text>
        <Badge tone="warning" mono :label="`${lineCount} 行 · ${draft.length} 字符`" />
      </View>
      <Textarea
        v-model="draft"
        :rows="7"
        mono
        aria-label="待粘贴文本审阅编辑框"
      />
    </View>
    <template #footer>
      <View class="row items-center justify-end gap-8">
        <UiButton variant="outline" size="sm" label="取消" @click="cancel" />
        <UiButton variant="primary" size="sm" icon="check" label="确认粘贴" :disabled="!draft.length" @click="confirm" />
      </View>
    </template>
  </Dialog>
</template>
