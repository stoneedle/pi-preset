import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { findPackageJSON } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { piPackageRoot } from '../scripts/preset.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const preload = new URL('../scripts/codemode-image-output.mjs', import.meta.url).href;
const helper = fileURLToPath(new URL('./support/codemode-image-output.mjs', import.meta.url));
const codemode = findPackageJSON('@earendil-works/pi-codemode', pathToFileURL(path.join(piPackageRoot(), 'package.json')));
const installedPrelude = path.join(path.dirname(codemode), 'dist/runtime/prelude-source.js');
const hash = () => createHash('sha256').update(fs.readFileSync(installedPrelude)).digest('hex');
const env = patched => ({ ...process.env, NODE_OPTIONS: patched ? '--import=' + preload : '' });

test('native SDK output routing preserves execution semantics and fixes structured images', { timeout: 90000 }, async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-output-loader-'));
  const before = hash();
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const run = mode => JSON.parse(execFileSync(process.execPath, [helper, mode, temporary], {
    env: env(mode !== 'baseline'), encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024,
  }));
  const native = run('baseline');
  const patched = run('patched');
  assert.deepEqual(patched.ordinary, native.ordinary, 'Non-image execution must retain native results and call boundaries');
  assert.deepEqual(patched.contract, native.contract);
  assert.equal(patched.systemPrompt, native.systemPrompt);
  assert.equal(hash(), before, 'Installed runtime was modified');
  for (const check of patched.checks) t.diagnostic(check);
});

test('preload follows a Node child without explicit loader arguments', { timeout: 30000 }, t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-output-inherited-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const source = `const {execFileSync}=require('node:child_process');process.stdout.write(execFileSync(process.execPath,${JSON.stringify([helper, 'inherited', temporary])},{encoding:'utf8',env:process.env}));`;
  const result = JSON.parse(execFileSync(process.execPath, ['-e', source], { env: env(true), encoding: 'utf8', timeout: 20000 }));
  assert.ok(result.checks.length);
});

test('an incompatible runtime fails explicitly without changing its source file', t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-output-upgrade-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const file = path.join(temporary, '@earendil-works/pi-codemode/dist/runtime/prelude-source.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(temporary, 'package.json'), '{"type":"module"}');
  const source = 'export const PRELUDE_SOURCE = "a different output implementation";';
  fs.writeFileSync(file, source);
  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(file).href)});`],
    { env: env(true), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), /incompatible Pi runtime/);
  assert.equal(fs.readFileSync(file, 'utf8'), source);
});

test('preset launcher retains the native CLI version entry', { timeout: 15000 }, () => {
  const version = JSON.parse(fs.readFileSync(path.join(piPackageRoot(), 'package.json'), 'utf8')).version;
  const output = execFileSync(process.execPath, [path.join(root, 'scripts/pi.mjs'), '--version'], {
    env: env(false), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(output.trim(), version);
});
