// Runs subagents as visible Herdr helpers: a row under this Pi in the Herdr app's sidebar that
// you can open and read, in place of a hidden background process. Adds pi-subagents' own
// `machine: "local"` option to `subagent` calls. A settings override can't do this, because
// the option makes a launch fail outside Herdr.
// Anything a visible child can't do (fork, nesting, budgets, a foreground wait) is left alone
// and runs hidden as before. So is any agent not listed here, such as the ruler, which starts
// its own subagents. To hide one launch on purpose, call it with options.machine set to false.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const AGENTS = new Set(["scout", "explorer", "creator", "shadow", "trickster", "reviewer"]);
const UNSUPPORTED = ["outputSchema", "toolBudget", "fast", "extensionBindings", "requireLauncher"];

type Launch = {
  agent?: string;
  tasks?: { agent?: string }[];
  context?: string;
  async?: boolean;
  options?: Record<string, unknown>;
};

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "subagent" || ctx.mode !== "tui" || !process.env.HC_TERMINAL_ID) return;
    const input = event.input as Launch;
    const options = input.options ?? {};
    if (options.machine === false) {
      delete options.machine; // Pi-subagents takes only a string here.
      return;
    }
    if (options.machine !== undefined || input.context === "fork" || input.async === false) return;
    if (UNSUPPORTED.some((key) => options[key] !== undefined)) return;
    const agents = input.tasks?.map((task) => task.agent) ?? [input.agent];
    if (!agents.length || !agents.every((agent) => agent && AGENTS.has(agent))) return;
    input.options = { ...options, machine: "local" };
  });
}
