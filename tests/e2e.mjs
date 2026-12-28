// Kex 独立端到端验收测试套件：
// 1. 四合一外部终端主题解析器（Ghostty / iTerm2 .itermcolors / Nex JSON / Windows Terminal JSON）；
// 2. 三级拓扑（Session -> Window Tab -> Block Pane）+ 外部 bin/kex & bin/rex CLI 实时分屏编排、Zoomed Split 规则、
//    后台 OSC 7501 blocked 状态联动 Dock 角标/音效，以及跨进程重启完整会话与分屏拓扑持久化恢复（ASan + UBSan）；
// 3. 单文件原生可执行程序构建与依赖审计（macOS < 2.35 MB，其中终端引擎 libghostty-vt 约 0.8 MB、0 非系统动态库、0 本机路径泄漏）。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT, resolveKuawToolchain } from '../scripts/kuaw.mjs';

const tc = resolveKuawToolchain();
if (tc.mode !== 'repo') {
  throw new Error('端到端 ASan 无头宿主测试需要提供 kuaw 源码目录（../kuaw 或 KUAW_ROOT）');
}

const buildDir = resolve(
  process.env.KUAW_BUILD_DIR || (process.platform === 'win32' ? join(tmpdir(), 'kuaw-build') : '/tmp/kuaw-build'),
);
const workDir = join(buildDir, 'test', `kex-e2e-${process.pid}`);
rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });

const { audit, buildNative } = await import(pathToFileURL(join(tc.kuawRoot, 'native/scripts/build-native.mjs')).href);
const { aliasPlugin, baseOptions, bundleApp, esbuild, readApp } = await import(
  pathToFileURL(join(tc.kuawRoot, 'packages/cli/src/compiler.ts')).href
);
const { launch } = await import(pathToFileURL(join(tc.kuawRoot, 'tests/lib.mjs')).href);

let passed = 0;
let failed = 0;
function assertGate(title, ok, detail) {
  if (ok) {
    passed++;
    console.log(`✓ ${title}`);
  } else {
    failed++;
    console.error(`✗ ${title}：${JSON.stringify(detail)}`);
  }
}

// ============================================================================
// 1. 四合一外部终端配色无损解析器验证
// ============================================================================
{
  const themeModOut = join(workDir, 'themes-lib.mjs');
  await (await esbuild()).build({
    ...baseOptions(false),
    outfile: themeModOut,
    absWorkingDir: tc.kuawRoot,
    entryPoints: [join(PROJECT_ROOT, 'src/themes.ts')],
    plugins: [aliasPlugin()],
  });
  globalThis.kuaw ??= {
    submit() {},
    readFile: () => null,
    writeFile: () => false,
    fileExists: () => false,
    mkdir: () => false,
    removeFile: () => false,
    dataDir: () => '',
  };
  const { parseExternalTheme } = await import(pathToFileURL(themeModOut).href);
  const tGhostty = parseExternalTheme('background = #10141c\nforeground = #dce4f2\npalette = 0=#181e29\npalette = 4=#58a6ff\n', 'Ghostty Test');
  const tIterm = parseExternalTheme(
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
      <key>Background Color</key><dict><key>Red Component</key><real>0.1</real><key>Green Component</key><real>0.12</real><key>Blue Component</key><real>0.16</real></dict>
      <key>Foreground Color</key><dict><key>Red Component</key><real>0.9</real><key>Green Component</key><real>0.92</real><key>Blue Component</key><real>0.95</real></dict>
      <key>Ansi 1 Color</key><dict><key>Red Component</key><real>1.0</real><key>Green Component</key><real>0.25</real><key>Blue Component</key><real>0.3</real></dict>
    </dict></plist>`,
    'iTerm Imported',
  );
  const tNexJson = parseExternalTheme(JSON.stringify({ name: 'Nex Super', colors: { background: '#0e1117', foreground: '#e6edf3', primary: '#2f81f7' } }));
  const tWtJson = parseExternalTheme(JSON.stringify({ name: 'WT OneHalf', background: '#282c34', foreground: '#dcdfe4', red: '#e06c75', blue: '#61afef' }));

  assertGate(
    '四合一外部主题导入器（Ghostty / iTerm2 .itermcolors / Nex JSON / Windows Terminal JSON）精准解析',
    tGhostty.background === '#10141c' && tGhostty.ansi[4] === '#58a6ff' &&
      tIterm.dark === true && tIterm.ansi[1] === '#ff404d' &&
      tNexJson.name === 'Nex Super' && tNexJson.accent === '#2f81f7' &&
      tWtJson.ansi[1] === '#e06c75' && tWtJson.ansi[4] === '#61afef',
    { tGhostty, tIterm, tNexJson, tWtJson },
  );
}

// ============================================================================
// 2. Kex 三级拓扑（Session -> Window -> Block）+ rex/kex CLI + 跨重启拓扑恢复（ASan + UBSan）
// ============================================================================
const hlAsan = join(buildDir, 'bin', `kex-hl-asan-${process.pid}`);
await buildNative({
  target: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
  kind: 'headless',
  sanitize: true,
  exts: ['pty', 'keychain'],
  out: hlAsan,
});

{
  const nexHome = join(workDir, 'kex-home');
  const dataDir = join(workDir, 'kex-data');
  const kcDir = join(workDir, 'kex-kc');
  const appBundle = join(workDir, 'kex-app.mjs');
  await bundleApp(readApp(PROJECT_ROOT), appBundle);

  const env = {
    KUAW_NEX_HOME: nexHome,
    KUAW_DATA_DIR: dataDir,
    KUAW_KEYCHAIN_DIR: kcDir,
    ZDOTDIR: workDir, // 用空的 shell 配置：不受本机配置影响，也不往真实的命令历史里写
    HISTFILE: '/dev/null',
  };

  const h1 = launch(hlAsan, ['--size', '1280x820', appBundle], env);
  await h1.cmd('start');
  const rexBin = join(nexHome, 'bin/rex');
  const kexBin = join(nexHome, 'bin/kex');
  const metaPath = join(nexHome, 'server.json');
  for (let i = 0; i < 60 && !existsSync(metaPath); i++) {
    await h1.cmd('wait 60');
  }
  await h1.cmd('wait 120');

  const runCli = (bin, args) => spawnSync(bin, args, { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 10000 });

  const wNew = runCli(rexBin, ['window', 'new', '--name', 'logs']);
  const logsPane1 = Number((wNew.stdout || '').trim());
  await h1.cmd('wait 120');
  const tab = ((await h1.cmd('axtree')).items ?? []).find(x => x.label === '标签 logs') ?? {}; // 只看文字在不在不够：标签曾经在树里、但高度是 0，屏幕上什么都没有

  const spRight = runCli(kexBin, ['split', 'right', '--pane', String(logsPane1), '--label', 'worker']);
  const logsPane2 = Number((spRight.stdout || '').trim());
  await h1.cmd('wait 120');

  // 分屏后左边那个没焦点、被压暗，点一下要能切过去：曾经在它上面叠了一层半透明的框，点击全被拦住
  const pane = async id => ((await h1.cmd('axtree')).items ?? []).find(x => x.label === `终端 ${id}`) ?? {};
  const left = await pane(logsPane1);
  await h1.cmd(`multiclick 1 ${left.x + left.w / 2} ${left.y + left.h / 2}`);
  await h1.cmd('wait 60');
  const clicked = { left: (await pane(logsPane1)).focused, right: (await pane(logsPane2)).focused };

  runCli(rexBin, ['zoom', '--on', '--pane', String(logsPane2)]);
  await h1.cmd('wait 80');
  const spBg = runCli(rexBin, ['split', 'below', '--no-focus', '--pane', String(logsPane1), '--label', 'bg-watcher']);
  const logsPane3 = Number((spBg.stdout || '').trim());
  await h1.cmd('wait 120');

  const sNew = runCli(rexBin, ['session', 'new', '--name', 'backend']);
  const backendPane = Number((sNew.stdout || '').trim());
  await h1.cmd('wait 120');

  runCli(rexBin, ['agent', '--pane', String(logsPane2), '--name', 'claude', '--state', 'blocked', '--kind', 'permission', '--msg', 'Approve deploy']);
  let appInfo1 = await h1.cmd('appinfo');
  for (let i = 0; i < 30 && appInfo1.badge !== '1'; i++) {
    await h1.cmd('wait 40');
    appInfo1 = await h1.cmd('appinfo');
  }

  // 命令面板热切主题
  await h1.cmd('key Mod+Shift+P');
  await h1.cmd('wait 60');
  await h1.cmd('type Tokyo Night'); // 主题排在列表下面，直接点会点不到；和人一样先搜再回车
  await h1.cmd('wait 60');
  await h1.cmd('key Enter');
  await h1.cmd('wait 60');

  // 查找栏：Esc 能关，关掉后键盘回到终端；它不挡终端，开着时分屏，新窗格照样拿到键盘。曾经 Esc 没反应，之后打的字全丢
  const finding = async () => (await h1.text()).includes('上一处');
  await h1.cmd('key Mod+f');
  await h1.cmd('wait 300');
  const find = { opened: await finding(), stole: (await pane(backendPane)).focused === false };
  await h1.cmd('key Escape');
  await h1.cmd('wait 500');
  Object.assign(find, { closed: !(await finding()), back: (await pane(backendPane)).focused });
  await h1.cmd('key Mod+f');
  await h1.cmd('wait 300');
  await h1.cmd('key Mod+d');
  await h1.cmd('wait 300');
  const [l, r] = [await pane(backendPane), await pane(backendPane + 1)];
  Object.assign(find, { split: r.focused, even: Math.abs(l.w - r.w) <= 2 }); // 对半分就得一样宽：曾经左边固定 480 像素
  await h1.cmd('key Mod+w');
  await h1.cmd('wait 200');
  const findOk = Object.values(find).every(Boolean);

  const ui1 = await h1.text();
  const lsQuiet = runCli(rexBin, ['ls', '-q']);
  const paneCount1 = (lsQuiet.stdout || '').trim().split(/\s+/).filter(Boolean).length;
  const dump1 = await h1.cmd('dump');
  await h1.quit();
  const serverCleaned = !existsSync(metaPath);
  // 界面上不显示主题名，看落盘的偏好：换主题真的生效并且存下来了
  const prefsText = readdirSync(dataDir, { recursive: true }).filter(f => f.endsWith('preferences.json')).map(f => readFileSync(join(dataDir, f), 'utf8')).join('');

  assertGate(
    'Kex 三级拓扑与 rex/kex CLI 联调：session/window/split --no-focus/zoom/ls -q、主题热切、后台 blocked 角标音效及退出清理 server.json',
    logsPane1 > 0 && logsPane2 > logsPane1 && logsPane3 > logsPane2 && backendPane > logsPane3 &&
      paneCount1 === 5 &&
      appInfo1.badge === '1' && appInfo1.attentions >= 1 && appInfo1.sounds >= 1 &&
      tab.w > 10 && tab.h > 8 && tab.y < 38 && clicked.left === true && clicked.right === false &&
      /"themeId"\s*:\s*"tokyo-night"/.test(prefsText) &&
      ui1.some(s => s.includes('backend')) &&
      ui1.some(s => s.includes('2 页')) &&
      ui1.some(s => s.includes('4 窗')) &&
      findOk && serverCleaned &&
      dump1.rejects === 0 && h1.err === '',
    { logsPane1, logsPane2, logsPane3, backendPane, paneCount1, appInfo1, tab, left, clicked, find, themeId: /"themeId"[^,]*/.exec(prefsText)?.[0], serverCleaned, err: h1.err },
  );

  // 第二次启动（相同 KUAW_DATA_DIR）：验证重启自动恢复全部 2 个会话、窗口标签与 5 个分屏窗格
  const h2 = launch(hlAsan, ['--size', '1280x820', appBundle], env);
  await h2.cmd('start');
  let ui2 = [];
  for (let i = 0; i < 50; i++) {
    await h2.cmd('wait 50');
    ui2 = await h2.text();
    if (existsSync(metaPath) && ui2.some(s => s.includes('backend')) && ui2.some(s => s.includes('4 窗'))) {
      break;
    }
  }
  const lsRestored = runCli(rexBin, ['ls', '-q']);
  const restoredPanes = (lsRestored.stdout || '').trim().split(/\s+/).filter(Boolean).length;
  const dump2 = await h2.cmd('dump');
  await h2.quit();

  assertGate(
    'Kex 会话与分屏拓扑持久化恢复：重启后完整还原 workspace (2 页 · 4 窗) 与 backend 会话树（ASan + UBSan 0 帧拒收 0 泄漏）',
    restoredPanes === 5 &&
      ui2.some(s => s.includes('workspace')) &&
      ui2.some(s => s.includes('backend')) &&
      ui2.some(s => s.includes('2 页')) &&
      ui2.some(s => s.includes('4 窗')) &&
      dump2.rejects === 0 && h2.err === '',
    { restoredPanes, rejects: dump2.rejects, err: h2.err },
  );
}

// ============================================================================
// 3. Kex 单文件原生二进制构建与零非系统依赖审计
// ============================================================================
{
  const target = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
  const outBin = join(workDir, target === 'windows' ? 'kex.exe' : 'kex');
  const built = spawnSync(process.execPath, [tc.cliBin, 'build', PROJECT_ROOT, '--target', target, '--out', outBin], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
  });
  const audited = existsSync(outBin) ? audit(outBin) : null;
  const limitMb = target === 'windows' ? 3.3 : 2.35;
  if (audited) {
    console.log(`   Kex 单文件原生二进制（${target}）：${(audited.bytes / 1048576).toFixed(2)} MB（${audited.bytes} B），系统依赖 ${audited.libs.length} 个`);
  }
  assertGate(
    `Kex 单文件原生可执行程序构建审计：< ${limitMb.toFixed(2)} MB、0 非系统动态库、0 本机路径泄漏`,
    built.status === 0 && !!audited && audited.bytes < limitMb * 1048576 && audited.bad.length === 0 && !audited.leak,
    { status: built.status, audited, out: `${built.stdout}${built.stderr}`.slice(-500) },
  );
}

rmSync(workDir, { recursive: true, force: true });
rmSync(hlAsan, { force: true });

console.log(`\n合计 ${passed + failed} 项，通过 ${passed}，失败 ${failed}`);
if (failed > 0) process.exit(1);
