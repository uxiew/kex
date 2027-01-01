# Kex

基于 `kuaw`（`uxiew/kuaw`）构建的跨平台原生终端与多编程智能体（Claude Code / Codex / Gemini CLI）协作工作台，架构对齐 Superlogical Rex 与 Nex，桌面三端打包产物均为**零非系统动态库依赖的 `2～3 MB` 的单文件可执行程序**。

## 核心特性

- **三级会话与分屏架构（`Session -> Window -> Block`）**：左侧多会话工作区（显示活跃窗格数、Git 分支与智能体实时状态）、顶部可拖入外部文件夹自动开页的窗口标签栏、主区任意深度递归可拖拽二叉树分屏，支持内联重命名、忙进程防误关与 `Mod+Shift+T` 撤销关闭标签，重启后布局、目录和正在跑的程序都会回来（[说明](#重启后接着跑)）。
- **终端本体**：屏幕解析用 Ghostty 的 [libghostty-vt](https://github.com/ghostty-org/ghostty)（MIT），画面由原生代码直接画，刷屏时不经过 JS。支持自定义等宽字体族与行高、中文输入法、`vim` / `htop` / `lazygit` 的鼠标操作、双击选词、按住 ⌘（其他系统是 Ctrl）点击网址或 `文件:行:列` / Git diff 路径直达编辑器、剪贴板截图落盘粘贴、多行与括号逃逸安全粘贴审阅、无损多匹配视口高亮查找；改窗口宽度时内容会重新折行。没焦点的分屏自动压暗，点一下就切过去。
- **编程智能体协议深度对齐**：
  - **OSC 7501 rev 0.4**：支持 `ESC ] 7501 ; ? ST` 能力握手自动应答、冒号分隔键值、Base64 `title` / `msg` 解码与 `idle / working / done / blocked / error`（含 `kind=permission|question|auth`）状态流转；后台分屏阻塞时自动更新 Dock / 任务栏未读角标、触发注意弹跳、播放对应程序化 PCM 耳标音效，并支持 `Mod+Shift+U` 一键跳至待处理窗格。
  - **OSC 133 `A` / OSC 52 / OSC 7577**：64 槽 Shell 提示符虚拟行索引支持 `Mod+ArrowUp` / `Mod+ArrowDown` 一键跳至上/下一处命令输出（新提示符自动清除 `working`/`blocked`，同时保留 `done`/`error` 结果）；焦点窗格门控 `OSC 52` 安全剪贴板；`OSC 7577` 程序上报恢复命令（验签名）与 `$REX_BLOCK` / `$REX_SERVER` / `$REX_BIN_DIR` / `$OSC7577_TOKEN` 自动注入。
- **零 WebView 原生混排预览分屏（`<PreviewPane>` + `@kuaw/ui <DiffView>`）**：在任意递归分屏树内与 PTY 终端并排混排渲染 **Markdown 文档**（含代码块一键发至相邻终端、表格、任务清单、相对链接无缝跳转与磁盘修改实时热重载）、**Git Diff 单双栏对比**（工作区变更 vs `HEAD` 最近提交，支持 **Unified 单栏 / Split 双栏并排** 实时切换并持久化、词元 LCS 行内词级差异着色、未改动长上下文一键折叠/展开，点击任意差异行直达编辑器行号）、**带定位行高亮的源码查看器**与**本地图像查看器**，完整支持跨窗格标题栏与顶部标签拖入主工作区的**五向拖拽分屏停靠（Dock Drop Zone）**、分屏缩放、焦点方位切换、拓扑持久化与 `Mod+Shift+T` 撤销恢复。
- **原生 120Hz 丝滑动效与光标物理引擎**：终端光标支持 120Hz 临界阻尼弹簧滑行（`Cursor Glide`，连续击键无损保留动量且零过冲）、聚焦态智能闪烁（持续打字自动常亮）、四种光标形态热切与触控板亚行像素级平滑回滚；全工作台按钮、标题栏标签、侧边栏会话切换与浮层抽屉均享有 C11 微内核 UI 线程 `hoverClass` / `activeClass` 120ms 自动平滑色彩过渡（支持半途反向折返），刷屏与动效全程零 JS 逐帧桥接。
- **`kex`（同构别名 `rex`）本地多智能体编排 CLI 与监听端口实时发现**：自动在 `127.0.0.1` 随机端口启动 256-bit CSPRNG Bearer Token（`server.json` `0600`）控制服务，终端内脚本或 AI 智能体可直接编排会话、兄弟终端分屏与原生文档/Diff 预览分屏；零子进程 `fork` 自动扫描各窗格子进程树监听的本地 TCP 端口（`:3000` / `:5173` 等，点击胶囊一键在浏览器打开，或用 `kex ports [-q]` / `Ctrl+B I` 诊断抽屉实时检视），支持 `kex skill` 与设置页一键写入 `~/.claude/skills/kex` 及 `~/.agents/skills/kex`。
- **双窗格形态、单标签静音、长命令完成提醒与点击录制快捷键**：架构全面解耦 `@kuaw/native` 原生扩展层与 `@kuaw/ui` 高阶工作台组件，支持 **Compact（沉浸全屏无栏）与 Comfortable（26px 独立标题、Git 分支、命令耗时与端口快捷栏）** 实时切换、单窗口标签通知静音（`Ctrl+B Q`）、后台长耗时 Shell 命令（`OSC 133`）完成提醒、偏好设置内点击直接录制重映射快捷键，以及 15 套实时图标与 **Ghostty、iTerm2 `.itermcolors`、Nex JSON、Windows Terminal JSON** 四合一主题工坊。
- **`kuav` 零 VDOM 静态蓝图与 `@kuav/ui` 单源组件共生渲染**：集成 `kuav` 编译期 `<style scoped>` 位掩码拍平器与 `alien-signals` 响应式桥（`src/kuav/`），`kuav/*.vue`（如诊断抽屉顶部的 `<KuavTelemetryStrip>` 遥测条）与按需引入的 `@kuav/ui` 组件（`<KuavBadge>` / `<KuavKbd>` / `<KuavProgress>`）在构建前预编译为 C11 `OP_DEFBP` 静态蓝图与 48 字节预编码 `KStyle`（隔离 `32768..65535` 样式命名空间，点击路由精准限定于归属节点集合），与 `@kuaw/vue` 宿主共享同一 25-opcode 二进制批处理缓冲并支持 `O(1)` 终端主题令牌实时热切换（`pnpm run kuav:check` / `pnpm run kuav:sync`）。

## 单文件跨平台体积

| 平台目标 | 单文件可执行体积 | 动态库依赖 |
| --- | --- | --- |
| **macOS `arm64`** | **`< 2.25 MB`** | 仅系统自带 AppKit / CoreText / ImageIO / QuartzCore |
| **Linux `x64`** | **`2.76 MB`** (`2,894,808 B`) | 仅 `glibc 2.28`（GTK4 运行时 `dlopen`） |
| **Windows `x64`** | **`2.82 MB`** (`2,956,288 B`) | 仅 Win10+ 系统自带 Direct2D / DirectWrite / Win32 DLL |

## 快速上手

需要 Node.js `>= 24` 和 zig `0.17`（用来编译终端引擎，第一次要等两分钟左右；没装会报“找不到 zig”）。工具链按 `KUAW_ROOT` → `node_modules/@kuaw/cli`（`^0.8.0`）→ 同级 `../kuaw` 顺序自动解析：

```bash
git clone https://github.com/uxiew/kex
cd kex
pnpm install   # 若同级已有 ../kuaw 或设置了 KUAW_ROOT，未安装 node_modules 也能直接运行

# 启动开发模式（支持 < 30ms 状态保持热更新）
node scripts/kuaw.mjs dev .

# 编译零外部依赖单文件原生程序（输出至 /tmp/kuaw-build/dist/）
node scripts/kuaw.mjs build . --target macos
node scripts/kuaw.mjs build . --target windows
node scripts/kuaw.mjs build . --target linux

# 一键生成正式桌面安装包与 SHA256SUMS.txt（配了 KUAW_UPDATE_PRIVKEY 时自动签发 latest.json 与 .delta 增量补丁）
node scripts/release.mjs --out ./rel

# 运行严格类型检查、纯 npm 独立安装门禁与 ASan + UBSan 端到端验收测试
pnpm test
```

## `kex` / `rex` 终端内多智能体编排示例

每个 Kex 终端窗格启动时都会自动把 `<KUAW_NEX_HOME>/bin` 置入 `PATH`，支持 `kex` 与 `rex` 双命令名：

```bash
kex whoami                                                  # 查看当前窗格 ID、所属会话、目录、Git 分支与监听端口
kex ls                                                      # JSON 列出全部窗格、PID、耗时与端口（加 -q 仅输出 ID）
kex ports -q                                                # 实时输出当前窗格子进程树正在监听的本地 TCP 端口号
kex session new --name backend                              # 新建独立会话工作区
kex window new --name logs                                  # 在当前会话新建顶部窗口标签
PANE=$(kex split right --no-focus --label worker)           # 在右侧静默切出新分屏（不打断当前最大化焦点）
kex send --pane "$PANE" --submit "npm test"                 # 原子括号粘贴发送指令并回车提交
kex wait --pane "$PANE" --pattern "PASS" --timeout-ms 15000 # 阻塞等待目标分屏匹配关键字或静默收敛
kex capture --pane "$PANE" --lines 60 --trim                # 抓取目标分屏屏幕或回滚纯文本
kex preview README.md --split right                         # 在右侧切出零 WebView 原生 Markdown / 源码 / 图片预览分屏
kex diff --head --split below                               # 在下方切出 Git Diff 原生语法对比预览分屏
kex agent --state blocked --kind permission --name claude --msg "等待确认迁移脚本"
kex zoom --on                                               # 最大化当前分屏（再执行 --off 还原）
kex close --pane "$PANE"                                    # 关闭分屏并自动剪枝回收布局树
```

## 把标签放到单独的窗口

在标签上点右键选“搬到单独的窗口”，或者按 `Ctrl+B W`。适合把日志、`claude` 放到另一块屏幕上看。

- **程序不会停**，只是换个地方显示。关掉那个窗口，标签就回到主窗口，里面的东西照样在跑。
- 分屏、查找、关窗格这些快捷键在单独窗口里一样能用；新建标签、切换面板、设置开在主窗口。
- 重启 Kex 后，搬出去的标签还在单独的窗口里，大小和位置照旧（Linux 的 Wayland 桌面不许应用自己定位置）。

## 从外面打开一个目录

Kex 只会开一个：再打开一次，已经开着的窗口会到前面来。想顺便在某个目录里开个标签，有三种办法：

```bash
open -a Kex ~/code/kuaw                        # macOS，装成 .app 之后
kex-linux-x64 ~/code/kuaw                      # 直接带上目录，相对路径也行；Windows 同理
open 'kex://open?path=/Users/me/code/kuaw'     # 链接，可以写在文档、网页里
```

给的是文件，就打开它所在的目录。`kex://` 链接谁都能发，所以它**只能**打开本机已有的目录：不能带命令，也不认 `` \\服务器\共享 `` 这种网络路径。

## 更新

设置 → 音效、恢复与 rex 控制面 最上面有“检查更新”。只下载变了的部分（改一行代码，实测 154 KB，整包是 2169 KB），下好后点“重启并更新”，标签、目录和正在跑的程序都会回来。

**启用正式签名自更新**：`scripts/release.mjs` 会从 Ed25519 私钥自动派生公钥、注入构建副本（不污染工作区 `package.json`），并一次产出四端安装包、`latest.json`、`*.delta` 增量补丁与 `SHA256SUMS.txt`：

1. 生成一次密钥对：`node scripts/kuaw.mjs update-keygen --out ./keys`，将 64 位私钥种子存入 GitHub Secrets 的 `KUAW_UPDATE_PRIVKEY`（切勿提交进仓库）。
2. 推送 `v*` 标签（如 `v0.2.0`）触发 `.github/workflows/ci.yml`，或在本机一键签发：

```bash
KUAW_UPDATE_PRIVKEY="$(cat ./keys/kuaw-update.key)" node scripts/release.mjs \
  --base-url https://你的地址 --out ./rel
```

用 `.deb` 装的 Linux 版更新不了自己：程序在 `/usr` 下，归系统管，要用包管理器升级。解压 `.tar.gz` 用的可以，`scripts/release.mjs` 会自动把其中的 Linux 单文件可执行程序一并签入 `latest.json`。

## 重启后接着跑

退出、升级、关机后再打开 Kex，窗格会先回到原来的目录，再把当时正在跑的程序带回来。命令是在你的 shell 里敲的，所以你给 `claude` 定义的别名、函数照样有效，程序退出后人还在 shell 里。

| 程序 | 怎么回来 |
| --- | --- |
| Claude Code | 自动。回到原来的对话，`--model`、`--permission-mode`、`--dangerously-skip-permissions` 这些启动参数照旧；启动时带的提示词不会重发 |
| Pi，以及其他支持 [OSC 7577](https://www.superlogical.com/rex/docs/build/program-resume) 的 Codex、OpenCode | 它们自己上报了就自动回来。目前会上报的只有 Pi 1.6.1 之后的版本 |
| 其他（`htop`、`lazygit`、`npm run dev`……） | 默认不管。在 设置 → 音效、恢复与 rex 控制面 里写上名字，就会用原来的参数再跑一遍。写 `ssh` 是所有 ssh 都算，写 `npm run dev` 就只认这一条 |

没回来的话，多半是这几种情况：

- 是你自己退出的，或者关掉了窗格。
- Claude Code 是用 `-p`、`--bg` 之类启动的，或者带了 Kex 不认识的新参数。
- 程序外面套着沙箱、`nix develop` 这类东西：单独把它跑起来等于脱掉那一层，所以不跑。
- 原来的目录没了。
- 刚恢复几秒、程序还没起来，就又退出了 Kex。对话没丢，`claude --resume` 里还能选到。
- Windows 上还不支持，只恢复布局和目录。

命令行会原样存进 Kex 的数据目录（只有你能读），别把密钥直接写在命令行参数里。

## 常用快捷键

`Mod` 在 macOS 上是 ⌘。Windows / Linux 上 Ctrl+字母要留给终端里的程序（Ctrl+C 是中断），所以换算成 `Ctrl+Shift`：`Mod+T` 是 `Ctrl+Shift+T`，`Mod+Shift+P` 是 `Ctrl+Shift+P`。例外有三处：上下分屏是 `Ctrl+Shift+E`，全屏是 `F11`，设置和调字号是 `Ctrl+,`、`Ctrl+=`、`Ctrl+-`、`Ctrl+0`。

| 快捷键 | 功能 |
| --- | --- |
| `Mod+T` / `Mod+Shift+T` | 在当前会话新建窗口标签 / 恢复最近关闭的窗口标签 |
| `Mod+Shift+N` / `Mod+Shift+U` | 新建独立终端会话 / 一键跳至待处理智能体窗格 |
| `Mod+D` / `Mod+Shift+D` | 向右垂直分屏 / 向下水平分屏 |
| `Mod+W` | 关闭当前分屏窗格（前台有程序或智能体运行时防误关提醒） |
| `Mod+Alt+方向键` | 按几何方位在相邻分屏间移动焦点 |
| `Mod+Shift+Enter` | 最大化 / 还原当前焦点分屏 |
| `Ctrl+B M` / `Ctrl+B D` | 右侧分屏原生预览当前目录 `README.md`（或自选文档/图片） / 原生预览仓库 `Git Diff` |
| `Ctrl+B I` / `Ctrl+B Q` | 打开运行时与本地监听端口诊断抽屉 / 静音或恢复当前窗口标签提醒 |
| `Ctrl+B ,` / `Ctrl+B $` | 内联重命名当前窗口标签 / 当前会话 |
| `Ctrl+B W` | 标签搬到单独的窗口 / 放回主窗口 |
| `Ctrl+B` / `Ctrl+B R` | 唤起 `which-key` 前缀导航 / 进入 `H/J/K/L` 连续调整分屏比例模式 |
| `Mod+ArrowUp` / `Mod+ArrowDown` | 基于 OSC 133 提示符索引跳至上/下一处历史命令起点 |
| `Mod+K` / `Mod+Shift+P` | 快速切换会话与窗口 / 打开全局命令面板（上下键实时预览主题与图标） |
| `Mod+F` / `Mod+,` | 搜索终端历史回滚（无损多匹配高亮） / 打开偏好设置与四合一主题工坊 |
