import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const harborlogDir = ctx => path.join(ctx.home, '.pi', 'tools', 'harborlog');
const skill = 'skills/harborlog';
const receipt = '.preset-sha256';
const files = ['Harborlog.exe', 'hlog.exe', skill + '/hlog.exe', skill + '/SKILL.md', skill + '/references/example.json'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fingerprint = root => files.map(f => sha(fs.readFileSync(path.join(root, f)))).join('\n');

function matches(root, pin) {
  if (!fs.existsSync(path.join(root, receipt)) || !files.every(f => fs.existsSync(path.join(root, f)))) return false;
  return fs.readFileSync(path.join(root, receipt), 'utf8') === pin.sha256 + '\n' + fingerprint(root);
}

function verify(root, pin) {
  if (!matches(root, pin)) throw new Error('Harborlog 尚未安装或版本不符，请运行 setup.mjs prepare。');
  const version = execFileSync(path.join(root, 'hlog.exe'), ['--version'], { encoding: 'utf8' }).trim();
  if (version !== 'hlog version ' + pin.version) throw new Error('Harborlog 版本与 preset.json 不一致。');
}

function powershell(script, vars) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script], {
    env: { ...process.env, ...vars }, stdio: 'inherit',
  });
}

async function archive(pin) {
  if (process.env.HARBORLOG_ARCHIVE) return fs.readFileSync(process.env.HARBORLOG_ARCHIVE);
  const url = 'https://github.com/stoneedle/pi-preset/releases/download/harborlog-v' + pin.version + '/Harborlog-win-x64.zip';
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('Harborlog 下载失败 HTTP ' + response.status + '：' + url);
  return Buffer.from(await response.arrayBuffer());
}

// Install into one stable directory: the global skill junction, PATH and
// Start menu all follow the same version. Nothing here handles inventory data.
export async function installHarborlog(ctx) {
  const pin = ctx.manifest.externalTools.harborlog;
  const root = harborlogDir(ctx);
  if (matches(root, pin)) return;
  const existing = fs.lstatSync(root, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink() || !fs.existsSync(path.join(root, receipt))))
    throw new Error('Harborlog 安装目录已有非托管内容：' + root);

  if (existing) {
    // Replacing the directory must never remove a user database or other local files.
    const managed = new Set([...files, receipt, 'Install-Skill.ps1', 'README.md']);
    for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
      const relative = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !managed.has(relative)))
        throw new Error('请先移出 Harborlog 安装目录中的个人文件：' + relative);
    }
  }

  const data = await archive(pin);
  if (sha(data) !== pin.sha256) throw new Error('Harborlog 发行包 SHA-256 不匹配，未安装。');
  const parent = path.dirname(root);
  fs.mkdirSync(parent, { recursive: true });
  const work = fs.mkdtempSync(path.join(parent, '.harborlog-'));
  const zip = path.join(work, 'harborlog.zip');
  const next = path.join(work, 'next');
  const old = path.join(work, 'old');
  let rollback = false;
  try {
    fs.writeFileSync(zip, data);
    powershell(`
      if (Get-Process -Name Harborlog,hlog -ErrorAction SilentlyContinue | Where-Object { $_.Path -and (Split-Path $_.Path) -eq $env:HLOG_INSTALL }) {
        throw 'Close the installed Harborlog window and run prepare again.'
      }
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      [IO.Compression.ZipFile]::ExtractToDirectory($env:HLOG_ZIP, $env:HLOG_STAGE)
      if ((Get-Item -LiteralPath (Join-Path $env:HLOG_STAGE 'Harborlog.exe')).VersionInfo.ProductVersion -ne $env:HLOG_VERSION) {
        throw 'Unexpected Harborlog desktop version'
      }
    `, { HLOG_INSTALL: root, HLOG_ZIP: zip, HLOG_STAGE: next, HLOG_VERSION: pin.version });
    fs.linkSync(path.join(next, 'hlog.exe'), path.join(next, skill, 'hlog.exe'));
    fs.writeFileSync(path.join(next, receipt), pin.sha256 + '\n' + fingerprint(next));
    verify(next, pin);
    if (existing) {
      fs.renameSync(root, old);
      rollback = true;
    }
    fs.renameSync(next, root);
    rollback = false;
    console.log('Harborlog ' + pin.version + ' → ' + root);
  } finally {
    if (rollback) fs.renameSync(old, root);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function shortcut(ctx, create) {
  powershell(`
    $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Harborlog.lnk'
    $item = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
    $exe = Join-Path $env:HLOG_INSTALL 'Harborlog.exe'
    if (Test-Path -LiteralPath $link) {
      if ($item.TargetPath -ne $exe -or $item.Arguments) { throw "Start menu shortcut points elsewhere: $link" }
    } elseif ($env:HLOG_CREATE -eq 'yes') {
      $item.TargetPath = $exe
      $item.WorkingDirectory = $env:HLOG_INSTALL
      $item.Save()
    } else { throw 'Missing Harborlog shortcut; run setup.mjs prepare' }
  `, { HLOG_INSTALL: harborlogDir(ctx), HLOG_CREATE: create ? 'yes' : 'no' });
}

export async function prepareHarborlog(ctx) {
  if (!ctx.manifest.externalTools?.harborlog) return;
  await installHarborlog(ctx);
  shortcut(ctx, true);
}

export function checkHarborlog(ctx) {
  const pin = ctx.manifest.externalTools?.harborlog;
  if (!pin) return;
  verify(harborlogDir(ctx), pin);
  shortcut(ctx, false);
  console.log('Harborlog ' + pin.version + ' · 桌面端、CLI、Skill 与开始菜单就绪');
}
