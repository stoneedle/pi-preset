import { lstatSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, ...args] = process.argv.slice(2);
const read = (file) => readFileSync(file, 'utf8');
function snapshot(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isSymbolicLink()) return { kind: '链接', text: readlinkSync(path) };
  if (!stat.isFile()) throw Error(`请列出具体文件：${path}`);
  const bytes = readFileSync(path);
  const text = bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text).equals(bytes))
    throw Error(`请单独交付非 UTF-8 文本：${path}`);
  return { kind: '文件', text };
}

if (mode === 'start' && args.length) {
  const folder = mkdtempSync(join(tmpdir(), 'meta-review-'));
  const files = [...new Set(args.map((p) => resolve(p)))].map((path) => ({
    path,
    before: snapshot(path),
  }));
  writeFileSync(join(folder, 'before.json'), JSON.stringify({ root: process.cwd(), files }), {
    mode: 0o600,
  });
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
    const status = !before
      ? '新增'
      : !after
        ? '删除'
        : before.kind !== after.kind
          ? `${before.kind} → ${after.kind}`
          : `修改${after.kind === '链接' ? '链接' : ''}`;
    changes.push({
      name,
      status,
      before: before?.text ?? '',
      after: after?.text ?? '',
      note: notes.files?.[name] || '',
    });
  }
  if (!changes.length) throw Error('所选文件没有变化。');

  // Only infer a move for a unique identical pair. Edited moves need an explicit mapping.
  const deleted = changes.filter((c) => c.status === '删除');
  const added = changes.filter((c) => c.status === '新增');
  function pair(from, to) {
    if (!from || !to || from.moved || to.from) throw Error('请核对移动路径及两端基线');
    from.moved = true;
    to.from = from.name;
    to.before = from.before;
    to.status = to.before === to.after ? '移动' : '移动并修改';
    to.note = [from.note, to.note].filter(Boolean).join('\n');
  }
  for (const [src, dest] of Object.entries(notes.moves || {}))
    pair(
      deleted.find((c) => c.name === src),
      added.find((c) => c.name === dest),
    );
  for (const to of added) {
    if (to.from || !to.after || added.filter((c) => c.after === to.after).length !== 1) continue;
    const matches = deleted.filter((c) => !c.moved && c.before === to.after);
    if (matches.length === 1) pair(matches[0], to);
  }
  const local = (path) => read(new URL(path, import.meta.url));
  const template = local('review.html');
  const data = JSON.stringify({ ...notes, changes: changes.filter((c) => !c.moved) }).replaceAll(
    '<',
    '\\u003c',
  );
  const libs = ['diff/dist/diff.min.js', 'marked/lib/marked.umd.js', 'dompurify/dist/purify.min.js'];
  const scripts = libs.map((file) => local('node_modules/' + file)).concat(local('view.js'));
  const licenses = libs
    .map((file) => local('node_modules/' + file.split('/')[0] + '/LICENSE'))
    .join('\n');
  const html = template.replace(
    '<!--APP-->',
    () =>
      '<script type="application/json" id="data">' +
      data +
      '</script>\n' +
      scripts
        .map((js) => '<script>' + js.replace(/<\\?\/script/gi, '<\\/script') + '\n</script>')
        .join('\n') +
      '<template>' +
      licenses.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
      '</template>',
  );
  const output = join(folder, 'review.html');
  writeFileSync(output, html);
  console.log(pathToFileURL(output).href);
} else {
  console.error('node review.mjs start FILE...\nnode review.mjs finish FOLDER < notes.json');
  process.exitCode = 1;
}
