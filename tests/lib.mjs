// 测试公用：准备 kuaw 工具链、临时目录和无头宿主，报结果。
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT, resolveKuawToolchain } from '../scripts/kuaw.mjs';

export { PROJECT_ROOT };
export const tc = resolveKuawToolchain();
if (tc.mode !== 'repo') {
  throw new Error('端到端 ASan 无头宿主测试需要提供 kuaw 源码目录（../kuaw 或 KUAW_ROOT）');
}

const buildDir = resolve(
  process.env.KUAW_BUILD_DIR || (process.platform === 'win32' ? join(tmpdir(), 'kuaw-build') : '/tmp/kuaw-build'),
);
export const workDir = join(buildDir, 'test', `kex-e2e-${process.pid}`);
rmSync(workDir, { recursive: true, force: true });
mkdirSync(workDir, { recursive: true });

export const { audit, buildNative } = await import(pathToFileURL(join(tc.kuawRoot, 'native/scripts/build-native.mjs')).href);
export const { aliasPlugin, baseOptions, bundleApp, esbuild, readApp } = await import(
  pathToFileURL(join(tc.kuawRoot, 'packages/cli/src/compiler.ts')).href
);
export const { launch } = await import(pathToFileURL(join(tc.kuawRoot, 'tests/lib.mjs')).href);

/** 编一个带 ASan + UBSan 的无头宿主，返回路径 */
export const hlAsan = join(buildDir, 'bin', `kex-hl-asan-${process.pid}`);
export const buildHost = () => buildNative({
  target: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
  kind: 'headless',
  sanitize: true,
  exts: ['pty', 'keychain'],
  out: hlAsan,
});

/** 在 Kex 外面调它的命令行 */
export const runCli = (env, bin, args) => spawnSync(bin, args, { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 10000 });

let passed = 0;
let failed = 0;
export function assertGate(title, ok, detail) {
  if (ok) {
    passed++;
    console.log(`✓ ${title}`);
  } else {
    failed++;
    console.error(`✗ ${title}：${JSON.stringify(detail)}`);
  }
}

export function finish() {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); // 刚关掉的 shell 可能还在往里写，一次删不干净
  if (existsSync(hlAsan)) rmSync(hlAsan, { force: true });
  console.log(`\n合计 ${passed + failed} 项，通过 ${passed}，失败 ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
