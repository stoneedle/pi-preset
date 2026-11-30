import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [binary, base, ...sdkArgs] = process.argv.slice(2);
let packageRoot;
if (process.env.PI_WEB_PI_PRESET) {
  const { piLaunchSpec } = await import(pathToFileURL(process.env.PI_WEB_PI_PRESET));
  ({ packageRoot } = await piLaunchSpec());
} else {
  for (const directory of [base, dirname(realpathSync(binary)), dirname(binary)]) {
    let packageFile;
    try { packageFile = findPackageJSON('@earendil-works/pi-coding-agent', pathToFileURL(join(directory, 'pi-web-resolver.mjs'))); } catch { continue; }
    if (packageFile) { packageRoot = dirname(packageFile); break; }
  }
}
if (!packageRoot) throw new Error('Pi SDK 不可用');
const entry = join(packageRoot, 'dist', 'index.js');
