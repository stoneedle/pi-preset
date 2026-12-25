import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkHarborlog, harborlogDir, prepareHarborlog } from './harborlog.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
let sdkPromise;
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const command = (executable, args, cwd) => execFileSync(executable, args, { cwd, stdio: 'inherit' });
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

export function context(root = repository) {
  const home = path.resolve(root, '../..');
  if (path.basename(root) !== 'preset' || path.basename(path.dirname(root)) !== '.pi')
    throw new Error('请将仓库放在 %USERPROFILE%/.pi/preset。');
  return {
    root, home,
    agent: path.join(home, '.pi', 'agent'),
    upstreams: path.join(home, '.pi', 'upstreams'),
    globalSkills: path.join(home, '.agents', 'skills'),
    manifest: json(path.join(root, 'preset.json')),
    settings: json(path.join(root, 'settings.json')),
  };
}

export function piPackageRoot() {
  const globalRoot = execFileSync(process.execPath, [npmCli, 'root', '-g'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return path.join(globalRoot, '@earendil-works', 'pi-coding-agent');
}

export function piLaunchSpec() {
  const packageRoot = piPackageRoot();
  const manifestFile = path.join(packageRoot, 'package.json');
  const manifest = json(manifestFile);
  const entry = path.join(packageRoot, typeof manifest.bin === 'string' ? manifest.bin : manifest.bin.pi);
  return { packageRoot, entry, preload: new URL('./codemode-image-output.mjs', import.meta.url).href };
}

export async function piSdk() {
  if (!sdkPromise) {
    const root = piPackageRoot();
    sdkPromise = import(pathToFileURL(path.join(root, 'dist', 'index.js')).href);
  }
  return sdkPromise;
}

export function prepareUpstreams(ctx) {
  fs.mkdirSync(ctx.upstreams, { recursive: true });
  for (const [name, source] of Object.entries(ctx.manifest.upstreams)) {
    const directory = path.join(ctx.upstreams, name);
    if (!fs.existsSync(path.join(directory, '.git'))) {
      command('git', ['clone', '--filter=blob:none', '--no-checkout', source.url, directory], ctx.home);
    } else if (git(directory, ['status', '--porcelain']).length) {
      throw new Error('上游目录有本地修改，请先将定制内容纳入 preset：' + directory);
    }
    if (git(directory, ['remote', 'get-url', 'origin']) !== source.url)
      throw new Error('上游来源与清单不符：' + directory);
    try { git(directory, ['cat-file', '-e', source.commit + '^{commit}']); }
    catch { command('git', ['fetch', 'origin', source.commit], directory); }
    command('git', ['sparse-checkout', 'init', '--cone'], directory);
    command('git', ['sparse-checkout', 'set', '--', ...source.skills], directory);
    command('git', ['checkout', '--detach', source.commit], directory);
    for (const resource of source.skills) {
      if (!fs.existsSync(path.join(directory, resource, 'SKILL.md')))
        throw new Error('上游技能不存在：' + name + '/' + resource);

    }
  }

}

export async function prepare(ctx) {
  prepareUpstreams(ctx);
  for (const entry of ctx.settings.packages) {
    const source = typeof entry === 'string' ? entry : entry.source;
    if (!source.startsWith('.')) continue;
    const directory = path.resolve(ctx.agent, source);
    if (fs.existsSync(path.join(directory, 'package-lock.json'))) {
      // npm ci removes loaded dependencies first, which fails on occupied Windows directories.
      command(process.execPath, [npmCli, 'install', '--ignore-scripts', '--omit=dev', '--omit=peer', '--install-links=false', '--no-audit', '--no-fund'], directory);
    }
  }
  const { DefaultPackageManager, SettingsManager } = await piSdk();
  const manager = new DefaultPackageManager({
    cwd: ctx.root, agentDir: ctx.agent, settingsManager: SettingsManager.inMemory(ctx.settings),
  });
  await manager.resolve();
  await prepareHarborlog(ctx);
}

function inventory(directory) {
  const result = new Map();
  const visit = (root, prefix = '') => {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const relative = path.posix.join(prefix, entry.name);
      const absolute = path.join(root, entry.name);
      if (fs.statSync(absolute).isDirectory()) visit(absolute, relative);
      else result.set(relative, fs.readFileSync(absolute));
    }
  };
  visit(directory);
  return result;
}

function equivalent(source, destination, directory) {
  if (!directory) return fs.readFileSync(source).equals(fs.readFileSync(destination));
  const current = inventory(destination);
  if (!current.size) return true;
  const expected = inventory(source);
  return current.size === expected.size && [...current].every(([name, bytes]) => expected.get(name)?.equals(bytes));
}

const canonical = value => fs.realpathSync(value).toLowerCase();
export function linkPlan(ctx) {
  return Object.entries(ctx.manifest.links).map(([relative, target]) => {
    const source = path.join(ctx.root, target);
    const destination = path.join(ctx.agent, relative);
    const directory = fs.statSync(source).isDirectory();
    let existing;
    try { existing = fs.lstatSync(destination); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (existing?.isSymbolicLink()) {
      if (canonical(source) !== canonical(destination)) throw new Error('已有链接指向其他来源：' + destination);
      return { source, destination, directory, ready: true };
    }
    if (existing && (existing.isDirectory() !== directory || !equivalent(source, destination, directory)))
      throw new Error('已有内容与仓库不同，先比较并合并后再初始化：' + destination);
    return { source, destination, directory, existing: Boolean(existing) };
  });
}

function skillSources(ctx) {
  const sources = new Map();
  for (const [upstream, source] of Object.entries(ctx.manifest.upstreams)) {
    for (const resource of source.skills)
      sources.set(path.basename(resource), path.join(ctx.upstreams, upstream, resource));
  }
  const local = path.join(ctx.root, 'skills');
  for (const name of fs.existsSync(local) ? fs.readdirSync(local) : []) {
    if (fs.existsSync(path.join(local, name, 'SKILL.md'))) sources.set(name, path.join(local, name));
  }
  for (const [name, tool] of Object.entries(ctx.manifest.externalTools ?? {})) {
    if (!tool.skill) continue;
    const source = tool.skill.replace(/^~(?=[/\\])/, ctx.home);
    if (name === 'harborlog' && !fs.existsSync(path.join(source, 'SKILL.md')))
      throw new Error('Harborlog Skill 尚未安装，请运行 setup.mjs prepare。');
    if (fs.existsSync(path.join(source, 'SKILL.md')) && !sources.has(name)) sources.set(name, source);
  }
  return sources;
}

const lstat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const isLinkTo = (destination, source) =>
  Boolean(lstat(destination)?.isSymbolicLink() && fs.existsSync(destination) && canonical(destination) === canonical(source));

function skillLinkPlan(ctx, migrateSkills) {
  const links = [];
  for (const [name, source] of skillSources(ctx)) {
    if (!fs.existsSync(path.join(source, 'SKILL.md'))) throw new Error('技能来源未准备：' + source);
    const destination = path.join(ctx.globalSkills, name);
    if (isLinkTo(destination, source)) continue;
    const existing = lstat(destination);
    if (existing && (!migrateSkills || !existing.isDirectory() || existing.isSymbolicLink()))
      throw new Error('全局技能已有其他内容：' + destination + '；确认迁移后用 link --migrate-skills 保留旧副本。');
    links.push({ source, destination, archive: Boolean(existing) });
  }
  const legacy = path.join(ctx.agent, 'skills');
  return { links, legacy: isLinkTo(legacy, path.join(ctx.root, 'skills')) ? legacy : null };
}

function requireFileLinks() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-preset-link-'));
  try {
    const source = path.join(temporary, 'source');
    fs.writeFileSync(source, '');
    fs.symlinkSync(source, path.join(temporary, 'link'), 'file');
  } catch (error) {
    if (error.code === 'EPERM') error.exitCode = 77;
    throw error;
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}

export function linkPreset(ctx, { migrateSkills = false } = {}) {
  const plan = linkPlan(ctx);
  const { links, legacy } = skillLinkPlan(ctx, migrateSkills);
  if (plan.some(entry => !entry.directory && !entry.ready)) requireFileLinks();
  for (const entry of plan) {
    if (entry.ready) continue;
    fs.mkdirSync(path.dirname(entry.destination), { recursive: true });
    if (entry.existing) fs.rmSync(entry.destination, { recursive: entry.directory });
    fs.symlinkSync(entry.source, entry.destination, entry.directory ? 'junction' : 'file');
    console.log(entry.destination + ' -> ' + entry.source);
  }
  fs.mkdirSync(ctx.globalSkills, { recursive: true });
  let archive;
  for (const { source, destination, archive: moveOld } of links) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (moveOld) {
      archive ??= fs.mkdtempSync(path.join(ctx.home, '.pi', 'old-global-skills-'));
      fs.renameSync(destination, path.join(archive, path.basename(destination)));
      console.log('已保留旧技能副本：' + path.join(archive, path.basename(destination)));
    }
    fs.symlinkSync(source, destination, 'junction');
    console.log(destination + ' -> ' + source);
  }
  if (legacy) fs.unlinkSync(legacy);
}

export function configureLauncher(ctx) {
  checkLinks(ctx);
  const bins = [path.join(ctx.home, '.pi', 'bin')];
  if (ctx.manifest.externalTools?.harborlog) bins.push(harborlogDir(ctx));
  command('powershell.exe', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    $bins = @(${bins.map(bin => "'" + bin.replaceAll("'", "''") + "'").join(',')})
    $current = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @($current -split ';' | Where-Object { $_ -and $bins -inotcontains $_.TrimEnd('\\') })
    [Environment]::SetEnvironmentVariable('Path', ($bins + $parts -join ';'), 'User')
  `], ctx.root);
  console.log('启动入口已加入用户 PATH：' + bins.join('、') + '；请重新打开终端程序。');
}

export function checkLinks(ctx) {
  for (const [name, source] of skillSources(ctx)) {
    const destination = path.join(ctx.globalSkills, name);
    if (!isLinkTo(destination, source)) throw new Error('未连接到全局技能入口：' + destination);
  }
  if (isLinkTo(path.join(ctx.agent, 'skills'), path.join(ctx.root, 'skills')))
    throw new Error('旧 Pi 技能入口仍存在；运行 setup.mjs link');
  for (const [relative, target] of Object.entries(ctx.manifest.links)) {
    const destination = path.join(ctx.agent, relative);
    if (!fs.lstatSync(destination).isSymbolicLink() || canonical(destination) !== canonical(path.join(ctx.root, target)))
      throw new Error('未连接到仓库本体：' + destination);
  }
}

export async function finish(ctx) {
  command(process.execPath, [path.join(ctx.root, 'packages/pi-web/scripts/enable-fast-state.mjs'), '--apply'], ctx.root);
  execFileSync(process.execPath, [path.join(ctx.root, 'packages/pi-web/scripts/run-lifecycle.mjs'), 'install'], {
    cwd: ctx.root, stdio: 'inherit',
    env: { ...process.env, PI_WEB_PI_PRESET: path.join(ctx.root, 'scripts/preset.mjs') },
  });
  await check(ctx);
}

// Validate the runtime spelling, not realpath(file): resolving first would hide junction escapes.
export function checkDocumentLinks(files, home) {
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '');
    const links = [...text.matchAll(/\[[^\]\n]*\]\(([^\s)]+)\)/g)].map(match => match[1]);
    const pointers = [...text.matchAll(/`(~\/\.pi\/preset\/[^`\n]+\.md)`/g)].map(match => match[1]);
    for (const link of [...links, ...pointers]) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(link)) continue;
      const target = decodeURIComponent(link.split('#')[0]);
      const resolved = target.startsWith('~/') ? path.resolve(home, target.slice(2)) : path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) throw new Error(`文档断链：${file} -> ${link}（${resolved}）`);
    }
  }
}

export async function check(ctx) {
  checkLinks(ctx);
  checkHarborlog(ctx);
  const { DefaultResourceLoader, SettingsManager } = await piSdk();
  const loader = new DefaultResourceLoader({
    cwd: ctx.root, agentDir: ctx.agent,
    settingsManager: SettingsManager.create(ctx.root, ctx.agent),
    noContextFiles: true,
  });
  await loader.reload();
  const errors = loader.getExtensions().errors;
  const diagnostics = loader.getSkills().diagnostics;
  if (errors.length || diagnostics.length) throw new Error(JSON.stringify({ errors, diagnostics }, null, 2));
  const loaded = new Set(loader.getSkills().skills.map(skill => canonical(skill.filePath)));
  for (const source of skillSources(ctx).values()) {
    const file = path.join(source, 'SKILL.md');
    if (!loaded.has(canonical(file))) throw new Error('声明的技能未加载：' + file);
  }
  const documents = [path.join(ctx.agent, 'APPEND_SYSTEM.md')];
  const addReferences = directory => {
    if (fs.existsSync(directory))
      for (const file of inventory(directory).keys())
        if (file.endsWith('.md')) documents.push(path.join(directory, file));
  };
  addReferences(path.join(ctx.root, 'references'));
  for (const skill of loader.getSkills().skills) {
    if (!canonical(skill.filePath).startsWith(canonical(ctx.root) + path.sep)) continue;
    documents.push(skill.filePath);
    addReferences(path.join(path.dirname(skill.filePath), 'references'));
  }
  checkDocumentLinks(documents, ctx.home);
  if (ctx.manifest.links['../bin']) {
    command(process.execPath, [path.join(ctx.root, 'scripts/pi.mjs'), '--version'], ctx.root);
  }
  console.log('链接、文档路径、Pi 资源与启动入口正常；技能数量：' + loader.getSkills().skills.length);
}
