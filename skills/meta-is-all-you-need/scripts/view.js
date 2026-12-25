'use strict';
const data = JSON.parse(document.getElementById('data').textContent);
const $ = (s) => document.querySelector(s);
const main = $('main'),
  root = document.documentElement;
const narrow = () => matchMedia('(max-width:800px)').matches;
let mode = narrow() ? 'inline' : 'split',
  size = 15,
  active,
  stops = [],
  visible = [];
function el(parent, tag, cls = '', text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
function button(parent, label, fn, cls = '') {
  const b = el(parent, 'button', cls, label);
  b.onclick = fn;
  return b;
}
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const tokens = (text) => Array.from(segmenter.segment(text), (part) => part.segment);
const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const clean = (line) => line.replace(/\r?\n$/, '');
const files = data.changes.map((file, index) => {
  const left = lines(file.before),
    right = lines(file.after);
  const blocks = [];
  let a = 0,
    b = 0,
    plus = 0,
    minus = 0;
  for (const part of Diff.diffArrays(left, right)) {
    const changed = !!(part.removed || part.added);
    let block = blocks.at(-1);
    if (!changed || !block?.changed) {
      block = { a, b, old: [], now: [], changed };
      blocks.push(block);
    }
    if (!part.added) {
      block.old = part.value;
      a += part.count;
    }
    if (!part.removed) {
      block.now = part.value;
      b += part.count;
    }
    if (part.added) plus += part.count;
    if (part.removed) minus += part.count;
  }
  return {
    ...file,
    blocks,
    plus,
    minus,
    id: 'f' + String(index + 1).padStart(2, '0'),
    prose: /\.(md|mdx|txt|markdown)$/i.test(file.name),
    seen: new Set(),
    expanded: new Set(),
  };
});
// Preserve every source character. Highlight only the unequal tokens in a paired line.
function highlights(x, y) {
  if (x === undefined || y === undefined || x === y || x.length + y.length > 16000) return;
  const parts = Diff.diffArrays(tokens(clean(x)), tokens(clean(y)), { maxEditLength: 500 });
  if (!parts) return;
  const shared = parts
    .filter((p) => !p.added && !p.removed)
    .map((p) => p.value.join(''))
    .join('')
    .trim();
  if (shared.length < Math.min(x.length, y.length) * 0.22) return;
  return parts;
}
function cell(row, line, n, kind, parts, other) {
  const c = el(row, 'div', 'cell ' + kind);
  if (line === undefined) return;
  const sign = kind === 'add' ? '+' : kind === 'remove' ? '−' : ' ';
  el(c, 'i', '', n + ' ' + sign);
  const span = el(c, 'span');
  if (parts) {
    for (const p of parts) {
      if (kind === 'add' ? p.removed : p.added) continue;
      const text = p.value.join('');
      if (p.removed || p.added) el(span, 'mark', '', text);
      else span.append(text);
    }
  } else span.append(clean(line));
  if (!line.endsWith('\n')) el(span, 'small', 'muted', ' ⟨末尾无换行⟩');
  else if (other !== undefined && line.endsWith('\r\n') !== other.endsWith('\r\n'))
    el(span, 'mark', '', line.endsWith('\r\n') ? ' CRLF' : ' LF');
}
function context(parent, file, block, index) {
  const { old, a, b } = block;
  const full =
    mode === 'full' || mode === 'preview' || file.expanded.has(index) || file.status === '移动';
  let start = index ? 3 : 0,
    end = index === file.blocks.length - 1 ? old.length : old.length - 3;
  if (file.prose) {
    while (start > 0 && start < Math.min(12, old.length) && old[start].trim()) start++;
    while (end > Math.max(0, old.length - 12) && old[end - 1].trim()) end--;
  }
  for (let i = 0; i < old.length; i++) {
    if (!full && i === start && end - start > (index === 0 ? 1 : 4)) {
      const heading = old
        .slice(start, end)
        .reverse()
        .find((l) => /^#{1,6} |^\s*(?:export )?(?:async )?(?:function|class) /.test(l));
      button(
        parent,
        `↕ 展开 ${end - start} 行未改内容${heading ? '　·　' + heading.trim().slice(0, 90) : ''}`,
        () => {
          file.expanded.add(index);
          redraw();
        },
        'gap',
      );
      i = end - 1;
      continue;
    }
    const row = el(parent, 'div', 'row');
    if (mode === 'split') cell(row, old[i], a + i + 1, '');
    cell(row, old[i], b + i + 1, '');
  }
}
// Match lines in source order. A shared rule name outweighs incidental shared words.
function align(old, now) {
  const rows = [];
  const add = (i, j) => rows.push({ i, j, parts: highlights(old[i], now[j]) });
  const m = old.length,
    n = now.length;
  if (!m || !n || m * n > 12000) {
    for (let i = 0; i < m; i++) add(i, null);
    for (let j = 0; j < n; j++) add(null, j);
    return rows;
  }
  function signature(line) {
    const title = line.match(/\*\*([^*（(：:]+)|^#+\s+(.+)/);
    const words = tokens(line).filter((w) => /[\p{L}\p{N}]/u.test(w));
    return { title: title?.[1] || title?.[2], words: new Set(words) };
  }
  const l = old.map(signature),
    r = now.map(signature);
  const scores = Array.from({ length: m + 1 }, () => new Float64Array(n + 1));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--) {
      const x = l[i],
        y = r[j];
      let common = 0;
      for (const word of x.words) if (y.words.has(word)) common++;
      const similarity = (2 * common) / (x.words.size + y.words.size || 1);
      const weight =
        x.title && y.title
          ? x.title === y.title
            ? 3
            : 0
          : clean(old[i]) === clean(now[j])
            ? 1
            : similarity >= 0.32
              ? similarity
              : 0;
      scores[i][j] = Math.max(scores[i + 1][j], scores[i][j + 1], scores[i + 1][j + 1] + weight);
    }
  let i = 0,
    j = 0;
  while (i < m || j < n) {
    if (j === n || (i < m && scores[i][j] === scores[i + 1][j])) add(i++, null);
    else if (i === m || scores[i][j] === scores[i][j + 1]) add(null, j++);
    else add(i++, j++);
  }
  return rows;
}
function changed(parent, file, block) {
  const { old, now, a, b } = block;
  const group = el(parent, 'div', 'change');
  group.dataset.line = b + 1;
  const full = mode === 'full' || mode === 'preview';
  const pairs = (block.pairs ??= align(old, now));
  function side(row, { i, j, parts }, left) {
    cell(
      row,
      left ? old[i] : now[j],
      left ? a + i + 1 : b + j + 1,
      left ? 'remove' : 'add',
      parts,
      left ? now[j] : old[i],
    );
  }
  if (mode === 'split' && file.status !== '新增' && file.status !== '删除') {
    for (const pair of pairs) {
      const row = el(group, 'div', 'row');
      side(row, pair, true);
      side(row, pair, false);
    }
  } else {
    if (!full || file.status === '删除')
      for (const pair of pairs) if (pair.i !== null) side(el(group, 'div', 'row'), pair, true);
    for (const pair of pairs) if (pair.j !== null) side(el(group, 'div', 'row'), pair, false);
    if (!group.childElementCount) el(group, 'div', 'muted', `　− 此处删除 ${old.length} 行`);
  }
}
function renderFile(file) {
  const article = (file.article = el(main, 'article', file.prose ? 'prose' : ''));
  article.id = file.id;
  if (['新增', '删除'].includes(file.status)) article.classList.add('single');
  const bar = el(article, 'div', 'bar');
  el(bar, 'span', 'muted', file.status);
  const name = el(bar, 'div', 'name');
  if (file.from) el(name, 'small', '', file.from + ' → ');
  name.append(file.name);
  if (mode === 'split' && !article.classList.contains('single') && !file.from)
    el(bar, 'small', 'muted', '左  修改前　│　右  修改后');
  if (file.status === '移动') el(bar, 'span', 'muted', '内容相同');
  if (file.plus) el(bar, 'span', 'plus', '+' + file.plus);
  if (file.minus) el(bar, 'span', 'minus', '−' + file.minus);
  if (file.note)
    button(bar, '旁注', () => {
      note.hidden = !note.hidden;
      map();
      track();
    });
  const confirm = button(bar, file.confirmed ? '✓ 已确认' : '确认', () => {
    file.confirmed = !file.confirmed;
    confirm.textContent = file.confirmed ? '✓ 已确认' : '确认';
    badge(file);
  });
  const note = el(article, 'div', 'note', file.note);
  note.hidden = true;
  if (file.status === '移动' && (mode === 'split' || mode === 'inline')) {
    button(bar, '看全文', () => {
      mode = 'full';
      redraw();
    });
  } else if (mode === 'preview' && file.prose) {
    const preview = el(article, 'div', 'preview');
    preview.innerHTML = DOMPurify.sanitize(
      marked.parse(file.status === '删除' ? file.before : file.after),
      {
        USE_PROFILES: { html: true },
        FORBID_TAGS: ['style', 'form', 'input', 'button', 'img', 'video', 'audio'],
        ALLOWED_ATTR: ['colspan', 'rowspan'],
      },
    );
  } else {
    file.blocks.forEach((block, i) =>
      block.changed ? changed(article, file, block) : context(article, file, block, i),
    );
  }
  if (!file.blocks.length) el(article, 'p', 'muted', '　空文件');
  file.targets = [...article.querySelectorAll('.change')];
  if (!file.targets.length) file.targets = [article];
  file.targets.forEach((node, i) => stops.push({ file, node, i }));
}
function badge(file) {
  file.badge.textContent = file.confirmed
    ? '✓'
    : !file.visited
      ? '○'
      : file.seen.size === Math.max(1, file.blocks.filter((b) => b.changed).length)
        ? '●'
        : '◐';
}
function directory() {
  $('nav').replaceChildren();
  const dirs = new Map([['', $('nav')]]);
  for (const f of visible) {
    const parts = f.name.split('/'),
      name = parts.pop();
    let path = '',
      parent = $('nav');
    for (const part of parts) {
      path += '/' + part;
      if (!dirs.has(path)) {
        const d = el(parent, 'details');
        d.open = true;
        el(d, 'summary', '', part);
        dirs.set(path, d);
      }
      parent = dirs.get(path);
    }
    f.link = button(
      parent,
      '',
      () => {
        if (narrow()) root.classList.add('hidden');
        jump(f);
      },
      'path',
    );
    f.link.title = [f.from, f.name].filter(Boolean).join(' → ');
    f.badge = el(f.link, 'small');
    badge(f);
    el(f.link, 'span', '', name);
    if (f.from) el(f.link, 'small', 'muted', '↗');
    if (f.plus) el(f.link, 'small', 'plus', '+' + f.plus);
    if (f.minus) el(f.link, 'small', 'minus', '−' + f.minus);
  }
  for (const d of [...$('nav').querySelectorAll('details')].reverse()) {
    const child = d.lastElementChild;
    if (d.children.length === 2 && child.tagName === 'DETAILS') {
      d.firstChild.append('/' + child.firstChild.textContent);
      child.firstChild.remove();
      child.replaceWith(...child.childNodes);
    }
  }
}
let current;
function jump(file) {
  if (file === current) return;
  if (current) {
    current.scroll = main.scrollTop;
    current.lastMode = mode;
    current.link.classList.remove('active');
    current.link.removeAttribute('aria-current');
  }
  current = file;
  file.link.classList.add('active');
  file.link.setAttribute('aria-current', 'page');
  history.replaceState(null, '', '#' + file.id);
  redraw(false);
  if (file.lastMode === mode) main.scrollTop = file.scroll;
  track();
}
function filterFiles() {
  const q = $('#query').value.toLowerCase(),
    filter = $('#filter').value;
  visible = files.filter(
    (f) =>
      (!filter || filter === f.status) && [f.name, f.from].some((p) => p?.toLowerCase().includes(q)),
  );
  directory();
  if (current) {
    current.link.classList.add('active');
    current.link.setAttribute('aria-current', 'page');
  }
  $('#counts').textContent =
    `${visible.length} / ${files.length} 文件　+${visible.reduce((v, f) => v + f.plus, 0)}  −${visible.reduce((v, f) => v + f.minus, 0)}`;
  if (!visible.length) el($('nav'), 'div', 'muted', '没有匹配的文件');
}
function redraw(keep = true) {
  const atStart = main.scrollTop === 0;
  const ratio = keep ? main.scrollTop / current.article.offsetHeight : 0;
  const old = keep && stops.find((s) => s.node.offsetTop + s.node.offsetHeight > main.scrollTop + 48);
  const delta = old ? old.node.offsetTop - main.scrollTop : 0;
  main.replaceChildren();
  main.classList.toggle('single', mode !== 'split');
  main.classList.toggle('comparison', mode === 'split' || mode === 'inline');
  stops = [];
  active = null;
  renderFile(current);
  for (const b of $('#modes').children) b.setAttribute('aria-pressed', b.dataset.mode === mode);
  main.scrollTop = current ? current.article.offsetTop + ratio * current.article.offsetHeight : 0;
  if (
    old &&
    old.file === current &&
    old.file.targets[old.i] &&
    delta >= 0 &&
    delta < main.clientHeight &&
    old.node.classList.contains('change') &&
    current.targets[old.i].classList.contains('change')
  )
    main.scrollTop = current.targets[old.i].offsetTop - delta;
  if (atStart) main.scrollTop = 0;
  map();
  track();
}
function map() {
  const rail = $('#map');
  rail.replaceChildren();
  for (const s of stops) {
    const tick = el(rail, 'b');
    tick.style.top = (s.node.offsetTop / main.scrollHeight) * 100 + '%';
    tick.style.height = (s.node.offsetHeight / main.scrollHeight) * 100 + '%';
    const f = s.file;
    tick.style.background = !f.minus ? 'var(--green)' : !f.plus ? 'var(--red)' : 'var(--accent)';
  }
  el(rail, 'div').id = 'window';
}
function track() {
  const y = main.scrollTop,
    bottom = y + main.clientHeight;
  let i = stops.findIndex((s) => s.node.offsetTop + s.node.offsetHeight > y + 48);
  if (i < 0) i = stops.length - 1;
  if (active && active.node.offsetTop >= y && active.node.offsetTop < bottom) i = stops.indexOf(active);
  $('#position').textContent = i + 1 + ' / ' + stops.length;
  if (mode === 'split' || mode === 'inline')
    for (const s of stops) {
      if (s.file.seen.has(s.i)) continue;
      const top = s.node.offsetTop,
        h = s.node.offsetHeight;
      const from = Math.max(
        0,
        y + (s.node === s.file.article ? 0 : s.file.article.firstChild.offsetHeight) - top,
      );
      const to = Math.min(h, bottom - top);
      if (to <= from) continue;
      const spans = (s.spans ??= []);
      spans.push([from, to]);
      spans.sort((a, b) => a[0] - b[0]);
      for (let j = spans.length - 1; j > 0; j--)
        if (spans[j - 1][1] >= spans[j][0]) {
          spans[j - 1][1] = Math.max(spans[j - 1][1], spans[j][1]);
          spans.splice(j, 1);
        }
      if (spans[0][0] === 0 && spans[0][1] >= h - 1) s.file.seen.add(s.i);
      s.file.visited = true;
      badge(s.file);
    }
  $('#window').style.cssText =
    `top:${(y / main.scrollHeight) * 100}%;height:${(main.clientHeight / main.scrollHeight) * 100}%`;
}
function step(direction) {
  if (!stops.length) return;
  const y = main.scrollTop + 65;
  if (
    active &&
    (active.node.offsetTop + active.node.offsetHeight < main.scrollTop ||
      active.node.offsetTop > main.scrollTop + main.clientHeight)
  ) {
    active.node.classList.remove('focus');
    active = null;
  }
  let index = active
    ? stops.indexOf(active) + direction
    : direction > 0
      ? stops.findIndex((s) => s.node.offsetTop > y)
      : stops.findLastIndex((s) => s.node.offsetTop < y - 30);
  if (index < 0 || index >= stops.length) return;
  active?.node.classList.remove('focus');
  active = stops[index];
  active.node.classList.add('focus');
  main.scrollTop =
    active.node.offsetTop -
    (active.node === active.file.article ? 0 : active.file.article.firstChild.offsetHeight + 8);
  track();
}
$('strong').textContent = document.title = data.title || '审阅变更';
$('strong').title = document.title;
for (const text of [
  document.title,
  data.why,
  ...(data.points || []),
  data.check && '验证范围：' + data.check,
].filter(Boolean))
  el($('#about'), 'p', '', text);
for (const type of new Set(files.map((f) => f.status))) el($('#filter'), 'option', '', type);
$('#info').onclick = () => $('#about').showModal();
$('#prefs').onclick = () => $('#settings').showModal();
$('#tree').onclick = () => root.classList.toggle('hidden');
$('#query').oninput = $('#filter').onchange = filterFiles;
$('#prev').onclick = () => step(-1);
$('#next').onclick = () => step(1);
for (const b of $('#modes').children)
  b.onclick = () => {
    mode = b.dataset.mode;
    redraw();
  };
for (const [id, n] of [
  ['smaller', -1],
  ['larger', 1],
])
  $('#' + id).onclick = () =>
    root.style.setProperty('--size', (size = Math.min(23, Math.max(12, size + n))) + 'px');
$('#dense').onclick = (e) =>
  root.style.setProperty('--lh', e.target.classList.toggle('active') ? '1.35' : '1.65');
$('#dark').onclick = () => root.classList.toggle('dark');
$('#map').onclick = (e) =>
  (main.scrollTop = (e.offsetY / $('#map').clientHeight) * main.scrollHeight - main.clientHeight / 2);
main.onscroll = track;
for (const event of ['wheel', 'touchstart', 'pointerdown'])
  main.addEventListener(event, () => {
    active?.node.classList.remove('focus');
    active = null;
  });
document.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]') || e.target.matches('input,select'))
    return;
  if (e.key === 'j' || e.key === 'k') step(e.key === 'j' ? 1 : -1);
  if (e.key === '[') $('#tree').click();
  if (/^[1-4]$/.test(e.key)) $('#modes').children[Number(e.key) - 1].click();
};
if (narrow()) root.classList.add('hidden');
filterFiles();
jump(files.find((f) => '#' + f.id === location.hash) || files[0]);
current.link.scrollIntoView({ block: 'nearest' });
const observer = new ResizeObserver(() => {
  map();
  track();
});
observer.observe(main);
observer.observe(document.body);
