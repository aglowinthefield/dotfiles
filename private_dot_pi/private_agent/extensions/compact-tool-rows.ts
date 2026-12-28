import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  type CodemodeToolDetails,
  type ExtensionAPI,
  formatReadLineRange,
  type Theme,
  type ThemeBg,
  ToolExecutionComponent,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { type Component, Container, getCapabilities, truncateToWidth, type TUI, visibleWidth } from "@earendil-works/pi-tui";

type RenderContext = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];
type RenderResult = Parameters<NonNullable<ToolRenderers["renderResult"]>>[0];

// Their row is a progress display, so one line would hide what it is for.
const KEEP_AS_IS = /^(subagent|job_progress)/;
const USEFUL_ERROR = /error|fail|fatal|denied|cannot|can't|not found|no such|invalid|unexpected|timed out|abort/i;

function paint(theme: Theme, color: ThemeBg, line: string) {
  // truncateToWidth resets all colors around the ellipsis.
  return theme.bg(color, line.replaceAll("\x1b[0m", "\x1b[0m" + theme.getBgAnsi(color)));
}

const clean = (text: string) => stripVTControlCharacters(text).replace(/\p{Cc}/gu, " ").trim();
const firstLine = (text: string) => clean(text.split("\n").find(line => line.trim()) ?? "");

function shortPath(path: string, cwd: string) {
  const local = isAbsolute(path) ? relative(cwd, path) || "." : path;
  if (!isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`)) return local;
  return path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length)}` : path;
}

function duration(ms: number) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.floor(ms / 1000);
  return seconds < 3600
    ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`;
}

/** What the call did. Arguments may still be streaming, or be malformed. */
function callHint(name: string, args: Record<string, unknown>, details: unknown, cwd: string) {
  const text = (value: unknown) => typeof value === "string" ? value : "";
  const path = text(args.file_path ?? args.path);
  switch (name) {
    case "codemode": {
      const groups = Map.groupBy((details as Partial<CodemodeToolDetails>)?.calls ?? [], call => call.name);
      return Array.from(groups, ([call, group]) => group.length > 1 ? `${call} ×${group.length}` : call).join(", ");
    }
    case "bash":
    case "powershell":
      return firstLine(text(args.command));
    case "read":
      return path && clean(shortPath(path, cwd)) + formatReadLineRange(args.offset, args.limit);
    case "edit":
    case "write":
    case "ls":
      return path && clean(shortPath(path, cwd));
    case "grep":
    case "find": {
      const where = [path && shortPath(path, cwd), text(args.glob)].filter(Boolean).join(" ");
      return clean(text(args.pattern) + (where && ` in ${where}`));
    }
    default:
      return clean(Object.entries(args)
        .filter(([, value]) => value != null)
        .map(([key, value]) => `${key}=${typeof value === "string" ? value.slice(0, 200) : JSON.stringify(value)}`)
        .join(" "));
  }
}

function errorLine(name: string, result: RenderResult) {
  const texts = result.content.flatMap(part => part.type === "text" ? [part.text] : []);
  if (name === "codemode") return firstLine(texts.at(-1)?.split("Script error:\n").at(-1) ?? "") || "Script failed";
  const lines = texts.join("\n").split("\n").map(clean).filter(line => line && line !== "(no output)");
  return lines.find(line => USEFUL_ERROR.test(line)) ?? lines[0] ?? "Failed";
}

/** One line while collapsed. Expanded, it draws a stock Pi row, so Ctrl+O shows exactly what Pi would. */
class CompactRow implements Component {
  private ctx!: RenderContext;
  private theme!: Theme;
  private result?: RenderResult;
  private stock?: ToolExecutionComponent;
  private syncing = false;
  private startedAt?: number;
  private tick?: NodeJS.Timeout;
  private line?: { width: number; lines: string[] };
  private full?: { source: readonly string[]; lines: string[] };

  constructor(private name: string, private original: ToolRenderers | undefined) {}

  updateCall(theme: Theme, ctx: RenderContext) {
    const previous = this.ctx;
    this.ctx = ctx;
    this.theme = theme;
    this.line = undefined;
    if (ctx.executionStarted) this.startedAt ??= Date.now();
    // A running call gets its stock row at once, so Pi's own timer counts from the start. Finished ones wait for Ctrl+O.
    if (!this.stock && !ctx.expanded && !(ctx.executionStarted && ctx.isPartial)) return;
    this.sync(() => {
      const isNew = !this.stock;
      const stock = this.stock ??= this.createStock();
      if (!isNew && previous.args !== ctx.args) stock.updateArgs(ctx.args);
      if (ctx.argsComplete && (isNew || !previous.argsComplete)) stock.setArgsComplete();
      if (ctx.executionStarted && (isNew || !previous.executionStarted)) stock.markExecutionStarted();
      if (!isNew && previous.outputPad !== ctx.outputPad) stock.setOutputPad(ctx.outputPad);
      if (!isNew && previous.showImages !== ctx.showImages) stock.setShowImages(ctx.showImages);
    });
  }

  updateResult(result: RenderResult) {
    this.result = result;
    this.line = undefined;
    // The final update has to reach a collapsed stock row too: it stops Pi's live timer.
    if (!this.stock || (!this.ctx.expanded && this.ctx.isPartial)) return;
    const { isPartial, isError, durationMs, showImages } = this.ctx;
    // Pi draws a result's images below this row, so the stock row must not repeat them.
    const content = showImages && getCapabilities().images ? result.content.filter(part => part.type !== "image") : result.content;
    this.sync(() => this.stock!.updateResult({ content, details: result.details, isError, durationMs }, isPartial));
  }

  private createStock() {
    const { toolCallId, args, showImages, outputPad, cwd } = this.ctx;
    const ui = { requestRender: () => { if (!this.syncing) this.ctx.invalidate(); } };
    const stock = new ToolExecutionComponent(this.name, toolCallId, args, { showImages, outputPad }, this.original, ui as TUI, cwd);
    stock.setExpanded(true);
    return stock;
  }

  /** Updating the stock row makes it ask for a render, which would call back into this row. */
  private sync(update: () => void) {
    this.syncing = true;
    try {
      update();
    } finally {
      this.syncing = false;
    }
  }

  invalidate() {
    this.line = undefined;
    this.stock?.invalidate();
  }

  render(width: number) {
    if (this.ctx.expanded && this.stock) {
      const source = this.stock.render(width);
      // Both rows start with a blank spacer line.
      if (!this.full || this.full.source !== source) this.full = { source, lines: source.slice(1) };
      return this.full.lines;
    }
    // Armed from render, so a row that has left the screen stops ticking.
    if (this.ctx.isPartial && this.startedAt !== undefined) {
      this.tick ??= setTimeout(() => {
        this.tick = undefined;
        if (this.ctx.isPartial) this.ctx.invalidate();
      }, 1000).unref();
    }
    if (this.line?.width !== width) this.line = { width, lines: [this.compact(width)] };
    return this.line.lines;
  }

  private compact(width: number) {
    const { ctx, theme, name, result } = this;
    const args = ctx.args && typeof ctx.args === "object" ? ctx.args as Record<string, unknown> : {};
    const details = result?.details as Record<string, unknown> | undefined;
    const calls = name === "codemode" ? (details as Partial<CodemodeToolDetails> | undefined)?.calls ?? [] : [];
    const problem = calls.find(call => call.status === "error") ?? calls.find(call => call.status === "cancelled");

    let error = "";
    // pi-intercom reports an undelivered message in its details, not as an error.
    if (result && !ctx.isPartial && (ctx.isError || details?.error === true || details?.delivered === false)) error = errorLine(name, result);
    else if (problem) error = `${problem.name}: ${firstLine(problem.error ?? "") || problem.status}`;
    const cancelled = !ctx.isError && problem?.status === "cancelled";

    const background = ctx.isPartial ? "toolPendingBg" : error ? "toolErrorBg" : "toolSuccessBg";
    const status = error
      ? cancelled ? theme.fg("warning", "⊘") : theme.fg("error", "✗")
      : ctx.isPartial ? theme.fg("warning", "…") : theme.fg("success", "✓");
    const title = name.replace(/^mcp__(.+?)__/, "$1/");
    const head = `${status} ${theme.fg("text", theme.bold(title))}`;

    const tail: string[] = [];
    if (!ctx.isPartial && !error && name === "edit" && typeof details?.diff === "string") {
      const added = details.diff.match(/^\+/gm)?.length ?? 0;
      const removed = details.diff.match(/^-/gm)?.length ?? 0;
      tail.push(`${theme.fg("toolDiffAdded", `+${added}`)} ${theme.fg("toolDiffRemoved", `-${removed}`)}`);
    }
    if (!ctx.isPartial && !error && name === "write" && typeof args.content === "string") {
      const count = args.content ? args.content.replace(/\n$/, "").split("\n").length : 0;
      tail.push(theme.fg("text", `${count} ${count === 1 ? "line" : "lines"}`));
    }
    const elapsed = ctx.isPartial && this.startedAt !== undefined ? Date.now() - this.startedAt : 0;
    if (ctx.durationMs !== undefined) tail.push(theme.fg("text", duration(ctx.durationMs)));
    else if (elapsed >= 1000) tail.push(theme.fg("text", duration(Math.floor(elapsed / 1000) * 1000)));

    // The hint gives way first, so the time and the key stay on screen. A very narrow pane drops the key.
    const inner = Math.max(1, width - ctx.outputPad * 2);
    const space = () => inner - visibleWidth(head) - 2 - tail.reduce((sum, part) => sum + visibleWidth(part) + 2, 0);
    const key = ctx.keyText("app.tools.expand");
    if (key) {
      tail.push(theme.fg("text", `${key} to expand`));
      if (space() < 16) tail.pop();
    }
    const room = Math.max(0, space());
    let hint = callHint(name, args, details, ctx.cwd);
    // With an error the hint only says which call failed; codemode's error already names it.
    const hintRoom = !error ? room : name === "codemode" || room < 40 ? 0 : Math.floor(room / 3);
    if (["read", "edit", "write", "ls"].includes(name) && visibleWidth(hint) > hintRoom && hintRoom > 3) {
      hint = `...${hint.slice(3 - hintRoom)}`; // Keep the file name.
    }
    hint = hintRoom ? truncateToWidth(hint, hintRoom) : "";
    const reason = error && truncateToWidth(error, Math.max(0, room - (hint ? visibleWidth(hint) + 2 : 0)));
    const line = [head, hint && theme.fg("text", hint), reason && theme.fg(cancelled ? "warning" : "error", reason), ...tail]
      .filter(Boolean).join("  ");
    const pad = " ".repeat(ctx.outputPad);
    return paint(theme, background, truncateToWidth(pad + truncateToWidth(line, inner), width, "", true));
  }
}

export default function (pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const original = next();
    if (KEEP_AS_IS.test(name)) return original;
    return {
      renderShell: "self",
      renderCall(args, theme, ctx) {
        // A row on screen is always built before its call starts. HTML export starts here, and gets Pi's own view.
        if (!ctx.state.compactRow && ctx.executionStarted) return original!.renderCall!(args, theme, ctx);
        const row: CompactRow = ctx.state.compactRow ??= new CompactRow(name, original);
        row.updateCall(theme, ctx);
        return row;
      },
      renderResult(result, options, theme, ctx) {
        const row: CompactRow | undefined = ctx.state.compactRow;
        if (!row) return original!.renderResult!(result, options, theme, ctx);
        row.updateResult(result);
        return new Container();
      },
    };
  });
}
