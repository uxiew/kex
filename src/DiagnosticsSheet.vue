<script setup lang="ts">
import { computed, watch } from 'vue';
import { basename } from '@kuaw/native';
import { ScrollView, Text, View } from '@kuaw/vue';
import {
  Badge, CodeBlock, Descriptions, DescriptionsItem, Empty, Sheet, StatCard, Tag, UiButton,
} from '@kuaw/ui';
import { KuavKbd, KuavTelemetryStrip } from './kuav/index.ts';
import { collectPaneIds } from './layout.ts';
import type { NexStore } from './store.ts';
import { VERSION } from './update.ts';

const props = defineProps<{
  open: boolean;
  store: NexStore;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
}>();

watch(
  () => props.open,
  (isOpen, _prev, onCleanup) => {
    if (!isOpen) return;
    void props.store.rescanAllPorts();
    const timer = setInterval(() => {
      void props.store.rescanAllPorts();
    }, 2500);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true },
);

const paneList = computed(() => Object.values(props.store.state.panes));

const totalTabs = computed(() =>
  props.store.state.sessions.reduce((sum, s) => sum + s.windows.length, 0),
);

const totalScrollback = computed(() =>
  paneList.value.reduce((sum, p) => sum + p.scrollbackLen, 0),
);

interface PortEntry {
  readonly port: number;
  readonly paneId: number;
  readonly title: string;
  readonly cwd: string;
  readonly sessionName: string;
  readonly windowName: string;
}

const portEntries = computed<PortEntry[]>(() => {
  const rows: PortEntry[] = [];
  for (const sess of props.store.state.sessions) {
    for (const win of sess.windows) {
      for (const pid of collectPaneIds(win.root)) {
        if (pid <= 0) continue;
        const snap = props.store.state.panes[pid];
        if (!snap?.ports?.length) continue;
        for (const port of snap.ports) {
          rows.push({
            port,
            paneId: pid,
            title: snap.title || basename(snap.cwd) || `#${pid}`,
            cwd: basename(snap.cwd) || snap.cwd,
            sessionName: sess.name,
            windowName: win.name,
          });
        }
      }
    }
  }
  return rows.sort((a, b) => a.port - b.port || a.paneId - b.paneId);
});

const cliSnippet = computed(() => [
  '# 查看当前窗格元数据与子进程树监听的本地 TCP 端口',
  'kex whoami',
  'kex ports -q',
  '',
  '# 右侧切出零 WebView 原生 Markdown / Git Diff 预览分屏',
  'kex preview README.md --split right',
  'kex diff --head --split below',
].join('\n'));
</script>

<template>
  <Sheet
    :open="props.open"
    side="right"
    :size="460"
    title="运行时与本地监听端口诊断"
    description="实时检视原生 PTY 宿主状态、认证回环控制面与各终端窗格子进程监听端口"
    @update:open="v => emit('update:open', v)"
  >
    <ScrollView class="col grow gap-12 pr-6">
      <KuavTelemetryStrip
        :server-port="props.store.state.serverPort"
        :session-count="props.store.state.sessions.length"
        :window-count="totalTabs"
        :pane-count="paneList.length"
        :port-count="portEntries.length"
        :cursor-glide-ms="props.store.effectiveCursorGlideMs.value"
        :theme-name="props.store.currentThemeObj.value.name"
        @rescan="() => { void props.store.rescanAllPorts(); }"
      />

      <View class="row items-stretch gap-8">
        <StatCard
          label="会话 / 标签 / 终端"
          :value="`${props.store.state.sessions.length} / ${totalTabs} / ${paneList.length}`"
          icon="terminal"
          tone="accent"
          class="grow"
        />
        <StatCard
          label="活跃监听端口"
          :value="portEntries.length"
          icon="activity"
          :tone="portEntries.length > 0 ? 'success' : 'neutral'"
          class="grow"
        />
        <StatCard
          label="累计回滚行数"
          :value="totalScrollback"
          icon="list"
          tone="neutral"
          class="grow"
        />
      </View>

      <Descriptions title="原生宿主与控制面遥测" :columns="1" bordered>
        <DescriptionsItem label="Kex 版本">
          <View class="row items-center gap-6">
            <Tag tone="accent" size="sm" mono :label="`v${VERSION}`" />
            <KuavKbd shortcut="Ctrl+B I" />
          </View>
        </DescriptionsItem>
        <DescriptionsItem label="PTY 原生后端">
          <Text class="text-12 mono text-text">{{ props.store.state.ptyBackend || 'posix-pty' }}</Text>
        </DescriptionsItem>
        <DescriptionsItem label="本地认证控制面">
          <Badge
            :tone="props.store.state.serverPort > 0 ? 'success' : 'danger'"
            dot
            mono
            :label="props.store.state.serverPort > 0 ? `127.0.0.1:${props.store.state.serverPort}` : '未就绪'"
          />
        </DescriptionsItem>
        <DescriptionsItem label="窗格头部形态">
          <Text class="text-12 text-text">
            {{ props.store.state.prefs.paneStyle === 'comfortable' ? 'Comfortable（独立标题与端口栏）' : 'Compact（沉浸全屏无栏）' }}
          </Text>
        </DescriptionsItem>
        <DescriptionsItem label="终端光标与丝滑动效">
          <Text class="text-12 mono text-text">
            {{ `${props.store.state.prefs.cursorShape} · ${props.store.effectiveCursorGlideMs.value > 0 ? `${props.store.effectiveCursorGlideMs.value}ms 弹簧跟随` : '瞬移'} · ${props.store.state.prefs.smoothScroll ? '亚行平滑回滚' : '整行回滚'}` }}
          </Text>
        </DescriptionsItem>
        <DescriptionsItem label="Diff 对比模式">
          <Text class="text-12 mono text-text">
            {{ props.store.state.prefs.diffViewMode === 'split' ? 'Split（双栏并排 + 词级 LCS）' : 'Unified（单栏紧凑 + 词级 LCS）' }}
          </Text>
        </DescriptionsItem>
        <DescriptionsItem label="长命令提醒阈值">
          <Text class="text-12 mono text-text">
            {{ props.store.state.prefs.commandNotifySec > 0 ? `>= ${props.store.state.prefs.commandNotifySec}s (OSC 133)` : '已关闭' }}
          </Text>
        </DescriptionsItem>
      </Descriptions>

      <View class="col gap-8">
        <View class="row items-center justify-between">
          <Text class="text-12 bold text-text">子进程树 TCP 监听端口实时发现</Text>
          <UiButton
            variant="outline"
            size="xs"
            icon="refresh"
            label="立即扫描"
            @click="() => { void props.store.rescanAllPorts(); }"
          />
        </View>

        <Empty
          v-if="portEntries.length === 0"
          icon="hardDrive"
          title="当前暂无监听中的本地开发端口"
          description="在任意终端分屏启动 Vite / Next / Python / Go 本地服务后将自动在此浮现"
        />
        <View v-else class="col gap-6">
          <View
            v-for="row in portEntries"
            :key="`${row.paneId}:${row.port}`"
            class="row items-center justify-between gap-8 px-10 py-8 rounded-6 bg-panel border-1 border-line"
          >
            <View class="row items-center gap-8 grow">
              <Tag
                tone="success"
                mono
                :label="`:${row.port}`"
              />
              <View class="col gap-1 grow">
                <Text class="text-12 bold text-text ellipsis">{{ `${row.sessionName} / ${row.windowName}` }}</Text>
                <Text class="text-11 mono text-muted ellipsis">{{ `#${row.paneId} · ${row.title} (${row.cwd})` }}</Text>
              </View>
            </View>
            <View class="row items-center gap-6">
              <UiButton
                variant="outline"
                size="xs"
                icon="terminal"
                label="定位窗格"
                @click="() => { props.store.revealPane(row.paneId); emit('update:open', false); }"
              />
              <UiButton
                variant="primary"
                size="xs"
                icon="externalLink"
                label="浏览器打开"
                @click="() => props.store.openLocalPort(row.port)"
              />
            </View>
          </View>
        </View>
      </View>

      <CodeBlock
        title="终端内 kex / rex 快捷编排指令"
        language="plain"
        :code="cliSnippet"
      />
    </ScrollView>
  </Sheet>
</template>
