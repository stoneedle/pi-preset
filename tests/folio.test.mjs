import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { piSdk, piPackageRoot } from '../scripts/preset.mjs';
import { getExternalJobProvider } from '../packages/pi-subagents/src/api/external-job-provider.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function fixture(t, { settings = {}, modelRuntime } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-test-'));
  const sdk = await piSdk();
  const definitions = new Map();
  const spawns = [];
  let admission = true;
  let session;
  const manager = sdk.SessionManager.inMemory(cwd);
  const artifacts = path.join(os.tmpdir(), 'pi-folio', manager.getSessionId());
  const settingsManager = sdk.SettingsManager.inMemory(settings);
  const loader = new sdk.DefaultResourceLoader({
    cwd, agentDir: path.join(cwd, 'agent'), noExtensions: true, noSkills: true, noContextFiles: true,
    settingsManager,
    additionalExtensionPaths: [path.join(root, 'extensions', 'folio.ts')],
    extensionFactories: [pi => {
      pi.events.on('pi-subagents:runtime-agent-register:v1', request => {
        definitions.set(request.name, request.definition);
        request.result = { ok: true, registration: { dispose() {} } };
      });
      pi.on('session_start', () => pi.events.emit('subagents:rpc:v1:ready', {}));
      pi.events.on('subagents:rpc:v1:request', request => {
        spawns.push(request.params);
        pi.events.emit(`subagents:rpc:v1:reply:${request.requestId}`, {
          version: 1, requestId: request.requestId, success: admission,
          ...(admission ? { data: { details: { runId: `run-${spawns.length}` } } } : { error: { message: 'owner rejected admission' } }),
        });
      });
    }],
  });
  const closeSession = async () => {
    if (!session) return;
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'reload' });
    session.dispose();
  };
  const reload = async () => {
    await closeSession();
    await loader.reload();
    assert.deepEqual(loader.getExtensions().errors, []);
    ({ session } = await sdk.createAgentSession({ cwd, agentDir: path.join(cwd, 'agent'), resourceLoader: loader, sessionManager: manager, settingsManager, modelRuntime }));
    await session.bindExtensions({ mode: 'print', onError: error => { throw error; } });
    session.setActiveToolsByName(['folio_handoff']);
  };
  t.after(async () => {
    await closeSession();
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(artifacts, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(cwd, 'page.vue'), '<template><button>确认</button></template>');
  fs.writeFileSync(path.join(cwd, 'DESIGN.md'), '沿用项目控件与布局。');
  fs.writeFileSync(path.join(cwd, 'screen.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'));
  await reload();
  return {
    cwd, artifacts, definitions, spawns, manager, reload,
    rejectAdmission(value) { admission = !value; },
    call(args, signal = new AbortController().signal) {
      const tool = session.agent.state.tools.find(t => t.name === 'folio_handoff');
      return tool.execute('handoff', args, signal);
    },
  };
}

const review = { phase: 'review', brief: '已实现并自测，按钮可操作。未验证服务端写入。', implementation: 'page.vue', screenshots: ['screen.png'] };

test('design accepts a brief and existing files through the designer executor', async t => {
  const f = await fixture(t);
  assert.deepEqual([...f.definitions.keys()].sort(), ['folio-designer', 'folio-reviewer']);
  assert.equal(f.definitions.get('folio-designer').runner.provider, 'folio-design');
  assert.equal(f.definitions.get('folio-reviewer').runner.provider, 'folio-review');
  for (const role of f.definitions.values()) {
    assert.equal(role.defaultContext, 'fresh');
    assert.equal(role.inheritGlobalContext, false);
    assert.equal(role.acceptanceRole, 'read-only');
  }
  fs.writeFileSync(path.join(f.cwd, 'CODING_STANDARDS.md'), '仅 review 自动收集。');
  const result = await f.call({ phase: 'design', brief: '仅设计未定的汇总行，其余直接实施。', materials: ['page.vue', 'DESIGN.md'] });
  assert.equal(f.spawns[0].agent, 'folio-designer');
  assert.equal(f.spawns[0].cwd, f.cwd);
  assert.equal(f.spawns[0].context, 'fresh');
  assert.equal(f.spawns[0].output, false);
  assert.equal(result.details.output, undefined);
  const input = JSON.parse(fs.readFileSync(result.details.input, 'utf8'));
  assert.equal(input.brief, '仅设计未定的汇总行，其余直接实施。');
  assert.deepEqual(input.materials, [fs.realpathSync(path.join(f.cwd, 'page.vue')), fs.realpathSync(path.join(f.cwd, 'DESIGN.md'))]);
  assert.ok(!input.principleSources.includes(fs.realpathSync(path.join(f.cwd, 'CODING_STANDARDS.md'))));
  assert.equal(input.designQuality, path.join(root, 'skills/folio/references/design-quality.md'));
  assert.equal(input.visualBaseline, path.join(root, 'skills/folio/references/visual-baseline.md'));
  assert.equal(input.suggestions, undefined);
  assert.ok(!fs.existsSync(path.join(f.cwd, 'packet.json')));
  for (const phase of ['inspect', 'prototype']) await assert.rejects(f.call({ phase, brief: '直接完成' }), /只派发 design／review/);
  assert.equal(f.spawns.length, 1);
});

test('review uses the implementer\'s own screenshots and remains single-use after reload', async t => {
  const f = await fixture(t);
  await assert.rejects(f.call({ phase: 'review', brief: '仅有生成图', screenshots: ['screen.png'] }), /implementation/);
  await assert.rejects(f.call({ phase: 'review', brief: '只有源码', implementation: 'page.vue' }), /screenshots/);
  assert.equal(f.spawns.length, 0);
  const result = await f.call(review);
  assert.equal(f.spawns[0].agent, 'folio-reviewer');
  const input = JSON.parse(fs.readFileSync(result.details.input, 'utf8'));
  assert.deepEqual(input.screenshots, [fs.realpathSync(path.join(f.cwd, 'screen.png'))]);
  assert.equal(input.implementation, fs.realpathSync(path.join(f.cwd, 'page.vue')));
  assert.equal(input.suggestions, result.details.suggestions);
  assert.equal(path.dirname(input.suggestions), path.dirname(result.details.output));
  assert.equal(new Set([input.suggestions, input.firstLook, result.details.output]).size, 3);
  // The Folio provider owns persistence; the generic single-output override must be disabled.
  assert.equal(f.spawns[0].output, false);
  assert.equal(input.output, result.details.output);
  assert.ok(!fs.existsSync(path.join(f.cwd, 'evidence.json')));
  // Session history must retain the guard even if temporary artifacts are gone.
  fs.rmSync(f.artifacts, { recursive: true, force: true });
  await f.reload();
  await assert.rejects(f.call({ ...review, brief: '换一份说明再看' }), /已登记本轮审阅/);
  assert.equal(f.spawns.length, 1);
  fs.writeFileSync(path.join(f.cwd, 'another.vue'), '<template>另一个页面</template>');
  await f.call({ ...review, implementation: 'another.vue' });
  assert.equal(f.spawns.length, 2);
});

test('cancellation before dispatch leaves the sole review available', async t => {
  const f = await fixture(t);
  await assert.rejects(f.call(review, AbortSignal.abort()), /尚未派发/);
  assert.equal(f.spawns.length, 0);
  await f.call(review);
  assert.equal(f.spawns.length, 1);
});

test('review supplies principle entry points to its provider without leaking GOAL into the role', async t => {
  const f = await fixture(t);
  fs.mkdirSync(path.join(f.cwd, 'frontend/src'), { recursive: true });
  fs.mkdirSync(path.join(f.cwd, 'docs/skills/folio'), { recursive: true });
  fs.writeFileSync(path.join(f.cwd, 'AGENTS.md'), '前端规范见 frontend/DESIGN.md。');
  fs.writeFileSync(path.join(f.cwd, 'frontend/AGENTS.md'), '沿用前端组件约定。');
  fs.writeFileSync(path.join(f.cwd, 'CODING_STANDARDS.md'), 'ROOT-CODING-STANDARDS');
  fs.writeFileSync(path.join(f.cwd, 'frontend/CONTRIBUTING.md'), 'FRONTEND-CODING-STANDARDS');
  fs.writeFileSync(path.join(f.cwd, 'frontend/DESIGN.md'), 'PROJECT-RULE-CONTEXT-ONLY');
  fs.writeFileSync(path.join(f.cwd, 'component-rules.md'), 'COMPONENT-RULE-CONTEXT-ONLY');
  fs.writeFileSync(path.join(f.cwd, 'frontend/src/page.vue'), '<template>正式页面</template>');
  fs.writeFileSync(path.join(f.cwd, 'docs/skills/folio/GOAL.md'), 'DESIGN-TIME-ONLY');
  const result = await f.call({ ...review, brief: 'BUSINESS-CONTEXT-ONLY', implementation: 'frontend/src/page.vue', principles: ['component-rules.md'] });
  const input = JSON.parse(fs.readFileSync(result.details.input, 'utf8'));
  assert.equal(f.spawns[0].task, `FOLIO_REVIEW_INPUT=${JSON.stringify(result.details.input)}`);
  assert.equal(input.brief, 'BUSINESS-CONTEXT-ONLY');
  for (const file of ['AGENTS.md', 'DESIGN.md', 'frontend/AGENTS.md', 'frontend/DESIGN.md', 'CODING_STANDARDS.md', 'frontend/CONTRIBUTING.md', 'component-rules.md']) {
    assert.ok(input.principleSources.includes(fs.realpathSync(path.join(f.cwd, file))), file);
  }
  for (const file of ['references/frontend-principles.md', 'skills/folio/references/taste.md', 'skills/folio/references/visual-baseline.md']) {
    const absolute = fs.realpathSync(path.join(root, file));
    assert.ok(input.principleSources.includes(absolute));
    assert.ok(!f.definitions.get('folio-reviewer').systemPrompt.includes(fs.readFileSync(absolute, 'utf8').trim()));
  }
  assert.ok(!input.principleSources.some(file => file.endsWith('GOAL.md')));
  assert.equal(new Set(input.principleSources).size, input.principleSources.length);
  assert.equal(input.firstLook, result.details.firstLook);
  assert.equal(input.learningGuide, path.join(root, 'references/design-principle-writing.md'));
});

test('an explicit admission rejection does not consume the review', async t => {
  const f = await fixture(t);
  f.rejectAdmission(true);
  await assert.rejects(f.call(review), /owner rejected admission/);
  f.rejectAdmission(false);
  await f.call(review);
  await assert.rejects(f.call(review), /已登记本轮审阅/);
  assert.equal(f.spawns.length, 2);
});

test('loaded extension selects separate configured Pi models through the public host registry', async t => {
  const sdk = await piSdk();
  const runtime = await sdk.ModelRuntime.create({ allowModelNetwork: false, refreshOnCreate: false });
  const { createAssistantMessageEventStream } = await import(pathToFileURL(path.join(piPackageRoot(), 'node_modules/@earendil-works/pi-ai/dist/index.js')).href);
  runtime.registerProvider('folio-offline', {
    api: 'openai-completions', baseUrl: 'http://127.0.0.1:1', apiKey: 'offline-test',
    models: ['designer', 'reviewer'].map(id => ({ id, name: id, reasoning: false, input: ['text', 'image'],
      contextWindow: 64000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } })),
  });
  const requests = [];
  const stream = (model, context) => {
    requests.push({ model: model.id, context });
    const message = { role: 'assistant', api: model.api, provider: model.provider, model: model.id,
      content: [{ type: 'text', text: `原稿：${model.id}` }], stopReason: 'stop', timestamp: Date.now(),
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    const response = createAssistantMessageEventStream();
    response.push({ type: 'done', reason: 'stop', message }); response.end();
    return response;
  };
  runtime.registerNativeProvider({ ...runtime.getProvider('folio-offline'), stream, streamSimple: stream });
  const f = await fixture(t, { modelRuntime: runtime, settings: { folio: {
    designer: { backend: 'pi', model: 'folio-offline/designer' },
    reviewer: { backend: 'pi', model: 'folio-offline/reviewer' },
  } } });
  const designer = getExternalJobProvider('folio-design');
  const input = { cwd: f.cwd, runId: 'offline-design', stepIndex: 0, agent: 'folio-designer', options: {}, prompt: '设计职责与用户原话' };
  const first = await designer.start(input);
  t.after(() => fs.rmSync(designer.directory(first.providerJobId), { recursive: true, force: true }));
  await designer.active.get(first.providerJobId)?.finished;
  const designResult = await designer.result(first.providerJobId);
  assert.equal(designResult.state, 'completed', designResult.failureMessage);
  assert.equal(requests[0].model, 'designer');
  const handoff = await f.call(review);
  const reviewer = getExternalJobProvider('folio-review');
  const handle = await reviewer.start({ ...input, runId: 'offline-review', agent: 'folio-reviewer', prompt: `FOLIO_REVIEW_INPUT=${JSON.stringify(handoff.details.input)}` });
  const execution = reviewer.transport();
  const jobIds = [];
  t.after(() => {
    fs.rmSync(reviewer.file(handle.providerJobId), { force: true });
    for (const id of jobIds) fs.rmSync(execution.directory(id), { recursive: true, force: true });
  });
  for (let stage = 0; stage < 2; stage++) {
    const job = reviewer.load(handle.providerJobId);
    jobIds.push(job.child);
    await execution.active.get(job.child)?.finished;
    await reviewer.status(handle.providerJobId);
  }
  assert.equal((await reviewer.result(handle.providerJobId)).state, 'completed');
  assert.deepEqual(requests.map(request => request.model), ['designer', 'reviewer', 'reviewer']);
});
