import { spawnSync } from 'node:child_process';
import { unlinkSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, ...args] = process.argv.slice(2);
const read = file => readFileSync(file, 'utf8');
function snapshot(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isSymbolicLink()) return { kind: '链接', text: readlinkSync(path) };
  if (!stat.isFile()) throw Error(`请列出具体文件：${path}`);
  const bytes = readFileSync(path);
  const text = bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text).equals(bytes)) throw Error(`请单独交付非 UTF-8 文本：${path}`);
  return { kind: '文件', text };
}

if (mode === 'start' && args.length) {
  const folder = mkdtempSync(join(tmpdir(), 'meta-review-'));
  const files = [...new Set(args.map(p => resolve(p)))].map(path => ({ path, before: snapshot(path) }));
  writeFileSync(join(folder, 'before.json'), JSON.stringify({ root: process.cwd(), files }), { mode: 0o600 });
  console.log(folder.replaceAll('\\', '/'));
} else if (mode === 'finish' && args.length === 1) {
  const folder = args[0];
  const { root, files } = JSON.parse(read(join(folder, 'before.json')));
  const notes = process.stdin.isTTY ? {} : JSON.parse(read(0).trim() || '{}');
  const changes = [];
  for (const { path, before } of files) {
    const after = snapshot(path);
    if (before?.kind === after?.kind && before?.text === after?.text) continue;
    const name = relative(root, path).replaceAll('\\', '/');
    const status = !before ? '新增' : !after ? '删除' : before.kind !== after.kind ? `${before.kind} → ${after.kind}` : `修改${after.kind === '链接' ? '链接' : ''}`;
    const left = join(folder, 'left'), right = join(folder, 'right');
    writeFileSync(left, before?.text ?? '');
    writeFileSync(right, after?.text ?? '');
    const diff = spawnSync('git', ['-c','core.autocrlf=false','diff','--no-index','--no-color','--no-ext-diff','--no-textconv','--unified=3','--',left,right], { cwd: folder, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    unlinkSync(left);
    unlinkSync(right);
    if (diff.error || ![0,1].includes(diff.status)) throw diff.error || Error(diff.stderr);
    const lines = diff.stdout.split('\n');
    const start = lines.findIndex(l => l.startsWith('@@ '));
    const patch = start < 0 ? [] : lines.slice(start, -1);
    changes.push({ name, status, patch, note: notes.files?.[name] || '' });
  }
  if (!changes.length) throw Error('所选文件没有变化。');
  const template = read(new URL('./review.html', import.meta.url));
  const data = JSON.stringify({ ...notes, changes }).replaceAll('<','\\u003c');
  const output = join(folder, 'review.html');
  writeFileSync(output, template.replace('/*DATA*/', () => data));
  console.log(pathToFileURL(output).href);
} else {
  console.error('node review.mjs start FILE...\nnode review.mjs finish FOLDER < notes.json');
  process.exitCode = 1;
}
