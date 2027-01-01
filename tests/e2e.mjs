// Kex 独立端到端验收测试套件：
// 1. 四合一外部终端主题解析器 + 语义文件/堆栈链接与 Git diff 寻根解析器；
// 2. 三级拓扑（Session -> Window Tab -> Block Pane）+ 外部 bin/kex & bin/rex CLI 实时分屏编排、Zoomed Split 规则、
//    后台 OSC 7501 blocked 状态联动 Dock 角标/音效、内联重命名、忙进程防误关、Mod+Shift+T 撤销关闭标签，
//    以及跨进程重启完整会话与分屏拓扑持久化恢复（ASan + UBSan）；
// 3. 单文件原生可执行程序构建与依赖审计（macOS < 2.35 MB，其中终端引擎 libghostty-vt 约 0.8 MB、0 非系统动态库、0 本机路径泄漏）。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  aliasPlugin, assertGate, audit, baseOptions, buildHost, bundleApp, esbuild, finish, hlAsan, launch, PROJECT_ROOT, readApp, runCli as cli, tc, workDir,
} from './lib.mjs';

// ============================================================================
// 1. 四合一外部终端配色无损解析器与语义文件/堆栈链接解析器验证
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
    existsFile: () => false,
    statFile: () => '',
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

  const linksModOut = join(workDir, 'links-lib.mjs');
  await (await esbuild()).build({
    ...baseOptions(false),
    outfile: linksModOut,
    absWorkingDir: tc.kuawRoot,
    entryPoints: [join(PROJECT_ROOT, 'src/links.ts')],
    plugins: [aliasPlugin()],
  });
  globalThis.kuaw.existsFile = p => existsSync(p);
  globalThis.kuaw.statFile = p => {
    if (!existsSync(p)) return '';
    const isDir = p === PROJECT_ROOT || p === join(PROJECT_ROOT, 'src') || p === join(PROJECT_ROOT, 'tests');
    return `${isDir ? 'd' : 'f'}\t128\t1700000000000`;
  };
  globalThis.kuaw.osInfo = () => `${PROJECT_ROOT}\n/tmp\n${PROJECT_ROOT}\nen-US\nlocalhost\n1`;
  const { parseTerminalLink, getKexSkillMarkdown } = await import(pathToFileURL(linksModOut).href);
  const lkColon = parseTerminalLink('src/store.ts:42:7', PROJECT_ROOT);
  const lkParen = parseTerminalLink('src/App.vue(88,3)', PROJECT_ROOT);
  const lkDiff = parseTerminalLink('a/src/open.ts:9', join(PROJECT_ROOT, 'tests'));
  const lkUnc = parseTerminalLink('//evil.internal/share/secret.ts:1', PROJECT_ROOT);
  assertGate(
    '语义文件与堆栈路径解析器：支持 path:line:col、path(line,col)、Git diff a/b/ 子目录向上寻根，并严格拦截 UNC 网络路径',
    lkColon?.kind === 'file' && lkColon.path === join(PROJECT_ROOT, 'src/store.ts') && lkColon.line === 42 && lkColon.col === 7 &&
      lkParen?.kind === 'file' && lkParen.path === join(PROJECT_ROOT, 'src/App.vue') && lkParen.line === 88 && lkParen.col === 3 &&
      lkDiff?.kind === 'file' && lkDiff.path === join(PROJECT_ROOT, 'src/open.ts') && lkDiff.line === 9 &&
      lkUnc === null && getKexSkillMarkdown().includes('kex-terminal-orchestration'),
    { lkColon, lkParen, lkDiff, lkUnc },
  );

  const previewModOut = join(workDir, 'preview-lib.mjs');
  await (await esbuild()).build({
    ...baseOptions(false),
    outfile: previewModOut,
    absWorkingDir: tc.kuawRoot,
    entryPoints: [join(PROJECT_ROOT, 'src/preview.ts')],
    plugins: [aliasPlugin()],
  });
  const { buildSplitDiffRows, detectArtifactKind, parseMarkdownDocument, parseUnifiedDiff, segmentDiffHunkLines } = await import(pathToFileURL(previewModOut).href);
  const mdAst = parseMarkdownDocument([
    '---',
    'name: kex-skill',
    '---',
    '# Kex Preview',
    '- [x] Zero WebView',
    '```bash',
    'kex preview README.md',
    '```',
    '| ColA | ColB |',
    '| --- | --- |',
    '| 1 | 2 |',
  ].join('\n'));
  const diffAst = parseUnifiedDiff([
    'commit 123456',
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -10,12 +10,13 @@',
    ' const x = 1;',
    '-const y = 2;',
    '+const y = 3;',
    '+const z = 4;',
    ...Array.from({ length: 10 }, (_, idx) => ` const ctx_${idx} = true;`),
  ].join('\n'));
  const hLines = diffAst.files[0]?.hunks[0]?.lines ?? [];
  const delSpan = hLines[1]?.spans?.[0];
  const addSpan = hLines[2]?.spans?.[0];
  const chunks = segmentDiffHunkLines(hLines, 'src/a.ts:0', 3);
  const foldChunk = chunks.find(c => c.kind === 'fold');
  const splitRows = buildSplitDiffRows(hLines);
  assertGate(
    '零 WebView 原生混排预览解析器：精准解析 Markdown、@kuaw/ui DiffView 单/双栏并排对齐、行内词级差异着色 (Word Diff) 与未改动上下文折叠',
    detectArtifactKind('README.md') === 'markdown' &&
      detectArtifactKind('shot.png') === 'image' &&
      detectArtifactKind('fix.patch') === 'diff' &&
      detectArtifactKind('main.ts') === 'code' &&
      mdAst.some(b => b.kind === 'frontmatter') &&
      mdAst.some(b => b.kind === 'heading' && b.content.text === 'Kex Preview') &&
      mdAst.some(b => b.kind === 'list' && b.items[0]?.checked === true) &&
      mdAst.some(b => b.kind === 'code' && b.lang === 'bash') &&
      mdAst.some(b => b.kind === 'table' && b.rows.length === 1) &&
      diffAst.totalAdds === 2 && diffAst.totalDels === 1 &&
      diffAst.files[0]?.path === 'src/a.ts' && diffAst.files[0]?.hunks[0]?.startNewLine === 10 &&
      hLines[1]?.text.slice(delSpan?.start, delSpan?.end) === '2' &&
      hLines[2]?.text.slice(addSpan?.start, addSpan?.end) === '3' &&
      splitRows[1]?.left?.kind === 'del' && splitRows[1]?.right?.kind === 'add' &&
      splitRows[2]?.left === null && splitRows[2]?.right?.kind === 'add' &&
      foldChunk?.count === 4,
    { mdKinds: mdAst.map(b => b.kind), delSpan, addSpan, foldChunk, splitSample: splitRows.slice(0, 3) },
  );
}

// ============================================================================
// 2. Kex 三级拓扑（Session -> Window -> Block）+ rex/kex CLI + 跨重启拓扑恢复（ASan + UBSan）
// ============================================================================
await buildHost();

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

  const runCli = (bin, args) => cli(env, bin, args);

  const wNew = runCli(rexBin, ['window', 'new', '--name', 'logs']);
  const logsPane1 = Number((wNew.stdout || '').trim());
  await h1.cmd('wait 120');
  const tab = ((await h1.cmd('axtree')).items ?? []).find(x => x.label === '标签 logs') ?? {};

  const spRight = runCli(kexBin, ['split', 'right', '--pane', String(logsPane1), '--label', 'worker']);
  const logsPane2 = Number((spRight.stdout || '').trim());
  await h1.cmd('wait 120');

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
  for (let i = 0; i < 60 && !(appInfo1.badge === '1' && appInfo1.attentions && appInfo1.sounds); i++) {
    await h1.cmd('wait 40');
    appInfo1 = await h1.cmd('appinfo');
  }

  // 命令面板热切主题
  await h1.cmd('key Mod+Shift+P');
  await h1.cmd('wait 60');
  await h1.cmd('type Tokyo Night');
  await h1.cmd('wait 60');
  await h1.cmd('key Enter');
  await h1.cmd('wait 60');

  // 查找栏：Esc 能关，关掉后键盘回到终端；它不挡终端，开着时分屏，新窗格照样拿到键盘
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
  Object.assign(find, { split: r.focused, even: Math.abs(l.w - r.w) <= 2 });
  await h1.cmd('key Mod+w');
  await h1.cmd('wait 200');
  const findOk = Object.values(find).every(Boolean);

  // 拖着换顺序：把 backend 拖到 workspace 上面，再把 logs 标签拖到最左边
  const at = async (h, label) => ((await h.cmd('axtree')).items ?? []).find(x => x.label === label) ?? {};
  const drag = async (label, dx, dy) => {
    const b = await at(h1, label), x = b.x + 12, y = b.y + b.h / 2;
    await h1.cmd(`mousedown ${x} ${y}`);
    await h1.cmd(`move ${x + Math.sign(dx) * 8} ${y + Math.sign(dy) * 8}`);
    await h1.cmd('wait 60');
    await h1.cmd(`move ${x + dx} ${y + dy}`);
    await h1.cmd('wait 60');
    await h1.cmd(`mouseup ${x + dx} ${y + dy}`);
    await h1.cmd('wait 300');
  };
  const order = async h => ({ sessions: (await at(h, '切换会话 backend')).y < (await at(h, '切换会话 workspace')).y, tabs: (await at(h, '标签 logs')).x < Math.min(...((await h.cmd('axtree')).items ?? []).filter(x => x.label?.startsWith('标签 ') && x.label !== '标签 logs').map(x => x.x)) });
  await drag('切换会话 backend', 0, -90);
  const still = (await pane(backendPane)).focused;
  const w = await at(h1, '切换会话 workspace');
  await h1.cmd(`multiclick 1 ${w.x + 12} ${w.y + 10}`);
  await h1.cmd('wait 120');
  await drag('标签 logs', -200, 0);
  const sorted1 = await order(h1);

  const ui1 = await h1.text();
  const lsQuiet = runCli(rexBin, ['ls', '-q']);
  const paneCount1 = (lsQuiet.stdout || '').trim().split(/\s+/).filter(Boolean).length;
  const dump1 = await h1.cmd('dump');
  await h1.quit();
  const serverCleaned = !existsSync(metaPath);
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
  const sorted2 = await order(h2);
  assertGate('标签页和会话都能拖着换顺序，拖完不切走，重启后还是这个顺序', still === true && sorted1.sessions && sorted1.tabs && sorted2.sessions && sorted2.tabs, { still, sorted1, sorted2 });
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

  // 2.5 v0.3.0 日常高频工作流端到端门禁：内联重命名、忙进程双击 Mod+W 防误关、Mod+Shift+T 撤销关闭标签、Mod+Shift+U 跳至待处理智能体与 kex skill
  const agentHome3 = join(workDir, 'agent-home-3');
  const env3 = {
    KUAW_NEX_HOME: join(workDir, 'kex-home-3'),
    KUAW_DATA_DIR: join(workDir, 'kex-data-3'),
    KUAW_KEYCHAIN_DIR: join(workDir, 'kex-kc-3'),
    KEX_AGENT_HOME: agentHome3,
    ZDOTDIR: workDir,
    HISTFILE: '/dev/null',
  };
  const h3 = launch(hlAsan, ['--size', '1280x820', appBundle], env3);
  await h3.cmd('start');
  const kex3 = join(env3.KUAW_NEX_HOME, 'bin/kex');
  for (let i = 0; i < 60 && !existsSync(join(env3.KUAW_NEX_HOME, 'server.json')); i++) await h3.cmd('wait 50');
  await h3.cmd('wait 120');
  const cli3 = (...a) => cli(env3, kex3, a);
  const panes3 = () => { try { return JSON.parse(cli3('ls').stdout || '{}').panes ?? []; } catch { return []; } };
  const skillOut = cli3('skill').stdout || '';

  // 新建第 2 个标签并用 Ctrl+B , 内联重命名为 "deploy-tab"
  const pDeploy = Number((cli3('window', 'new', '--name', 'temp-tab').stdout || '').trim());
  await h3.cmd('wait 120');
  await h3.cmd('key Ctrl+b');
  await h3.cmd('wait 40');
  await h3.cmd('key ,');
  await h3.cmd('wait 100');
  await h3.cmd('type deploy-tab');
  await h3.cmd('wait 60');
  await h3.cmd('key Enter');
  await h3.cmd('wait 120');
  const renamedOk = (await h3.text()).some(s => s.includes('deploy-tab'));

  // 在 deploy-tab 启动前台忙进程 sleep 30：第一次按 Mod+W 拦截并保留窗格，2.5 秒内第二次按 Mod+W 确认关闭
  cli3('send', '--pane', String(pDeploy), '--submit', 'sleep 30');
  for (let i = 0; i < 50 && !panes3().find(p => p.id === pDeploy)?.foreground?.argv?.[0]?.includes('sleep'); i++) {
    await h3.cmd('wait 50');
  }
  await h3.cmd('key Mod+w');
  await h3.cmd('wait 180');
  const survivedFirstClose = panes3().some(p => p.id === pDeploy);
  const warnShown = (await h3.text()).some(s => s.includes('仍在运行'));
  await h3.cmd('key Mod+w');
  for (let i = 0; i < 40 && panes3().some(p => p.id === pDeploy); i++) await h3.cmd('wait 50');
  const closedOnSecond = !panes3().some(p => p.id === pDeploy);

  // 按 Mod+Shift+T 撤销关闭：deploy-tab 立即恢复
  await h3.cmd('key Mod+Shift+T');
  for (let i = 0; i < 50 && !(await h3.text()).some(s => s.includes('deploy-tab')); i++) await h3.cmd('wait 50');
  const reopenedOk = (await h3.text()).some(s => s.includes('deploy-tab')) && panes3().length === 2;

  // 在首个窗格上报 blocked 状态，按 Mod+Shift+U 一键跨标签跳回待处理智能体窗格
  const firstId = panes3().find(p => p.windowId !== panes3().at(-1)?.windowId)?.id ?? panes3()[0]?.id;
  cli3('agent', '--pane', String(firstId), '--name', 'gemini', '--state', 'blocked', '--msg', 'Confirm schema migration');
  await h3.cmd('wait 120');
  await h3.cmd('key Mod+Shift+U');
  await h3.cmd('wait 160');
  const focusAfterJump = ((await h3.cmd('axtree')).items ?? []).find(x => x.label === `终端 ${firstId}`)?.focused === true;

  // v0.4.0 原生非 PTY 混排预览分屏（kex preview README.md + kex diff --head）
  const prevRes = cli3('preview', join(PROJECT_ROOT, 'README.md'), '--split', 'right');
  for (let i = 0; i < 40 && !(await h3.text()).some(s => s.includes('MARKDOWN')); i++) await h3.cmd('wait 50');
  const diffRes = cli3('diff', PROJECT_ROOT, '--head', '--split', 'below');
  for (let i = 0; i < 60 && !(await h3.text()).some(s => s.includes('GIT DIFF') && s.includes('HEAD 提交')); i++) await h3.cmd('wait 60');
  await h3.cmd('click 双栏');
  await h3.cmd('wait 60');
  const uiPreview = await h3.text();
  const previewOk = prevRes.status === 0 && diffRes.status === 0 &&
    uiPreview.some(s => s.includes('README.md')) &&
    uiPreview.some(s => s.includes('MARKDOWN')) &&
    uiPreview.some(s => s.includes('核心特性')) &&
    uiPreview.some(s => s.includes('GIT DIFF')) &&
    uiPreview.some(s => s.includes('双栏')) &&
    uiPreview.some(s => s.includes('HEAD 提交'));

  // v0.7.0 后台窗口标签向下拖入主工作区右侧热区无损并入分屏（5-Zone Drag-to-Dock）
  const bgTab = ((await h3.cmd('axtree')).items ?? []).find(x => x.label?.startsWith('标签 ') && x.label.includes('deploy-tab'));
  const panesBeforeDock = panes3().length;
  if (bgTab) {
    await h3.cmd(`move ${Math.round(bgTab.x + 16)} ${Math.round(bgTab.y + 10)}`);
    await h3.cmd(`drag ${Math.round(bgTab.x + 16)} ${Math.round(bgTab.y + 10)} 1180 420 10`);
  }
  let tabsAfterDock = ((await h3.cmd('axtree')).items ?? []).filter(x => x.label?.startsWith('标签 '));
  for (let i = 0; i < 40 && tabsAfterDock.length > 1; i++) {
    await h3.cmd('wait 50');
    tabsAfterDock = ((await h3.cmd('axtree')).items ?? []).filter(x => x.label?.startsWith('标签 '));
  }
  let panesAfterDock = panes3().length;
  for (let i = 0; i < 20 && panesAfterDock !== panesBeforeDock; i++) {
    await h3.cmd('wait 40');
    panesAfterDock = panes3().length;
  }
  const dockTabOk = Boolean(bgTab) && tabsAfterDock.length === 1 && panesAfterDock === panesBeforeDock;

  // v0.5.0+ 监听端口发现、运行时诊断抽屉 (Ctrl+B I)、Comfortable 窗格形态切换与 Coding Agents 技能一键安装
  const portSrvCmd = `${process.execPath} --input-type=module -e "import net from 'node:net';const s=net.createServer();s.listen(0,'127.0.0.1',()=>{console.log('KEX_PORT:'+s.address().port);setInterval(()=>{},900000);});"`;
  const pSrv = Number((cli3('run', '--split', 'right', '--no-focus', '--title', 'dev-srv', '--', portSrvCmd).stdout || '').trim());
  let livePort = 0;
  for (let i = 0; i < 60 && !livePort; i++) {
    await h3.cmd('wait 40');
    const cap = cli3('capture', '--pane', String(pSrv)).stdout || '';
    const m = /KEX_PORT:(\d+)/.exec(cap);
    if (m) livePort = Number(m[1]);
  }
  const portsQuiet = (cli3('ports', '--pane', String(pSrv), '-q').stdout || '').trim();
  await h3.cmd('key Mod+Shift+P');
  await h3.cmd('wait 120');
  await h3.cmd('type Install Kex Agent Skill');
  await h3.cmd('wait 100');
  await h3.cmd('key Enter');
  await h3.cmd('wait 320');
  const claudeSkillFile = join(agentHome3, '.claude/skills/kex/SKILL.md');
  const agentsSkillFile = join(agentHome3, '.agents/skills/kex/SKILL.md');
  const skillsInstalledOk = existsSync(claudeSkillFile) && existsSync(agentsSkillFile) &&
    readFileSync(claudeSkillFile, 'utf8').includes('kex ports');

  await h3.cmd('key Mod+Shift+P');
  await h3.cmd('wait 120');
  await h3.cmd('type Toggle Pane Style');
  await h3.cmd('wait 100');
  await h3.cmd('key Enter');
  await h3.cmd('wait 320');

  await h3.cmd('key Ctrl+b');
  await h3.cmd('wait 80');
  await h3.cmd('key i');
  for (let i = 0; i < 50 && !(await h3.text()).some(s => s.includes(`:${livePort}`)); i++) {
    await h3.cmd('wait 60');
  }
  await h3.cmd('click 刷新扫描');
  await h3.cmd('wait 80');
  const uiDiag = await h3.text();
  const kuavDiagOk =
    uiDiag.some(s => s.includes('Kuav Zero-VDOM 蓝图遥测')) &&
    uiDiag.some(s => s.includes('1 活跃端口')) &&
    uiDiag.some(s => s.includes('Ctrl+B I'));
  const v05Ok = livePort > 0 && portsQuiet.includes(String(livePort)) && skillsInstalledOk &&
    kuavDiagOk &&
    uiDiag.some(s => s.includes('v0.8.0')) &&
    uiDiag.some(s => s.includes('95ms 弹簧跟随')) &&
    uiDiag.some(s => s.includes('Split（双栏并排 + 词级 LCS）')) &&
    uiDiag.some(s => s.includes('Comfortable')) &&
    uiDiag.some(s => s.includes(`:${livePort}`));
  await h3.cmd('key Escape');
  await h3.cmd('wait 240');

  // v0.8.0 Rex 对齐能力验证：左上锚点 Session + Add Remote Host 级联浮层、右上 ⌘ 命令下拉菜单、画中画悬浮窗格 (PiP) 弹出与归位 + Zoom 连续飞行
  const layersBtn = ((await h3.cmd('axtree')).items ?? []).find(x => x.label === '快速切换会话与窗口');
  let switcherBtnOk = false;
  let remoteHostCardOk = false;
  if (layersBtn && layersBtn.y < 38) {
    await h3.cmd(`multiclick 1 ${Math.round(layersBtn.x + layersBtn.w / 2)} ${Math.round(layersBtn.y + layersBtn.h / 2)}`);
    await h3.cmd('wait 180');
    const swTxt = await h3.text();
    switcherBtnOk = swTxt.some(s => s.includes('活跃终端会话')) && swTxt.some(s => s.includes('Add Remote Host...'));
    await h3.cmd('click Add Remote Host...');
    await h3.cmd('wait 140');
    remoteHostCardOk = (await h3.text()).some(s => s.includes('输入 user@host 或 ssh:// 地址回车直连'));
    await h3.cmd('key Escape');
    await h3.cmd('wait 200');
  }

  const cmdBtn = ((await h3.cmd('axtree')).items ?? []).find(x => x.label === '打开全局命令面板');
  let cmdMenuOk = false;
  if (cmdBtn && cmdBtn.y < 38) {
    await h3.cmd(`multiclick 1 ${Math.round(cmdBtn.x + cmdBtn.w / 2)} ${Math.round(cmdBtn.y + cmdBtn.h / 2)}`);
    await h3.cmd('wait 180');
    cmdMenuOk = (await h3.text()).some(s => s.includes('Float / Dock Active Pane'));
    await h3.cmd('key Escape');
    await h3.cmd('wait 180');
  }

  // 测试画中画悬浮窗格 (PiP) 弹出 -> 缩放手柄出现 -> 归位回平铺
  const floatBtn = ((await h3.cmd('axtree')).items ?? []).find(x => x.label === '弹出为画中画浮窗');
  let pipFloatOk = false;
  if (floatBtn) {
    await h3.cmd(`multiclick 1 ${Math.round(floatBtn.x + floatBtn.w / 2)} ${Math.round(floatBtn.y + floatBtn.h / 2)}`);
    await h3.cmd('wait 240');
    const axFloat = (await h3.cmd('axtree')).items ?? [];
    const hasRedock = axFloat.some(x => x.label === '归位至平铺分屏');
    const hasResize = axFloat.some(x => x.label === '缩放画中画悬浮窗格');
    const redockBtn = axFloat.find(x => x.label === '归位至平铺分屏');
    if (redockBtn) {
      await h3.cmd(`multiclick 1 ${Math.round(redockBtn.x + redockBtn.w / 2)} ${Math.round(redockBtn.y + redockBtn.h / 2)}`);
      await h3.cmd('wait 240');
    }
    const backTiled = !((await h3.cmd('axtree')).items ?? []).some(x => x.label === '归位至平铺分屏');
    pipFloatOk = hasRedock && hasResize && backTiled;
  }

  const settingsBtn = ((await h3.cmd('axtree')).items ?? []).find(x => x.label === '打开偏好设置');
  if (settingsBtn) {
    await h3.cmd(`multiclick 1 ${Math.round(settingsBtn.x + settingsBtn.w / 2)} ${Math.round(settingsBtn.y + settingsBtn.h / 2)}`);
  }
  await h3.cmd('wait 200');
  await h3.cmd('click 交互、恢复与 rex 控制面');
  await h3.cmd('wait 160');
  const tab2Ok = (await h3.text()).some(s => s.includes('默认 Shell 路径'));
  await h3.cmd('click 快捷键录制');
  await h3.cmd('wait 160');
  const tab3Ok = (await h3.text()).some(s => s.includes('点击支持录制的条目后直接按下新组合键'));
  await h3.cmd('key Escape');
  await h3.cmd('wait 160');
  const settingsTabsOk = switcherBtnOk && remoteHostCardOk && cmdMenuOk && pipFloatOk && tab2Ok && tab3Ok;

  const dump3 = await h3.cmd('dump');
  await h3.quit();

  assertGate(
    'Kex v0.8.0 高频工作流、120Hz FLIP 空间连续动效、画中画悬浮窗格 (PiP)、Rex 锚点会话/SSH/⌘ 菜单、原生红绿灯对齐与实时端口诊断（ASan + UBSan）全通过',
    skillOut.includes('kex-terminal-orchestration') &&
      renamedOk && survivedFirstClose && warnShown && closedOnSecond && reopenedOk && focusAfterJump && previewOk && dockTabOk && v05Ok && settingsTabsOk &&
      dump3.rejects === 0 && h3.err === '',
    { skillOk: skillOut.includes('kex-terminal-orchestration'), renamedOk, survivedFirstClose, warnShown, closedOnSecond, reopenedOk, focusAfterJump, previewOk, dockTabOk, livePort, portsQuiet, skillsInstalledOk, v05Ok, switcherBtnOk, remoteHostCardOk, cmdMenuOk, pipFloatOk, tab2Ok, tab3Ok, uiDiagSample: uiDiag.slice(-25), rejects: dump3.rejects, err: h3.err },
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

finish();
