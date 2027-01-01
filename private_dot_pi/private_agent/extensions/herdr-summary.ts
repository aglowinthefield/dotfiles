// PI_HERDR_SUMMARY_MODE=model (default), prompt (no API call), or off.
// PI_HERDR_SUMMARY_MODEL picks the model as provider/id; the default is anthropic/claude-haiku-4-5.
// The title also becomes the pi session name, which pi puts in the terminal title, so
// herdr-bar and the Herdr app's tab-names mod (~/code/herdr.garden) name the tab from it.
// A name set with /name is never overwritten, even one that matches the automatic title.
// The model sees at most 600 characters each of the prompt and assistant reply.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const run = promisify(execFile);
const source = "pi-summary";
const defaultModel = "anthropic/claude-haiku-4-5";
const promptMode = new Set(["model", "prompt", "off"]);
const systemPrompt = "Write a specific task title for a narrow tab: 2-3 words, at most 22 characters. Prefer the part that distinguishes this task; omit the repo name and generic words unless needed. Examples: Fix checkout, Tab naming. Name the overall goal, not follow-up steps like testing, committing, or merging. Keep the previous title unchanged if it still fits the task and length limits. Never include credentials. Return only the title on one line.";

function label(text: string): string {
  // Never expose a prompt fragment or model output that looks like a credential.
  if (/\b(password|secret|credential|api[_ -]?key|token)\b|sk-[a-z0-9_-]{8}/i.test(text)) return "Private request";
  const words = text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/["'`]/g, "").trim().split(/\s+/).slice(0, 5);
  if (words.some((word) => /[a-z0-9_-]{16,}/i.test(word))) return "Private request";
  return words.join(" ").slice(0, 40).trim();
}

function modelLabel(text: string): string {
  const words = label(text).split(" ").slice(0, 3);
  while (words.length > 1 && words.join(" ").length > 22) words.pop();
  return words.join(" ").slice(0, 22);
}

// Models sometimes lead with "Based on the conversation, here's a title:"; the title is the last line.
function lastLine(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).filter(Boolean).at(-1) ?? "";
  return line.replace(/^((new|suggested|updated)\s+)?title\s*:\s*/i, "").replace(/[*#]/g, "");
}

// The herdr TUI sets HERDR_ENV and HERDR_PANE_ID; the Herdr app runs terminals in
// herdr-core, which sets HC_TERMINAL_ID. Both show the session name in the title.
function currentPane(ctx: ExtensionContext): string | undefined {
  if (ctx.mode !== "tui") return undefined;
  if (process.env.HERDR_ENV === "1") return process.env.HERDR_PANE_ID;
  return process.env.HC_TERMINAL_ID;
}

// Only the herdr TUI takes pane metadata; the Herdr app reads the title.
async function publish(ctx: ExtensionContext, title?: string): Promise<void> {
  const pane = process.env.HERDR_ENV === "1" ? currentPane(ctx) : undefined;
  if (!pane) return;
  const args = ["pane", "report-metadata", pane, "--source", source, "--agent", "pi"];
  if (title) args.push("--token", `summary=${title}`);
  else args.push("--clear-token", "summary");
  try {
    await run(process.env.HERDR_BIN_PATH || "herdr", args, { timeout: 2000 });
  } catch (error) {
    console.error(`pi-herdr-summary: ${String(error)}`);
  }
}

function latestAnswer(ctx: ExtensionContext): string {
  for (const entry of ctx.sessionManager.getBranch().toReversed()) {
    if (entry.type !== "message" || entry.message.role !== "assistant" || entry.message.stopReason !== "stop") continue;
    return entry.message.content.filter((part) => part.type === "text").map((part) => part.text).join(" ").slice(0, 600);
  }
  return "";
}

function latestPrompt(ctx: ExtensionContext): string {
  for (const entry of ctx.sessionManager.getBranch().toReversed()) {
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const content = entry.message.content;
    const text = typeof content === "string" ? content : content.filter((part) => part.type === "text").map((part) => part.text).join(" ");
    if (text.trim()) return text.slice(0, 600);
  }
  return "";
}

export default function (pi: ExtensionAPI) {
  let prompt = "";
  let prior = "";

  // pi logs every naming the same way, whoever made it. This extension saves its title right after
  // it names the session, so the current name is automatic only if that saved title comes next.
  function namedByUser(ctx: ExtensionContext): boolean {
    if (!pi.getSessionName()) return false;
    const entries = ctx.sessionManager.getEntries();
    const index = entries.findLastIndex((entry) => entry.type === "session_info");
    const named = entries[index], next = entries[index + 1];
    if (named?.type !== "session_info" || next?.type !== "custom" || next.customType !== source) return true;
    const saved = next.data as { title?: unknown; renamed?: unknown } | undefined;
    return saved?.title !== named.name || saved?.renamed === false;
  }

  function save(ctx: ExtensionContext, title: string): void {
    const renamed = !namedByUser(ctx);
    if (renamed) pi.setSessionName(title);
    pi.appendEntry(source, { title, renamed });
  }

  pi.on("session_start", async (_event, ctx) => {
    prompt = "";
    const saved = ctx.sessionManager.getBranch().toReversed().find((entry) => entry.type === "custom" && entry.customType === source);
    prior = saved?.type === "custom" && typeof (saved.data as { title?: unknown } | undefined)?.title === "string"
      ? label((saved.data as { title: string }).title) : "";
    const off = process.env.PI_HERDR_SUMMARY_MODE === "off";
    if (prior && !off && currentPane(ctx) && !pi.getSessionName()) save(ctx, prior);
    await publish(ctx, off ? undefined : prior); // Do not inherit another session's label.
  });

  pi.on("before_agent_start", (event, ctx) => {
    if (event.messageType !== "user" || !currentPane(ctx)) return;
    prompt = event.prompt.slice(0, 600);
    // A subagent runs one task and stops, so a title made at the end would arrive too late to
    // read in the sidebar. Name it from its task now; not awaited, so the task starts at once.
    if (process.env.PI_SUBAGENTS_HERDR_BRIDGE !== "1" || prior) return;
    const mode = process.env.PI_HERDR_SUMMARY_MODE || "model";
    if (mode === "off" || !promptMode.has(mode)) return;
    const task = prompt.replace(/^Task:\s*/, "");
    prompt = "";
    void retitle(ctx, mode, task);
  });

  pi.on("agent_settled", async (event, ctx) => {
    if (event.aborted || !prompt || !currentPane(ctx)) return;
    const mode = process.env.PI_HERDR_SUMMARY_MODE || "model";
    if (!promptMode.has(mode) || mode === "off") return;
    const currentPrompt = prompt;
    prompt = "";
    await retitle(ctx, mode, currentPrompt);
  });

  pi.registerCommand("retitle", {
    description: "Set a task title, or generate one if no title is given",
    handler: async (args, ctx) => {
      const mode = process.env.PI_HERDR_SUMMARY_MODE || "model";
      if (mode === "off" || !promptMode.has(mode)) return;
      if (args.trim()) {
        await publishTitle(ctx, modelLabel(args));
        return;
      }
      const currentPrompt = latestPrompt(ctx);
      if (currentPrompt) await retitle(ctx, mode, currentPrompt, true);
    },
  });

  async function retitle(ctx: ExtensionContext, mode: string, currentPrompt: string, fresh = false): Promise<void> {
    let title = mode === "prompt" ? (fresh ? "" : prior) || label(currentPrompt) : prior;
    if (mode === "model") {
      const modelName = process.env.PI_HERDR_SUMMARY_MODEL || defaultModel;
      const slash = modelName.indexOf("/");
      const provider = modelName.slice(0, slash), id = modelName.slice(slash + 1);
      // The named provider first, then the same model on any other provider (a pool member such as
      // anthropic-2), so one account running out of quota doesn't leave every new tab unnamed.
      const models = ctx.modelRegistry.getAll()
        .filter((model) => model.id === id && ctx.modelRegistry.hasConfiguredAuth(model))
        .sort((a, b) => Number(b.provider === provider) - Number(a.provider === provider));
      let named = false;
      for (const model of models) {
        try {
          const response = await ctx.modelRegistry.complete(model, {
            systemPrompt,
            messages: [{ role: "user", content: [{ type: "text", text: `Previous title: ${fresh ? "" : prior}\nUser: ${currentPrompt}\nAssistant: ${latestAnswer(ctx)}` }], timestamp: Date.now() }],
          }, { maxTokens: 48 });
          const answer = response.stopReason === "stop" && modelLabel(lastLine(response.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")));
          if (answer) { title = answer; named = true; break; }
        } catch (error) {
          console.error(`pi-herdr-summary: ${model.provider}/${model.id} failed: ${String(error)}`);
        }
      }
      if (!models.length) console.error(`pi-herdr-summary: no provider with auth has ${id}`);
      // With no model to ask, a new session still gets a title from its prompt rather than none.
      if (!named && !title) title = label(currentPrompt);
    }
    await publishTitle(ctx, title);
  }

  async function publishTitle(ctx: ExtensionContext, title: string): Promise<void> {
    if (!title) return;
    save(ctx, title);
    prior = title;
    await publish(ctx, title);
  }
}
