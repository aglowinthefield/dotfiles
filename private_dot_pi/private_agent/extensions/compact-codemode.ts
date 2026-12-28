import { stripVTControlCharacters } from "node:util";
import type { CodemodeToolDetails, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, type Component, Container, TruncatedText } from "@earendil-works/pi-tui";

function expandedRow(content: Component, padding: number) {
  const row = new Box(padding, 0);
  row.addChild(content);
  return row;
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
        if (ctx.expanded) {
          return expandedRow(renderCall(args, theme, { ...ctx, lastComponent: undefined }), ctx.outputPad);
        }
        // Keep the placeholder until the first progress update, including while Pi waits to start.
        const placeholder = new Container();
        if (ctx.isPartial) placeholder.addChild(new TruncatedText(theme.fg("muted", "… codemode"), ctx.outputPad));
        ctx.state.compactCall = placeholder;
        return placeholder;
      },
      renderResult(result, options, theme, ctx) {
        // Pi stops its live timer on the final update, even if we collapsed it mid-run.
        // Never pass our compact component back as Pi's cached container.
        const payload = options.expanded ? result : { content: [], details: undefined };
        const full = renderResult(payload, options, theme, { ...ctx, lastComponent: undefined });
        if (options.expanded) return expandedRow(full, ctx.outputPad);
        ctx.state.compactCall?.clear();

        const calls = (result.details as CodemodeToolDetails | undefined)?.calls ?? [];
        const problem = calls.find(call => call.status === "error") ?? calls.find(call => call.status === "cancelled");
        let reason = problem && `${problem.name}: ${problem.error || problem.status}`;
        if (ctx.isError) {
          const last = result.content.findLast(part => part.type === "text");
          reason = last?.text.split("Script error:\n").at(-1)?.trim() || "Script failed";
        }

        const title = theme.fg("toolTitle", theme.bold("codemode"));
        let status = options.isPartial ? theme.fg("warning", "…") : theme.fg("success", "✓");
        let summary = "";
        if (reason) {
          const cancelled = !ctx.isError && problem?.status === "cancelled";
          const color = cancelled ? "warning" : "error";
          status = theme.fg(color, cancelled ? "⊘" : "✗");
          summary = theme.fg(color, stripVTControlCharacters(reason).split(/[\r\n]/, 1)[0].replaceAll("\t", " "));
        } else if (calls.length) {
          summary = theme.fg("muted", callSummary(calls));
        }
        const ms = ctx.durationMs;
        const time = ms === undefined ? "" : theme.fg("muted", ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);
        const key = ctx.keyText("app.tools.expand");
        const hint = key && theme.fg("muted", `${key} to expand`);
        const line = [`${status} ${title}`, summary, time, hint].filter(Boolean).join("  ");
        return new TruncatedText(line, ctx.outputPad);
      },
    };
  });
}
