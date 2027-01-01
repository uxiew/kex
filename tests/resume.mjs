// 重启后接着跑程序，端到端：真的 shell、真的进程，完整重启两次。
// claude 用假的顶替（真的要登录、要联网），它和真的一样：启动约 1 秒后才写会话文件，说过话才有存档，没存档的 --resume 会报错退出。
import { mkdirSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { assertGate, buildHost, bundleApp, finish, hlAsan, launch, PROJECT_ROOT, readApp, runCli, workDir } from './lib.mjs';

const at = (...p) => join(workDir, ...p), bundle = at('app.mjs');
for (const d of ['bin', 'zd', 'claude/sessions', 'claude/projects/x', 'data/kex']) mkdirSync(at(d), { recursive: true });
const script = (name, text) => writeFileSync(at('bin', name), `#!${process.execPath}\n${text}`, { mode: 0o755 });
writeFileSync(at('bin/package.json'), '{"type":"module"}\n');

script('claude', `
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const D = process.env.CLAUDE_CONFIG_DIR, args = process.argv.slice(2);
const save = () => fs.writeFileSync(path.join(D, 'sessions', process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: id, kind: args.includes('-p') ? 'sdk' : 'interactive' }));
const log = () => path.join(D, 'projects/x', id + '.jsonl'), title = () => process.stdout.write('\\x1b]0;✳ Claude Code\\x07');
let id = args[args.indexOf('--resume') + 1];
if (!args.includes('--resume')) id = crypto.randomUUID();
else if (!fs.existsSync(log())) { console.log('No conversation found with session ID: ' + id); process.exit(1); }
console.log('RUN[' + args.join(' ') + '] VIA[' + (process.env.VIA ?? '') + ']');
title();
setTimeout(() => { save(); console.log('READY'); }, 1000);
readline.createInterface({ input: process.stdin }).on('line', l => {
  if (l === 'say') { fs.writeFileSync(log(), '{}'); title(); console.log('SAID ' + id); }
  if (l === '/clear') { id = crypto.randomUUID(); title(); setTimeout(() => { save(); console.log('CLEARED'); }, 300); }
  if (l === '/exit') process.exit(0);
});`);
script('pi', `
import crypto from 'node:crypto';
const [t, enc] = [process.env.OSC7577_TOKEN, s => Buffer.from(s).toString('base64')];
const body = 'pid=' + process.pid + ':time=' + Math.floor(Date.now() / 1000) + ':argv=' + ['pi', '--session', '015d3962-6f9e-45c3-92bc-c7cef5068215'].map(enc).join(',');
process.stdout.write('\\x1b]7577;' + body + ':mac=' + crypto.createHash('sha256').update(body + ':' + t).digest('hex') + '\\x1b\\\\');
console.log('PI[' + process.argv.slice(2).join(' ') + ']');
setInterval(() => {}, 1e6);`);
// 用户可能给 claude 定义了同名函数或别名（加代理、加环境变量之类），恢复时要照样经过它。按目录切换，三种情况一次测完
writeFileSync(at('zd/.zshrc'), `path=(${at('bin')} $path)
case $PWD in */function) claude() { VIA=function command claude "$@" } ;; */alias) alias claude='VIA=alias command claude' ;; esac
`);
writeFileSync(at('data/kex/preferences.json'), JSON.stringify({ prefs: { resumeExtra: 'htop，sleep 300, npm run dev' } }));

const zsh = ['/bin/zsh', '/usr/bin/zsh'].find(existsSync);
const env = {
  KUAW_NEX_HOME: at('home'), KUAW_DATA_DIR: at('data'), KUAW_KEYCHAIN_DIR: at('kc'), CLAUDE_CONFIG_DIR: at('claude'),
  ZDOTDIR: at('zd'), HISTFILE: '/dev/null', SHELL: zsh,
};
const cli = (...args) => (runCli(env, at('home/bin/kex'), args).stdout ?? '').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** 按目录名找窗格：每个场景一个目录 */
const panes = () => { try { return Object.fromEntries(JSON.parse(cli('ls')).panes.map(p => [basename(p.cwd), p])); } catch { return {}; } };
const until = async (what, get, ms = 15000) => {
  for (const end = Date.now() + ms; ;) {
    const v = get();
    if (v) return v;
    if (Date.now() > end) throw Error(`没等到：${what}`);
    await sleep(100);
  }
};
const screen = p => cli('capture', '--pane', String(p.id), '--trim');
const stored = () => { try { return readdirSync(at('data'), { recursive: true }).filter(f => f.endsWith('preferences.json')).map(f => at('data', f))[0]; } catch { return undefined; } };
const savedRuns = () => [...readFileSync(stored(), 'utf8').matchAll(/"run": \[([^\]]*)\]/g)].map(m => JSON.parse(`[${m[1]}]`).join(' ')).sort();
const boot = async () => {
  const h = launch(hlAsan, ['--size', '1280x820', bundle], env);
  await h.cmd('start');
  await until('Kex 启动', () => Object.keys(panes()).length);
  return h;
};

await Promise.all([buildHost(), bundleApp(readApp(PROJECT_ROOT), bundle)]);
try {
  // ---------- 第一次：每个场景开一个标签，跑起来 ----------
  const scenes = {
    native: ["claude --model opus --dangerously-skip-permissions --add-dir /tmp /usr -c 'fix the tests'", 'say'],
    function: ['claude --append-system-prompt "it\'s \\$(id); \\"ok\\""', 'say', '/clear', 'say'],
    alias: ['claude --model=haiku'], // 没说过话
    quit: ['claude', 'say', '/exit'], // 用户自己退出的
    print: ['claude -p hi'], // 不是普通对话
    listed: ['sleep 300'],
    npm: ['npm run dev'], // npm 会把自己的命令行改写成一整个字符串
    unlisted: ['sleep 301'],
    report: ['pi --fast'],
  };
  const h1 = await boot();
  const id = {};
  for (const name of Object.keys(scenes)) {
    mkdirSync(at('w', name), { recursive: true });
    if (name === 'npm') writeFileSync(at('w', name, 'package.json'), '{"scripts":{"dev":"sleep 302"}}');
    id[name] = cli('window', 'new', '--cwd', at('w', name), '--name', name);
  }
  await until('标签都开好', () => Object.keys(scenes).every(n => panes()[n]?.bracketedPaste));
  const said = {};
  await Promise.all(Object.entries(scenes).map(async ([name, [cmd, ...then]]) => {
    cli('send', '--pane', id[name], '--submit', cmd);
    if (cmd.startsWith('claude')) await until(`${name} 的 claude 就绪`, () => screen({ id: id[name] }).includes('READY'));
    let times = 0;
    for (const line of then) {
      cli('send', '--pane', id[name], '--submit', line);
      if (line === '/clear') await until('清空对话', () => screen({ id: id[name] }).includes('CLEARED'));
      if (line !== 'say') continue;
      times++;
      said[name] = (await until('说上话', () => screen({ id: id[name] }).match(/SAID (\S+)/g)?.[times - 1])).slice(5);
    }
  }));
  const want = [
    `claude --resume ${said.native} --model opus --dangerously-skip-permissions --add-dir /tmp /usr`,
    `claude --resume ${said.function} --append-system-prompt it's $(id); "ok"`,
    'claude --model=haiku', 'sleep 300', 'npm run dev', 'pi --session 015d3962-6f9e-45c3-92bc-c7cef5068215',
  ].sort().join('\n');
  const saved1 = await until('存盘', () => savedRuns().join('\n') === want, 8000).catch(() => false);
  const mode = statSync(stored()).mode & 0o777;
  assertGate('跑着的程序随时存盘：带上当前对话的编号和启动参数，不带提示词；自己退出的、-p 的、没列出来的都不存；文件只有本人能读',
    saved1 && mode === 0o600, { saved: savedRuns(), want, mode: mode.toString(8) });
  await h1.quit();

  // ---------- 重启两次：第二次之前不说话，对话也不能丢 ----------
  for (const round of [1, 2]) {
    const h = await boot();
    const seen = {}, expect = {
      native: `RUN[--resume ${said.native} --model opus --dangerously-skip-permissions --add-dir /tmp /usr] VIA[]`,
      function: `RUN[--resume ${said.function} --append-system-prompt it's $(id); "ok"] VIA[function]`,
      alias: 'RUN[--model=haiku] VIA[alias]',
      report: 'PI[--session 015d3962-6f9e-45c3-92bc-c7cef5068215]',
    };
    const flat = s => s.replace(/\n/g, ''); // 窗格窄，长命令会折行
    const ok = await until('程序都回来', () => {
      const now = panes();
      for (const n of Object.keys(scenes)) seen[n] = { run: now[n]?.foreground?.argv.join(' '), text: now[n] ? flat(screen(now[n])) : '' };
      return Object.entries(expect).every(([n, s]) => seen[n].text.includes(s)) && seen.listed.run === 'sleep 300' && seen.npm.run?.startsWith('npm run dev');
    }).catch(() => false);
    const plain = ['quit', 'print', 'unlisted'].every(n => seen[n]?.run === `${zsh} -i` && !/RUN\[|sleep/.test(seen[n].text));
    assertGate(`第 ${round} 次重启：Claude 回到原来的对话，经过用户的同名函数和别名；其余该回来的回来，不该跑的只开 shell`, ok && plain, seen);
    if (round === 1) {
      await until('再次存盘', () => savedRuns().join('\n') === want, 8000).catch(() => {});
    } else {
      // 程序退出后还在 shell 里；过 2 秒记录就没了
      cli('send', '--pane', String(panes().native.id), '--submit', '/exit');
      const back = await until('回到 shell', () => panes().native?.foreground?.argv[0] === zsh).catch(() => false);
      const gone = await until('忘掉它', () => !savedRuns().some(s => s.includes(said.native)), 6000).catch(() => false);
      assertGate('程序退出后人还在 shell 里，下次重启不再带它回来', back && gone, { back, saved: savedRuns() });
    }
    const dump = await h.cmd('dump');
    await h.quit();
    if (dump.rejects || h.err) assertGate(`第 ${round} 次重启没有内存错误`, false, { rejects: dump.rejects, err: h.err });
  }

  // ---------- 慢 .zshrc 冷启动保护 + 退出前 0ms 零延迟同步刷盘回归 ----------
  {
    const runsBeforeSlow = savedRuns().join('\n');
    const rcOrig = readFileSync(at('zd/.zshrc'), 'utf8');
    writeFileSync(at('zd/.zshrc'), `sleep 0.7\n${rcOrig}`);
    const hSlow = launch(hlAsan, ['--size', '1280x820', bundle], env);
    await hSlow.cmd('start');
    // 在 .zshrc 仍在 sleep、shell 尚未给出提示符且未执行 typeAtPrompt 时新建标签并立即退出（不等待 120ms 防抖）
    await hSlow.cmd('key Mod+t');
    await hSlow.quit();
    writeFileSync(at('zd/.zshrc'), rcOrig);

    const runsAfterQuickExit = savedRuns().join('\n');
    const rawSaved = readFileSync(stored(), 'utf8');
    const hasQuickTab = (rawSaved.match(/"kind"\s*:\s*"leaf"/g) ?? []).length >= Object.keys(scenes).length + 2;
    assertGate(
      '慢 .zshrc 冷启动期间新建标签并零延迟退出：原会话待恢复命令与目录不被冲掉，且退出前未到防抖期的新标签同步落盘',
      runsBeforeSlow.length > 0 && runsAfterQuickExit === runsBeforeSlow && hasQuickTab,
      { runsBeforeSlow, runsAfterQuickExit, hasQuickTab },
    );
  }
} catch (e) {
  assertGate('重启后接着跑程序', false, e.message);
}
finish();
