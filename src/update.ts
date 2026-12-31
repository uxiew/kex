// 应用内更新。去哪儿下、用哪把公钥验，写在 package.json 的 kuaw.update 里：{ "url": "…/latest.json", "publicKey": "…" }。
// 发版时由 scripts/release.mjs 根据签名私钥自动派生公钥并注入构建副本，未配置时隐藏更新按钮。
import { useUpdater, type UpdaterState } from '@kuaw/updater';
import pkg from '../package.json';

const conf = (pkg.kuaw as { update?: { url?: string; publicKey?: string } }).update;
export const VERSION = pkg.version;

/** beforeRestart：替换好了、马上要重启，先把会话存盘 */
export function useKexUpdater(beforeRestart: () => void): UpdaterState | null {
  const url = conf?.url?.trim() ?? '';
  const publicKey = conf?.publicKey?.trim() ?? '';
  if (!url || !publicKey) return null;
  return useUpdater({ manifestUrl: url, publicKey, currentVersion: VERSION, appId: pkg.kuaw.appId, beforeRestart });
}
