import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FolioReviewJobs } from '../skills/folio/scripts/review-job.mjs';
import { registerExternalJobProvider } from '../packages/pi-subagents/src/api/external-job-provider.ts';
import { serviceExternalJobBridgeRequests } from '../packages/pi-subagents/src/runs/shared/external-job-bridge.ts';
import { runExternalJob } from '../packages/pi-subagents/src/runs/shared/external-job-runner.ts';
import { injectSingleOutputInstruction, normalizeSingleOutputOverride, resolveSingleOutputPath } from '../packages/pi-subagents/src/runs/shared/single-output.ts';
import { formatSingleCompletion } from '../packages/pi-subagents/src/runs/background/notify.ts';

const review = '列表项的边界不清，建议恢复一致的内边距。\n\n原则建议原文也可以直接返回，供主 agent 忠实落盘给用户。';
function fixture(t, { reply = review, failFirst = false, artifact = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-review-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const inputFile = path.join(directory, 'input.json');
  const request = { phase: 'review', brief: 'BUSINESS_SPEC_HIDDEN_UNTIL_STAGE_TWO',
    screenshots: [path.join(directory, 'screen.png')],
    firstLook: path.join(directory, 'first-look.md'), suggestions: path.join(directory, 'suggestions.md'),
    output: path.join(directory, 'review.md') };
  fs.writeFileSync(inputFile, JSON.stringify(request));
  const calls = [];
  const handles = new Map();
  const replies = new Map();
  const upstream = {
    start(input) {
      calls.push({ operation: 'start', ...input });
      assert.ok(input.prompt.includes(request.screenshots[0]));
      assert.ok(!input.prompt.includes(inputFile));
      assert.ok(!input.prompt.includes(request.brief));
      assert.equal(input.options.schema, undefined);
      assert.equal(fs.existsSync(request.firstLook), false);
      handles.set('blind', { providerJobId: 'blind', state: failFirst ? 'failed' : 'completed' });
      replies.set('blind', '卡片分组模糊。');
      return handles.get('blind');
    },
    followUp(input) {
      calls.push({ operation: 'followUp', ...input });
      assert.equal(fs.readFileSync(request.firstLook, 'utf8'), '卡片分组模糊。');
      assert.ok(input.prompt.includes(inputFile));
      assert.equal(input.parentProviderJobId, 'blind');
      assert.deepEqual(input.options, calls[0].options);
      handles.set('review', { providerJobId: 'review', state: 'completed' });
      replies.set('review', reply);
      return handles.get('review');
    },
    status(id) { return handles.get(id); },
    reattach(id) { return handles.get(id); },
    result(id) {
      const artifactPath = path.join(directory, 'upstream.md');
      if (artifact && id === 'review') fs.writeFileSync(artifactPath, reply);
      return { ...handles.get(id), output: replies.get(id).trim(),
        ...(artifact && id === 'review' ? { artifactPath } : {}), failureMessage: failFirst ? '定位到 CLI 执行失败' : undefined };
    },
  };
  const create = () => new FolioReviewJobs({ root: directory, provider: () => upstream, role: '视觉审阅职责，无项目上下文。' });
  const jobs = create();
  const execution = { prompt: `FOLIO_REVIEW_INPUT=${JSON.stringify(inputFile)}`, promptDigest: 'generic',
    cwd: directory, runId: 'folio-run', agent: 'folio-reviewer', stepIndex: 0, options: {} };
  return { directory, request, jobs, execution, calls, create };
}

async function serviceUntil(directory, promise) {
  let done = false;
  promise.finally(() => { done = true; }).catch(() => {});
  while (!done) {
    serviceExternalJobBridgeRequests(directory);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return promise;
}

test('real runner and notification preserve free-form review including optional principle text', { timeout: 15000 }, async t => {
  const f = fixture(t);
  const dispose = registerExternalJobProvider(f.jobs);
  t.after(dispose);
  const outputPath = resolveSingleOutputPath(normalizeSingleOutputOverride(false), f.directory);
  const prompt = injectSingleOutputInstruction(f.execution.prompt, outputPath);
  const result = await serviceUntil(f.directory, runExternalJob({ ...f.execution, prompt,
    provider: f.jobs.name, asyncDir: f.directory }));
  assert.equal(result.exitCode, 0);
  assert.equal(f.calls.length, 2);
  assert.equal(result.output, review);
  assert.equal(result.externalJob.resultArtifactPath, f.request.output);
  assert.equal(fs.readFileSync(f.request.output, 'utf8'), review);
  const notice = formatSingleCompletion({ agent: 'folio-reviewer', status: 'completed', resultPreview: result.output });
  assert.ok(notice.includes(review));
});

test('HTML artifacts are accepted verbatim without JSON or headings', async t => {
  const html = '\n<!doctype html><html><body><p>自主组织的图文审阅</p></body></html>\n';
  const f = fixture(t, { reply: html, artifact: true });
  const handle = await f.jobs.start(f.execution);
  await f.jobs.status(handle.providerJobId);
  await f.jobs.status(handle.providerJobId);
  assert.equal((await f.jobs.result(handle.providerJobId)).state, 'completed');
  assert.equal(fs.readFileSync(f.request.output, 'utf8'), html);
});

test('review without principles or verdict template still completes; no empty suggestion document is manufactured', async t => {
  const f = fixture(t, { reply: '本轮画面关系清楚。' });
  const handle = await f.jobs.start(f.execution);
  await f.jobs.status(handle.providerJobId);
  await f.jobs.status(handle.providerJobId);
  assert.equal((await f.jobs.result(handle.providerJobId)).state, 'completed');
  assert.equal(fs.existsSync(f.request.suggestions), false);
});

test('empty reply remains pending acceptance instead of advancing to a successful report', async t => {
  const f = fixture(t, { reply: ' ' });
  const handle = await f.jobs.start(f.execution);
  await f.jobs.status(handle.providerJobId);
  assert.equal((await f.jobs.status(handle.providerJobId)).state, 'failed');
  assert.equal(fs.existsSync(f.request.output), false);
});

test('failed first look never launches cross-check and preserves the actual failure reason', async t => {
  const f = fixture(t, { failFirst: true });
  const handle = await f.jobs.start(f.execution);
  const state = await f.jobs.status(handle.providerJobId);
  assert.equal(state.state, 'failed');
  assert.equal(f.calls.length, 1);
  assert.ok(state.failureMessage.includes('CLI 执行失败'));
});

test('reattach after host reload observes the same child; concurrent observations start cross-check only once', async t => {
  const f = fixture(t);
  const handle = await f.jobs.start(f.execution);
  const reloaded = f.create();
  await Promise.all([reloaded.reattach(handle.providerJobId), reloaded.status(handle.providerJobId)]);
  assert.equal(f.calls.length, 2);
  assert.equal((await reloaded.result(handle.providerJobId)).state, 'completed');
  await reloaded.status(handle.providerJobId);
  assert.equal(f.calls.length, 2);
});
