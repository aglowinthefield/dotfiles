// Shows a message from another session (pi-intercom) as one line, "Release: promotion 12 is live",
// until Ctrl+O or a click opens it. Only the drawing changes: the model and the session file keep the
// whole message.
//
// Pi uses the first renderer registered for a message type and loads the extensions in this folder
// before packages, so this one wins over pi-intercom's box. Opened, the message shows as plain text:
// markdown would hide comments and link definitions.
//
// It also drops the "Thinking..." line Pi leaves where the hideThinkingBlock setting hides thinking.
import { stripVTControlCharacters } from "node:util";
import { type ExtensionAPI, type MessageRenderOptions, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth, type TuiMouseEvent, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

// Written by ask-status.ts around what it passes to Desk. Tom's replies go through pi-intercom's command,
// so its default name is the sender and the model, and the same words from a session stay as written.
const ASK_WRAPPER = /^Ask for Tom from session [^\n]*, sent automatically when its run ended\.[^\n]*\n+/;
const TOM_WRAPPER = /^Tom replied in the tab of session [^\n]*, sent automatically\. His words:\n+/;
const TOM_SENDER = "pi-intercom-cli";
// Desk's own way to pass on Tom's words. From anyone else the line stays as written.
const DESK_RELAY = /^From Tom, via desk:\s*/i;
const GREETING = /^(?:hi|hello|hey)(?: (?:all|desk|there|tom))?(?:[,.!:]+\s*|$)/i;
// Labels every reply opens with. "Decision:" and the rest say something, so they stay.
const LABEL = /^(?:Status|Result|Finding|Update):\s*/;
// The pills of the reply style, with any detail. The red ones stay, since a line without "[[Failed]]" can
// read as good news, and so does any other bracketed text.
const PILL =
  /\[\[(?:Needs you|Decision|Unverified|Partial|Skipped|In progress|Pending|At risk|Done|Passed|Observed|Fixed|Live|Recommended|Keep|Costs money|Destructive|Irreversible|Brainstorm|Investigate|Preview|Implement|Qualify|Owned|Shared|Foreign|Inferred|New|Changed|Optional)(?:[ :][^[\]]*)?\]\]/g;
// pi-intercom puts this line above a message from another machine. The row has its own mark for that.
const RELAY_LINE = /^\[Unverified cross-machine origin\]\n/;
// A row holds far less than this, and the patterns here slow down on very long text.
const MAX_TEXT = 4000;
const MAX_LINE = 500;
// Columns the message keeps when the sender's name is long.
const MIN_SAID = 16;

const clean = (text: string) => stripVTControlCharacters(text).replace(/\p{Cc}/gu, " ");

/** A line without its pills and markdown. What is in `code` stays as written. */
const plain = (line: string) =>
  clean(line.slice(0, MAX_LINE))
    .replace(/^(?:>\s(?!\s*[\d\p{Sc}])|[\s├└│─])+/u, "")
    .replace(/^(?:#{1,6}|[-*+])\s+/, "")
    .split(/`([^`]*)`/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(PILL, "")
            .replace(/!?\[([^[\]]*)\]\([^()\s]*\)/g, "$1")
            .replace(/\*\*(\S(?:[^*]*\S)?)\*\*/g, "$1")
            .replace(/(^|[\s(])[*_]([^\s*_](?:[^*_]*[^\s*_])?)[*_](?=$|[\s).,:;!?])/g, "$1$2"),
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** The first line that says something. */
function gist(text: string, sender: string, model?: string): string {
  let body = text.trimStart().slice(0, MAX_TEXT).replace(ASK_WRAPPER, "");
  const wrapper = sender === TOM_SENDER && model === TOM_SENDER ? TOM_WRAPPER : sender.toLowerCase() === "desk" ? DESK_RELAY : undefined;
  const fromTom = wrapper?.test(body);
  if (wrapper) body = body.replace(wrapper, "");
  const intro = `From ${sender}:`;
  if (body.toLowerCase().startsWith(intro.toLowerCase())) body = body.slice(intro.length);
  let code = false;
  for (const line of body.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      code = !code;
      continue;
    }
    // In code a leading - or a ** means something, so it stays as written.
    const said = code ? clean(line.slice(0, MAX_LINE)).trim() : plain(line).replace(GREETING, "").replace(LABEL, "");
    // Skips blank lines and rules, but not an answer like "?" or "❌".
    if (!/^[-=_*~|:.,\s]*$/.test(said)) return fromTom ? `from Tom: ${said}` : said;
  }
  return clean(body.slice(0, MAX_LINE)).replace(/\s+/g, " ").trim() || "(no text)";
}

type Message = Parameters<Parameters<ExtensionAPI["registerMessageRenderer"]>[1]>[0];
type Open = { all: boolean; here: boolean };
type Details = {
  from?: { name?: string; id?: string; model?: string };
  message?: {
    content?: { text?: string };
    crossMachine?: { origin: { name: string; machine: string } };
    replyTo?: string;
    lateReplyTo?: string;
    provenance?: { extensionName?: string };
  };
};

class MessageRow implements Component {
  private full?: { width: number; lines: string[] };

  constructor(
    private message: Message,
    private sender: string,
    private mark: string,
    private said: string,
    private open: Open,
    private options: MessageRenderOptions,
    private theme: Theme,
  ) {}

  invalidate() {
    this.full = undefined;
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left" || event.shift || event.alt || event.ctrl || (event.clickCount ?? 1) !== 1) return undefined;
    this.open.here = !this.open.here;
    return { handled: true, render: true };
  }

  render(width: number) {
    const { theme } = this;
    const { outputPad } = this.options;
    const inner = Math.max(1, width - outputPad * 2);
    if (this.open.here) {
      if (this.full?.width !== width) {
        const row = (line: string) => theme.bg("customMessageBg", truncateToWidth(" ".repeat(outputPad) + theme.fg("customMessageText", line), width, "", true));
        this.full = { width, lines: wrapTextWithAnsi(this.whole(), inner).map(row) };
      }
      return this.full.lines;
    }
    // A long name gives way before the mark that says nobody checked it.
    const name = truncateToWidth(this.sender, Math.max(8, Math.min(48, inner - visibleWidth(this.mark) - 4 - MIN_SAID)), "…");
    const head = `${theme.fg("customMessageLabel", "←")} ${theme.fg("text", theme.bold(name))}${theme.fg("warning", this.mark)}${theme.fg("text", ":")} `;
    // The message gives way before the key, and a narrow pane drops the key.
    let tail = `  ${theme.fg("text", `${this.options.keyText("app.tools.expand")} to expand`)}`;
    if (inner - visibleWidth(head) - visibleWidth(tail) < MIN_SAID) tail = "";
    const said = truncateToWidth(this.said, Math.max(0, inner - visibleWidth(head) - visibleWidth(tail)));
    const line = truncateToWidth(" ".repeat(outputPad) + head + theme.fg("text", said) + tail, width, "", true);
    // truncateToWidth resets all colours around the ellipsis.
    const background = theme.getBgAnsi("customMessageBg");
    return [theme.bg("customMessageBg", line.replaceAll("\x1b[0m", `\x1b[0m${background}`))];
  }

  /** What the model reads, without terminal codes, and the facts that are only in the details. */
  private whole(): string {
    const { content } = this.message;
    const sent = (this.message.details as Details).message;
    const text = typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
    const facts = [
      sent?.replyTo && `Reply to ${sent.replyTo.slice(0, 8)}`,
      sent?.lateReplyTo && `Late reply to ${sent.lateReplyTo.slice(0, 8)}`,
      sent?.provenance?.extensionName && `Sent by the extension ${sent.provenance.extensionName}`,
    ].filter(Boolean);
    return stripVTControlCharacters([text, ...(facts.length ? ["", ...facts] : [])].join("\n"))
      .replace(/\t/g, "  ")
      .replace(/[^\P{Cc}\n]/gu, "");
  }
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode === "tui") ctx.ui.setHiddenThinkingLabel("");
  });

  // Pi rebuilds the row on a theme or padding change, and a click must outlive that. Ctrl+O resets it.
  const opened = new WeakMap<object, Open>();
  pi.registerMessageRenderer("intercom_message", (message, options, theme) => {
    const details = message.details as Details | undefined;
    const text = details?.message?.content?.text;
    if (typeof text !== "string") return undefined;
    let open = opened.get(message);
    if (open?.all !== options.expanded) opened.set(message, (open = { all: options.expanded, here: options.expanded }));
    const origin = details?.message?.crossMachine?.origin;
    const name = origin ? `${origin.name}@${origin.machine}` : details?.from?.name || details?.from?.id?.slice(0, 8) || "Another session";
    const sender = clean(name).replace(/\s+/g, " ").trim();
    // The name as sent decides who speaks for Tom, not the cleaned one. No session here has the @ of another machine.
    const said = gist(origin ? text.replace(RELAY_LINE, "") : text, name, details?.from?.model);
    return new MessageRow(message, sender, origin ? " · unverified" : "", said, open, options, theme);
  });
}
