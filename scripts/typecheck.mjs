#!/usr/bin/env node
// 使用 vue-tsc 对 Kex 全量 .vue 与 .tsx/.ts 源码执行严格模板与类型检查（兼容 npm 独立安装态与 kuaw 源码联调态）。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT, resolveKuawToolchain } from './kuaw.mjs';

const tc = resolveKuawToolchain();

let modulesPath = join(PROJECT_ROOT, 'node_modules');
if (!existsSync(join(modulesPath, 'vue-tsc/bin/vue-tsc.js')) && tc.mode === 'repo') {
  const wsMod = await import(pathToFileURL(join(tc.kuawRoot, 'packages/cli/src/workspace.ts')).href);
  wsMod.ensureDeps();
  modulesPath = wsMod.modulesDir();
}

const vueTscBin = join(modulesPath, 'vue-tsc/bin/vue-tsc.js');
if (!existsSync(vueTscBin)) {
  throw new Error(`未找到 vue-tsc：${vueTscBin}`);
}

// @kuaw/ui 是单独的仓库，和 kuaw 并排放
const uiRoot = process.env.KUAW_UI_DIR || join(tc.kuawRoot, '../kuaw-ui');
const baseCfg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'tsconfig.json'), 'utf8'));
const paths = tc.mode === 'repo'
  ? {
      '@kuaw/native': [join(tc.kuawRoot, 'packages/native/src/index.ts')],
      '@kuaw/native/*': [join(tc.kuawRoot, 'packages/native/src/*.ts')],
      '@kuaw/vue': [join(tc.kuawRoot, 'packages/vue/src/index.ts')],
      '@kuaw/vue/vue': [join(tc.kuawRoot, 'packages/vue/src/vue.ts')],
      '@kuaw/vue/env': [join(tc.kuawRoot, 'packages/vue/src/env.d.ts')],
      '@kuaw/vue/jsx-runtime': [join(tc.kuawRoot, 'packages/vue/src/jsx-runtime.ts')],
      '@kuaw/vue/jsx-dev-runtime': [join(tc.kuawRoot, 'packages/vue/src/jsx-runtime.ts')],
      '@kuaw/vue/hmr': [join(tc.kuawRoot, 'packages/vue/src/hmr.ts')],
      '@kuaw/ui': [join(uiRoot, 'src/index.ts')],
      '@kuaw/ui/*': [join(uiRoot, 'src/*.ts')],
      '@kuaw/updater': [join(tc.kuawRoot, 'packages/updater/src/index.ts')],
      '@kuaw/runtime': [join(tc.kuawRoot, 'packages/runtime/src/index.ts')],
      '*': [join(modulesPath, '*'), join(modulesPath, '@types/*')],
    }
  : {
      '*': [join(modulesPath, '*'), join(modulesPath, '@types/*')],
    };

const include = [join(PROJECT_ROOT, 'src')];

const tmpDir = join(tmpdir(), `kex-typecheck-${process.pid}`);
mkdirSync(tmpDir, { recursive: true });
writeFileSync(
  join(tmpDir, 'tsconfig.json'),
  JSON.stringify({
    ...baseCfg,
    compilerOptions: {
      ...baseCfg.compilerOptions,
      typeRoots: [join(modulesPath, '@types')],
      paths,
    },
    include,
    vueCompilerOptions: {
      ...baseCfg.vueCompilerOptions,
      typesRoot: join(modulesPath, '@vue/language-core/types'),
    },
  }),
);

const r = spawnSync(process.execPath, [vueTscBin, '-p', tmpDir, '--noEmit', '--pretty', 'false'], {
  cwd: PROJECT_ROOT,
  encoding: 'utf8',
});
rmSync(tmpDir, { recursive: true, force: true });

if (r.status !== 0) {
  console.error(`${r.stdout}${r.stderr}`.trim());
  process.exit(r.status ?? 1);
}
console.log(`✓ Kex vue-tsc 严格类型检查通过（0 错误，模式：${tc.mode}）`);
