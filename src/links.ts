// 终端语义链接解析器（支持安全外链、file: URI、相对/绝对文件:行:列、编译器 path(line,col) 与 Git diff a/ b/ 路径解析，严防 Windows UNC 凭据泄漏）：
import { dirname, fs, joinPath, normalizePath, os, shell } from '@kuaw/native';

export type LinkEditorMode = 'auto' | 'preview' | 'split' | 'cursor' | 'code' | 'zed' | 'system';

export type ParsedTerminalLink =
  | { readonly kind: 'external'; readonly url: string }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly isDirectory: boolean;
      readonly line: number;
      readonly col: number;
    };

const KEX_SKILL_MARKDOWN = [
  '---',
  'name: kex-terminal-orchestration',
  'description: Orchestrate split panes, background tasks, interactive CLIs, dev-server ports, and agent status badges inside Kex via the local authenticated kex / rex CLI.',
  '---',
  '# Kex Multi-Agent Terminal Orchestration',
  '',
  '- Inspect current pane, workspace, and listening TCP ports: `kex whoami`, `kex ls` (`-q` for pane IDs only), and `kex ports [--pane <id>] [-q]`.',
  '- Spawn split panes or tabs: `kex run --split <right|below|window|session> --title <label> [-d] -- <cmd>`.',
  '- Drive interactive processes: `kex send --pane <id> --submit "<cmd>"` or `kex send-key --pane <id> <Enter|Ctrl+C|Escape>`.',
  '- Wait and read output cleanly: `kex wait --pane <id> --pattern "<text>" --idle-ms 200 --timeout-ms 10000` then `kex capture --pane <id> --trim --scrollback`.',
  '- Report live agent status to Kex sidebar: `kex agent --name <claude|codex|gemini> --state <working|blocked|attention|done|error|clear> --summary "<status>"`.',
  '- Open native split previews (zero WebView): `kex preview [--split right|below|window] <README.md|file.ts|img.png>` and `kex diff [--head|--worktree] [dir]`.',
  '- Manage layout and lifecycle: `kex focus <id|next|prev>`, `kex zoom`, `kex resize <left|right|up|down> 5`, `kex close --pane <id>`.',
].join('\n');

export function getKexSkillMarkdown(): string {
  return KEX_SKILL_MARKDOWN;
}

function isUncOrRemotePath(p: string): boolean {
  return p.startsWith('\\\\') || p.startsWith('//');
}

function splitLocationSuffix(raw: string): { rawPath: string; line: number; col: number } {
  let s = raw.trim();
  let line = 0;
  let col = 0;

  // GitHub / Markdown 锚点：path/to/file.ts#L42C7 或 #L42
  const hashMatch = /^(.*?)#L(\d+)(?:C(\d+))?$/i.exec(s);
  if (hashMatch && hashMatch[1]) {
    return {
      rawPath: hashMatch[1],
      line: Number(hashMatch[2]) || 0,
      col: Number(hashMatch[3]) || 0,
    };
  }

  // TypeScript / MSBuild 编译器堆栈：path/to/file.ts(42,7) 或 path/to/file.ts(42)
  const parenMatch = /^(.*?)\((\d+)(?:,(\d+))?\)$/.exec(s);
  if (parenMatch && parenMatch[1]) {
    return {
      rawPath: parenMatch[1],
      line: Number(parenMatch[2]) || 0,
      col: Number(parenMatch[3]) || 0,
    };
  }

  // 标准编译器 / grep / ripgrep：path/to/file.ts:42:7 或 C:\dir\file.ts:42:7（保留 Windows 盘符冒号）
  const colonMatch = /^([a-zA-Z]:[^:]+|[^:]+):(\d+)(?::(\d+))?:?$/.exec(s);
  if (colonMatch && colonMatch[1]) {
    s = colonMatch[1];
    line = Number(colonMatch[2]) || 0;
    col = Number(colonMatch[3]) || 0;
  }

  return { rawPath: s, line, col };
}

function resolveCandidateFile(rawPath: string, cwd: string): { path: string; isDirectory: boolean } | null {
  if (!rawPath || isUncOrRemotePath(rawPath)) return null;
  const win = os.platform() === 'windows';
  let expanded = rawPath;
  if (expanded === '~') expanded = os.homedir();
  else if (expanded.startsWith('~/') || (win && expanded.startsWith('~\\'))) {
    expanded = joinPath(os.homedir(), expanded.slice(2));
  }

  const isAbs = win ? /^[a-zA-Z]:[\\/]/.test(expanded) : expanded.startsWith('/');
  const candidates: string[] = [];
  if (isAbs) {
    candidates.push(normalizePath(expanded));
  } else {
    const base = cwd || os.cwd();
    candidates.push(joinPath(base, expanded));
    // Git diff 输出的 a/src/... 或 b/src/...：支持从当前子目录向上回溯至仓库根目录匹配
    if (expanded.startsWith('a/') || expanded.startsWith('b/')) {
      const stripped = expanded.slice(2);
      let cur = base;
      for (let depth = 0; depth < 8 && cur; depth++) {
        candidates.push(joinPath(cur, stripped));
        const parent = dirname(cur);
        if (!parent || parent === cur) break;
        cur = parent;
      }
    }
  }

  for (const cand of candidates) {
    if (!cand || isUncOrRemotePath(cand)) continue;
    const st = fs.stat(cand);
    if (st) return { path: cand, isDirectory: st.isDirectory };
  }
  return null;
}

export function parseTerminalLink(raw: string, cwd: string): ParsedTerminalLink | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;

  if (shell.isSafeExternalUrl(trimmed)) {
    return { kind: 'external', url: trimmed };
  }

  if (/^file:/i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'file:' || (u.host && u.host !== 'localhost')) return null;
      const win = os.platform() === 'windows';
      const decoded = decodeURIComponent(u.pathname).replace(win ? /^\/(?=[a-zA-Z]:)/ : '', '');
      const hashLoc = u.hash ? `#${u.hash.replace(/^#/, '')}` : '';
      const { rawPath, line, col } = splitLocationSuffix(`${decoded}${hashLoc}`);
      const hit = resolveCandidateFile(rawPath, cwd);
      return hit ? { kind: 'file', ...hit, line, col } : null;
    } catch {
      return null;
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return null;

  const { rawPath, line, col } = splitLocationSuffix(trimmed);
  const hit = resolveCandidateFile(rawPath, cwd);
  return hit ? { kind: 'file', ...hit, line, col } : null;
}

export function detectPreferredCliEditor(mode: LinkEditorMode): 'preview' | 'cursor' | 'code' | 'zed' | 'split' | 'system' {
  if (mode !== 'auto') return mode;
  const termProg = (os.env('TERM_PROGRAM') ?? '').toLowerCase();
  if (termProg.includes('cursor')) return 'cursor';
  if (termProg.includes('vscode')) return 'code';
  if (termProg.includes('zed')) return 'zed';
  if (os.platform() === 'macos') {
    if (fs.exists('/Applications/Cursor.app')) return 'cursor';
    if (fs.exists('/Applications/Visual Studio Code.app')) return 'code';
    if (fs.exists('/Applications/Zed.app')) return 'zed';
  }
  return 'system';
}

export function formatEditorLocationArg(path: string, line: number, col: number): string {
  if (line > 0 && col > 0) return `${path}:${line}:${col}`;
  if (line > 0) return `${path}:${line}`;
  return path;
}
