import { registerHooks } from 'node:module';

// This body runs in the existing QuickJS prelude, not around the user's script.
function outputHelpers() {
  let outputImageSequence = 0;

  function collectOutputImages(value, render) {
    const images = [];
    const references = new Map();
    const rendered = render(value, function (key, member) {
      if (key !== 'data' || typeof member !== 'string') return member;
      // JSON has already applied toJSON and read this property. Inspect data descriptors
      // only: candidate detection must not invoke additional getters on ordinary objects.
      const own = name => Object.getOwnPropertyDescriptor(this, name)?.value;
      if (own('type') !== 'image' || own('data') !== member ||
          !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(own('mimeType'))) return member;
      let reference = references.get(member);
      if (!reference) {
        reference = '[Image ' + (++outputImageSequence) + ']';
        references.set(member, reference);
        images.push({ reference, block: { type: 'image', data: member, mimeType: own('mimeType') } });
      }
      return reference;
    });
    return { text: rendered, images };
  }

  function emitOutputImages(images) {
    for (const { reference, block } of images) {
      output('text', reference);
      image(block);
    }
  }

  function serializeImageReturn(value) {
    const rendered = collectOutputImages(value, (item, replacer) =>
      item === undefined ? undefined : stringify(item, replacer));
    if (!rendered.images.length) return rendered.text;
    output('text', rendered.text);
    emitOutputImages(rendered.images);
    return undefined;
  }

  function emitImageConsole(args) {
    const rendered = args.map(value => {
      if (value instanceof ErrorCtor) return { text: format(value), images: [] };
      try { return collectOutputImages(value, outputText); }
      catch { return { text: String(value), images: [] }; }
    });
    output('console', rendered.map(item => item.text).join(' '));
    for (const item of rendered) emitOutputImages(item.images);
  }
}

// Patch only named output operations in the runtime's source template. Tool arguments,
// store(), native image validation, limits, promises and user source stay native.
function transform(source) {
  const body = outputHelpers.toString();
  const helpers = body.slice(body.indexOf('{') + 1, body.lastIndexOf('}'))
    .replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  const edits = [
    ['\tfunction outputText(value) {', helpers + '\n\tfunction outputText(value, replacer) {'],
    ['\t\tconst json = stringify(value);\n\t\treturn json === undefined ? String(value) : json;',
      '\t\tconst json = stringify(value, replacer);\n\t\treturn json === undefined ? String(value) : json;'],
    ['rendered = outputText(value);', 'rendered = collectOutputImages(value, outputText);'],
    ['output("text", rendered);', 'output("text", rendered.text);\n\t\temitOutputImages(rendered.images);'],
    ['json = serialize(value);', 'json = serializeImageReturn(value);'],
    ['output("console", args.map(format).join(" "));', 'emitImageConsole(args);'],
  ];
  for (const [before] of edits) {
    if (source.split(before).length !== 2) {
      throw new Error('preset codemode image output: incompatible Pi runtime; output hook no longer matches. Update the preset adapter before using this Pi version.');
    }
  }
  for (const [before, after] of edits) source = source.replace(before, () => after);
  return source;
}

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith('/@earendil-works/pi-codemode/dist/runtime/prelude-source.js')) return loaded;
    const source = typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source).toString('utf8');
    return { ...loaded, source: transform(source) };
  },
});
