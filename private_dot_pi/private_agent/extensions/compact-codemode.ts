import { stripVTControlCharacters } from "node:util";
import type { CodemodeToolDetails, ExtensionAPI, Theme, ThemeBg } from "@earendil-works/pi-coding-agent";
import { Box, TruncatedText } from "@earendil-works/pi-tui";

function rowBackground(theme: Theme, color: ThemeBg) {
  // TruncatedText resets all colors before the ellipsis and the right padding.
  const reset = "\x1b[0m" + theme.getBgAnsi(color);
  return (text: string) => theme.bg(color, text.replaceAll("\x1b[0m", reset));
}

function callSummary(calls: CodemodeToolDetails["calls"]) {
  const groups = Map.groupBy(calls, call => call.name);
  return Array.from(groups, ([name, group]) => group.length > 1 ? `${name} ×${group.length}` : name).join(", ");
}

export default function (pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const original = next();
    if (name !== "codemode" || !original?.renderCall || !original.renderResult) return original;
    const { renderCall, renderResult } = original;

    return {
      renderShell: "self",
      renderCall(args, theme, ctx) {
        const row = new Box(ctx.outputPad, 0, rowBackground(theme, "toolPendingBg"));
        if (ctx.expanded) {
          row.addChild(renderCall(args, theme, { ...ctx, lastComponent: undefined }));
        } else if (ctx.isPartial) {
          row.addChild(new TruncatedText(theme.fg("text", "… codemode")));
        }
        ctx.state.callRow = row;
        return row;
      },
      renderResult(result, options, theme, ctx) {
        // Pi stops its live timer on the final update, even if we collapsed it mid-run.
        // Never pass our compact component back as Pi's cached container.
        const payload = options.expanded ? result : { content: [], details: undefined };
        const full = renderResult(payload, options, theme, { ...ctx, lastComponent: undefined });
        const calls = (result.details as CodemodeToolDetails | undefined)?.calls ?? [];
        const problem = calls.find(call => call.status === "error") ?? calls.find(call => call.status === "cancelled");
        const background = options.isPartial ? "toolPendingBg" : ctx.isError || problem ? "toolErrorBg" : "toolSuccessBg";
        const paint = rowBackground(theme, background);
        const row = new Box(ctx.outputPad, 0, paint);
        if (options.expanded) {
          ctx.state.callRow?.setBgFn(paint);
          row.addChild(full);
          return row;
        }
        ctx.state.callRow?.clear();

        let reason = problem && `${problem.name}: ${problem.error || problem.status}`;
        if (ctx.isError) {
          const last = result.content.findLast(part => part.type === "text");
          reason = last?.text.split("Script error:\n").at(-1)?.trim() || "Script failed";
        }

        let status = options.isPartial ? theme.fg("warning", "…") : theme.fg("success", "✓");
        if (reason) {
          const cancelled = !ctx.isError && problem?.status === "cancelled";
          status = cancelled ? theme.fg("warning", "⊘") : theme.fg("error", "✗");
        }
        const summary = reason
          ? stripVTControlCharacters(reason).split(/[\r\n]/, 1)[0].replaceAll("\t", " ")
          : callSummary(calls);
        const ms = ctx.durationMs;
        const time = ms === undefined ? "" : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
        const key = ctx.keyText("app.tools.expand");
        const line = [theme.bold("codemode"), summary, time, key && `${key} to expand`].filter(Boolean).join("  ");
        row.addChild(new TruncatedText(`${status} ${theme.fg("text", line)}`));
        return row;
      },
    };
  });
}
