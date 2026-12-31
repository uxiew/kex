// Kex 被打开时要在哪些目录里开标签。命令行 `Kex 目录`、把文件夹拖到图标上、点 kex:// 链接，都归到这里。
import { dirname, fs, joinPath, os, type Launch } from '@kuaw/native';

/** 链接谁都能发，网页上一个 <a> 就行。所以只认“打开一个本机上已有的目录”，不带命令、不写文件；
 *  \\服务器\共享 这种网络路径也不认，光是去访问一下，Windows 就会把登录凭据的摘要发给对方 */
function fromLink(raw: string): string {
  const win = os.platform() === 'windows';
  let p = '';
  try {
    const u = new URL(raw);
    if (u.protocol === 'kex:' && u.host === 'open') p = u.searchParams.get('path') ?? '';
    else if (u.protocol === 'file:' && !u.host) p = decodeURIComponent(u.pathname).replace(win ? /^\/(?=[a-z]:)/i : '', ''); // Linux 的文件管理器给的是 file:// 网址
  } catch { return ''; }
  return (win ? /^[a-z]:[\\/]/i : /^\/(?!\/)/).test(p) ? p : '';
}

/** dirs：要打开的目录；bad：打不开的，原样留着好告诉用户。给的是文件就开它所在的目录 */
export function placesOf(l: Launch): { dirs: string[]; bad: string[] } {
  const dirs: string[] = [], bad: string[] = [];
  for (const a of l.args) {
    if (a.startsWith('-') && !l.urls.includes(a)) continue; // 不认识的参数
    const p = l.urls.includes(a) ? fromLink(a) : /^([\\/]|[a-z]:)/i.test(a) ? a : l.cwd && joinPath(l.cwd, a);
    const st = p ? fs.stat(p) : null;
    if (st) dirs.push(st.isDirectory ? p : dirname(p));
    else bad.push(a);
  }
  return { dirs, bad };
}
