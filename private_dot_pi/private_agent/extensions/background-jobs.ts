// Trial: shell jobs that run in the background and wake the session when they end, from
// pi-background-tasks. settings.json pins that package and loads none of its extensions, because its
// other features re-register the Anthropic provider and start more agents. This loads only the
// shell-job part.
//
// Only interactive sessions get it. A Topiary run, a subagent or `pi -p` ends with its turn, which
// would kill the job, so those keep waiting inside the turn.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";

const PACKAGE = join(getAgentDir(), "npm/node_modules/pi-background-tasks");
// The version whose source was reviewed. Any other stays off.
const VERSION = "2.8.1";

export default async function (pi: ExtensionAPI) {
  const oneShot = process.argv.some((arg) => /^(-p|--print|--mode(=.*)?)$/.test(arg));
  if (oneShot || !process.stdin.isTTY || !process.stdout.isTTY) return;
  if (process.env.PI_SUBAGENT_CHILD === "1" || !existsSync(PACKAGE)) return;
  if (JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")).version !== VERSION) return;
  process.env.PI_BG_FEATURES = "process";
  process.env.PI_BG_DOCK_SHORTCUT = "off";
  // Otherwise jobs run in the login shell, fish, which can't parse what agents write for bash.
  process.env.PI_BG_POSIX_SHELL = "bash";
  const { default: backgroundTasks } = await import(pathToFileURL(join(PACKAGE, "dist/extensions/background-tasks.js")).href);
  await backgroundTasks(pi);

  // pi adds shellCommandPrefix, which picks the repo's pinned Node, only to its own bash tool.
  pi.on("tool_call", (event) => {
    if (event.toolName !== "bg_run") return;
    const input = event.input as { command: string };
    const { shellCommandPrefix } = JSON.parse(readFileSync(join(getAgentDir(), "settings.json"), "utf8"));
    if (shellCommandPrefix) input.command = `${shellCommandPrefix}\n${input.command}`;
  });
}
