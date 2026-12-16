import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

function save(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { writeFileSync(temporary, value, 'utf8'); renameSync(temporary, file); }
  finally { rmSync(temporary, { force: true }); }
}
const digest = text => createHash('sha256').update(text).digest('hex');
const terminal = state => !['queued', 'running'].includes(state);

/** Sequences one blind read and its continuation; preserves free-form replies without interpreting them. */
export class FolioReviewJobs {
  constructor({ root, provider, role }) {
    this.name = 'folio-review';
    this.root = root;
    this.provider = provider;
    this.role = role;
    this.queues = new Map();
    mkdirSync(root, { recursive: true });
  }
  file(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid Folio job id.');
    return join(this.root, `${id}.json`);
  }
  load(id) { return JSON.parse(readFileSync(this.file(id), 'utf8')); }
  store(job) { save(this.file(job.id), JSON.stringify(job, null, 2)); }
  handle(job) {
    return { providerJobId: job.id, state: job.state,
      ...(job.failureCode ? { failureCode: job.failureCode, failureMessage: job.failureMessage } : {}) };
  }
  transport() {
    const provider = this.provider();
    if (!provider?.followUp) throw new Error('Folio requires an execution provider with conversation continuation.');
    return provider;
  }
  async start(input) {
    const matches = [...input.prompt.matchAll(/^FOLIO_REVIEW_INPUT=(.+)$/gm)];
    if (matches.length !== 1) throw new Error('Missing or ambiguous Folio review request.');
    const inputFile = JSON.parse(matches[0][1]);
    const request = JSON.parse(readFileSync(inputFile, 'utf8'));
    if (request.phase !== 'review' || !request.screenshots?.length) throw new Error('Invalid Folio review request.');
    const job = { id: randomUUID(), state: 'running', stage: 'starting-first-look', inputFile, request,
      execution: { cwd: input.cwd, runId: input.runId, stepIndex: input.stepIndex, agent: input.agent,
        sessionId: input.sessionId, options: input.options } };
    this.store(job);
    try {
      // Deliberately discard the generic runner prompt: it contains the later input path.
      const prompt = `${this.role}\n\n当前只读取并查看以下实际截图，自由记录第一眼的视觉判断。后续材料由宿主在首读完成后提供。\n${request.screenshots.join('\n')}`;
      const child = await this.transport().start({ ...job.execution, prompt, promptDigest: digest(prompt) });
      job.child = child.providerJobId;
      job.stage = 'first-look';
      this.store(job);
      return this.handle(job);
    } catch (error) { return this.fail(job, error); }
  }
  fail(job, error) {
    const diagnostic = join(this.root, `${job.id}.error.txt`);
    save(diagnostic, String(error?.stack ?? error));
    job.state = 'failed';
    job.failureCode = 'folio-review-failed';
    job.failureMessage = `Folio ${job.stage} 未完成；保持待验，不重新派发。${String(error?.message ?? error).slice(0, 2500)}\n诊断：${diagnostic}`;
    this.store(job);
    return this.handle(job);
  }
  readReply(result, stage) {
    if (result.state !== 'completed') throw new Error(`Folio ${stage}: ${result.state}; ${result.failureCode ?? ''}; ${result.failureMessage ?? ''}`);
    const reply = result.artifactPath ? readFileSync(result.artifactPath, 'utf8') : result.output;
    if (typeof reply !== 'string' || !reply.trim()) throw new Error('Folio received an empty reply.');
    return reply;
  }
  async advance(job, reattach = false) {
    if (terminal(job.state)) return this.handle(job);
    // A crash between recording dispatch intent and its receipt has an unknown outcome; never redispatch.
    if (job.stage.startsWith('starting-')) return this.fail(job, new Error('Dispatch outcome is unknown.'));
    try {
      const provider = this.transport();
      const handle = await (reattach ? provider.reattach(job.child) : provider.status(job.child));
      if (!terminal(handle.state)) return this.handle(job);
      const reply = this.readReply(await provider.result(job.child), job.stage);
      if (job.stage === 'first-look') {
        save(job.request.firstLook, reply);
        job.stage = 'starting-review';
        this.store(job);
        const prompt = `首读已保存；第一印象供对照，不限制后续审查。现在读取交接 ${job.inputFile} 中的目标、全部 UI/UX 原则与 coding standards、有效设计、源码、运行入口和检查结果，按 reviewer 职责全面审查，不限于截图。自主选择有帮助的内容和表达方式，直接返回完整意见或已有产物链接。有原则建议时，提供可单独交付的文档或原文及建议落盘位置，供主 agent 保存后给用户链接；没有则不必写。`;
        const child = await provider.followUp({ ...job.execution, parentProviderJobId: job.child,
          sourceRunId: job.execution.runId, sourceStepIndex: job.execution.stepIndex,
          requestId: randomUUID(), requestDigest: digest(prompt), prompt, promptDigest: digest(prompt) });
        job.child = child.providerJobId;
        job.stage = 'review';
        this.store(job);
      } else {
        save(job.request.output, reply);
        job.state = 'completed';
        this.store(job);
      }
      return this.handle(job);
    } catch (error) { return this.fail(job, error); }
  }
  exclusive(id, action) {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(() => action(this.load(id)));
    this.queues.set(id, current);
    return current.finally(() => { if (this.queues.get(id) === current) this.queues.delete(id); });
  }
  status(id) { return this.exclusive(id, job => this.advance(job)); }
  reattach(id) { return this.exclusive(id, job => this.advance(job, true)); }
  result(id) {
    return this.exclusive(id, job => ({ ...this.handle(job), ...(job.state === 'completed'
      ? { output: readFileSync(job.request.output, 'utf8').trim(), artifactPath: job.request.output } : {}) }));
  }
}
