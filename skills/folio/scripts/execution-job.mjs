import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const TIMEOUT_MS = 1800000;
const terminal = state => !['queued', 'running'].includes(state);
const save = (file, value) => {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { writeFileSync(temporary, value, 'utf8'); renameSync(temporary, file); }
  finally { rmSync(temporary, { force: true }); }
};

export function executionConfig(config) {
  if (!config || !['pi', 'agy'].includes(config.backend)) throw new Error('Folio backend 须配置为 pi 或 agy。');
  if (Object.keys(config).some(key => !['backend', 'model', 'thinking'].includes(key))) throw new Error('Folio 执行配置仅支持 backend、model、thinking。');
  if (config.backend === 'agy') {
    if (config.thinking !== undefined) throw new Error('thinking 仅适用于 Pi 模型。');
    if (config.model !== undefined && (typeof config.model !== 'string' || !/^gemini-[A-Za-z0-9._-]+$/.test(config.model))) throw new Error('agy model 须使用 agy models 中的 Gemini ID。');
    return { backend: 'agy', ...(config.model ? { model: config.model } : {}) };
  }
  if (typeof config.model !== 'string' || !/^[^/\s]+\/\S+$/.test(config.model)) throw new Error('Pi model 须为 provider/modelId。');
  const thinking = config.thinking ?? 'high';
  if (!['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(thinking)) throw new Error('无效的 Pi thinking level。');
  return { backend: 'pi', model: config.model, thinking };
}

/** One configured transport per conversation; failures never select another backend or model. */
export class FolioExecutionJobs {
  constructor({ name, root, config, provider, createSession }) {
    Object.assign(this, { name, root, config, provider, createSession });
    this.queues = new Map();
    this.active = new Map();
    this.stoppedRuns = new Set();
    this.closed = false;
    mkdirSync(root, { recursive: true });
  }
  directory(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid Folio execution id.');
    return join(this.root, id);
  }
  load(id) { return JSON.parse(readFileSync(join(this.directory(id), 'job.json'), 'utf8')); }
  store(job) { save(join(this.directory(job.id), 'job.json'), JSON.stringify(job, null, 2)); }
  handle(job) {
    return { providerJobId: job.id, state: job.state,
      ...(job.failureCode ? { failureCode: job.failureCode, failureMessage: job.failureMessage } : {}) };
  }
  fail(job, error) {
    job.state = 'failed';
    job.failureCode = error.failureCode ?? error.code ?? 'folio_execution_failed';
    job.failureMessage = String(error.failureMessage ?? error.message ?? error).slice(0, 3500);
    this.store(job);
    return this.handle(job);
  }
  transport() {
    const provider = this.provider();
    if (!provider) throw Object.assign(new Error('agy provider is unavailable.'), { code: 'provider_unavailable' });
    return provider;
  }
  exclusive(id, action) {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(() => action(this.load(id)));
    this.queues.set(id, current);
    return current.finally(() => { if (this.queues.get(id) === current) this.queues.delete(id); });
  }
  start(input) { return this.launch(input); }
  followUp(input) {
    return this.exclusive(input.parentProviderJobId, parent => {
      if (parent.state !== 'completed' || parent.successor) throw new Error('Continue only the latest completed Folio result.');
      if (resolve(input.cwd) !== resolve(parent.input.cwd) || !isDeepStrictEqual(input.options, parent.input.options)) throw new Error('Folio continuation must retain its workspace and execution options.');
      return this.launch(input, parent);
    });
  }
  async launch(input, parent) {
    if (this.closed) throw new Error('Folio executor is closed.');
    const job = { id: randomUUID(), state: 'running', config: parent?.config ?? executionConfig(this.config()),
      input, sessionFile: parent?.sessionFile, stage: 'dispatching' };
    mkdirSync(this.directory(job.id));
    this.store(job);
    if (parent) { parent.successor = job.id; this.store(parent); }
    if (this.stoppedRuns.has(input.runId)) { job.state = 'stopped'; this.store(job); return this.handle(job); }
    if (job.config.backend === 'pi') return this.startPi(job);
    try {
      const provider = this.transport();
      const request = { ...input, options: { ...(job.config.model ? { model: job.config.model } : {}), timeoutMs: TIMEOUT_MS } };
      const child = parent ? await provider.followUp({ ...request, parentProviderJobId: parent.child }) : await provider.start(request);
      job.child = child.providerJobId;
      job.stage = 'observing';
      this.store(job);
      return await this.observeAgy(job, child);
    } catch (error) { return this.fail(job, error); }
  }
  complete(job, reply) {
    if (typeof reply !== 'string' || !reply.trim()) throw new Error('Folio received an empty reply.');
    job.artifactPath = join(this.directory(job.id), 'reply.md');
    save(job.artifactPath, reply);
    job.state = 'completed';
    this.store(job);
    return this.handle(job);
  }
  async observeAgy(job, handle) {
    if (handle.state === 'completed') {
      const result = await this.transport().result(job.child);
      if (result.state !== 'completed') throw new Error('agy completion changed before its result was saved.');
      return this.complete(job, result.artifactPath ? readFileSync(result.artifactPath, 'utf8') : result.output);
    }
    if (terminal(handle.state)) {
      job.state = handle.state;
      if (handle.failureCode) { job.failureCode = handle.failureCode; job.failureMessage = handle.failureMessage; }
      this.store(job);
    }
    return this.handle(job);
  }
  startPi(job) {
    const controller = new AbortController();
    const active = { controller, runId: job.input.runId };
    this.active.set(job.id, active);
    active.finished = Promise.resolve().then(async () => {
      let session;
      const timer = setTimeout(() => controller.abort(new Error('Folio execution deadline exceeded.')), TIMEOUT_MS);
      try {
        controller.signal.throwIfAborted();
        session = await this.createSession({ cwd: job.input.cwd, directory: this.directory(job.id), sessionFile: job.sessionFile, config: job.config, signal: controller.signal });
        const abort = () => { void session.abort(); };
        controller.signal.addEventListener('abort', abort, { once: true });
        try {
          controller.signal.throwIfAborted();
          job.sessionFile = session.sessionFile;
          job.stage = 'observing';
          this.store(job);
          await session.prompt(job.input.prompt);
          controller.signal.throwIfAborted();
          const last = session.messages.filter(message => message.role === 'assistant').at(-1);
          if (!last || last.stopReason !== 'stop') throw new Error(last?.errorMessage ?? `Folio did not finish: ${last?.stopReason ?? 'missing response'}`);
          this.complete(job, last.content.filter(block => block.type === 'text').map(block => block.text).join(''));
        } finally { controller.signal.removeEventListener('abort', abort); }
      } catch (error) {
        if (controller.signal.aborted && (this.closed || this.stoppedRuns.has(job.input.runId))) {
          job.state = 'stopped'; this.store(job);
        } else this.fail(job, controller.signal.aborted ? controller.signal.reason : error);
      } finally {
        clearTimeout(timer);
        try { await session?.dispose(); }
        finally { this.active.delete(job.id); }
      }
    }).catch(error => { this.fail(job, error); });
    return this.handle(job);
  }
  async advance(job, reattach) {
    if (terminal(job.state)) return this.handle(job);
    if (job.config.backend === 'pi') {
      if (!this.active.has(job.id)) return this.fail(job, Object.assign(new Error('Pi execution outcome is unknown; refusing to redispatch.'), { code: 'execution_unknown' }));
      return this.handle(job);
    }
    if (job.stage === 'dispatching') return this.fail(job, Object.assign(new Error('agy dispatch outcome is unknown; refusing to redispatch.'), { code: 'execution_unknown' }));
    try {
      const provider = this.transport();
      return await this.observeAgy(job, await (reattach ? provider.reattach(job.child) : provider.status(job.child)));
    } catch (error) { return this.fail(job, error); }
  }
  status(id) { return this.exclusive(id, job => this.advance(job, false)); }
  reattach(id) { return this.exclusive(id, job => this.advance(job, true)); }
  result(id) {
    return this.exclusive(id, job => ({ ...this.handle(job), ...(job.state === 'completed'
      ? { output: readFileSync(job.artifactPath, 'utf8').trim(), artifactPath: job.artifactPath } : {}) }));
  }
  async cancelRun(runId) {
    this.stoppedRuns.add(runId);
    const active = [...this.active.values()].filter(job => job.runId === runId);
    for (const job of active) job.controller.abort(new Error('Folio stopped.'));
    await Promise.all(active.map(job => job.finished));
  }
  async close() {
    this.closed = true;
    const active = [...this.active.values()];
    for (const job of active) job.controller.abort(new Error('Folio executor closed.'));
    await Promise.all(active.map(job => job.finished));
  }
}

/** Reuse Pi's model registry/auth, but load only research tools and the delegated context. */
export async function createPiSession(sdk, { cwd, directory, sessionFile, config, signal, requireImages = false }, extensionPaths = [], modelRegistry) {
  config = executionConfig(config);
  if (sessionFile && !existsSync(sessionFile)) throw new Error('Saved Folio conversation is missing; refusing to start a fresh one.');
  const settingsManager = sdk.SettingsManager.inMemory({ retry: { enabled: false } });
  const loader = new sdk.DefaultResourceLoader({ cwd, agentDir: sdk.getAgentDir(), settingsManager,
    noExtensions: true, noSkills: true, noContextFiles: true, noPromptTemplates: true,
    additionalExtensionPaths: extensionPaths,
    systemPromptOverride: () => '按本次完整交接中的角色、用户原话、有效决定与材料独立完成受委托的工作。项目与运行环境只读；直接返回完整原稿或已有产物链接，原稿由宿主忠实保存。',
    appendSystemPromptOverride: () => [],
  });
  await loader.reload();
  signal.throwIfAborted();
  const errors = loader.getExtensions().errors;
  if (errors.length) throw new Error(`Folio extensions failed to load: ${JSON.stringify(errors)}`);
  const modelRuntime = await sdk.ModelRuntime.create();
  const separator = config.model.indexOf('/');
  const providerId = config.model.slice(0, separator);
  // Carry extension-registered providers through the public registry API; file-based providers/auth load normally.
  const nativeProvider = modelRegistry?.getRegisteredNativeProvider(providerId);
  const providerConfig = modelRegistry?.getRegisteredProviderConfig(providerId);
  if (nativeProvider) modelRuntime.registerNativeProvider(nativeProvider);
  if (providerConfig) modelRuntime.registerProvider(providerId, providerConfig);
  const model = modelRuntime.getModel(providerId, config.model.slice(separator + 1));
  if (!model) throw new Error(`${config.model} is not registered in Pi.`);
  if (requireImages && !model.input.includes('image')) throw new Error(`${config.model} must support image input for Folio review.`);
  if (!modelRuntime.hasConfiguredAuth(model.provider) && !(await modelRuntime.checkAuth(model.provider))) throw new Error(`${model.provider} has no configured Pi authentication.`);
  const { session } = await sdk.createAgentSession({ cwd, resourceLoader: loader, settingsManager, modelRuntime, model, thinkingLevel: config.thinking,
    tools: ['read', 'bash', 'grep', 'find', 'ls', 'web_enable', 'web_search', 'fetch_content', 'get_search_content', 'source_check'],
    sessionManager: sessionFile ? sdk.SessionManager.open(sessionFile) : sdk.SessionManager.create(cwd, directory),
  });
  const dispose = async () => {
    try { await session.abort(); await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' }); }
    finally { session.dispose(); }
  };
  try {
    signal.throwIfAborted();
    await session.bindExtensions({ mode: 'print', onError: error => { throw error; } });
    if (`${session.model?.provider}/${session.model?.id}` !== config.model) throw new Error('Folio selected an unexpected model.');
    return { sessionFile: session.sessionFile, get messages() { return session.messages; },
      prompt: text => session.prompt(text, { expandPromptTemplates: false }), abort: () => session.abort(), dispose };
  } catch (error) { await dispose(); throw error; }
}
