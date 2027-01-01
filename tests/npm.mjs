// Kex 独立 npm 依赖态（@kuaw/* ^0.8.0，无 ../kuaw、无 KUAW_ROOT）与 Ed25519 .delta 发版流水线门禁：
// 1. 将 kuaw 打包为正式 .tgz 安装进完全隔离的临时 kex 目录，验证 resolveKuawToolchain() 命中 mode='npm'；
// 2. 在纯 npm 独立安装态跑通 vue-tsc 严格模板与类型检查（含 @kuaw/vue/env 全局组件类型）；
// 3. 在纯 npm 独立安装态跑通 scripts/release.mjs：验证私钥自动派生公钥注入构建副本、产出安装包 + latest.json + .delta + SHA256SUMS.txt，且源目录 package.json 零污染；
// 4. 顺带审计全仓源码零 CommonJS require(...) 残留。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deriveEd25519PublicKeyHex } from '../scripts/release.mjs';
import { assertGate, finish, PROJECT_ROOT, tc, workDir } from './lib.mjs';

const walk = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory()
      ? e.name === '.git' || e.name === 'node_modules' || e.name === 'dist'
        ? []
        : walk(join(dir, e.name))
      : [join(dir, e.name)],
  );

// 1. 全仓纯 ESM 洁癖检查（禁止 CommonJS require / .cjs）
{
  const codeFiles = walk(PROJECT_ROOT).filter(f => /\.(ts|tsx|mjs|js|vue|json)$/.test(f));
  const reqRe = new RegExp(`(^|[^\\w.'"])${['requi', 're\\('].join('')}|\\bmodule\\.exports\\b`, 'm');
  const badCjs = codeFiles.filter(
    f =>
      f.endsWith('.cjs') ||
      (!f.endsWith('npm.mjs') &&
        reqRe.test(readFileSync(f, 'utf8').replace(/`[^`]*`/g, '').replace(/\/\/.*$/gm, ''))),
  );
  assertGate('Kex 全仓纯 ESM 审计：0 个 .cjs、0 处 CommonJS require/module.exports', badCjs.length === 0, badCjs);
}

// 2. 打包 @kuaw/* 0.8.0 正式 npm 包并在无 ../kuaw 的隔离目录安装 Kex
const tgzDir = join(workDir, 'kuaw-tgz');
const standaloneRoot = join(workDir, 'standalone', 'kex');
mkdirSync(tgzDir, { recursive: true });
mkdirSync(standaloneRoot, { recursive: true });

const packRes = spawnSync(process.execPath, [tc.cliBin, 'npm-pack', '--out', tgzDir], {
  cwd: tc.kuawRoot,
  encoding: 'utf8',
});
assertGate('从 kuaw 打包 @kuaw/* 正式 npm 产物成功', packRes.status === 0, `${packRes.stdout}${packRes.stderr}`.slice(-800));

for (const rel of ['package.json', 'tsconfig.json', 'assets', 'scripts', 'src']) {
  if (existsSync(join(PROJECT_ROOT, rel))) {
    cpSync(join(PROJECT_ROOT, rel), join(standaloneRoot, rel), { recursive: true });
  }
}

const nm = join(standaloneRoot, 'node_modules');
mkdirSync(join(nm, '@kuaw'), { recursive: true });

const wsMod = await import(pathToFileURL(join(tc.kuawRoot, 'packages/cli/src/workspace.ts')).href);
wsMod.ensureDeps();
const sharedModules = wsMod.modulesDir();
for (const dep of readdirSync(sharedModules)) {
  if (dep === '@kuaw' || dep.startsWith('.')) continue;
  const target = join(sharedModules, dep);
  const link = join(nm, dep);
  if (!existsSync(link)) {
    symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  }
}

const kuawPkgs = ['runtime', 'native', 'vue', 'ui', 'charts', 'updater', 'cli'];
for (const p of kuawPkgs) {
  const tgz = readdirSync(tgzDir).find(f => new RegExp(`^kuaw-${p}-\\d+\\.\\d+\\.\\d+.*\\.tgz$`).test(f));
  const dest = join(nm, '@kuaw', p);
  mkdirSync(dest, { recursive: true });
  const untar = spawnSync('tar', ['-xzf', join(tgzDir, tgz ?? ''), '--strip-components=1', '-C', dest]);
  if (!tgz || untar.status !== 0) {
    assertGate(`解压 @kuaw/${p} npm 包`, false, { tgz, status: untar.status });
  }
}

const cleanEnv = { ...process.env };
delete cleanEnv.KUAW_ROOT;

const probeMode = spawnSync(
  process.execPath,
  ['-e', "import('./scripts/kuaw.mjs').then(m => console.log(JSON.stringify(m.resolveKuawToolchain())))"],
  { cwd: standaloneRoot, env: cleanEnv, encoding: 'utf8' },
);
const resolved = probeMode.status === 0 ? JSON.parse(probeMode.stdout.trim()) : null;
assertGate(
  '无 ../kuaw 与 KUAW_ROOT 的独立安装目录下，resolveKuawToolchain() 精准命中 node_modules/@kuaw/cli (mode=npm)',
  resolved?.mode === 'npm' && resolved.cliBin.includes('node_modules/@kuaw/cli'),
  resolved ?? probeMode.stderr,
);

// 3. 纯 npm 模式下执行 vue-tsc 严格类型检查
const tcRes = spawnSync(process.execPath, ['scripts/typecheck.mjs'], {
  cwd: standaloneRoot,
  env: cleanEnv,
  encoding: 'utf8',
});
assertGate(
  '纯 npm 独立包模式下 Kex 全量 .vue + .tsx/.ts 通过 vue-tsc 严格类型检查',
  tcRes.status === 0 && tcRes.stdout.includes('模式：npm'),
  `${tcRes.stdout}${tcRes.stderr}`.trim(),
);

// 4. 纯 npm 模式下验证 scripts/release.mjs Ed25519 .delta 签名发版闭环
const keyDir = join(workDir, 'keys');
const kg = spawnSync(process.execPath, [join(nm, '@kuaw/cli/bin/kuaw.mjs'), 'update-keygen', '--out', keyDir], {
  cwd: standaloneRoot,
  env: cleanEnv,
  encoding: 'utf8',
});
const privHex = readFileSync(join(keyDir, 'kuaw-update.key'), 'utf8').trim();
const pubHex = readFileSync(join(keyDir, 'kuaw-update.pub'), 'utf8').trim();
assertGate('deriveEd25519PublicKeyHex 与 kuaw update-keygen 派生公钥逐字符一致', kg.status === 0 && deriveEd25519PublicKeyHex(privHex) === pubHex);

const relTarget = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
const relArchArgs = relTarget === 'windows' ? [] : ['--arch', process.arch === 'arm64' ? 'arm64' : 'x64'];
const relOut = join(workDir, 'rel-out');
const pkgBefore = readFileSync(join(standaloneRoot, 'package.json'), 'utf8');

const relRes = spawnSync(
  process.execPath,
  ['scripts/release.mjs', '--target', relTarget, ...relArchArgs, '--manifest-url', '/releases/latest/latest.json', '--out', relOut],
  {
    cwd: standaloneRoot,
    env: { ...cleanEnv, KUAW_UPDATE_PRIVKEY: privHex },
    encoding: 'utf8',
  },
);
const pkgAfter = readFileSync(join(standaloneRoot, 'package.json'), 'utf8');
const manifestPath = join(relOut, 'latest.json');
const sumsPath = join(relOut, 'SHA256SUMS.txt');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
const platEntries = Object.values(manifest?.platforms ?? {});
const hasDelta = platEntries.length > 0 && platEntries.every(p => p.delta?.url?.endsWith('.delta') && p.delta.size < p.size / 3);
const sumsLines = existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8').trim().split('\n').filter(Boolean) : [];
const sumsValid =
  sumsLines.length >= 3 &&
  sumsLines.every(line => {
    const [expectSha, fileName] = line.split(/\s+/);
    const actualSha = createHash('sha256').update(readFileSync(join(relOut, fileName))).digest('hex');
    return expectSha === actualSha;
  });

assertGate(
  'scripts/release.mjs 在纯 npm 模式下产出安装包 + Ed25519 latest.json + .delta (< 1/3 体积) + SHA256SUMS.txt，且不污染工作区 package.json',
  relRes.status === 0 &&
    pkgBefore === pkgAfter &&
    manifest?.version === JSON.parse(pkgBefore).version &&
    manifest?.version === '0.8.3' &&
    manifest?.appId === 'dev.kuaw.kex' &&
    hasDelta &&
    sumsValid,
  {
    status: relRes.status,
    manifest,
    sumsLines,
    out: `${relRes.stdout}${relRes.stderr}`.slice(-1000),
  },
);

finish();
