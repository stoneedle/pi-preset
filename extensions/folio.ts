import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Type } from 'typebox';
import { StringEnum } from '@earendil-works/pi-ai';
import * as sdk from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { RuntimeAgentDefinition, RuntimeAgentRegistrationRequest } from '../packages/pi-subagents/src/api/agents.ts';
import { getExternalJobProvider, registerExternalJobProvider } from '../packages/pi-subagents/src/api/external-job-provider.ts';
import { FolioReviewJobs } from '../skills/folio/scripts/review-job.mjs';
import { FolioExecutionJobs, createPiSession } from '../skills/folio/scripts/execution-job.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reference = join(root, 'skills', 'folio', 'references');
const read = (path: string) => readFileSync(path, 'utf8').trim();
const roles = { design: 'folio-designer', review: 'folio-reviewer' } as const;
type Phase = keyof typeof roles;

function existingFile(path: string, cwd: string) {
  const file = realpathSync(resolve(cwd, path));
  if (!statSync(file).isFile()) throw new Error(`材料须为现有文件：${path}`);
  return file;
}

function principleSources(projectRoot: string, files: string[], extra: string[], phase: Phase) {
  const directories = new Set([projectRoot]);
  for (const file of files) {
    let directory = dirname(file);
    while (true) {
      const path = relative(projectRoot, directory);
      if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) break;
      directories.add(directory);
      if (directory === projectRoot) break;
      directory = dirname(directory);
    }
  }
  const names = ['AGENTS.md', 'DESIGN.md', ...(phase === 'review' ? ['CODING_STANDARDS.md', 'CONTRIBUTING.md'] : [])];
  const projectFiles = [...directories].sort((a, b) => a.length - b.length).flatMap(directory =>
    names.map(name => join(directory, name)).filter(file => existsSync(file) && statSync(file).isFile()));
  return [...new Set([join(root, 'references', 'frontend-principles.md'), join(reference, 'taste.md'), join(reference, 'visual-baseline.md'), ...projectFiles, ...extra].map(file => realpathSync(file)))];
}

export default function folio(pi: ExtensionAPI) {
  let registrations: { dispose(): void }[] = [];
  let ready = false;
  let executionJobs: FolioExecutionJobs[] = [];
  const unsubscribeReady = pi.events.on('subagents:rpc:v1:ready', () => { ready = true; });
  const clear = () => { registrations.forEach(r => r.dispose()); registrations = []; };

  pi.on('session_start', async (_event, ctx) => {
    await Promise.all(executionJobs.map(jobs => jobs.close()));
    clear();
    const settings = pi.getSettings() as { subagents?: { defaultExtensions?: string[] }; folio?: { designer?: unknown; reviewer?: unknown } };
    const extensionPaths = (settings.subagents?.defaultExtensions ?? [])
      .map(path => path.startsWith('~/') ? join(homedir(), path.slice(2)) : resolve(root, path));
    executionJobs = ['designer', 'reviewer'].map(role => new FolioExecutionJobs({
      name: role === 'designer' ? 'folio-design' : 'folio-review-execution',
      root: join(tmpdir(), 'pi-folio-executions', role),
      config: () => settings.folio?.[role as 'designer' | 'reviewer'],
      provider: () => getExternalJobProvider('agy'),
      createSession: launch => createPiSession(sdk, { ...launch, requireImages: role === 'reviewer' }, extensionPaths, ctx.modelRegistry),
    }));
    const [designJobs, reviewExecution] = executionJobs;
    registrations.push({ dispose: registerExternalJobProvider(designJobs) });
    const offStop = pi.events.on('subagent:child-status', async (event: any) => {
      if (event.status === 'stopping' || event.status === 'stopped') await Promise.all(executionJobs.map(jobs => jobs.cancelRun(event.childRunId ?? event.runId)));
    });
    const offTerminal = pi.events.on('subagent:process-terminal', async (event: any) => {
      if (event.state === 'observed') await Promise.all(executionJobs.map(jobs => jobs.cancelRun(event.runId)));
    });
    registrations.push({ dispose() { offStop(); offTerminal(); } });
    const collaboration = read(join(root, 'packages', 'agy-gemini', 'collaboration.md'));
    const reviewJobs = new FolioReviewJobs({ root: join(tmpdir(), 'pi-folio-jobs'),
      provider: () => reviewExecution, role: read(join(reference, 'reviewer.md')) });
    registrations.push({ dispose: registerExternalJobProvider(reviewJobs) });
    for (const [phase, role] of [['design', 'designer'], ['review', 'reviewer']] as const) {
      const definition: RuntimeAgentDefinition = {
        description: `Folio ${phase === 'design' ? '未定设计' : '正式界面一次性 fresh 审阅'}；通过 folio_handoff 接收说明与现有材料。`,
        systemPrompt: [...(phase === 'design' ? [collaboration] : []), read(join(reference, `${role}.md`))].join('\n\n'),
        systemPromptMode: 'replace', inheritProjectContext: false, inheritGlobalContext: false, inheritSkills: false,
        defaultContext: 'fresh', defaultAsync: true, acceptanceRole: 'read-only',
        runner: { type: 'external-job', provider: phase === 'review' ? 'folio-review' : 'folio-design' },
      };
      const request: RuntimeAgentRegistrationRequest = { version: 1, name: roles[phase], definition };
      pi.events.emit('pi-subagents:runtime-agent-register:v1', request);
      if (!request.result) throw new Error('Folio 需要已加载的 pi-subagents。');
      if (!request.result.ok) throw request.result.error;
      registrations.push(request.result.registration);
    }
  });

  function rpc(requestId: string, params: Record<string, unknown>, signal?: AbortSignal) {
    return new Promise<any>((resolveReply, reject) => {
      const finish = (error?: Error, value?: unknown) => {
        off(); signal?.removeEventListener('abort', abort);
        if (error) reject(error); else resolveReply(value);
      };
      const abort = () => finish(new Error(`交接等待已取消；任务可能仍在执行，保留 requestId=${requestId}，不要重复派发。`));
      const off = pi.events.on(`subagents:rpc:v1:reply:${requestId}`, (reply: any) => finish(undefined, reply));
      if (signal?.aborted) { abort(); return; }
      signal?.addEventListener('abort', abort, { once: true });
      pi.events.emit('subagents:rpc:v1:request', { version: 1, requestId, method: 'spawn', params });
    });
  }

  pi.registerTool({
    name: 'folio_handoff', label: 'Folio', exposure: 'deferred', executionMode: 'sequential',
    description: '向 designer 交接设计，或对正式实现做一次 fresh 全面 UI/UX 审阅。先盲读截图，再结合源码与交互检查方案、文案、动效、视觉及 coding standards；不裁定业务规则。自动收集规范，原稿由现有 runner 保存；返回后台 run，接单不等于完成。',
    parameters: Type.Object({
      phase: StringEnum(['design', 'review'] as const),
      brief: Type.String({ description: '本次页面目标、用户原话与有效决定、必要事实；审阅时附运行与交互入口、已有自测结果及未验证范围。' }),
      materials: Type.Optional(Type.Array(Type.String(), { description: '现有设计稿、项目规范、源码、交互记录或检查结果的文件路径；直接引用，无需重写材料包。' })),
      principles: Type.Optional(Type.Array(Type.String(), { description: '额外适用的规范文件。自动附上全局原则、品味及项目沿途的 AGENTS.md／DESIGN.md；review 另附 CODING_STANDARDS.md／CONTRIBUTING.md。' })),
      implementation: Type.Optional(Type.String({ description: 'review 必填：已实现的正式页面入口源码文件。原型与生成图不属于正式实现。' })),
      screenshots: Type.Optional(Type.Array(Type.String(), { description: 'review 必填：你自测时保存的实际页面截图路径，沿用原位置；不传 imagegen 图片。' })),
      projectRoot: Type.Optional(Type.String({ description: '项目目录，默认当前工作目录；文件相对路径均以此解析。' })),
    }),
    async execute(_id, args, signal, _update, ctx) {
      if (signal?.aborted) throw new Error('交接已取消，尚未派发，不消耗审阅轮次。');
      const phase: Phase = args.phase;
      if (!(phase in roles)) throw new Error('Folio 只派发 design／review；原型、生图和自测由你直接完成。');
      if (!args.brief.trim()) throw new Error('brief 须说明本次问题与有效决定。');
      if (!ready) throw new Error('pi-subagents RPC 尚未就绪；停止该分支并报告。');
      const projectRoot = realpathSync(resolve(ctx.cwd, args.projectRoot ?? '.'));
      const materials = [...new Set((args.materials ?? []).map(path => existingFile(path, projectRoot)))];
      const implementation = args.implementation ? existingFile(args.implementation, projectRoot) : undefined;
      const screenshots = [...new Set((args.screenshots ?? []).map(path => existingFile(path, projectRoot)))];
      if (phase === 'review' && (!implementation || !screenshots.length)) throw new Error('正式界面审阅需要 implementation 与实际页面 screenshots；原型和生成图直接交用户。');
      if (screenshots.some(path => !/\.(png|jpe?g|webp|gif|bmp)$/i.test(path))) throw new Error('screenshots 须为实际页面图片文件。');
      const sources = principleSources(projectRoot, [...materials, ...(implementation ? [implementation] : [])],
        (args.principles ?? []).map(path => existingFile(path, projectRoot)), phase);
      const directory = join(tmpdir(), 'pi-folio', ctx.sessionManager.getSessionId());
      const reviewKey = createHash('sha256').update(implementation ?? '').digest('hex');
      const marker = join(directory, `${reviewKey}.review.json`);
      return sdk.withFileMutationQueue(marker, async () => {
        if (signal?.aborted) throw new Error('交接已取消，尚未派发，不消耗审阅轮次。');
        const reviewed = ctx.sessionManager.getEntries().some(entry => entry.type === 'custom'
          && entry.customType === 'folio-review-dispatched' && (entry.data as any)?.implementation === implementation);
        if (phase === 'review' && (reviewed || existsSync(marker))) throw new Error(`本页已登记本轮审阅；先核对 ${marker} 及原 run 的状态。报告完整才可修复交付；失败或结果不明保持待验，不重新派发。`);
        const requestId = randomUUID();
        const runDirectory = join(directory, requestId);
        mkdirSync(runDirectory, { recursive: true });
        const input = join(runDirectory, 'input.json');
        const output = phase === 'review' ? join(runDirectory, 'review.md') : undefined;
        const firstLook = phase === 'review' ? join(runDirectory, 'first-look.md') : undefined;
        const suggestions = phase === 'review' ? join(runDirectory, 'principle-suggestions.md') : undefined;
        writeFileSync(input, JSON.stringify({
          phase, brief: args.brief, projectRoot, materials, implementation, screenshots, firstLook, suggestions, output,
          principleSources: sources,
          visualBaseline: join(reference, 'visual-baseline.md'),
          ...(phase === 'design' ? { designQuality: join(reference, 'design-quality.md') } : {}),
          ...(phase === 'review' ? { learningGuide: join(root, 'references', 'design-principle-writing.md') } : {}),
        }, null, 2) + '\n', 'utf8');
        if (phase === 'review') writeFileSync(marker, JSON.stringify({ requestId, implementation }, null, 2), { encoding: 'utf8', flag: 'wx' });
        const reply = await rpc(requestId, {
          agent: roles[phase], task: phase === 'review'
            ? `FOLIO_REVIEW_INPUT=${JSON.stringify(input)}`
            : `读取本次交接 ${input}，自行查阅必要上下文并完成设计，自主选择合适形式交付原稿或已有产物链接。`,
          cwd: projectRoot, async: true, context: 'fresh', output: false,
        }, signal);
        if (!reply.success) {
          if (phase === 'review') unlinkSync(marker); // Admission was rejected; no review was launched.
          throw new Error(`Folio 交接被拒绝，requestId=${requestId}，input=${input}，output=${output}：${reply.error?.message ?? JSON.stringify(reply.error)}`);
        }
        if (phase === 'review') {
          writeFileSync(marker, JSON.stringify({ requestId, implementation, state: 'accepted', run: reply.data }, null, 2), 'utf8');
          pi.appendEntry('folio-review-dispatched', { implementation, requestId });
        }
        return { content: [{ type: 'text', text: JSON.stringify({ phase, input, output, firstLook, suggestions, ...reply.data }) }], details: { phase, requestId, input, output, firstLook, suggestions, ...reply.data } };
      });
    },
  });

  pi.on('tool_call', event => {
    if (event.toolName !== 'subagent') return;
    const input = event.input as any;
    const calls = [input, ...(input.tasks ?? []), ...(input.chain ?? []).flatMap((step: any) => step.parallel ?? [step])];
    if (calls.some((call: any) => Object.values(roles).includes(call.agent))) return { block: true, reason: 'Folio 角色通过 folio_handoff 接收材料与身份；reviewer始终fresh且只审一次。' };
  });
  pi.on('session_shutdown', async () => { await Promise.all(executionJobs.map(jobs => jobs.close())); executionJobs = []; clear(); unsubscribeReady(); ready = false; });
}
