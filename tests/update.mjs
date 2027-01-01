// 真的 .app 走一遍：单实例 → kex:// 链接 → 增量更新 → 自己重启，重启后会话、单独的窗口、正在跑的程序都要在。只在 macOS 上跑。
// 用的是改了应用编号的一份拷贝，不会碰到你正开着的 Kex。
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { assertGate, finish, PROJECT_ROOT, runCli, tc, workDir } from './lib.mjs';

if (process.platform !== 'darwin') { console.log('跳过：这项只在 macOS 上跑'); process.exit(0); }
const at = (...p) => join(workDir, ...p), sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (get, ms = 20000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (v || Date.now() > end) return v; await sleep(50); } };
const kuaw = (...a) => new Promise(ok => { const p = spawn(process.execPath, [tc.cliBin, ...a], { cwd: PROJECT_ROOT }); let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', d => (out += d)); p.on('exit', code => ok({ code, out })); });

// ---------- 发布地址：一个本机的静态目录，记下每个文件被要了几次 ----------
const hits = [], srv = createServer((q, r) => {
  const f = at('site', q.url.slice(1));
  hits.push(q.url.slice(1));
  if (!existsSync(f)) { r.statusCode = 404; r.end(); return; }
  r.setHeader('content-length', statSync(f).size);
  createReadStream(f).pipe(r);
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
const site = `http://127.0.0.1:${srv.address().port}`;
mkdirSync(at('site'));
await kuaw('update-keygen', '--out', at('keys'));
const publicKey = readFileSync(at('keys/kuaw-update.pub'), 'utf8').trim();

/** 真界面要人点按钮，这里换成：再打开一次、带上 --test-xxx，就等于点了那一下 */
const MAIN = `import { createApp, fs, onLaunch, os } from '@kuaw/vue';
import App from './App.vue';
import { VERSION } from './update.ts';
createApp(App).mount();
const out = os.env('PROBE_OUT') ?? '', log: unknown[] = JSON.parse(fs.readText(out) || '[]');
const say = (x: unknown) => { log.push(x); fs.writeText(out, JSON.stringify(log)); };
onLaunch(async l => {
  say({ version: VERSION, first: l.first, args: l.args });
  const store = (globalThis as any).__kex;
  if (l.args.includes('--test-away')) store.moveAway();
  if (!l.args.includes('--test-update')) return;
  const up = store.updater;
  await up.check();
  const got = await up.download();
  say({ status: up.status.value, latest: up.latest.value?.latestVersion, size: got?.size, downloaded: got?.downloaded, error: up.error.value?.message });
  if (got) await up.install();
});
`;
const APPID = `dev.kuaw.kextest${process.pid}`;
async function make(version) {
  const dir = at(`src-${version}/kex`), pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8'));
  cpSync(join(PROJECT_ROOT, 'src'), join(dir, 'src'), { recursive: true });
  if (existsSync(join(PROJECT_ROOT, 'assets'))) {
    cpSync(join(PROJECT_ROOT, 'assets'), join(dir, 'assets'), { recursive: true });
  }
  const edit = (f, a, b) => { const s = readFileSync(join(dir, f), 'utf8'); if (!s.includes(a)) throw Error(`${f} 里找不到 ${a}`); writeFileSync(join(dir, f), s.replace(a, b)); };
  edit('src/App.vue', 'const store = createNexStore();', 'const store = ((globalThis as any).__kex = createNexStore());');
  if (version !== '0.1.0') edit('src/Sidebar.tsx', '新建会话', `新建会话 ${version}`); // 相当于改了一行业务代码
  writeFileSync(join(dir, 'src/main.ts'), MAIN);
  Object.assign(pkg, { version, kuaw: { ...pkg.kuaw, title: 'KexTest', appId: APPID, update: { url: `${site}/latest.json`, publicKey } } });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  return kuaw('release', dir, '--target', 'macos', '--out', at(`rel-${version}`));
}
const made = await Promise.all(['0.1.0', '0.1.1'].map(make));
if (made.some(m => m.code)) { console.error(made.map(m => m.out).join('\n').slice(-3000)); process.exit(1); }
const exe = at('rel-0.1.0/KexTest.app/Contents/MacOS/kex');
const signed = await kuaw('update-sign', '--update-version', '0.1.1', '--app-id', APPID, '--key', at('keys/kuaw-update.key'), '--base-url', site, '--out', at('site/latest.json'), at('rel-0.1.1/KexTest.app'));
if (signed.code) { console.error(signed.out); process.exit(1); }

// ---------- 单实例和链接 ----------
for (const d of ['甲 目录', '乙', '丙', 'data/kex']) mkdirSync(at(d), { recursive: true });
writeFileSync(at('data/kex/preferences.json'), JSON.stringify({ prefs: { resumeExtra: 'sleep 300' } }));
const out = at('probe.json'), log = () => { try { return JSON.parse(readFileSync(out, 'utf8')); } catch { return []; } };
const env = { KUAW_NEX_HOME: at('home'), KUAW_DATA_DIR: at('data'), KUAW_KEYCHAIN_DIR: at('kc'), ZDOTDIR: workDir, HISTFILE: '/dev/null', SHELL: '/bin/zsh', KUAW_HIDDEN: '1', PROBE_OUT: out };
const run = (args, cwd = workDir) => { const t = Date.now(), p = spawn(exe, args, { cwd, env: { ...process.env, ...env }, stdio: 'ignore' }); p.done = new Promise(ok => p.on('exit', c => { p.code = c; p.ms = Date.now() - t; ok(c); })); return p; };
const cli = (...a) => (runCli(env, at('home/bin/kex'), a).stdout ?? '').trim(), panes = () => { try { return JSON.parse(cli('ls')).panes; } catch { return []; } };
const cwds = () => panes().map(p => p.cwd.split('/').at(-1)).filter(d => /[甲乙丙]/.test(d)).sort(); // 只看这几个目录，不比全路径：/tmp 在 macOS 上是个链接
const server = () => { try { return JSON.parse(readFileSync(at('home/server.json'), 'utf8')).pid; } catch { return 0; } };
const alive = () => (spawnSync('pgrep', ['-f', exe], { encoding: 'utf8' }).stdout ?? '').trim().split('\n').filter(Boolean).map(Number);
process.on('exit', () => { spawnSync('pkill', ['-9', '-f', at('rel-0.1.0')]); srv.close(); });

const one = run(['甲 目录']); // 相对路径，带空格
await until(() => cwds().includes('甲 目录'));
const two = run(['--', at('乙')], '/');
await two.done;
await until(() => cwds().includes('乙'));
const got = cwds();
assertGate('命令行带目录：在那里开标签；再开一次马上退出，目录交给开着的那个', one.code === undefined && two.code === 0 && two.ms < 3000 && got.join() === '乙,甲 目录', { got, code: two.code, ms: two.ms });

const before = panes().length, link = u => run(['--', u]).done;
await link(`kex://open?path=${encodeURIComponent(at('丙'))}`);
await until(() => cwds().includes('丙'));
for (const u of ['kex://open?path=//evil.example.com/share', 'kex://open?path=relative', 'kex://open?path=/no/such/dir', `kex://run?cmd=${encodeURIComponent(`touch ${at('evil')}`)}`, 'kex://open?path=%']) await link(u);
await sleep(600);
assertGate('kex:// 链接：只能打开本机已有的目录；网络路径、相对路径、执行命令都不理', panes().length === before + 1 && cwds().includes('丙') && !existsSync(at('evil')), cwds());

// ---------- 跑着程序、开着单独窗口时更新 ----------
const busy = panes().find(p => p.cwd.endsWith('乙'));
await until(() => panes().find(p => p.id === busy.id)?.bracketedPaste);
cli('send', '--pane', String(busy.id), '--submit', 'sleep 300');
await run(['--test-away']).done; // 当前标签（丙）搬到单独窗口
await until(() => /"run": \[\s*"sleep"/.test(readFileSync(at('data/kex/preferences.json'), 'utf8')) && /"away"/.test(readFileSync(at('data/kex/preferences.json'), 'utf8')));
const old = { pid: server(), panes: panes().length };
hits.length = 0;
await run(['--test-update']).done;
const fresh = await until(() => log().some(x => x.version === '0.1.1') && server() !== old.pid && server(), 30000);
const down = log().find(x => x.latest);
await until(() => panes().length === old.panes);
await until(() => panes().some(p => p.foreground?.argv?.join(' ') === 'sleep 300'));
const now = { pids: alive(), server: server(), panes: panes().map(p => [p.cwd.split('/').at(-1), p.foreground?.argv?.join(' ') ?? '']), cwds: cwds() };
console.log(`   更新下载 ${Math.round((down?.downloaded ?? 0) / 1024)} KB，整包 ${Math.round((down?.size ?? 0) / 1024)} KB`);
assertGate('更新只下增量，没去要整包', down?.latest === '0.1.1' && down.downloaded < down.size / 4 && hits.some(h => h.endsWith('.delta')) && !hits.some(h => /^kex-macos-\w+$/.test(h)), { down, hits, log: log() });
assertGate('更新后自己重启：只剩新版本一个进程，它是第一个实例；kex 命令连的是它', fresh && now.pids.length === 1 && now.pids[0] === now.server && now.server !== old.pid && log().at(-1).version === '0.1.1' && log().at(-1).first === true, { old, now, log: log() });
assertGate('重启后标签、目录都在，正在跑的程序接着跑', now.panes.length === old.panes && ['乙', '丙', '甲 目录'].every(d => now.cwds.includes(d)) && now.panes.some(([d, r]) => d === '乙' && r === 'sleep 300'), now);
assertGate('重启后搬出去的标签还在单独的窗口里', /"away"/.test(readFileSync(at('data/kex/preferences.json'), 'utf8')), readFileSync(at('data/kex/preferences.json'), 'utf8').slice(0, 1500));

const three = run(['--', at('甲 目录')], '/');
await three.done;
await until(() => panes().length === old.panes + 1);
assertGate('更新之后单实例照样管用', three.code === 0 && panes().length === old.panes + 1 && alive().length === 1, { code: three.code, panes: panes().length, alive: alive() });
const sig = spawnSync('codesign', ['--verify', '--strict', at('rel-0.1.0/KexTest.app')], { encoding: 'utf8' });
assertGate('更新后整个 .app 的签名有效，版本号是新的', sig.status === 0 && readFileSync(at('rel-0.1.0/KexTest.app/Contents/Info.plist'), 'utf8').includes('0.1.1'), sig.stderr);
finish();
