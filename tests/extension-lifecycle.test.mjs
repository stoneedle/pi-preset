import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { piSdk } from '../scripts/preset.mjs';

const preset = fileURLToPath(new URL('../', import.meta.url));

async function fixture(t, extensions, skills = []) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-extension-lifecycle-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = directory;
  const sdk = await piSdk();
  const runtime = await sdk.ModelRuntime.create({
    authPath: path.join(directory, 'auth.json'), modelsPath: null,
    modelsStorePath: path.join(directory, 'models.sqlite'),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  runtime.registerProvider('fixture', {
    api: 'openai-completions', baseUrl: 'http://127.0.0.1:1', apiKey: 'offline-fixture',
    models: ['fixture-sol', 'fixture-sol-special', 'fixture-other'].map(id => ({
      id, name: id, reasoning: false, input: ['text'], contextWindow: 64000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })),
  });
  const settingsManager = sdk.SettingsManager.inMemory({ packages: [], extensions: [] });
  const loader = new sdk.DefaultResourceLoader({
    cwd: directory, agentDir: directory, settingsManager,
    noExtensions: true, noSkills: true, noContextFiles: true, noPromptTemplates: true,
    additionalExtensionPaths: extensions, additionalSkillPaths: skills,
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const errors = [];
  const { session } = await sdk.createAgentSession({
    cwd: directory, agentDir: directory, resourceLoader: loader, settingsManager,
    sessionManager: sdk.SessionManager.inMemory(directory), modelRuntime: runtime,
    model: runtime.getModel('fixture', 'fixture-sol-special'),
  });
  await session.bindExtensions({ mode: 'print', onError: error => errors.push(error) });
  t.after(async () => {
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
    session.dispose();
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    fs.rmSync(directory, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  return { directory, sdk, session, runtime, loader };
}

test('model-specific instructions compose with later extensions and follow model and file changes', async t => {
  const extension = path.join(preset, 'packages/pi-model-system-prompt/index.ts');
  const f = await fixture(t, [extension]);
  const prompts = path.join(f.directory, 'model-system-prompt');
  fs.mkdirSync(prompts);
  fs.writeFileSync(path.join(prompts, 'fixture-sol.md'), 'General model instructions');
  const selected = path.join(prompts, 'FIXTURE-SOL-SPECIAL.MD');
  fs.writeFileSync(selected, 'Specific model instructions');
  // A later extension contributes to the same native prompt pipeline.
  let rendered;
  const later = f.loader.getExtensions().extensions[0];
  later.handlers.get('before_agent_start').push(event => {
    event.systemPromptOptions.sections.later_extension = 'Later collaboration instructions';
    rendered = event.systemPrompt;
  });
  let options = { customPrompt: 'Base instructions', cwd: f.directory, sections: {} };
  async function prompt() {
    ({ systemPromptOptions: options } = await f.session.extensionRunner.emitBeforeAgentStart(
      { messageType: 'user', prompt: 'Inspect without a model request', images: [] }, options,
    ));
    return rendered;
  }
  rendered = await prompt();
  assert.match(rendered, /Specific model instructions/);
  assert.doesNotMatch(rendered, /General model instructions/);
  assert.match(rendered, /Later collaboration instructions/);
  fs.writeFileSync(selected, 'Edited model instructions');
  rendered = await prompt();
  assert.match(rendered, /Edited model instructions/);
  assert.doesNotMatch(rendered, /Specific model instructions/);
  await f.session.setModel(f.runtime.getModel('fixture', 'fixture-other'));
  rendered = await prompt();
  assert.doesNotMatch(rendered, /Edited model instructions/);
  assert.match(rendered, /Later collaboration instructions/);
});

test('inline skills preserve expanded input and queue choice after native reload', async t => {
  const skillRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-inline-skill-'));
  t.after(() => fs.rmSync(skillRoot, { recursive: true, force: true }));
  fs.writeFileSync(path.join(skillRoot, 'SKILL.md'), '---\nname: lifecycle-fixture\ndescription: Isolated fixture\n---\nUnique fixture instructions.\n');
  const f = await fixture(t, [path.join(preset, 'packages/inline-skill-completion/extensions/inline-skill-completion.ts')], [skillRoot]);
  const deliveries = [];
  f.session.sendCustomMessage = async (message, options) => deliveries.push({ message, options });
  async function submit(streamingBehavior) {
    const before = deliveries.length;
    const result = await f.session.extensionRunner.emitInput('Please use /skill:lifecycle-fixture now', [], 'interactive', streamingBehavior);
    assert.equal(result.action, 'handled');
    assert.equal(deliveries.length, before + 1);
    const delivered = deliveries.at(-1);
    assert.equal(delivered.message.content.split('Unique fixture instructions.').length - 1, 1);
    assert.match(delivered.message.content, /Please use \/skill:lifecycle-fixture now/);
    assert.equal(delivered.options.deliverAs, streamingBehavior);
  }
  await submit(undefined);
  await f.session.reload();
  await submit('followUp');
  await submit('steer');
});
