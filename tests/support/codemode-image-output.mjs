import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { piSdk } from '../../scripts/preset.mjs';

const [mode, workspace] = process.argv.slice(2);
const sdk = await piSdk();
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const otherPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAH8EgAF//4vHhgAAAABJRU5ErkJggg==';
const picture = { type: 'image', data: png, mimeType: 'image/png' };
const body = result => result.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
const pictures = result => result.content.filter(block => block.type === 'image');
const agentDir = path.join(workspace, mode);
fs.mkdirSync(agentDir, { recursive: true });
fs.writeFileSync(path.join(workspace, 'pixel.png'), Buffer.from(png, 'base64'));
let calls = 0;
let large;

// A valid PNG with a large ancillary tEXt chunk; no image service or model is used.
function largePicture() {
  if (large) return large;
  const bytes = Buffer.from(png, 'base64');
  const data = Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(6_400_000, 120)]);
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write('tEXt', 4);
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  large = { ...picture, data: Buffer.concat([bytes.subarray(0, -12), chunk, bytes.subarray(-12)]).toString('base64') };
  return large;
}

const settingsManager = sdk.SettingsManager.inMemory({ defaultTools: ['read', 'codemode'] });
const loader = new sdk.DefaultResourceLoader({ cwd: workspace, agentDir, settingsManager,
  noExtensions: true, noSkills: true, noContextFiles: true,
  extensionFactories: [
    { name: 'codemode', factory: sdk.createCodemodeExtension(), replaceable: true },
    pi => pi.registerTool({ name: 'fixture', label: 'fixture', description: 'Structured image fixture',
      parameters: { type: 'object', properties: { kind: { type: 'string' }, value: {} } }, outputSchema: { type: 'object' },
      execute: async (_id, { kind, value }) => {
        calls++;
        let result = picture;
        if (kind === 'echo') result = value;
        if (kind === 'mixed') result = {
          content: [
            { ...picture, id: 'A', width: 123, annotations: { audience: ['user'], priority: 0.5 }, _meta: { source: 'A' } },
            { type: 'text', text: 'description of preceding image' },
            { ...picture, data: otherPng, id: 'B', _meta: { source: 'B' } },
          ], isError: false, structuredContent: { width: 1 }, _meta: { job: 'mixed' },
        };
        if (kind === 'large') result = { content: [largePicture()], structuredContent: { original: largePicture() }, isError: false };
        return { content: [{ type: 'text', text: 'fixture' }], structuredContent: result, details: undefined };
      },
    }),
  ],
});
await loader.reload();
assert.deepEqual(loader.getExtensions().errors, []);
const { session } = await sdk.createAgentSession({ cwd: workspace, agentDir, settingsManager,
  resourceLoader: loader, sessionManager: sdk.SessionManager.inMemory(workspace) });
const checks = [];
async function call(code, signal = new AbortController().signal) {
  const input = Object.freeze({ code }), id = randomUUID();
  const message = { role: 'assistant', content: [{ type: 'toolCall', id, name: 'codemode', arguments: input }],
    api: 'openai-codex-responses', provider: 'openai-codex', model: 'fixture', stopReason: 'toolUse', timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
  session.sessionManager.appendMessage(message);
  session.agent.state.messages.push(message);
  const prefix = JSON.stringify(session.sessionManager.getEntries()).slice(0, -1);
  await session.extensionRunner.emitToolCall({ type: 'tool_call', toolName: 'codemode', toolCallId: id, input });
  const result = await session.agent.state.tools.find(tool => tool.name === 'codemode').execute(id, input, signal);
  assert.equal(input.code, code);
  assert.ok(JSON.stringify(session.sessionManager.getEntries()).startsWith(prefix), 'Historical prefix changed');
  for (const match of body(result).matchAll(/\[Image saved to (.+?) \(/g)) fs.rmSync(match[1], { force: true });
  if (result.details?.fullOutputPath) fs.rmSync(result.details.fullOutputPath, { force: true });
  return result;
}
function shown(result, count = 1) {
  assert.notEqual(result.isError, true, body(result).slice(-1800));
  assert.equal(pictures(result).length, count);
  assert.ok(!body(result).includes('iVBORw0KGgo'), 'Image data was serialized as text');
}
try {
  await session.bindExtensions({ mode: 'print', onError: error => { throw error; } });
  const contract = session.agent.state.tools.map(({ name, description, parameters, constrainedSampling }) =>
    ({ name, description, parameters, constrainedSampling }));
  const imageCode = 'text(await tools.fixture({}));';
  const direct = await call(imageCode);
  if (mode === 'baseline') {
    assert.equal(pictures(direct).length, 0);
    assert.ok(body(direct).includes(png));
  } else shown(direct);

  const before = calls;
  await call('Promise.resolve().then(()=>0).then(()=>0).then(()=>tools.fixture({})); return "done";');
  assert.equal(calls, before, 'Output adapter changed unawaited tool execution');
  checks.push('direct image output; unchanged end-of-script tool boundary');
  if (mode === 'inherited') {
    console.log(JSON.stringify({ checks }));
  } else {
    const ordinary = [];
    for (const code of [
      'text("plain"); text({answer:42}); return "done";',
      'const text = value => value + 1; return text(41);',
      'var text; return typeof text;',
      'const emit = text; emit("alias"); text(globalThis.text === text);',
      'text = value => console.log("replacement",value); text("hello");',
      '"use strict"; text = () => {}; text("hello");',
      'text({toJSON(){return "plain"}, get content(){throw Error("unexpected getter")}});',
      'let n=0; const v={get data(){n++;return "ordinary";}, get type(){n++;return "not an image";}}; text(v); text(n);',
      'text({type:"image",data:"pending",mimeType:"application/json",status:"not image bytes"}); text("after");',
      'const q=[]; Promise.resolve().then(()=>q.push(1)).then(()=>q.push(2)).then(()=>text(q)); return "done";',
      'text(1);\nconst = 2;',
      'throw Error("marker");',
      '// @options: {}\nthrow Error("marker");',
      'console.log(undefined,null,42n,{ok:true}); console.error(Error("plain error"));',
      'let n=0; console.log({toJSON(){n++;throw Error("fallback");}}); text(n);',
      'const v={};v.self=v;console.log(v);text("after");',
      'store("answer",42); text(load("answer")); exit();',
      '// @options: {"timeout_ms": 200}\nwhile(true) {}',
    ]) {
      const result = await call(code);
      ordinary.push({ code, isError: result.isError === true,
        text: body(result).replace(/Wall time [\d.]+ seconds/g, 'Wall time <elapsed>'),
        calls: result.details.calls.map(({ name, status }) => ({ name, status })) });
    }
    for (const code of ['', '// @options: {}', 'text(1);\n// @options: {}']) {
      await assert.rejects(() => call(code), { name: 'CodemodeSourceError' });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('fixture cancel')), 150);
    const aborted = await call('while(true) {}', controller.signal);
    clearTimeout(timer);
    assert.equal(aborted.isError, true);
    assert.match(body(aborted), /Script aborted: fixture cancel/);
    checks.push('native source validation, deadline and cancellation');

    if (mode !== 'baseline') {
      shown(await call('text(await tools.read({path:"pixel.png"}));'));
      const alias = await call('const emit=text; emit(await tools.fixture({}));');
      shown(alias);
      for (const code of [
        'text(await Promise.all([tools.fixture({}),tools.fixture({})]));',
        'const r=await Promise.allSettled([tools.fixture({})]);r.forEach((v,i)=>text({i,...v}));',
        'text((await tools.fixture({kind:"mixed"})).content);',
        'return {payload: await tools.fixture({})};',
        'console.log("picture", {payload: await tools.fixture({})});',
      ]) shown(await call(code), code.includes('mixed') ? 2 : 1);
      checks.push('read, aliases, arrays, settled wrappers, content arrays, return and console');

      const mixed = await call('text(await tools.fixture({kind:"mixed"}));');
      shown(mixed, 2);
      const text = body(mixed);
      for (const expected of ['"id":"A"', '"width":123', '"annotations"', '"source":"A"', '"source":"B"', '"isError":false', '"job":"mixed"']) assert.ok(text.includes(expected), expected);
      const refs = [...text.matchAll(/"data":"(\[Image \d+\])"/g)].map(match => match[1]);
      assert.equal(refs.length, 2);
      assert.notEqual(refs[0], refs[1]);
      assert.ok(text.indexOf(refs[0]) < text.indexOf('description of preceding image'));
      assert.ok(text.indexOf('description of preceding image') < text.indexOf(refs[1]));
      assert.equal(pictures(mixed)[0].data, png);
      assert.equal(pictures(mixed)[1].data, otherPng);
      for (let index = 0; index < 2; index++) {
        const position = mixed.content.findIndex(block => block === pictures(mixed)[index]);
        assert.ok(mixed.content[position - 1].text.includes(refs[index]), 'Image label must identify the corresponding position');
      }
      checks.push('ordered image references and per-image metadata');

      const largeResult = await call('text(await tools.fixture({kind:"large"}));');
      shown(largeResult);
      assert.ok(pictures(largeResult)[0].data === largePicture().data);
      assert.ok(body(largeResult).length < 1000);
      checks.push('large duplicated MCP image bypasses text inflation without losing metadata');

      const payload = await call('const p=await tools.fixture({}); store("p",p); const v=await tools.fixture({kind:"echo",value:p}); text(v.data===p.data); image(v);');
      shown(payload);
      assert.match(body(payload), /true/);
      shown(await call('text(load("p"));'));
      const encoded = await call('text(JSON.stringify(await tools.fixture({})));');
      assert.equal(pictures(encoded).length, 0);
      assert.ok(body(encoded).includes(png));
      checks.push('tool arguments and store retain original bytes; serialized strings are left alone');

      const invalid = await call('text({type:"image",data:"broken",mimeType:"image/png"});');
      assert.equal(invalid.isError, true);
      assert.match(body(invalid), /not valid base64/);
      const partial = await call('text(await tools.fixture({})); throw Error("after image");');
      assert.equal(partial.isError, true);
      assert.equal(pictures(partial).length, 1);
      assert.match(body(partial), /after image/);
      checks.push('native image validation and partial output on failure');
    }
    console.log(JSON.stringify({ ordinary, contract, systemPrompt: session.systemPrompt, checks }));
  }
} finally {
  await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
  session.dispose();
}
