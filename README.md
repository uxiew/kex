# Kex

基于 `kuaw`（`uxiew/kuaw`）构建的跨平台原生终端与多编程智能体（Claude Code / Codex / Gemini CLI）协作工作台，架构对齐 Superlogical Rex 与 Nex，桌面三端打包产物均为**零非系统动态库依赖的 `~1.38 MB` 级单文件可执行程序**。

## 核心特性

- **三级会话与分屏架构（`Session -> Window -> Block`）**：左侧多会话工作区（显示活跃窗格数、Git 分支与智能体实时状态）、顶部可拖入外部文件夹自动开页的窗口标签栏、主区任意深度递归可拖拽二叉树分屏，支持跨重启自动持久化与无损恢复完整拓扑。
- **纯 C11 原生伪终端引擎（`--ext pty`）**：macOS / Linux 基于标准 `posix_openpt` 非阻塞 `poll`（零 `-lutil` 依赖），Windows 运行时动态绑定系统 `ConPTY`（零额外 DLL 导入），内置主/备双屏幕（`?1049h/l`，兼容 `vim` / `htop` / `lazygit` / 全屏智能体 TUI）、3,000+ 行环形历史回滚、中日韩/Emoji 双宽折行、24-bit 真彩 RLE 快照与回滚全文检索。
- **编程智能体协议深度对齐**：
  - **OSC 7501 rev 0.4**：支持 `ESC ] 7501 ; ? ST` 能力握手自动应答、冒号分隔键值、Base64 `title` / `msg` 解码与 `idle / working / done / blocked / error`（含 `kind=permission|question|auth`）状态流转；后台分屏阻塞时自动更新 Dock / 任务栏未读角标、触发注意弹跳并播放对应程序化 PCM 耳标音效。
  - **OSC 133 `A` / OSC 52 / OSC 7577**：64 槽 Shell 提示符虚拟行索引支持 `Mod+ArrowUp` / `Mod+ArrowDown` 一键跳至上/下一处命令输出（新提示符自动清除 `working`/`blocked`，同时保留 `done`/`error` 结果）；焦点窗格门控 `OSC 52` 安全剪贴板（带复制光效反馈）；`OSC 7577` 进程恢复元数据与 `$REX_BLOCK` / `$REX_SERVER` / `$REX_BIN_DIR` / `$OSC7577_TOKEN` 自动注入。
- **`kex`（同构别名 `rex`）本地多智能体编排 CLI**：自动在 `127.0.0.1` 随机端口启动 256-bit CSPRNG Bearer Token（`server.json` `0600`）控制服务，终端内脚本或 AI 智能体可直接编排会话与兄弟分屏。
- **系统原生桌面体验、15 套实时图标与四合一主题工坊**：沉浸式 `hiddenInset` / 无边框标题栏（`<WindowTitlebar>`）、原生顶部应用菜单栏、15 套程序化 SDF PNG 应用图标实时热切、7 种 22.05kHz PCM 合成状态耳标音（带独立音量与试听）、3 档全局动效（`snappy / natural / off`）、`Ctrl+B` 前缀与 `Resize Mode` 实时提示胶囊（`<KeySequenceHud>`），内置 10 套精选配色并支持一键导入 **Ghostty、iTerm2 `.itermcolors`、Nex JSON 与 Windows Terminal JSON** 主题。

## 单文件跨平台体积（v0.1.0 实测）

| 平台目标 | 单文件可执行体积 | 动态库依赖 |
| --- | --- | --- |
| **macOS `arm64`** | **`1.39 MB`** (`1,458,240 B`) | 仅系统自带 AppKit / CoreText / ImageIO / QuartzCore |
| **Linux `x64`** | **`1.38 MB`** (`1,450,768 B`) | 仅 `glibc 2.28`（GTK4 运行时 `dlopen`） |
| **Windows `x64`** | **`1.55 MB`** (`1,628,160 B`) | 仅 Win10+ 系统自带 Direct2D / DirectWrite / Win32 DLL |

## 快速上手

需要 Node.js `>= 24`（开发或编译源码时将 `kuaw` 仓库克隆在同级目录 `../kuaw`，或设置 `KUAW_ROOT` 指向 `kuaw` 目录）：

```bash
git clone https://github.com/uxiew/kuaw.git
git clone https://github.com/uxiew/kex
cd kex

# 启动开发模式（支持 < 30ms 状态保持热更新）
node scripts/kuaw.mjs dev .

# 编译零外部依赖单文件原生程序（输出至 /tmp/kuaw-build/dist/）
node scripts/kuaw.mjs build . --target macos
node scripts/kuaw.mjs build . --target windows
node scripts/kuaw.mjs build . --target linux

# 生成正式桌面安装包（.app/.dmg、.exe/.zip、.deb/.tar.gz）
node scripts/kuaw.mjs release . --target macos --arch universal

# 运行严格类型检查与 ASan + UBSan 端到端验收测试
node scripts/typecheck.mjs
node tests/e2e.mjs
```

## `kex` / `rex` 终端内多智能体编排示例

每个 Kex 终端窗格启动时都会自动把 `<KUAW_NEX_HOME>/bin` 置入 `PATH`，支持 `kex` 与 `rex` 双命令名：

```bash
kex whoami                                                  # 查看当前窗格 ID、所属会话、目录与 Git 分支
kex ls                                                      # JSON 列出全部窗格、PID 与智能体状态（加 -q 仅输出 ID）
kex session new --name backend                              # 新建独立会话工作区
kex window new --name logs                                  # 在当前会话新建顶部窗口标签
PANE=$(kex split right --no-focus --label worker)           # 在右侧静默切出新分屏（不打断当前最大化焦点）
kex send --pane "$PANE" --submit "npm test"                 # 原子括号粘贴发送指令并回车提交
kex wait --pane "$PANE" --pattern "PASS" --timeout-ms 15000 # 阻塞等待目标分屏匹配关键字或静默收敛
kex capture --pane "$PANE" --lines 60 --trim                # 抓取目标分屏屏幕或回滚纯文本
kex agent --state blocked --kind permission --name claude --msg "等待确认迁移脚本"
kex zoom --on                                               # 最大化当前分屏（再执行 --off 还原）
kex close --pane "$PANE"                                    # 关闭分屏并自动剪枝回收布局树
```

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Mod+T` / `Mod+Shift+N` | 在当前会话新建窗口标签 / 新建独立终端会话 |
| `Mod+D` / `Mod+Shift+D` | 向右垂直分屏 / 向下水平分屏 |
| `Mod+Alt+方向键` | 按几何方位在相邻分屏间移动焦点 |
| `Mod+Shift+Enter` | 最大化 / 还原当前焦点分屏 |
| `Ctrl+B` / `Ctrl+B R` | 唤起 `which-key` 前缀导航 / 进入 `H/J/K/L` 连续调整分屏比例模式 |
| `Mod+ArrowUp` / `Mod+ArrowDown` | 基于 OSC 133 提示符索引跳至上/下一处历史命令起点 |
| `Mod+K` / `Mod+Shift+P` | 快速切换会话与窗口 / 打开全局命令面板（上下键实时预览主题与图标） |
| `Mod+F` / `Mod+,` | 搜索终端历史回滚 / 打开偏好设置与四合一主题工坊 |
