#!/usr/bin/env node
// Kex CLI 定位桥：支持三种无缝开发与构建方式：
// 1. 显式指定环境变量 KUAW_ROOT=/path/to/kuaw；
// 2. 同级克隆 kuaw 仓库（../kuaw）；
// 3. 标准 node_modules/@kuaw/cli 安装态。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function resolveKuawToolchain() {
  const candidates = [
    process.env.KUAW_ROOT ? resolve(process.env.KUAW_ROOT) : null,
    resolve(PROJECT_ROOT, '../kuaw'),
  ].filter(Boolean);

  for (const root of candidates) {
    const cli = join(root, 'packages/cli/bin/kuaw.mjs');
    if (existsSync(cli)) {
      return { mode: 'repo', kuawRoot: root, cliBin: cli };
    }
  }

  const pkgCli = join(PROJECT_ROOT, 'node_modules/@kuaw/cli/bin/kuaw.mjs');
  if (existsSync(pkgCli)) {
    return { mode: 'npm', kuawRoot: join(PROJECT_ROOT, 'node_modules/@kuaw/cli'), cliBin: pkgCli };
  }

  throw new Error(
    '未找到 kuaw 工具链：请将 uxiew/kuaw 克隆至同级目录 ../kuaw（或设置 KUAW_ROOT），或在安装 @kuaw/cli 后重试。',
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { cliBin } = resolveKuawToolchain();
  const res = spawnSync(process.execPath, [cliBin, ...process.argv.slice(2)], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
  });
  process.exit(res.status ?? 1);
}
