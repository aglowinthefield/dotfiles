// Replaces pi's footer with one quiet line. Blank means normal: the branch shows only off main, and
// the model only when it isn't your default. /session has the token counts and cost left out here.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { type ContextUsage, type ExtensionAPI, SettingsManager } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const BLOCKS = "▁▂▃▄▅▆▇█";
// multi-pass sets the first two at startup and replaces them when it switches accounts.
const ROUTINE = [/^chain:\S+ \| starts /, /^\d+ pool\(s\)$/, /^Impression: \d+ memor(y|ies) in this session$/];

/** The repo's name, also from a subfolder or a linked worktree. Outside a repo, the path. */
export function placeName(cwd: string): string {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const git = join(dir, ".git");
    try {
      if (statSync(git).isDirectory()) return basename(dir);
      const target = readFileSync(git, "utf8").match(/^gitdir: (.+)$/m)?.[1];
      const main = target && resolve(dir, target).match(/^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/)?.[1];
      return basename(main || dir);
    } catch {
      // No readable .git here; look in the parent.
    }
    if (dir === dirname(dir)) break;
  }
  const home = homedir();
  return cwd === home || cwd.startsWith(home + sep) ? `~${cwd.slice(home.length)}` : cwd;
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const place = placeName(ctx.cwd);
    const defaultModel = SettingsManager.create(ctx.cwd).getDefaultModel();

    ctx.ui.setFooter((tui, theme, footerData) => {
      // Reading usage walks the session, and the footer draws on every frame.
      let usage: ContextUsage | undefined;
      let usageKey: string | undefined;
      const readUsage = () => {
        const key = `${ctx.sessionManager.getLeafId()} ${ctx.model?.provider}/${ctx.model?.id}`;
        if (key !== usageKey) {
          usage = ctx.getContextUsage();
          usageKey = key;
        }
        return usage;
      };

      return {
        dispose: footerData.onBranchChange(() => tui.requestRender()),
        invalidate() {},
        render(width: number): string[] {
          const dim = (text: string) => theme.fg("dim", text);
          const session = ctx.sessionManager.getSessionName();
          const branch = footerData.getGitBranch();
          const model = ctx.model?.id ?? "no model";
          const percent = readUsage()?.percent;

          const name = theme.fg("text", session || place);
          const repo = session ? dim(place) : "";
          const offMain = branch && branch !== "main" && branch !== "master" ? theme.fg("border", branch) : "";
          const otherModel = model === defaultModel ? "" : theme.fg("text", model);

          const level = percent ?? 0;
          const color = level > 90 ? "error" : level > 70 ? "warning" : "dim";
          const block = BLOCKS[Math.min(7, Math.max(0, Math.floor(level / 12.5)))];
          const number = percent == null ? "?" : `${Math.round(percent)}%`;
          const short = theme.fg(color, number);
          const full = theme.fg(color, `${block} ${number}${level > 70 ? " context" : ""}`);

          // Widest first. A narrow pane loses the block, then the repo, then the branch.
          const layouts = [
            [[name, repo, offMain], [otherModel, full]],
            [[name, repo, offMain], [otherModel, short]],
            [[name, offMain], [otherModel, short]],
            [[name], [otherModel, short]],
            [[name], [short]],
          ].map((sides) => sides.map((parts) => parts.filter(Boolean).join("  ")));
          const fits = ([left, right]: string[]) => visibleWidth(left) + 2 + visibleWidth(right) <= width;
          let [left, right] = layouts.find(fits) ?? layouts[layouts.length - 1];
          left = truncateToWidth(left, Math.max(0, width - visibleWidth(right) - 2), dim("…"));
          const gap = " ".repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(right)));
          const lines = [truncateToWidth(left + gap + right, width, "")];

          const notices = [...footerData.getExtensionStatuses().values()]
            .map((text) => text.replace(/\s+/g, " ").trim())
            .filter((text) => text && !ROUTINE.some((routine) => routine.test(text)));
          if (notices.length) lines.push(truncateToWidth(dim(notices.join("  ")), width, dim("…")));
          return lines;
        },
      };
    });
  });
}
