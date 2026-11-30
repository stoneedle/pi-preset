#!/usr/bin/env node
import { readFileSync, writeFileSync, renameSync, unlinkSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const originalHash = '8f692d8e35280c9363a69e317b36c4c5bad47b79625ef5accf9e5a0c227bf2a4';
const patchedHash = 'f42b9b7fcfbef86e5bb9ac214b4b35143003ff2d2ef8c219009351478f2ab1c2';

// Add the reviewed v2 session interface without copying the upstream model rules.
export function patchFastInterface(source) {
  if (hash(source) === patchedHash) return source;
  if (hash(source) !== originalHash)
    throw new Error('Fast source differs from the reviewed version; no files were changed');
  let patched = source;
  const replace = (before, after) => {
    if (patched.split(before).length !== 2) throw new Error('Reviewed Fast interface patch did not match exactly');
    patched = patched.replace(before, after);
  };
  replace('function supportsSpeedMode(ctx: ExtensionContext, mode: SpeedMode): boolean {\n\tif (mode === SPEED_MODE.OFF) return false;\n\tconst modelName = currentModelName(ctx);',
    'function supportsSpeedMode(modelName: string | undefined, mode: SpeedMode): boolean {\n\tif (mode === SPEED_MODE.OFF) return false;');
  replace('\tlet settingsWriteQueue: Promise<void> = Promise.resolve();', `\tlet settingsWriteQueue: Promise<void> = Promise.resolve();
\tlet stateReady = false;
\tlet activeContext: ExtensionContext | undefined;

\tfunction publishState(request: Record<string, unknown>, error?: string): void {
\t\tconst model = typeof request.model === "string" ? request.model : undefined;
\t\tconst availableModes: SpeedMode[] = [SPEED_MODE.OFF];
\t\tif (supportsSpeedMode(model, SPEED_MODE.FAST)) availableModes.push(SPEED_MODE.FAST);
\t\tif (supportsSpeedMode(model, SPEED_MODE.ULTRAFAST)) availableModes.push(SPEED_MODE.ULTRAFAST);
\t\tconst applied = stateReady && supportsSpeedMode(model, speedMode);
\t\tpi.events.emit("pi-codex-fast:state", {
\t\t\tversion: 2, requestId: request.requestId, model: request.model,
\t\t\tmode: stateReady ? speedMode : null, availableModes: stateReady ? availableModes : null,
\t\t\tserviceTier: applied ? (speedMode === SPEED_MODE.FAST ? "priority" : SPEED_MODE.ULTRAFAST) : null,
\t\t\t...(error ? { error } : {}),
\t\t});
\t}
\tfunction validRequest(data: unknown): Record<string, unknown> | null {
\t\tconst request = asObject(data);
\t\treturn request?.version === 2 && typeof request.requestId === "string" &&
\t\t\t(request.model === null || typeof request.model === "string") ? request : null;
\t}
\tpi.events.on("pi-codex-fast:query", (data) => {
\t\tconst request = validRequest(data);
\t\tif (request) publishState(request);
\t});
\tpi.events.on("pi-codex-fast:set", (data) => {
\t\tconst request = validRequest(data);
\t\tif (!request) return;
\t\tif (!stateReady || !activeContext || request.model !== (currentModelName(activeContext) ?? null)) {
\t\t\tpublishState(request, "速度状态尚未就绪"); return;
\t\t}
\t\tconst target = request.mode;
\t\tif ((target !== SPEED_MODE.OFF && target !== SPEED_MODE.FAST && target !== SPEED_MODE.ULTRAFAST) ||
\t\t\t(target !== SPEED_MODE.OFF && !supportsSpeedMode(currentModelName(activeContext), target))) {
\t\t\tpublishState(request, "当前模型不支持所选速度"); return;
\t\t}
\t\tif (target !== speedMode) setSpeedMode(target, activeContext, { persist: false, notify: false });
\t\tpublishState(request);
\t});`);
  replace('\tfunction updateStatus(ctx: ExtensionContext): void {\n\t\tif (!ctx.hasUI) return;',
    '\tfunction updateStatus(ctx: ExtensionContext): void {\n\t\tactiveContext = ctx;\n\t\tpi.events.emit("pi-codex-fast:changed", { version: 2 });\n\t\tif (!ctx.hasUI) return;');
  replace('\t\tspeedMode = mode;\n\t\tif (options?.persist', '\t\tspeedMode = mode;\n\t\tpi.appendEntry("pi-codex-fast:mode", { mode });\n\t\tif (options?.persist');
  replace('\t\tspeedMode = SPEED_MODE.OFF;\n\n\t\ttry {', '\t\tstateReady = false;\n\t\tpi.events.emit("pi-codex-fast:changed", { version: 2 });\n\t\tspeedMode = SPEED_MODE.OFF;\n\n\t\ttry {');
  replace('\n\t\tif (options?.includeStartupFlag) {', `
\t\tconst branch = ctx.sessionManager.getBranch();
\t\tfor (let index = branch.length - 1; index >= 0; index--) {
\t\t\tconst entry = branch[index];
\t\t\tif (entry.type !== "custom" || entry.customType !== "pi-codex-fast:mode") continue;
\t\t\tconst saved = asObject(entry.data)?.mode;
\t\t\tif (saved === SPEED_MODE.OFF || saved === SPEED_MODE.FAST || saved === SPEED_MODE.ULTRAFAST) {
\t\t\t\tspeedMode = saved; break;
\t\t\t}
\t\t}
\t\tif (options?.includeStartupFlag) {`);
  replace('\t\tupdateStatus(ctx);\n\t}\n\n\tpi.registerFlag("fast", {', '\t\tstateReady = true;\n\t\tupdateStatus(ctx);\n\t}\n\n\tpi.registerFlag("fast", {');
  if (patched.split('supportsSpeedMode(ctx, speedMode)').length !== 3) throw new Error('Fast model checks did not match exactly');
  patched = patched.replaceAll('supportsSpeedMode(ctx, speedMode)', 'supportsSpeedMode(currentModelName(ctx), speedMode)');
  if (hash(patched) !== patchedHash) throw new Error('Fast interface patch differs from the reviewed result: ' + hash(patched));
  return patched;
}

async function main() {
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--apply') continue;
    if (!['--agent-dir', '--package-dir'].includes(args[index]) || !args[index + 1] || args[index + 1].startsWith('--'))
      throw new Error('Expected --apply, --agent-dir <directory>, or --package-dir <directory>');
    index++;
  }
  const value = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const agentDir = resolve(value('--agent-dir') || process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'));
  const directory = resolve(value('--package-dir') || join(agentDir, 'npm', 'node_modules', '@calesennett', 'pi-codex-fast'));
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  if (manifest.name !== '@calesennett/pi-codex-fast' || manifest.version !== '0.1.14')
    throw new Error('This reviewed session-control interface requires pi-codex-fast 0.1.14');
  const file = join(directory, 'extensions', 'codex-fast.ts');
  const original = readFileSync(file, 'utf8');
  const patched = patchFastInterface(original);
  if (patched === original || !args.includes('--apply')) {
    console.log(JSON.stringify({ file, changed: patched !== original, applied: false, patchedHash: hash(patched) })); return;
  }
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, patched, { flag: 'wx', mode: statSync(file).mode & 0o777 });
    for (let attempt = 0; ; attempt++) {
      if (readFileSync(file, 'utf8') !== original) throw new Error('Fast source changed during installation; nothing was overwritten');
      try { renameSync(temporary, file); break; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 4) throw error;
        await new Promise((finish) => setTimeout(finish, 50 * (attempt + 1)));
      }
    }
  } finally { try { unlinkSync(temporary); } catch {} }
  console.log(JSON.stringify({ file, applied: true, next: 'Reload idle Pi instances to activate session controls. Global settings are unchanged.' }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
