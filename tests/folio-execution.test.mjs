import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FolioExecutionJobs, createPiSession, executionConfig } from '../skills/folio/scripts/execution-job.mjs';
import { FolioReviewJobs } from '../skills/folio/scripts/review-job.mjs';
import { piSdk, piPackageRoot } from '../scripts/preset.mjs';
import { registerExternalJobProvider } from '../packages/pi-subagents/src/api/external-job-provider.ts';
import { serviceExternalJobBridgeRequests } from '../packages/pi-subagents/src/runs/shared/external-job-bridge.ts';
import { runExternalJob } from '../packages/pi-subagents/src/runs/shared/external-job-runner.ts';

const neon = { backend: 'pi', model: 'ruoli/gemini-4-neon', thinking: 'high' };
const astra = { backend: 'pi', model: 'openai-codex/gpt-6.2-astra', thinking: 'high' };
const rawReply = '\n<!doctype html><html><body>完整原稿</body></html>\n';
function fixture(t, { config = neon, hold = false, nativeError, agyState = 'completed', missingProvider = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-execution-test-'));
  const calls = [];
  const sessions = [];
  const upstream = {
    start(input) { calls.push({ operation: 'start', ...input }); return { providerJobId: 'agy-child', state: agyState, ...(agyState === 'failed' ? { failureCode: 'cli_failed', failureMessage: 'capacity unavailable' } : {}) }; },
    followUp(input) { calls.push({ operation: 'followUp', ...input }); return { providerJobId: 'agy-next', state: 'completed' }; },
    status(id) { calls.push({ operation: 'status', id }); return { providerJobId: id, state: 'completed' }; },
    reattach(id) { calls.push({ operation: 'reattach', id }); return { providerJobId: id, state: 'completed' }; },
    result(id) { return { providerJobId: id, state: 'completed', output: rawReply }; },
  };
  const createSession = async input => {
    const session = { input, messages: [], sessionFile: input.sessionFile ?? path.join(input.directory, 'session.jsonl'),
      async prompt(prompt) {
        session.promptText = prompt;
        if (hold) await new Promise(resolve => { session.release = resolve; if (input.signal.aborted) resolve(); });
        if (nativeError) throw new Error(nativeError);
        session.messages.push({ role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: rawReply }] });
      },
      async abort() { session.aborted = true; session.release?.(); },
      async dispose() { session.disposed = true; },
    };
    sessions.push(session);
    return session;
  };
  const instances = [];
  const create = () => {
    const jobs = new FolioExecutionJobs({ name: 'folio-design', root: directory, config: () => config, provider: () => missingProvider ? undefined : upstream, createSession });
    instances.push(jobs);
    return jobs;
  };
  const jobs = create();
  t.after(async () => { await Promise.all(instances.map(jobs => jobs.close())); fs.rmSync(directory, { recursive: true, force: true }); });
  const execution = { cwd: directory, runId: 'public-run', stepIndex: 0, agent: 'folio-designer', prompt: '用户原话与角色职责', promptDigest: 'digest', options: {} };
  return { directory, jobs, create, calls, sessions, execution, configure(value) { config = value; } };
}
async function settle(jobs, id) {
  await jobs.active.get(id)?.finished;
  return jobs.result(id);
}

test('Pi dispatch uses the configured model directly and preserves the entire original', async t => {
  const f = fixture(t);
  const handle = await f.jobs.start(f.execution);
  const result = await settle(f.jobs, handle.providerJobId);
  assert.equal(result.state, 'completed');
  assert.deepEqual(f.sessions[0].input.config, neon);
  assert.equal(f.sessions[0].promptText, f.execution.prompt);
  assert.equal(f.calls.length, 0);
  assert.equal(fs.readFileSync(result.artifactPath, 'utf8'), rawReply);
  assert.equal(f.sessions[0].disposed, true);
});

test('configuration changes affect new conversations; Pi continuation after reload stays on its original model/session', async t => {
  const f = fixture(t);
  const first = await f.jobs.start(f.execution);
  await settle(f.jobs, first.providerJobId);
  f.configure({ backend: 'agy', model: 'gemini-3.1-pro-high' });
  const reloaded = f.create();
  const next = await reloaded.followUp({ ...f.execution, runId: 'next', parentProviderJobId: first.providerJobId, prompt: '延续已确认的方案' });
  await settle(reloaded, next.providerJobId);
  assert.deepEqual(f.sessions[1].input.config, neon);
  assert.equal(f.sessions[1].input.sessionFile, f.sessions[0].sessionFile);
  assert.equal(f.calls.length, 0);
  assert.equal((await reloaded.start({ ...f.execution, runId: 'fresh' })).state, 'completed');
  assert.equal(f.calls.length, 1);
  await assert.rejects(reloaded.followUp({ ...f.execution, parentProviderJobId: first.providerJobId }), /latest completed/);
});

test('agy dispatch and continuation use the same configured model despite a later switch to Pi', async t => {
  const f = fixture(t, { config: { backend: 'agy', model: 'gemini-3.1-pro-high' } });
  const first = await f.jobs.start(f.execution);
  assert.equal(first.state, 'completed');
  assert.equal(f.calls[0].options.model, 'gemini-3.1-pro-high');
  assert.equal(f.calls[0].options.timeoutMs, 1800000);
  f.configure(astra);
  const next = await f.jobs.followUp({ ...f.execution, parentProviderJobId: first.providerJobId });
  assert.equal(next.state, 'completed');
  assert.equal(f.calls[1].parentProviderJobId, 'agy-child');
  assert.deepEqual(f.calls[1].options, f.calls[0].options);
  assert.equal(f.sessions.length, 0);
  const fresh = await f.jobs.start({ ...f.execution, runId: 'fresh' });
  await settle(f.jobs, fresh.providerJobId);
  assert.deepEqual(f.sessions[0].input.config, astra);
});

test('failure or missing backend is surfaced without fallback or duplicate dispatch', async t => {
  for (const missingProvider of [false, true]) {
    const f = fixture(t, { config: { backend: 'agy' }, agyState: 'failed', missingProvider });
    const result = await f.jobs.start(f.execution);
    assert.equal(result.state, 'failed');
    assert.equal(result.failureCode, missingProvider ? 'provider_unavailable' : 'cli_failed');
    assert.equal(f.sessions.length, 0);
    assert.equal(f.calls.length, missingProvider ? 0 : 1);
    await f.jobs.reattach(result.providerJobId);
    assert.equal(f.calls.length, missingProvider ? 0 : 1);
  }
  const f = fixture(t, { nativeError: 'configured model unavailable' });
  const handle = await f.jobs.start(f.execution);
  assert.equal((await settle(f.jobs, handle.providerJobId)).state, 'failed');
  assert.equal(f.sessions.length, 1);
  assert.equal(f.calls.length, 0);
});

test('stop and shutdown abort Pi execution; reattachment never restarts lost work', async t => {
  for (const operation of ['cancelRun', 'close']) {
    const f = fixture(t, { hold: true });
    const handle = await f.jobs.start(f.execution);
    await new Promise(resolve => setImmediate(resolve));
    await f.jobs[operation](f.execution.runId);
    assert.equal((await f.jobs.result(handle.providerJobId)).state, 'stopped');
    assert.equal(f.sessions[0].aborted, true);
    assert.equal(f.sessions[0].disposed, true);
  }
  const f = fixture(t, { hold: true });
  const handle = await f.jobs.start(f.execution);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await f.create().reattach(handle.providerJobId)).failureCode, 'execution_unknown');
  assert.equal(f.sessions.length, 1);
  const g = fixture(t, { config: { backend: 'agy' }, agyState: 'running' });
  const running = await g.jobs.start(g.execution);
  await g.create().reattach(running.providerJobId);
  assert.equal(g.calls.filter(call => call.operation === 'start').length, 1);
  assert.equal(g.calls.at(-1).operation, 'reattach');
});

test('invalid configuration fails before any model/backend request', async t => {
  const f = fixture(t);
  for (const config of [undefined, {}, { backend: 'auto' }, { backend: 'pi', model: 'neon' }, { ...neon, thinking: 'unknown' }, { backend: 'agy', model: 'ruoli/gemini-4-neon' }, { backend: 'agy', thinking: 'high' }, { ...neon, fallback: 'agy' }]) {
    f.configure(config);
    await assert.rejects(f.jobs.start(f.execution));
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.sessions.length, 0);
  assert.deepEqual(executionConfig({ backend: 'agy' }), { backend: 'agy' });
});

test('actual external runner receives the saved original through the configured executor', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const dispose = registerExternalJobProvider(f.jobs);
  t.after(dispose);
  let done = false;
  const resultPromise = runExternalJob({ ...f.execution, provider: f.jobs.name, asyncDir: path.join(f.directory, 'runner') });
  resultPromise.finally(() => { done = true; }).catch(() => {});
  while (!done) {
    serviceExternalJobBridgeRequests(path.join(f.directory, 'runner'));
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const result = await resultPromise;
  assert.equal(result.exitCode, 0);
  assert.equal(fs.readFileSync(result.externalJob.resultArtifactPath, 'utf8'), rawReply);
});

async function scriptedRuntime(directory, onRequest) {
  const sdk = await piSdk();
  const runtime = await sdk.ModelRuntime.create({ allowModelNetwork: false, refreshOnCreate: false });
  const { createAssistantMessageEventStream } = await import(pathToFileURL(path.join(piPackageRoot(), 'node_modules/@earendil-works/pi-ai/dist/index.js')).href);
  const requests = [];
  runtime.hasConfiguredAuth = () => true;
  runtime.streamSimple = (model, context) => {
    requests.push({ model, context });
    const content = onRequest?.(requests.length, context) ?? [{ type: 'text', text: rawReply }];
    const stopReason = content.some(block => block.type === 'toolCall') ? 'toolUse' : 'stop';
    const message = { role: 'assistant', api: model.api, provider: model.provider, model: model.id,
      content, stopReason, timestamp: Date.now(),
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    const stream = createAssistantMessageEventStream();
    stream.push({ type: 'done', reason: stopReason, message });
    stream.end();
    return stream;
  };
  return { sdk: { ...sdk, ModelRuntime: { create: async () => runtime } }, runtime, requests,
    launch: { cwd: directory, directory, signal: new AbortController().signal } };
}

test('real SDK honors Pi models, excludes main context and restores the saved conversation', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-sdk-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'AGENTS.md'), 'MAIN_AGENT_ONLY');
  const f = await scriptedRuntime(directory);
  const first = await createPiSession(f.sdk, { ...f.launch, config: neon });
  await first.prompt('已确认的设计选择');
  assert.equal(f.requests[0].model.provider, 'ruoli');
  assert.equal(f.requests[0].model.id, 'gemini-4-neon');
  assert.ok(!JSON.stringify(f.requests[0].context).includes('MAIN_AGENT_ONLY'));
  await first.dispose();
  const next = await createPiSession(f.sdk, { ...f.launch, config: neon, sessionFile: first.sessionFile });
  try {
    await next.prompt('延续这个设计');
    assert.ok(JSON.stringify(f.requests[1].context).includes('已确认的设计选择'));
    assert.ok(JSON.stringify(f.requests[1].context).includes(rawReply.trim()));
  } finally { await next.dispose(); }
  await assert.rejects(createPiSession(f.sdk, { ...f.launch, config: neon, sessionFile: path.join(directory, 'missing.jsonl') }), /conversation is missing/);
  const textOnly = { ...neon, model: 'folio-text/only' };
  f.runtime.registerProvider('folio-text', { api: 'openai-completions', baseUrl: 'http://127.0.0.1:1', apiKey: 'offline',
    models: [{ id: 'only', name: 'only', reasoning: false, input: ['text'], contextWindow: 64000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  await assert.rejects(createPiSession(f.sdk, { ...f.launch, config: textOnly, requireImages: true }), /must support image/);
  assert.equal(f.requests.length, 2);
});

const transcript = context => context.messages.map(message => typeof message.content === 'string' ? message.content
  : message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')).join('\n');

test('Pi review reads actual screenshot pixels before receiving the cross-check materials in the same Astra conversation', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-review-sdk-'));
  const screen = path.join(directory, 'screen.png');
  fs.writeFileSync(screen, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGP4TyJgGNUwqmH4agAAr639H708R/EAAAAASUVORK5CYII=', 'base64'));
  const inputFile = path.join(directory, 'input.json');
  const request = { phase: 'review', brief: 'HIDDEN_BUSINESS_GOAL', screenshots: [screen], firstLook: path.join(directory, 'first.md'), output: path.join(directory, 'review.md') };
  fs.writeFileSync(inputFile, JSON.stringify(request));
  const f = await scriptedRuntime(directory, count => count === 1
    ? [{ type: 'toolCall', id: 'read-image', name: 'read', arguments: { path: screen } }]
    : [{ type: 'text', text: count === 2 ? '第一眼判断原文。' : '完整审阅原文。' }]);
  const execution = new FolioExecutionJobs({ name: 'review-execution', root: path.join(directory, 'jobs'), config: () => astra,
    provider: () => { throw new Error('agy must not be used'); }, createSession: launch => createPiSession(f.sdk, launch) });
  t.after(async () => { await execution.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const review = new FolioReviewJobs({ root: path.join(directory, 'review-jobs'), provider: () => execution, role: '先看图片，再结合材料全面审阅。' });
  const input = { cwd: directory, runId: 'review-run', agent: 'folio-reviewer', stepIndex: 0, options: {}, prompt: `FOLIO_REVIEW_INPUT=${JSON.stringify(inputFile)}` };
  const handle = await review.start(input);
  let job = review.load(handle.providerJobId);
  await settle(execution, job.child);
  assert.equal(f.requests.length, 2);
  assert.ok(!transcript(f.requests[0].context).includes(inputFile));
  assert.ok(!JSON.stringify(f.requests[1].context).includes('HIDDEN_BUSINESS_GOAL'));
  const toolResults = f.requests[1].context.messages.filter(message => message.role === 'toolResult');
  assert.ok(toolResults.some(message => message.content.some(block => block.type === 'image')), JSON.stringify(toolResults));
  await review.status(handle.providerJobId);
  assert.equal(fs.readFileSync(request.firstLook, 'utf8'), '第一眼判断原文。');
  job = review.load(handle.providerJobId);
  await settle(execution, job.child);
  assert.equal((await review.status(handle.providerJobId)).state, 'completed');
  assert.equal(f.requests.length, 3);
  assert.ok(JSON.stringify(f.requests[2].context).includes('第一眼判断原文。'));
  assert.ok(transcript(f.requests[2].context).includes(inputFile));
  assert.ok(f.requests.every(({ model }) => `${model.provider}/${model.id}` === astra.model));
  assert.equal(fs.readFileSync(request.output, 'utf8'), '完整审阅原文。');
});
