import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { findPackageJSON } from 'node:module';
import { pathToFileURL } from 'node:url';
import { piLaunchSpec } from './preset.mjs';

const { packageRoot: root, entry, preload } = piLaunchSpec();
// The adapter targets the npm runtime, not Pi's bundled Node/Bun releases.
const codemode = findPackageJSON('@earendil-works/pi-codemode', pathToFileURL(path.join(root, 'package.json')));
if (!codemode || !fs.existsSync(path.join(path.dirname(codemode), 'dist/runtime/prelude-source.js'))) {
  throw new Error('preset image output requires the unbundled npm installation of Pi.');
}
const env = { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + preload].filter(Boolean).join(' ') };
const child = spawn(process.execPath, [entry, ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
// Ctrl+C reaches both processes in an interactive terminal. Let Pi perform its own cleanup.
process.on('SIGINT', () => {});
process.on('SIGTERM', () => child.kill('SIGTERM'));
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1); });
