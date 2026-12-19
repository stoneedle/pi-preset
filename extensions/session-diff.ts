import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { generateUnifiedPatch, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const run = promisify(execFile);
const limit = 512 * 1024;
type File = { hash: string; text?: string } | undefined;
type Change = { path: string; from: File; to: File };
type Round = { title: string; changes: Change[] };
type Snapshot = { head: string; dirty: Map<string, File> };
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

async function git(cwd: string, ...args: string[]) {
  const result = await run("git", ["--no-optional-locks", ...args], {
    cwd, encoding: "buffer", maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  });
  return result.stdout;
}

function content(data: Buffer): File {
  if (data.includes(0) || data.length > limit || !isUtf8(data)) {
    return { hash: createHash("sha256").update(data).digest("hex") };
  }
  const text = data.toString("utf8").replace(/\r\n/g, "\n");
  return { hash: createHash("sha256").update(text).digest("hex"), text };
}

async function disk(path: string): Promise<File> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) return content(Buffer.from(await readlink(path)));
    if (!stat.isFile()) return undefined;
    if (stat.size <= limit) return content(await readFile(path));
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return { hash: hash.digest("hex") };
  } catch (error: any) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
}

// Clean files are recoverable from the immutable HEAD tree. Only dirty files need a copy.
async function snapshot(root: string): Promise<Snapshot> {
  const records = (await git(root, "status", "--porcelain=v2", "--branch", "-z", "--no-renames", "-uall", "--ignore-submodules=all")).toString().split("\0");
  const head = records.find(r => r.startsWith("# branch.oid "))!.slice(13);
  const dirty = new Map<string, File>();
  const paths = records.filter(r => r && !r.startsWith("#")).map(r => {
    const fields = r.startsWith("? ") ? 1 : r.startsWith("u ") ? 10 : 8;
    return r.split(" ").slice(fields).join(" ");
  });
  for (let i = 0; i < paths.length; i += 16) {
    await Promise.all(paths.slice(i, i + 16).map(async path => dirty.set(path, await disk(join(root, path)))));
  }
  return { head, dirty };
}

async function compare(root: string, a: Snapshot, b: Snapshot) {
  const paths = new Set([...a.dirty.keys(), ...b.dirty.keys()]);
  if (a.head !== b.head) {
    const args = a.head === "(initial)" ? ["ls-tree", "-r", b.head] : ["diff", "--no-renames", a.head, b.head];
    const names = await git(root, ...args, "--name-only", "-z");
    for (const name of names.toString().split("\0")) if (name) paths.add(name);
  }
  const trees = new Map<string, Map<string, { size: number; oid: string }>>();
  async function version(s: Snapshot, path: string): Promise<File> {
    if (s.dirty.has(path)) return s.dirty.get(path);
    if (s.head === "(initial)") return undefined;
    if (!trees.has(s.head)) {
      const tree = new Map<string, { size: number; oid: string }>();
      const listing = await git(root, "ls-tree", "-rlz", s.head);
      for (const row of listing.toString().split("\0")) {
        const tab = row.indexOf("\t");
        if (tab < 0) continue;
        const [, type, oid, bytes] = row.slice(0, tab).split(/ +/);
        if (type === "blob") tree.set(row.slice(tab + 1), { size: Number(bytes), oid });
      }
      trees.set(s.head, tree);
    }
    const blob = trees.get(s.head)!.get(path);
    if (!blob) return undefined;
    if (blob.size > limit) return { hash: `large:${blob.oid}` };
    return content(await git(root, "cat-file", "blob", blob.oid));
  }
  const changes: Change[] = [];
  for (const path of [...paths].sort()) {
    const from = await version(a, path), to = await version(b, path);
    if (from?.hash !== to?.hash) changes.push({ path, from, to });
  }
  return changes;
}

function total(rounds: Round[]) {
  const net = new Map<string, Change>();
  for (const { changes } of rounds) for (const change of changes) {
    const prior = net.get(change.path);
    if (prior) prior.to = change.to;
    else net.set(change.path, { ...change });
  }
  return [...net.values()].filter(c => c.from?.hash !== c.to?.hash).sort((a,b) => a.path.localeCompare(b.path));
}

function patch(c: Change) {
  if (!c) return [];
  if (c.from && c.from.text === undefined || c.to && c.to.text === undefined) return ["二进制或超过 512 KiB · 仅显示文件状态"];
  const lines = generateUnifiedPatch("file", c.from?.text ?? "", c.to?.text ?? "", 3).split("\n");
  const start = lines.findIndex(line => line.startsWith("@@"));
  return start < 0 ? ["空文件"] : lines.slice(start, -1).map(line => clean(line.replaceAll("\t", "    ")));
}

async function view(ctx: ExtensionContext, rounds: Round[], warning: string) {
  const pages = [{ title: "会话净变化", changes: total(rounds) }, ...rounds.slice().reverse()];
  await ctx.ui.custom<void>((tui, theme, _keys, done) => {
    let page = 0, file = 0, scroll = 0, max = 0, step = 1;
    let selected: Change | undefined, body: string[] = [], lastWidth = 0;
    const fg = theme.fg.bind(theme);
    return {
      invalidate() { lastWidth = 0; },
      handleInput(key: string) {
        const is = (k: Parameters<typeof matchesKey>[1]) => matchesKey(key, k);
        if (is("escape") || is("f4") || key === "q") return done();
        if (is("left") || is("right") || is("tab")) {
          page = (page + (is("left") ? -1 : 1) + pages.length) % pages.length;
          file = scroll = 0;
        } else if (is("up") || is("down")) {
          file = Math.max(0, Math.min(pages[page].changes.length - 1, file + (is("up") ? -1 : 1)));
          scroll = 0;
        } else if (is("pageUp") || is("pageDown")) {
          scroll = Math.max(0, Math.min(max, scroll + (is("pageUp") ? -step : step)));
        } else return;
        tui.requestRender();
      },
      render(columns: number) {
        if (columns < 5) return [];
        const width = columns - 4;
        const { title, changes } = pages[page];
        const height = Math.max(5, tui.terminal.rows - 4);
        const room = Math.max(1, Math.min(changes.length, Math.floor(height / 3)));
        const first = Math.max(0, Math.min(file - Math.floor(room / 2), changes.length - room));
        const out = [fg("accent", ` ${page ? `第 ${rounds.length-page+1} 轮` : "全部"} · ${changes.length} 个文件  ${clean(title)}`)];
        if (warning) out.push(fg("warning", ` ${warning}`));
        for (const [i, c] of changes.slice(first, first+room).entries()) {
          const status = !c.from ? fg("success", "A") : !c.to ? fg("error", "D") : fg("warning", "M");
          const name = clean(c.path);
          out.push(first+i === file ? ` › ${status} ${fg("accent", name)}` : `   ${status} ${name}`);
        }
        const c = changes[file];
        if (!c) out.push(fg("muted", " 暂无文件变化 · 从扩展加载后的提问开始记录"));
        else {
          out.push(fg("dim", "─".repeat(width)));
          out.push(...wrapTextWithAnsi(fg("accent", ` ${file+1}/${changes.length}  ${clean(c.path)}`), width).slice(0, 2));
          step = Math.max(1, height - out.length - 1);
          if (selected !== c || lastWidth !== width) {
            selected = c;
            lastWidth = width;
            body = patch(c).flatMap(line => {
              const color = line.startsWith("+") ? "success" : line.startsWith("-") ? "error" : line.startsWith("@@") ? "accent" : "muted";
              return wrapTextWithAnsi(line, width).map(s => fg(color, s));
            });
          }
          max = Math.max(0, body.length - step);
          scroll = Math.min(scroll, max);
          out.push(...body.slice(scroll, scroll+step));
        }
        while (out.length < height-1) out.push("");
        const edge = fg("accent", "│");
        const rule = "─".repeat(columns - 2);
        const footer = fg("dim", " Esc/F4 关闭   ↑↓ 文件   ←→ 轮次   PgUp/PgDn 翻页");
        const rows = [...out.slice(0, height - 1), footer].map(line => {
          const text = truncateToWidth(line, width);
          return edge + " " + text + " ".repeat(width - visibleWidth(text) + 1) + edge;
        });
        return [fg("accent", "╭" + rule + "╮"), ...rows, fg("accent", "╰" + rule + "╯")];
      },
    };
  }, { overlay: true, overlayOptions: { width: "96%", anchor: "center" } });
}

export default function(pi: ExtensionAPI) {
  let root = "", warning = "";
  let active: { title: string; before: Snapshot } | undefined;
  const rounds: Round[] = [];
  pi.on("session_start", async (_, ctx) => {
    active = undefined; rounds.length = 0; warning = root = "";
    if (!ctx.hasUI) return;
    try { root = (await git(ctx.cwd, "rev-parse", "--show-toplevel")).toString().trimEnd(); }
    catch { warning = "当前目录不在 Git 工作区中，或 Git 不可用"; }
  });
  pi.on("before_agent_start", async (event) => {
    if (!root || active) return;
    const title = event.messageType === "custom" ? "任务" : event.prompt;
    try { active = { title, before: await snapshot(root) }; }
    catch { warning = "部分轮次未能读取工作区，记录不完整"; }
  });
  async function current() {
    if (!active) return;
    const { title, before } = active;
    try { return { title, changes: await compare(root, before, await snapshot(root)) }; }
    catch { warning = "部分轮次未能读取工作区，记录不完整"; }
  }
  pi.on("agent_settled", async () => {
    const round = await current();
    if (round) rounds.push(round);
    active = undefined;
  });
  async function open(ctx: ExtensionContext) {
    const history = rounds.slice();
    const now = await current();
    if (now) history.push({ ...now, title: `进行中 · ${now.title}` });
    await view(ctx, history, warning);
  }
  pi.registerCommand("diff", { description: "只读查看会话及每轮文件变化 (F4)", handler: (_, ctx) => open(ctx) });
  pi.registerShortcut("f4", { description: "查看会话文件变化", handler: open });
}
