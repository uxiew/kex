// 标签搬到单独的系统窗口再放回来。最要紧的一条：搬来搬去，里面的程序不能停、不能重开。
// 同一套步骤跑两遍：无头宿主（ASan + UBSan）和 macOS 真窗口。无头宿主不画终端，往终端里打字只能在真窗口上试。
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { assertGate, buildHost, buildNative, bundleApp, finish, hlAsan, launch, PROJECT_ROOT, readApp, runCli, workDir } from './lib.mjs';

const bundle = join(workDir, 'win-app.mjs'), real = join(workDir, 'kex-real');
await Promise.all([buildHost(), bundleApp(readApp(PROJECT_ROOT), bundle)]);
if (process.platform === 'darwin') await buildNative({ target: 'macos', kind: 'app', test: true, bundle, exts: ['pty', 'keychain'], out: real, window: { title: 'Kex', width: 1280, height: 820 } });

async function suite(tag, bin, args, canType) {
  const at = (...p) => join(workDir, tag, ...p);
  const env = { KUAW_NEX_HOME: at('home'), KUAW_DATA_DIR: at('data'), KUAW_KEYCHAIN_DIR: at('kc'), ZDOTDIR: workDir, HISTFILE: '/dev/null' };
  mkdirSync(at('proj'), { recursive: true });
  const gate = (what, ...rest) => assertGate(`${tag}：${what}`, ...rest);

  const cli = (...args) => (runCli(env, at('home/bin/kex'), args).stdout ?? '').trim();
  const panes = () => { try { return JSON.parse(cli('ls')).panes; } catch { return []; } };
  const until = async (get, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 40)); } };
  const boot = async n => {
    const h = launch(bin, args, env);
    await h.cmd('start');
    await until(() => panes().length === n);
    const on = async (win, cmd) => { await h.cmd(`win ${win}`); return h.cmd(cmd); };
    const labels = async win => ((await on(win, 'axtree')).items ?? []);
    return {
      h, on, labels,
      tabs: async () => (await labels(0)).filter(x => x.label?.startsWith('标签 ')).map(x => x.label.slice(3)),
      terms: async win => (await labels(win)).filter(x => /^终端 \d+$/.test(x.label ?? '')).map(x => Number(x.label.slice(3))).sort((a, b) => a - b),
      wins: async n => until(async () => { const w = await h.cmd('win 0'); return w.count === n && w; }),
      leader: async (win, key) => { await on(win, 'key Ctrl+b'); await h.cmd('wait 30'); await on(win, `key ${key}`); await h.cmd('wait 80'); },
    };
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const k = await boot(1);
  const first = panes()[0].id, logs = Number(cli('window', 'new', '--name', 'logs', '--cwd', at('proj')));
  await until(() => panes().find(p => p.id === logs)?.bracketedPaste);
  cli('send', '--pane', String(logs), '--submit', 'STAY=alive; echo mark-$((40+2))');
  cli('wait', '--pane', String(logs), '--pattern', 'mark-42', '--timeout-ms', '6000');
  const pid = panes().find(p => p.id === logs).pid;

  await k.leader(0, 'w');
  const opened = await k.wins(2);
  await k.on(1, 'winfocus');
  const away = { title: (await k.on(1, 'win')).title, in1: await k.terms(1), in0: await k.terms(0), tabs: await k.tabs() };
  gate('Ctrl+B W 把标签搬到单独的窗口：主窗口换成别的标签，标签栏上不再有它', opened && away.title.endsWith('Kex') && same(away.in1, [logs]) && same(away.in0, [first]) && !away.tabs.includes('logs'), away);

  // 键盘给单独窗口：打字、分屏、查找都落在它里面，主窗口不动
  if (canType) {
    await k.on(1, 'type echo $STAY-$((50+5))');
    await k.on(1, 'key Enter');
  } else cli('send', '--pane', String(logs), '--submit', 'echo $STAY-$((50+5))');
  const typed = JSON.parse(cli('wait', '--pane', String(logs), '--pattern', 'alive-55', '--timeout-ms', '6000') || '{}').matched;
  await k.on(1, 'key Mod+d');
  const split = await until(async () => (await k.terms(1)).length === 2 && k.terms(1)), main = await k.terms(0);
  await k.on(1, 'key Mod+f');
  await k.h.cmd('wait 300');
  const hasFind = async w => (await k.labels(w)).some(x => x.label === '终端全文查找输入'), find0 = await hasFind(0), find1 = await hasFind(1);
  await k.on(1, 'key Escape');
  await k.h.cmd('wait 300');
  gate('在单独窗口里打字、分屏、查找：都落在这个窗口，主窗口不动；还是搬之前那个 shell', typed && split?.length === 2 && same(main, [first]) && find1 && !find0 && panes().find(p => p.id === logs).pid === pid, { typed, split, main, find0, find1 });

  await k.on(1, 'key Mod+k');
  await k.h.cmd('wait 200');
  const palette = [(await k.on(0, 'dump')).text.some(x => x.includes('logs')), (await k.on(1, 'dump')).text.some(x => x.includes('单独窗口'))];
  await k.on(0, 'key Escape');
  await k.h.cmd('wait 200');
  await k.on(1, 'winfocus');
  await k.on(1, 'key Mod+t');
  const added = await until(async () => (await k.tabs()).length === 2 && k.tabs()), third = Math.max(...panes().map(p => p.id));
  gate('在单独窗口里按切换面板、新建标签：都开在主窗口', palette[0] && !palette[1] && added?.length === 2 && same(await k.terms(0), [third]) && (await k.terms(1)).length === 2, { palette, added });

  // 关掉窗口 = 放回来，程序不停；再搬出去改大小，重启后还是单独的窗口、还是这么大
  await k.on(1, 'winclose');
  const closed = await k.wins(1), back = { tabs: await k.tabs(), pid: panes().find(p => p.id === logs)?.pid };
  cli('send', '--pane', String(logs), '--submit', 'echo $STAY-$((60+6))');
  const alive = JSON.parse(cli('wait', '--pane', String(logs), '--pattern', 'alive-66', '--timeout-ms', '6000') || '{}').matched;
  gate('关掉单独窗口：标签回到主窗口的标签栏，里面的程序一直在跑', closed && back.tabs.at(-1) === 'logs' && back.pid === pid && alive, { back, pid, alive });

  cli('window', 'focus', 'logs');
  await k.h.cmd('wait 100');
  await k.leader(0, 'w');
  await k.wins(2);
  await k.on(1, 'size 700 420');
  await k.h.cmd('wait 700');
  const dump = await k.on(0, 'dump');
  await k.h.quit();
  const r = await boot(4), again = await r.wins(2), size = await r.on(1, 'win'), kept = { terms: (await r.terms(1)).length, tabs: await r.tabs() };
  gate('重启后：搬出去的标签还在单独的窗口里，大小、分屏都在', again && size.w === 700 && size.h === 420 && kept.terms === 2 && kept.tabs.length === 2 && !kept.tabs.includes('logs'), { size, kept });

  // 会话里的标签全搬走，主窗口要说清楚，并且一键放回来
  for (const name of kept.tabs) { cli('window', 'focus', name); await r.h.cmd('wait 80'); await r.leader(0, 'w'); }
  const all = await r.wins(4), empty = (await r.on(0, 'dump')).text.some(x => x.includes('都在单独的窗口里'));
  await r.on(0, 'click 全部放回来');
  const home = await r.wins(1), last = await r.on(0, 'dump');
  gate('标签全搬走后主窗口给出说明，点一下全部放回来', all && empty && home && (await r.tabs()).length === 3, { all: !!all, empty, home: !!home, tabs: await r.tabs() });
  await r.h.quit();
  gate('全程没有坏帧、没有内存错误', dump.rejects === 0 && last.rejects === 0 && k.h.err === '' && r.h.err === '', { rejects: [dump.rejects, last.rejects], err: `${k.h.err}${r.h.err}`.slice(-3000) });
}
await suite('无头', hlAsan, ['--size', '1280x820', bundle], false);
if (process.platform === 'darwin') await suite('真窗口', real, [], true);
rmSync(real, { force: true });
finish();
