// 应用内更新。去哪儿下、用哪把公钥验，写在 package.json 的 kuaw.update 里：{ "url": "…/latest.json", "publicKey": "…" }。
// 没写就不显示更新按钮。现在 Kex 还没有正式的发布地址，所以是空的；tests/update.mjs 会填上临时的走一遍全程。
import { useUpdater, type UpdaterState } from '@kuaw/updater';
import pkg from '../package.json';

const conf = (pkg.kuaw as { update?: { url: string; publicKey: string } }).update;
export const VERSION = pkg.version;

/** beforeRestart：替换好了、马上要重启，先把会话存盘 */
export function useKexUpdater(beforeRestart: () => void): UpdaterState | null {
  return conf ? useUpdater({ manifestUrl: conf.url, publicKey: conf.publicKey, currentVersion: VERSION, appId: pkg.kuaw.appId, beforeRestart }) : null;
}
