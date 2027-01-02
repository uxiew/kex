#!/usr/bin/env node
// 把 kuav/*.vue 和用到的几个 @kuav/ui 组件编成 kuaw 能直接挂的模块，放在 src/kuav/generated/ 并提交，这样出包时不需要 kuav：
//   node scripts/kuav.mjs check   写法合不合规范，以及产物是不是最新的
//   node scripts/kuav.mjs sync    重新生成
// 编译目标在 kuaw 仓库的 packages/kuav-target，各个应用共用那一份，别拷进来。要把 kuaw 和构建过的 kuav 放在旁边，或者用 KUAW_ROOT、KUAV_ROOT 指过去。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT, resolveKuawRepo } from './kuaw.mjs';

const FROM = join(PROJECT_ROOT, 'kuav'), TO = join(PROJECT_ROOT, 'src/kuav/generated'), ui = ['badge', 'kbd']; // 进度条不能加：填充宽度靠动态 style，kuaw 这边还不支持，画出来永远是满的
const load = f => import(pathToFileURL(f).href);
const { KUAV, ready, stale, sync } = await load(join(resolveKuawRepo().kuawRoot, 'packages/kuav-target/src/sync.mjs'));
if (!ready()) { console.error(`找不到构建好的 kuav：${KUAV}。把它放到旁边并跑一次 pnpm build，或者用 KUAV_ROOT 指过去`); process.exit(1); }

const cmd = process.argv[2] ?? 'sync';
if (cmd !== 'check' && cmd !== 'sync') { console.error('用法：node scripts/kuav.mjs [check|sync]'); process.exit(1); }
const { checkPaths } = await load(join(KUAV, 'packages/cli/dist/index.js')), { formatDiagnostic } = await load(join(KUAV, 'packages/ir/dist/index.js'));
const r = checkPaths([FROM], { target: 'kuaw' });
if (!r.ok) {
  for (const d of r.diagnostics) console.error(formatDiagnostic(d, existsSync(d.span.file) ? readFileSync(d.span.file, 'utf8') : undefined));
  process.exit(1);
}
if (cmd === 'sync') console.log(`生成 ${(await sync(FROM, TO, { ui })).size} 个文件 -> src/kuav/generated`);
else {
  const old = await stale(FROM, TO, { ui });
  if (old.length) { console.error(`产物不是最新的，跑一次 pnpm kuav:sync 再提交：${old.join('、')}`); process.exit(1); }
  console.log(`写法合规范（${r.filesChecked} 个文件），产物是最新的`);
}
