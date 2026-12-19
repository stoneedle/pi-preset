import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { piSdk } from '../scripts/preset.mjs';

test('F4 shows only changes during runs, including dirty files, with per-run and net views', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-diff-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  const write = (name, data) => fs.writeFileSync(path.join(cwd, name), data);
  git('init', '-q');
  write('原 文件.txt', 'base\n');
  write('removed', 'old\n');
  git('add', '.');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign', '-qm', 'base');
  write('原 文件.txt', 'preexisting\n');
  write('unrelated', 'untouched');
  git('add', 'unrelated');
  const index = () => fs.readFileSync(path.join(cwd, '.git/index'));
  const before = index();
  const sdk = await piSdk();
  const loader = new sdk.DefaultResourceLoader({ cwd, agentDir: cwd, settingsManager: sdk.SettingsManager.inMemory(),
    noExtensions: true, noSkills: true, noContextFiles: true, noPromptTemplates: true,
    additionalExtensionPaths: [fileURLToPath(new URL('../extensions/session-diff.ts', import.meta.url))] });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const ext = loader.getExtensions().extensions[0];
  let panel, closed;
  const ctx = { cwd, hasUI: true, ui: { custom(make) {
    closed = false;
    panel = make({ terminal: { rows: 24 }, requestRender() {} }, { fg: (_, s) => s }, {}, () => { closed = true; });
  } } };
  const emit = (type, prompt) => ext.handlers.get(type)[0]({ type, prompt }, ctx);
  const show = () => ext.shortcuts.get('f4').handler(ctx);
  const screen = () => panel.render(80).join('\n');
  await emit('session_start');
  await emit('before_agent_start', 'first');
  write('原 文件.txt', 'new\n');
  write('temp', 'foo');
  await show();
  assert.match(screen(), /2 个文件/);
  panel.handleInput('\x1b');
  assert.ok(closed);
  await emit('agent_settled');
  write('outside', 'idle');
  await emit('before_agent_start', 'second');
  fs.unlinkSync(path.join(cwd, 'temp'));
  fs.unlinkSync(path.join(cwd, 'removed'));
  await emit('agent_settled');
  await show();
  assert.match(screen(), /2 个文件/);
  assert.match(screen(), /D removed/);
  assert.doesNotMatch(screen(), /unrelated|outside|temp/);
  panel.handleInput('\x1b[C');
  assert.match(screen(), /second/);
  assert.match(screen(), /D temp/);
  panel.handleInput('\x1b[C');
  assert.match(screen(), /first/);
  panel.handleInput('\x1b[B');
  assert.match(screen(), /-preexisting +│\n│ \+new/);
  for (const width of [32, 80]) {
    const rows = panel.render(width);
    assert.equal(rows[0], '╭' + '─'.repeat(width - 2) + '╮');
    assert.equal(rows.at(-1), '╰' + '─'.repeat(width - 2) + '╯');
    for (const row of rows.slice(1, -1)) assert.match(row, /^│ .* │$/);
  }
  panel.handleInput('\x1bOS');
  assert.ok(closed);
  assert.deepEqual(index(), before);
});
