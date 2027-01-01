#!/usr/bin/env node
// Kex 多平台正式发版与 Ed25519 .delta 增量更新清单打包脚本：
// - 不污染工作区 package.json：在临时副本中注入由私钥派生的 Ed25519 公钥与 latest.json 清单地址后再编包；
// - 产出桌面安装包、签名清单 latest.json、增量补丁 *.delta 与 SHA256SUMS.txt，统一归集到 --out 目录。
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_ROOT, resolveKuawToolchain } from './kuaw.mjs';

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = 'true';
      }
    }
  }
  return out;
}

function decodeSeed32(raw) {
  const s = raw.trim();
  if (!s) return null;
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (!/^[A-Za-z0-9+/]+=*$/.test(padded)) return null;
  const b = Buffer.from(padded, 'base64');
  return b.length === 32 ? b : null;
}

export function deriveEd25519PublicKeyHex(rawOrFile) {
  const trimmed = String(rawOrFile ?? '').trim();
  if (!trimmed) return '';
  const content = existsSync(trimmed) && statSync(trimmed).isFile() ? readFileSync(trimmed, 'utf8').trim() : trimmed;
  let privateKey;
  if (content.includes('BEGIN PRIVATE KEY')) {
    privateKey = createPrivateKey({ key: content, format: 'pem', type: 'pkcs8' });
  } else {
    const firstLine = content.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#')) ?? '';
    const seed = decodeSeed32(firstLine);
    if (!seed) throw new Error('Ed25519 私钥格式不合法（需为 64 位 Hex 种子、44 字符 Base64 种子或 PKCS#8 PEM 文件）');
    privateKey = createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
      format: 'der',
      type: 'pkcs8',
    });
  }
  const pubDer = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return pubDer.subarray(pubDer.length - 32).toString('hex');
}

function runKuaw(cliBin, args, cwd = PROJECT_ROOT) {
  const res = spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`kuaw ${args[0]} 退出码 ${res.status ?? 1}`);
  }
}

export function buildRelease(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const tc = resolveKuawToolchain();
  const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version ?? '').trim();
  const appId = String(pkg.kuaw?.appId ?? 'dev.kuaw.kex').trim();
  const outDir = resolve(args.out ?? join(PROJECT_ROOT, 'dist', `release-v${version}`));

  const rawKey = (args.key ?? process.env.KUAW_UPDATE_PRIVKEY ?? '').trim();
  const repoSlug = (args.repo ?? process.env.GITHUB_REPOSITORY ?? '').trim();
  const serverUrl = (args['server-url'] ?? process.env.GITHUB_SERVER_URL ?? '').trim().replace(/\/+$/, '');
  const defaultReleasesRoot = serverUrl && repoSlug ? `${serverUrl}/${repoSlug}/releases` : '';
  const baseUrl = (
    args['base-url'] ??
    process.env.KEX_RELEASE_BASE_URL ??
    (defaultReleasesRoot ? `${defaultReleasesRoot}/download/v${version}` : '')
  ).trim().replace(/\/+$/, '');
  const manifestUrl = (
    args['manifest-url'] ??
    process.env.KEX_UPDATE_URL ??
    pkg.kuaw?.update?.url ??
    (defaultReleasesRoot ? `${defaultReleasesRoot}/latest/download/latest.json` : (baseUrl ? `${baseUrl}/latest.json` : ''))
  ).trim();

  const targetSpec = (args.target ?? 'all').trim();
  const archOpt = args.arch?.trim();
  const targetMatrix = targetSpec === 'all'
    ? [
        ['macos', '--arch', 'universal'],
        ['windows'],
        ['linux', '--arch', 'x64'],
        ['linux', '--arch', 'arm64'],
      ]
    : [[targetSpec, ...(archOpt ? ['--arch', archOpt] : [])]];

  const workTmp = mkdtempSync(join(tmpdir(), `kex-release-${process.pid}-`));
  const bundlesDir = join(workTmp, 'bundles');
  const stageAppDir = join(workTmp, 'kex');

  try {
    mkdirSync(stageAppDir, { recursive: true });
    cpSync(join(PROJECT_ROOT, 'src'), join(stageAppDir, 'src'), { recursive: true });
    if (existsSync(join(PROJECT_ROOT, 'assets'))) {
      cpSync(join(PROJECT_ROOT, 'assets'), join(stageAppDir, 'assets'), { recursive: true });
    }
    cpSync(join(PROJECT_ROOT, 'tsconfig.json'), join(stageAppDir, 'tsconfig.json'));
    const nm = join(PROJECT_ROOT, 'node_modules');
    if (existsSync(nm)) {
      symlinkSync(nm, join(stageAppDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    }

    const stagedPkg = structuredClone(pkg);
    let publicKeyHex = String(stagedPkg.kuaw?.update?.publicKey ?? '').trim();
    if (rawKey) {
      const derived = deriveEd25519PublicKeyHex(rawKey);
      if (publicKeyHex && publicKeyHex.toLowerCase() !== derived.toLowerCase()) {
        throw new Error(`package.json 中的 kuaw.update.publicKey (${publicKeyHex}) 与签名私钥派生的公钥 (${derived}) 不一致`);
      }
      publicKeyHex = derived;
      if (!manifestUrl) {
        throw new Error('启用签名更新时需提供 --manifest-url / --base-url（或在 GitHub Actions 环境中运行）');
      }
      stagedPkg.kuaw = {
        ...stagedPkg.kuaw,
        update: { url: manifestUrl, publicKey: publicKeyHex },
      };
    }
    writeFileSync(join(stageAppDir, 'package.json'), `${JSON.stringify(stagedPkg, null, 2)}\n`);

    for (const tArgs of targetMatrix) {
      runKuaw(tc.cliBin, ['release', stageAppDir, '--target', ...tArgs, '--out', bundlesDir]);
    }

    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });

    for (const name of readdirSync(bundlesDir)) {
      if (name === 'SHA256SUMS.txt') continue;
      const fp = join(bundlesDir, name);
      if (statSync(fp).isFile()) {
        cpSync(fp, join(outDir, name));
      }
    }

    if (rawKey) {
      const keyFile = existsSync(rawKey) && statSync(rawKey).isFile() ? resolve(rawKey) : join(workTmp, 'update.key');
      if (keyFile.startsWith(workTmp)) {
        writeFileSync(keyFile, `${rawKey}\n`, { mode: 0o600 });
      }
      const signInputs = [];
      for (const name of readdirSync(bundlesDir)) {
        const fp = join(bundlesDir, name);
        if (name.endsWith('.app') && statSync(fp).isDirectory()) {
          signInputs.push(fp);
        } else if (name.endsWith('.exe') && statSync(fp).isFile()) {
          signInputs.push(fp);
        } else if (/linux-(x64|arm64)\.tar\.gz$/.test(name) && statSync(fp).isFile()) {
          const plat = name.includes('arm64') ? 'linux-arm64' : 'linux-x64';
          const exDir = join(workTmp, `untar-${plat}`);
          mkdirSync(exDir, { recursive: true });
          if (spawnSync('tar', ['-xzf', fp, '-C', exDir]).status === 0) {
            const findExe = dir => {
              for (const ent of readdirSync(dir, { withFileTypes: true })) {
                const p = join(dir, ent.name);
                if (ent.isDirectory()) {
                  const hit = findExe(p);
                  if (hit) return hit;
                } else if (ent.name === 'kex') return p;
              }
              return '';
            };
            const linuxExe = findExe(exDir);
            if (linuxExe) {
              const dest = join(outDir, `kex-${version}-${plat}`);
              cpSync(linuxExe, dest);
              signInputs.push(`${plat}=${dest}`);
            }
          }
        }
      }
      if (!signInputs.length) {
        throw new Error('未找到可用于 update-sign 签名的应用产物');
      }
      const signArgs = [
        'update-sign',
        '--update-version', version,
        '--app-id', appId,
        '--key', keyFile,
        ...(baseUrl ? ['--base-url', baseUrl] : []),
        ...(args.notes ? ['--notes', args.notes] : []),
        '--out', join(outDir, 'latest.json'),
        ...signInputs,
      ];
      runKuaw(tc.cliBin, signArgs);
    }

    const files = readdirSync(outDir).filter(f => f !== 'SHA256SUMS.txt' && statSync(join(outDir, f)).isFile()).sort();
    const sums = files.map(f => {
      const digest = createHash('sha256').update(readFileSync(join(outDir, f))).digest('hex');
      return `${digest}  ${basename(f)}`;
    });
    writeFileSync(join(outDir, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`);
    console.log(`✓ Kex v${version} 发布产物已就绪（${files.length} 个文件${rawKey ? '，含 Ed25519 latest.json 与 .delta 增量补丁' : ''}）：${outDir}`);
    return { outDir, files, publicKeyHex };
  } finally {
    rmSync(workTmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildRelease();
}
