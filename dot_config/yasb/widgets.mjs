// Text for the bar's script widgets. Printing nothing hides the widget.
//   node widgets.mjs claude <config folder>   what's left of the weekly limit
//   node widgets.mjs codex                    what's left of each limit
//   node widgets.mjs tailscale                what's wrong with the connection
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [widget, folder] = process.argv.slice(2);

const signIn = (...path) => {
  try {
    return JSON.parse(readFileSync(join(homedir(), ...path), "utf8"));
  } catch {
    return {};
  }
};

async function usage(url, token, headers, limits) {
  if (!token) return ""; // Signed out.
  const icon = join(import.meta.dirname, "icons", `${widget}.png`).replaceAll("\\", "/");
  let text = "–"; // The service is unreachable, or the token expired until the app next runs.
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, ...headers },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const used = limits(await response.json()).filter(Number.isFinite);
      text = used.map((u) => `${Math.max(0, Math.round(100 - u))}%`).join(" ") || text;
    }
  } catch {}
  return `<img src="${icon}" width="12" height="12" style="vertical-align: middle">&nbsp;<b>${text}</b>`;
}

const widgets = {
  claude: () =>
    usage(
      "https://api.anthropic.com/api/oauth/usage",
      signIn(folder, ".credentials.json").claudeAiOauth?.accessToken,
      { "anthropic-beta": "oauth-2025-04-20" },
      (d) => [d.seven_day?.utilization],
    ),
  codex: () => {
    const { tokens } = signIn(".codex", "auth.json");
    return usage(
      "https://chatgpt.com/backend-api/wham/usage",
      tokens?.access_token,
      { "ChatGPT-Account-Id": tokens?.account_id },
      ({ rate_limit: r }) => [r?.primary_window?.used_percent, r?.secondary_window?.used_percent],
    );
  },
  tailscale: () => {
    let status = {};
    try {
      const options = { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] };
      status = JSON.parse(execFileSync("tailscale", ["status", "--json"], options));
    } catch {}
    const { BackendState: state, ExitNodeStatus: exit, Self: self } = status;
    if (state === "NeedsLogin" || state === "NeedsMachineAuth") return "Log in";
    if (state === "Starting") return "…";
    if (state !== "Running") return "Off";
    if (exit && !exit.Online) return "Exit down";
    return self?.Online ? "" : "No server";
  },
};

process.stdout.write(await widgets[widget]());
