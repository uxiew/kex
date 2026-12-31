#!/usr/bin/env node
// Kex CLI 定位桥：按优先级支持三种无缝开发与构建方式：
// 1. 显式指定环境变量 KUAW_ROOT=/path/to/kuaw（框架联调最高优先级）；
// 2. 标准 node_modules/@kuaw/cli（@kuaw/* ^0.8.0 独立安装态）；
// 3. 同级克隆 kuaw 仓库（../kuaw 零安装回退）。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function resolveKuawToolchain() {
  const explicit = process.env.KUAW_ROOT?.trim();
  if (explicit) {
    const root = resolve(explicit);
    const repoCli = join(root, 'packages/cli/bin/kuaw.mjs');
    if (existsSync(repoCli)) return { mode: 'repo', kuawRoot: root, cliBin: repoCli };
    const pkgCli = join(root, 'bin/kuaw.mjs');
    if (existsSync(pkgCli)) return { mode: 'npm', kuawRoot: root, cliBin: pkgCli };
    throw new Error(`KUAW_ROOT 指向的目录未找到 kuaw CLI：${root}`);
  }

  const installedCli = join(PROJECT_ROOT, 'node_modules/@kuaw/cli/bin/kuaw.mjs');
  if (existsSync(installedCli)) {
    return {
      mode: 'npm',
      kuawRoot: join(PROJECT_ROOT, 'node_modules/@kuaw/cli'),
      cliBin: installedCli,
    };
  }

  const siblingRoot = resolve(PROJECT_ROOT, '../kuaw');
  const siblingCli = join(siblingRoot, 'packages/cli/bin/kuaw.mjs');
  if (existsSync(siblingCli)) {
    return { mode: 'repo', kuawRoot: siblingRoot, cliBin: siblingCli };
  }

  throw new Error(
    '未找到 kuaw 工具链：请执行 pnpm install 安装 @kuaw/cli（^0.8.0），或将 uxiew/kuaw 克隆至 ../kuaw（或设置 KUAW_ROOT）。',
  );
}

/** 端到端 ASan 无头宿主测试需要读取 kuaw 源码仓里的测试驱动器，即使已装 node_modules 也定位源码仓 */
export function resolveKuawRepo() {
  const candidates = [
    process.env.KUAW_ROOT?.trim() ? resolve(process.env.KUAW_ROOT.trim()) : null,
    resolve(PROJECT_ROOT, '../kuaw'),
  ].filter(Boolean);

  for (const root of candidates) {
    const cli = join(root, 'packages/cli/bin/kuaw.mjs');
    if (existsSync(cli)) return { mode: 'repo', kuawRoot: root, cliBin: cli };
  }
  throw new Error('端到端 ASan 无头宿主测试需要提供 kuaw 源码目录（../kuaw 或 KUAW_ROOT）');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { cliBin } = resolveKuawToolchain();
  const res = spawnSync(process.execPath, [cliBin, ...process.argv.slice(2)], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
  });
  process.exit(res.status ?? 1);
}
