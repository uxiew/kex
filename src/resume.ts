// 重启后哪些程序要接着跑、用什么命令。只放行认得的程序：随便什么都重跑的话，rm、git push 会被执行第二遍。
import { basename, fs, joinPath, os, type PtyForeground } from '@kuaw/native';

export interface ResumePlan {
  /** 要敲的命令，一个元素是一个参数 */
  readonly argv: readonly string[];
  /** 在哪个目录敲 */
  readonly cwd: string;
}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;
const SHELL_NAMES = new Set([
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ash', 'ksh', 'mksh', 'oksh', 'yash',
  'tcsh', 'csh', 'nu', 'elvish', 'xonsh', 'pwsh', 'powershell', 'cmd',
]);

/** 判断可执行程序名是否为空闲登录/交互 Shell（供关闭确认门禁识别前台忙进程） */
export function isShellProgram(raw: string): boolean {
  const stem = basename(raw).replace(/^-/, '').replace(/\.exe$/i, '').toLowerCase();
  return SHELL_NAMES.has(stem);
}

/** 参数后面带几个值：0 不带；1 带一个；'?' 可带可不带；'*' 一直到下一个 - 开头的为止 */
type Arity = 0 | 1 | '?' | '*';
const flags = (arity: Arity, names: string): [string, Arity][] => names.split(' ').map(n => [n, arity]);

/** 恢复 Claude Code 时照样带上的参数。两张表都没有的（-p、--bg、--cloud 之类）说明这不是普通对话，不恢复 */
const CLAUDE_KEEP = new Map<string, Arity>([
  ...flags(0, '--allow-dangerously-skip-permissions --ax-screen-reader --bare --brief --chrome --dangerously-skip-permissions --disable-slash-commands --exclude-dynamic-system-prompt-sections --ide --no-chrome --restricted --safe-mode --strict-mcp-config --verbose'),
  ...flags(1, '--agent --agents --append-system-prompt --append-system-prompt-file --autocompact --debug-file --effort --fallback-model --model --name -n --permission-mode --plugin-dir --plugin-url --remote-control-session-name-prefix --setting-sources --settings --system-prompt --system-prompt-file --system-prompt-snapshot'),
  ...flags('?', '--debug -d --prompt-suggestions --remote-control'),
  ...flags('*', '--add-dir --allowedTools --allowed-tools --betas --disallowedTools --disallowed-tools --mcp-config --tools'),
]);
/** 认得但不带的：它们是用来挑对话、开新对话的，已经由 --resume 代替 */
const CLAUDE_DROP = new Map<string, Arity>([
  ...flags(0, '--continue -c --fork-session'), ...flags(1, '--session-id'), ...flags('?', '--resume -r --from-pr --worktree -w'), ...flags('*', '--file'),
]);

/** 会自己用 OSC 7577 上报的程序，只收这几种样子的命令。Claude Code 还不会上报，走下面读会话文件的路 */
const REPORTED: Record<string, readonly (string | RegExp)[]> = {
  claude: ['--resume', UUID],
  codex: ['resume', UUID],
  gemini: ['--resume', /^(latest|\d+|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12})$/i],
  opencode: ['--session', /^\w{1,128}$/],
  pi: ['--session', UUID],
};

/** 程序的名字。npm 装的命令行工具实际跑的是 `node /路径/工具名 …`，要看第二个 */
function programOf(argv: readonly string[]): { name: string; args: readonly string[] } {
  const first = basename(argv[0] ?? '').replace(/\.exe$/i, '');
  return /^(node|bun)$/.test(first) && argv[1]
    ? { name: basename(argv[1]).replace(/\.[cm]?js$/, '').replace(/\.exe$/i, ''), args: argv.slice(2) }
    : { name: first, args: argv.slice(1) };
}

/** 从启动参数里挑出恢复时要带的；碰到不认识的参数返回 null。开头的提示词不带：重发一遍等于让它把活再干一次 */
function claudeFlags(args: readonly string[]): string[] | null {
  const out: string[] = [];
  for (let i = 0, plain = false; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') break;
    if (!a.startsWith('-')) {
      if (!plain && /^(agents|attach)$/.test(a)) return null; // 这两个是管后台对话的界面，自己没有对话
      plain = true;
      continue;
    }
    const eq = a.startsWith('--') ? a.indexOf('=') : -1, name = eq > 0 ? a.slice(0, eq) : a;
    const keep = CLAUDE_KEEP.get(name), arity = keep ?? CLAUDE_DROP.get(name);
    if (arity === undefined) return null;
    const from = i;
    if (eq < 0 && arity !== 0) {
      if (arity === 1) i++;
      else while (i + 1 < args.length && !args[i + 1]!.startsWith('-') && (arity === '*' || i === from)) i++;
    }
    if (keep !== undefined) out.push(...args.slice(from, i + 1));
  }
  return out;
}

const archived = new Set<string>();
/**
 * 这个进程正在进行的是哪个对话。Claude Code 每个进程有一份 ~/.claude/sessions/<进程号>.json，/clear、/resume 之后会跟着变。
 * 这个文件没写进它的官方文档，哪天格式变了，结果只是不恢复对话、退回普通 shell。
 * 返回 undefined 表示查不到，空串表示还没说过话：这种对话没有存档，--resume 会报错，直接重开一个就行。
 */
function claudeSession(pid: number): string | undefined {
  const dir = os.env('CLAUDE_CONFIG_DIR') || joinPath(os.homedir(), '.claude');
  try {
    const s = JSON.parse(fs.readText(joinPath(dir, 'sessions', `${pid}.json`)) ?? '') as Record<string, unknown>;
    if (s.pid !== pid || s.kind !== 'interactive' || typeof s.sessionId !== 'string' || !UUID.test(s.sessionId)) return undefined;
    const id = s.sessionId;
    // 不能看文件里的 promptedAt：恢复回来、还没说话的对话也没有它，连着重启两次就会把对话弄丢
    if (!archived.has(id) && fs.listDir(joinPath(dir, 'projects'))?.some(d => fs.exists(joinPath(d.path, `${id}.jsonl`)))) archived.add(id);
    return archived.has(id) ? id : '';
  } catch {
    return undefined;
  }
}

/** 前台这个程序重启后该怎么接着跑；null 表示不接着跑。extra 是用户在设置里加的程序，逗号隔开 */
export function planResume(fg: PtyForeground | null | undefined, extra: string): ResumePlan | null {
  if (!fg || fg.wrapped) return null;
  // npm 会把自己的命令行改写成一整个字符串 "npm run dev"，后面跟一串空参数
  const argv = /^[^/\s]+ /.test(fg.argv[0] ?? '') && fg.argv.slice(1).every(a => !a) ? fg.argv[0]!.split(' ') : fg.argv;
  const { name, args } = programOf(argv), cwd = fg.report?.cwd ?? fg.cwd;
  const said = fg.report && programOf(fg.report.argv).name === name ? fg.report.argv : undefined;
  const plan = (cmd: readonly string[]): ResumePlan | null => (cmd.some(a => CONTROL.test(a)) ? null : { argv: cmd, cwd });

  const shape = REPORTED[name];
  const reported = !!said && !!shape && said.length === shape.length + 1 &&
    shape.every((want, i) => (typeof want === 'string' ? want === said[i + 1] : want.test(said[i + 1]!)));
  if (name === 'claude') {
    const id = reported ? said[2] : claudeSession(fg.pid), keep = claudeFlags(args);
    // 只写 claude 不写路径：用户可能给它定义了别名或函数，要照样经过
    return id === undefined || !keep ? null : plan(['claude', ...(id ? ['--resume', id] : []), ...keep]);
  }
  if (reported) return plan(said);

  const listed = extra.split(/[,，\n]/).map(s => s.trim().split(/\s+/)).some(([p, ...rest]) => p && p.replace(/\.exe$/i, '') === name && rest.every((w, i) => w === args[i]));
  return listed ? plan(said ?? argv) : null;
}

/** 拼成一行能敲进 shell 的命令；拼不安全就返回 null。开头留个空格：多数 shell 的设置里，这样的命令不进历史 */
export function toShellLine(argv: readonly string[], shell: string): string | null {
  if (!argv.length || argv.some(a => typeof a !== 'string' || CONTROL.test(a))) return null;
  const sh = basename(shell).replace(/\.exe$/i, '').toLowerCase();
  const fish = sh === 'fish', posix = !sh || /^(ba|z|da|a|k|mk|ok|ya)?sh$/.test(sh);
  let line = '';
  for (const a of argv) {
    if (/^[\w./:@%+,-][\w./:@%+,=-]*$/.test(a)) line += ` ${a}`;
    else if (posix) line += ` '${a.replaceAll("'", "'\\''")}'`;
    else if (fish) line += ` '${a.replace(/[\\']/g, '\\$&')}'`; // fish 的单引号里反斜杠也要转义
    else return null; // 别的 shell 引号规则各不相同，猜错了参数就会被当成命令执行
  }
  return line;
}
