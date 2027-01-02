<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import {
  APP_ICON_VARIANTS, basename, clipboard, fs, hasExtension, keychain,
  openFileDialog, playSoundCue,
  type MotionProfile, type PtyCursorShape, type SystemSoundCue, type WindowTitlebarStyle,
} from '@kuaw/native';
import {
  Dialog, Input, ScrollView, Text, useHotkey, View, type KeyEvent,
} from '@kuaw/vue';
import {
  Badge, Combobox, Field, InputGroup, Kbd, NumberInput, SegmentedControl, Separator, Slider, Switch,
  Tabs, TabsContent, TabsList, TabsTrigger, Tag, Textarea, UiButton, useToast,
} from '@kuaw/ui';
import { chord, formatRecordedChord, NEX_SHORTCUTS } from './keymap.ts';
import { getKexSkillMarkdown, type LinkEditorMode } from './links.ts';
import type { CloseConfirmPolicy, NexStore, PaneStyle } from './store.ts';
import UpdateRow from './UpdateRow.vue';

const props = defineProps<{
  open: boolean;
  store: NexStore;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
}>();

const toast = useToast();
const activeTab = shallowRef('appearance');
const importRaw = ref('');
const importName = ref('');
const importErr = shallowRef('');
const selectedSwatch = shallowRef(4);
const swatchHex = ref('');
const tokenAccount = ref('ANTHROPIC_API_KEY');
const tokenValue = ref('');
const tokenSavedStatus = shallowRef('');
const skillInstallStatus = shallowRef('');
const recordingId = shallowRef('');

const themeOptions = computed(() =>
  props.store.allThemes.value.map(t => ({
    label: t.name,
    value: t.id,
    hint: t.dark ? 'Dark' : 'Light',
  })),
);

const FONT_PRESETS: readonly { label: string; value: string }[] = [
  { label: '系统默认', value: '' },
  { label: 'JetBrains Mono', value: 'JetBrains Mono, Menlo' },
  { label: 'Maple Mono', value: 'Maple Mono NF, Maple Mono, Menlo' },
  { label: 'SF Mono', value: 'SF Mono, Menlo' },
  { label: 'Cascadia', value: 'Cascadia Code, Consolas' },
];

const motionOptions = [
  { label: 'Snappy 利落', value: 'snappy' },
  { label: 'Natural 自然', value: 'natural' },
  { label: 'Off 关闭', value: 'off' },
];

const titlebarOptions = [
  { label: '沉浸内嵌 (hiddenInset)', value: 'hiddenInset' },
  { label: '无边框 (frameless)', value: 'frameless' },
  { label: '系统默认 (default)', value: 'default' },
];

const paneStyleOptions = [
  { label: 'Compact 沉浸无栏', value: 'compact' },
  { label: 'Comfortable 标题与端口栏', value: 'comfortable' },
];

const cursorShapeOptions = [
  { label: 'Auto 跟随程序', value: 'auto' },
  { label: 'Block 方块', value: 'block' },
  { label: 'Bar 竖线', value: 'bar' },
  { label: 'Underline 底线', value: 'underline' },
];

const closeConfirmOptions = [
  { label: '智能防误关 (automatic)', value: 'automatic' },
  { label: '每次确认 (always)', value: 'always' },
  { label: '从不询问 (never)', value: 'never' },
];

const linkEditorOptions = [
  { label: '自动探测 (Cursor / VS Code / Zed / 系统)', value: 'auto' },
  { label: '分屏内原生预览 (Markdown / 代码 / 图片)', value: 'preview' },
  { label: '右侧分屏内打开 ($VISUAL / $EDITOR +行号)', value: 'split' },
  { label: 'Cursor (cursor -g file:line:col)', value: 'cursor' },
  { label: 'VS Code (code -g file:line:col)', value: 'code' },
  { label: 'Zed (zed file:line:col)', value: 'zed' },
  { label: '系统默认关联程序', value: 'system' },
];

const SOUND_CUES: readonly { cue: SystemSoundCue; label: string }[] = [
  { cue: 'attention', label: '阻塞关注' },
  { cue: 'warning', label: '警告' },
  { cue: 'error', label: '错误' },
  { cue: 'success', label: '完成' },
  { cue: 'ready', label: '就绪' },
  { cue: 'loading', label: '进行中' },
  { cue: 'tap', label: '轻触响铃' },
];

const ANSI_NAMES = [
  '0 Black', '1 Red', '2 Green', '3 Yellow', '4 Blue', '5 Magenta', '6 Cyan', '7 White',
  '8 BrBlack', '9 BrRed', '10 BrGreen', '11 BrYellow', '12 BrBlue', '13 BrMagenta', '14 BrCyan', '15 BrWhite',
] as const;

const customShortcutCount = computed(() => Object.keys(props.store.state.prefs.customShortcuts).length);

useHotkey(
  'Escape',
  e => {
    if (!recordingId.value) return;
    e.stopPropagation();
    recordingId.value = '';
  },
  { allowInInput: true, enabled: () => props.open && Boolean(recordingId.value) },
);

function onRecordKeydown(e: KeyEvent) {
  if (!recordingId.value) return;
  e.stopPropagation();
  if (e.key === 'Escape') {
    recordingId.value = '';
    return;
  }
  const recorded = formatRecordedChord(e);
  if (!recorded) return;
  const targetId = recordingId.value;
  const conflict = NEX_SHORTCUTS.find(
    sc => sc.id !== targetId && props.store.shortcutFor(sc.id).toLowerCase() === recorded.toLowerCase(),
  );
  if (conflict) {
    toast.warning('快捷键已被占用', `与「${conflict.label}」冲突，请换一组按键`);
    return;
  }
  props.store.setCustomShortcut(targetId, recorded);
  recordingId.value = '';
  toast.success('已更新快捷键', recorded);
}

function pickSwatch(idx: number) {
  selectedSwatch.value = idx;
  swatchHex.value = props.store.currentThemeObj.value.ansi[idx] ?? '#38bdf8';
}

function applySwatchEdit() {
  props.store.updateAnsiColor(selectedSwatch.value, swatchHex.value);
}

function previewCue(cue: SystemSoundCue) {
  const vol = Math.min(1, Math.max(0.05, props.store.state.prefs.soundVolume / 100));
  void playSoundCue(cue, vol);
}

async function importFromFile() {
  importErr.value = '';
  const file = await openFileDialog({
    title: '导入终端主题 (Ghostty / .itermcolors / JSON)',
    extensions: ['json', 'itermcolors', 'conf', 'txt'],
  });
  if (!file) return;
  const content = fs.readText(file);
  if (!content) {
    importErr.value = '读取主题文件失败';
    return;
  }
  const stem = basename(file).replace(/\.[^.]+$/, '') || 'Imported Theme';
  try {
    props.store.importThemeText(content, stem);
  } catch (e) {
    importErr.value = (e as Error).message;
  }
}

function importFromText() {
  importErr.value = '';
  try {
    props.store.importThemeText(importRaw.value, importName.value.trim() || 'Custom Imported');
    importRaw.value = '';
    importName.value = '';
  } catch (e) {
    importErr.value = (e as Error).message;
  }
}

async function saveKeychainSecret() {
  if (!hasExtension('keychain')) {
    tokenSavedStatus.value = '当前宿主未启用 keychain 扩展';
    return;
  }
  if (!tokenAccount.value.trim() || !tokenValue.value.trim()) return;
  const res = await keychain.set('dev.kuaw.kex', tokenAccount.value.trim(), tokenValue.value.trim());
  tokenValue.value = '';
  tokenSavedStatus.value = `已安全存入 ${res.backend}`;
  toast.success('智能体 API 凭据已加密保存', res.backend);
}

async function checkKeychainSecret() {
  if (!hasExtension('keychain')) return;
  const exists = await keychain.has('dev.kuaw.kex', tokenAccount.value.trim());
  tokenSavedStatus.value = exists ? `${tokenAccount.value}：已存在加密凭据` : `${tokenAccount.value}：未配置`;
}

async function copyCliPath() {
  await clipboard.writeText(props.store.state.cliBin);
  toast.info('已复制 kex / rex 可执行路径');
}

async function copyAgentSkill() {
  await clipboard.writeText(getKexSkillMarkdown());
  toast.success('已复制 Kex 智能体编排 Skill 文档', '可直接粘贴至 Claude Code / Codex / Gemini CLI 技能目录');
}

function installSkillsToAgents() {
  const res = props.store.installAgentSkills();
  if (res.ok) {
    skillInstallStatus.value = `已写入 ${res.paths.join(' 与 ')}`;
  } else {
    skillInstallStatus.value = '写入技能目录失败，请检查权限';
  }
}
</script>

<template>
  <Dialog
    :open="props.open"
    :auto-focus="false"
    title="Kex 偏好设置与主题工坊"
    description="定制终端字体、窗格形态、配色主题、长耗时命令通知、快捷键点击录制与 rex 智能体控制面"
    :width="700"
    @update:open="v => { recordingId = ''; emit('update:open', v); }"
  >
    <View class="col" @keydown="onRecordKeydown">
      <Tabs v-model="activeTab">
        <TabsList>
          <TabsTrigger value="appearance" icon="palette" label="外观、窗格与动效" />
          <TabsTrigger value="terminal" icon="terminal" label="交互、恢复与 rex 控制面" />
          <TabsTrigger value="shortcuts" icon="keyboard" label="快捷键录制" />
        </TabsList>

        <TabsContent value="appearance">
          <ScrollView class="col gap-12 pr-12" :style="{ height: 420 }">
            <View class="row items-end justify-between gap-12">
              <Field label="当前工作台与终端主题" class="grow">
                <Combobox
                  :model-value="props.store.state.prefs.themeId"
                  :options="themeOptions"
                  search-placeholder="搜索内置或已导入主题…"
                  class="w-260"
                  @update:model-value="id => props.store.selectTheme(String(id), true)"
                />
              </Field>
              <Field label="窗口置顶">
                <Switch
                  :model-value="props.store.state.prefs.alwaysOnTop"
                  label="始终保持在最前"
                  @update:model-value="v => props.store.toggleAlwaysOnTop(v)"
                />
              </Field>
            </View>

            <View class="row items-start justify-between gap-12 wrap">
              <Field label="终端窗格形态 (Pane Style)">
                <SegmentedControl
                  :model-value="props.store.state.prefs.paneStyle"
                  :options="paneStyleOptions"
                  size="xs"
                  @update:model-value="v => props.store.setPaneStyle(v as PaneStyle)"
                />
              </Field>
              <Field label="全局动效档位">
                <SegmentedControl
                  :model-value="props.store.state.prefs.motionProfile"
                  :options="motionOptions"
                  size="xs"
                  @update:model-value="v => props.store.setMotion(v as MotionProfile)"
                />
              </Field>
              <Field label="窗口标题栏形态">
                <SegmentedControl
                  :model-value="props.store.state.prefs.titlebarStyle"
                  :options="titlebarOptions"
                  size="xs"
                  @update:model-value="v => { void props.store.setTitlebar(v as WindowTitlebarStyle); }"
                />
              </Field>
            </View>

            <View class="col gap-8 p-10 rounded-7 bg-control border-1 border-line">
              <View class="row items-center justify-between gap-12 wrap">
                <Field label="终端光标形态 (Cursor Shape)">
                  <SegmentedControl
                    :model-value="props.store.state.prefs.cursorShape"
                    :options="cursorShapeOptions"
                    size="xs"
                    @update:model-value="v => props.store.setCursorShape(v as PtyCursorShape)"
                  />
                </Field>
                <Tag
                  tone="accent"
                  size="sm"
                  mono
                  :label="props.store.effectiveCursorGlideMs.value > 0 ? `120Hz 弹簧响应 ${props.store.effectiveCursorGlideMs.value}ms` : '瞬移无缓动'"
                />
              </View>
              <View class="row items-center gap-16 wrap">
                <Switch
                  :model-value="props.store.state.prefs.cursorGlide"
                  label="光标临界阻尼弹簧滑行 (Cursor Glide)"
                  @update:model-value="v => props.store.setCursorGlide(v)"
                />
                <Switch
                  :model-value="props.store.state.prefs.cursorBlink"
                  label="聚焦智能闪烁 (打字常亮)"
                  @update:model-value="v => props.store.setCursorBlink(v)"
                />
                <Switch
                  :model-value="props.store.state.prefs.smoothScroll"
                  label="触控板亚行像素级平滑回滚"
                  @update:model-value="v => props.store.setSmoothScroll(v)"
                />
                <Switch
                  :model-value="props.store.state.prefs.interactionFeedback"
                  label="界面默认悬停胶囊与拖拽抓手反馈"
                  @update:model-value="v => props.store.setInteraction(v)"
                />
              </View>
            </View>

            <Separator label="终端等宽字体族、字号与行高 (支持逗号分隔回退与 Nerd Font 图标)" />

            <View class="col gap-8">
              <Field label="等宽字体族 (Font Family)" description="留空使用系统默认等宽字体，未命中的候选字族会自动回退">
                <InputGroup
                  :model-value="props.store.state.prefs.fontFamily"
                  placeholder="JetBrains Mono, Maple Mono, Menlo"
                  mono
                  clearable
                  @update:model-value="v => props.store.setFontFamily(v)"
                />
              </Field>
              <View class="row items-center wrap gap-6">
                <UiButton
                  v-for="fp in FONT_PRESETS"
                  :key="fp.label"
                  :variant="props.store.state.prefs.fontFamily === fp.value ? 'secondary' : 'outline'"
                  size="xs"
                  :label="fp.label"
                  @click="() => props.store.setFontFamily(fp.value)"
                />
              </View>
              <View class="row items-center gap-12">
                <View class="grow">
                  <Slider
                    :model-value="props.store.state.prefs.fontSize"
                    :min="11"
                    :max="20"
                    :step="1"
                    label="等宽字号 (DIP)"
                    show-value
                    @update:model-value="v => props.store.setFontSize(v)"
                  />
                </View>
                <View class="grow">
                  <Slider
                    :model-value="Math.round(props.store.state.prefs.lineHeight * 100)"
                    :min="100"
                    :max="150"
                    :step="5"
                    label="行高百分比 (%)"
                    show-value
                    @update:model-value="v => props.store.setLineHeight(v / 100)"
                  />
                </View>
              </View>
            </View>

            <Separator label="15 套动态应用图标配色 (5 强调色 × 3 底座，实时热切 Dock / 窗口图标)" />

            <View class="row items-center wrap gap-6">
              <View
                v-for="ic in APP_ICON_VARIANTS"
                :key="ic.id"
                role="button"
                :aria-label="`应用图标 ${ic.label}`"
                :class="`row items-center gap-5 px-7 h-26 rounded-6 border-1 ${props.store.state.prefs.appIconId === ic.id ? 'border-accent bg-select' : 'border-line bg-control'}`"
                hover-class="border-accent"
                @click="() => { void props.store.selectAppIcon(ic.id); }"
              >
                <View
                  class="row items-center justify-center w-14 h-14 rounded-4 border-1 border-line"
                  :style="{ backgroundColor: ic.base }"
                >
                  <View class="w-7 h-7 rounded-2" :style="{ backgroundColor: ic.accent }" />
                </View>
                <Text class="text-10 text-text">{{ ic.label }}</Text>
              </View>
            </View>

            <Separator label="16 色 ANSI 调色板实时编辑" />

            <View class="col gap-6">
              <View class="row items-center wrap gap-6">
                <View
                  v-for="(hex, idx) in props.store.currentThemeObj.value.ansi"
                  :key="idx"
                  role="button"
                  :aria-label="ANSI_NAMES[idx]"
                  :class="`row items-center gap-4 px-6 h-24 rounded-5 border-1 ${selectedSwatch === idx ? 'border-accent bg-select' : 'border-line bg-control'}`"
                  @click="pickSwatch(idx)"
                >
                  <View class="w-12 h-12 rounded-3 border-1 border-line" :style="{ backgroundColor: hex }" />
                  <Text class="text-10 mono text-text">{{ idx }}</Text>
                </View>
              </View>
              <View class="row items-center gap-8">
                <Text class="text-12 mono text-muted">{{ ANSI_NAMES[selectedSwatch] }}：</Text>
                <Input
                  v-model="swatchHex"
                  placeholder="#38bdf8"
                  aria-label="ANSI 十六进制颜色值"
                  class="w-120 h-28 px-8 mono text-12"
                  @enter="applySwatchEdit"
                />
                <UiButton variant="secondary" size="sm" label="应用色值" @click="applySwatchEdit" />
              </View>
            </View>

            <Separator label="四合一外部主题无损导入 (Ghostty / iTerm2 / Nex JSON / WT)" />

            <View class="col gap-6">
              <View class="row items-center gap-8">
                <InputGroup
                  v-model="importName"
                  placeholder="自定义主题名称（可选）"
                  prefix-icon="palette"
                  class="grow"
                />
                <UiButton
                  variant="outline"
                  size="sm"
                  icon="folderOpen"
                  label="从文件导入…"
                  @click="importFromFile"
                />
              </View>
              <Textarea
                v-model="importRaw"
                :rows="3"
                mono
                placeholder="粘贴 Ghostty 配置 (background = #... / palette = 0=#...)、.itermcolors XML 或 JSON 色表…"
              />
              <View class="row items-center justify-between">
                <Text class="text-11 text-danger">{{ importErr }}</Text>
                <UiButton
                  variant="primary"
                  size="sm"
                  icon="check"
                  label="解析并启用主题"
                  :disabled="!importRaw.trim()"
                  @click="importFromText"
                />
              </View>
            </View>
          </ScrollView>
        </TabsContent>

        <TabsContent value="terminal">
          <ScrollView class="col gap-10 pr-12" :style="{ height: 420 }">
            <UpdateRow :store="props.store" />
            <View class="row items-start gap-12">
              <Field label="默认 Shell 路径" description="留空自动使用系统登录 Shell ($SHELL / PowerShell)" class="grow">
                <InputGroup
                  :model-value="props.store.state.prefs.defaultShell"
                  placeholder="/bin/zsh"
                  mono
                  clearable
                  @update:model-value="v => { props.store.state.prefs.defaultShell = v; props.store.savePrefs(); }"
                />
              </Field>
              <Field label="环形历史回滚上限" description="每个窗格保留行数">
                <NumberInput
                  :model-value="props.store.state.prefs.scrollback"
                  :min="500"
                  :max="20000"
                  :step="500"
                  @update:model-value="v => { props.store.state.prefs.scrollback = v; props.store.savePrefs(); }"
                />
              </Field>
              <Field label="长命令完成提醒 (秒)" description="OSC 133 后台超时提醒，0 关闭">
                <NumberInput
                  :model-value="props.store.state.prefs.commandNotifySec"
                  :min="0"
                  :max="600"
                  :step="5"
                  @update:model-value="v => { props.store.state.prefs.commandNotifySec = v; props.store.savePrefs(); }"
                />
              </Field>
            </View>

            <View class="row items-start justify-between gap-12 wrap">
              <Field label="关闭运行中窗格确认策略" description="智能模式下仅在前台程序或智能体未退出时提醒">
                <SegmentedControl
                  :model-value="props.store.state.prefs.confirmClose"
                  :options="closeConfirmOptions"
                  size="xs"
                  @update:model-value="v => { props.store.state.prefs.confirmClose = v as CloseConfirmPolicy; props.store.savePrefs(); }"
                />
              </Field>
              <Field label="按住 ⌘/Ctrl 点击文件:行:列跳转方式" class="grow">
                <Combobox
                  :model-value="props.store.state.prefs.linkEditor"
                  :options="linkEditorOptions"
                  class="w-260"
                  @update:model-value="v => { props.store.state.prefs.linkEditor = v as LinkEditorMode; props.store.savePrefs(); }"
                />
              </Field>
            </View>

            <View class="col gap-6">
              <View class="row items-center gap-16 wrap">
                <Switch
                  :model-value="props.store.state.prefs.confirmMultilinePaste"
                  label="多行命令粘贴前弹出审阅确认框 (防立即回车执行)"
                  @update:model-value="v => { props.store.state.prefs.confirmMultilinePaste = v; props.store.savePrefs(); }"
                />
                <Switch
                  :model-value="props.store.state.prefs.trimPasteWhitespace"
                  label="单行文本粘贴自动裁剪首尾多余空白"
                  @update:model-value="v => { props.store.state.prefs.trimPasteWhitespace = v; props.store.savePrefs(); }"
                />
              </View>
              <Switch
                :model-value="props.store.state.prefs.restoreSessions"
                label="重启应用时自动恢复会话、窗口标签、分屏比例与工作目录"
                @update:model-value="v => { props.store.state.prefs.restoreSessions = v; props.store.savePrefs(); props.store.saveTopologyNow(); }"
              />
              <View v-if="props.store.state.prefs.restoreSessions" class="col gap-6">
                <Switch
                  :model-value="props.store.state.prefs.resumePrograms"
                  label="接着跑重启前的程序：Claude Code / Codex / Gemini CLI 回到原来的对话"
                  @update:model-value="v => { props.store.state.prefs.resumePrograms = v; props.store.savePrefs(); void props.store.refreshPanes(); }"
                />
                <Field v-if="props.store.state.prefs.resumePrograms" label="还要重新跑起来的程序" description="逗号隔开，会用原来的参数再跑一遍，所以只写重复跑也没事的">
                  <InputGroup
                    :model-value="props.store.state.prefs.resumeExtra"
                    placeholder="htop, lazygit, npm run dev"
                    mono
                    clearable
                    @update:model-value="v => { props.store.state.prefs.resumeExtra = v; props.store.savePrefs(); void props.store.refreshPanes(); }"
                  />
                </Field>
              </View>
              <Switch
                :model-value="props.store.state.prefs.osc52Clipboard"
                label="允许当前焦点窗格通过 OSC 52 转义序列写入系统剪贴板"
                @update:model-value="v => { props.store.state.prefs.osc52Clipboard = v; props.store.savePrefs(); }"
              />
              <View class="row items-center gap-16 wrap">
                <Switch
                  :model-value="props.store.state.prefs.dockBadgeEnabled"
                  label="Dock / 任务栏显示未读角标"
                  @update:model-value="v => { props.store.state.prefs.dockBadgeEnabled = v; props.store.savePrefs(); }"
                />
                <Switch
                  :model-value="props.store.state.prefs.dockBounceEnabled"
                  label="后台智能体阻塞时弹跳提醒"
                  @update:model-value="v => { props.store.state.prefs.dockBounceEnabled = v; props.store.savePrefs(); }"
                />
                <Switch
                  :model-value="props.store.state.prefs.closeToTray"
                  label="关闭窗口最小化至托盘"
                  @update:model-value="v => { props.store.state.prefs.closeToTray = v; props.store.savePrefs(); }"
                />
              </View>
            </View>

            <Separator label="7 种程序化 PCM 耳标音效 (OSC 7501 状态流转与终端 BEL 提醒)" />

            <View class="col gap-8 p-10 rounded-7 bg-control border-1 border-line">
              <View class="row items-center justify-between gap-12">
                <Switch
                  :model-value="props.store.state.prefs.soundEnabled"
                  label="启用智能体状态音效"
                  @update:model-value="v => { props.store.state.prefs.soundEnabled = v; props.store.savePrefs(); }"
                />
                <Switch
                  :model-value="props.store.state.prefs.bellSound"
                  label="终端 BEL 响铃提示音"
                  @update:model-value="v => { props.store.state.prefs.bellSound = v; props.store.savePrefs(); }"
                />
              </View>
              <Slider
                :model-value="props.store.state.prefs.soundVolume"
                :min="0"
                :max="100"
                :step="5"
                label="提示音量 (%)"
                show-value
                @update:model-value="v => { props.store.state.prefs.soundVolume = v; props.store.savePrefs(); }"
              />
              <View class="row items-center wrap gap-6">
                <UiButton
                  v-for="item in SOUND_CUES"
                  :key="item.cue"
                  variant="outline"
                  size="xs"
                  :label="`试听 ${item.label}`"
                  @click="() => previewCue(item.cue)"
                />
              </View>
            </View>

            <Separator label="rex / kex 多智能体控制面与 Coding Agents 技能一键安装" />

            <View class="col gap-6 p-10 rounded-7 bg-control border-1 border-line">
              <View class="row items-center justify-between">
                <Text class="text-12 bold text-text">本地控制服务状态</Text>
                <Badge
                  :tone="props.store.state.serverPort > 0 ? 'success' : 'danger'"
                  dot
                  mono
                  :label="props.store.state.serverPort > 0 ? `127.0.0.1:${props.store.state.serverPort}` : '未启动'"
                />
              </View>
              <Text selectable class="text-11 mono text-muted">CLI 路径：{{ props.store.state.cliBin || '初始化中…' }}</Text>
              <Text selectable class="text-11 mono text-muted">配置目录：{{ props.store.state.nexHome || '初始化中…' }}</Text>
              <View class="row items-center justify-between gap-6 pt-2 wrap">
                <Text class="text-11 text-muted">{{ skillInstallStatus || '支持一键写入 ~/.claude/skills/kex 与 ~/.agents/skills/kex' }}</Text>
                <View class="row items-center gap-6">
                  <UiButton variant="primary" size="xs" icon="download" label="安装至 Claude / Agents" @click="installSkillsToAgents" />
                  <UiButton variant="outline" size="xs" icon="bot" label="复制 Skill" @click="copyAgentSkill" />
                  <UiButton variant="outline" size="xs" icon="copy" label="复制 CLI 路径" @click="copyCliPath" />
                </View>
              </View>
            </View>

            <Separator label="系统级加密凭据保险库 (--ext keychain)" />

            <View class="col gap-6">
              <View class="row items-center gap-8">
                <InputGroup v-model="tokenAccount" placeholder="凭据键名 (如 ANTHROPIC_API_KEY)" mono class="w-220" />
                <InputGroup v-model="tokenValue" password placeholder="输入密钥加密落盘…" mono class="grow" />
              </View>
              <View class="row items-center justify-between">
                <Text class="text-11 text-muted">{{ tokenSavedStatus }}</Text>
                <View class="row items-center gap-6">
                  <UiButton variant="outline" size="xs" label="检查状态" @click="checkKeychainSecret" />
                  <UiButton variant="primary" size="xs" icon="lock" label="加密保存" @click="saveKeychainSecret" />
                </View>
              </View>
            </View>
          </ScrollView>
        </TabsContent>

        <TabsContent value="shortcuts">
          <View class="col gap-8">
            <View class="row items-center justify-between px-4">
              <Text class="text-11 text-muted">
                点击支持录制的条目后直接按下新组合键即可实时热生效（按 Esc 取消录制）
              </Text>
              <UiButton
                v-if="customShortcutCount > 0"
                variant="outline"
                size="xs"
                icon="refresh"
                :label="`全部恢复默认 (${customShortcutCount})`"
                @click="() => { recordingId = ''; props.store.resetCustomShortcuts(); }"
              />
            </View>
            <ScrollView class="col gap-4 pr-12" :style="{ height: 386 }">
              <View
                v-for="sc in NEX_SHORTCUTS"
                :key="sc.id"
                role="button"
                :aria-label="`快捷键 ${sc.label}`"
                :class="`row items-center justify-between px-10 h-34 rounded-6 border-1 ${recordingId === sc.id ? 'bg-select border-accent' : 'bg-control border-line'}`"
                hover-class="border-accent"
                @click="() => { if (sc.customizable) recordingId = recordingId === sc.id ? '' : sc.id; }"
              >
                <View class="row items-center gap-8">
                  <Badge tone="neutral" :label="sc.group" />
                  <Text class="text-12 text-text">{{ sc.label }}</Text>
                  <Tag
                    v-if="props.store.state.prefs.customShortcuts[sc.id]"
                    tone="accent"
                    size="sm"
                    label="已定制"
                  />
                </View>
                <View class="row items-center gap-6">
                  <Tag
                    v-if="recordingId === sc.id"
                    tone="warning"
                    size="sm"
                    label="请按下新组合键… (Esc 取消)"
                  />
                  <Kbd v-else :shortcut="props.store.shortcutFor(sc.id)" />
                  <UiButton
                    v-if="props.store.state.prefs.customShortcuts[sc.id] && recordingId !== sc.id"
                    variant="ghost"
                    size="xs"
                    label="还原"
                    @click="(e: { stopPropagation: () => void }) => { e.stopPropagation(); props.store.setCustomShortcut(sc.id, chord(sc.chord)); }"
                  />
                </View>
              </View>
            </ScrollView>
          </View>
        </TabsContent>
      </Tabs>
    </View>
  </Dialog>
</template>
