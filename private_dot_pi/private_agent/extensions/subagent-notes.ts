// Gives background subagents ~/.pi/agent/SUBAGENTS.md. They don't get the global AGENTS.md, which
// also tells the main agent to land work and delegate. Foreground subagents load no extensions, so
// they don't get it. If the file is missing or empty, nothing is added.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  if (process.env.PI_SUBAGENT_CHILD !== "1") return;
  pi.on("before_agent_start", (event) => {
    let notes = "";
    try { notes = readFileSync(join(getAgentDir(), "SUBAGENTS.md"), "utf8").trim(); } catch { return; }
    if (notes) event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, subagent_notes: notes };
  });
}
