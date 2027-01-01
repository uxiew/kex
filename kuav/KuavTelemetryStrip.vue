<script setup lang="ts">
import { computed } from 'vue'

defineOptions({ name: 'KuavTelemetryStrip' })

const props = withDefaults(
  defineProps<{
    serverPort?: number
    sessionCount?: number
    windowCount?: number
    paneCount?: number
    portCount?: number
    cursorGlideMs?: number
    themeName?: string
  }>(),
  {
    serverPort: 0,
    sessionCount: 1,
    windowCount: 1,
    paneCount: 1,
    portCount: 0,
    cursorGlideMs: 95,
    themeName: 'Nex Dark',
  },
)

const emit = defineEmits<{
  rescan: []
}>()

const online = computed(() => props.serverPort > 0)
const summaryText = computed(
  () =>
    `${props.themeName} · ${props.sessionCount} 会话 / ${props.windowCount} 标签 / ${props.paneCount} 窗格 · ${
      props.cursorGlideMs > 0 ? `${props.cursorGlideMs}ms 弹簧光标` : '瞬移光标'
    }`,
)
const portBadgeText = computed(() =>
  props.portCount > 0 ? `${props.portCount} 活跃端口` : '0 监听端口',
)

function handleRescan() {
  emit('rescan')
}
</script>

<template>
  <View class="kuav-strip" :class="{ 'kuav-strip--online': online }">
    <View class="kuav-strip__top">
      <View class="kuav-strip__brand">
        <View class="kuav-strip__dot" :class="{ 'kuav-strip__dot--online': online }" />
        <Text class="kuav-strip__title">Kuav Zero-VDOM 蓝图遥测</Text>
        <View class="kuav-strip__chip" :class="{ 'kuav-strip__chip--active': props.portCount > 0 }">
          <Text class="kuav-strip__chip-text">{{ portBadgeText }}</Text>
        </View>
      </View>
      <View class="kuav-strip__btn" @press="handleRescan">
        <Text class="kuav-strip__btn-text">刷新扫描</Text>
      </View>
    </View>
    <Text class="kuav-strip__sub">{{ summaryText }}</Text>
  </View>
</template>

<style scoped>
.kuav-strip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 7px;
  border-width: 1px;
  border-style: solid;
  border-color: var(--kuav-border, #263244);
  background-color: var(--kuav-panel, #111827);
}

.kuav-strip--online {
  border-color: var(--kuav-primary, #38bdf8);
}

.kuav-strip__top {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kuav-strip__brand {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
}

.kuav-strip__dot {
  width: 7px;
  height: 7px;
  border-radius: 4px;
  background-color: var(--kuav-muted, #8b9bb4);
}

.kuav-strip__dot--online {
  background-color: var(--kuav-success, #22c55e);
}

.kuav-strip__title {
  font-size: 12px;
  font-weight: bold;
  color: var(--kuav-text, #e2e8f0);
}

.kuav-strip__chip {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 2px 7px;
  border-radius: 5px;
  background-color: var(--kuav-control, #1f2937);
}

.kuav-strip__chip--active {
  background-color: var(--kuav-select, #1e3a5f);
}

.kuav-strip__chip-text {
  font-size: 11px;
  font-weight: bold;
  color: var(--kuav-primary, #38bdf8);
}

.kuav-strip__btn {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 3px 8px;
  border-radius: 5px;
  border-width: 1px;
  border-style: solid;
  border-color: var(--kuav-border, #263244);
  background-color: var(--kuav-control, #1f2937);
}

.kuav-strip__btn:hover {
  border-color: var(--kuav-primary, #38bdf8);
}

.kuav-strip__btn-text {
  font-size: 11px;
  color: var(--kuav-text, #e2e8f0);
}

.kuav-strip__sub {
  font-size: 11px;
  color: var(--kuav-muted, #8b9bb4);
}
</style>
