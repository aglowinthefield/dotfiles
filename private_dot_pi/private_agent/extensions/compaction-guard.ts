// Keeps pi's compaction summary from snowballing, and stops a failing compaction from re-running
// on every turn.
//
// Pi merges each new summary into the previous one with no length limit, and since pi #9512 a
// summary may use the model's whole output limit. On 2026-12-08 a Fable session at max thinking
// grew its summary from 10k to 273k characters in 16 compactions, the last one 127k output tokens.
// The next summary needed more than Fable's 128k limit, so every compaction after that stopped at
// the cap and was thrown away. The context stayed over the threshold, so pi tried again before
// every turn: about 30 attempts of 15 minutes and 128k output tokens each, overnight.
//
// This runs pi's own compact() with a length budget in the instructions and medium thinking, and
// after two failures in a row it cancels threshold compactions until one succeeds. Overflow
// recovery and /compact still run, since the turn can't go on without them.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export const BUDGET_INSTRUCTIONS =
  "Keep the whole summary under 4,000 words. Rewrite the previous summary instead of appending " +
  "to it: drop finished steps, superseded plans, command output and long file lists, and keep " +
  "the goal, constraints, decisions, current state, next steps, and the exact paths, ids and " +
  "commands needed to continue.";

const MAX_FAILURES = 2;
const CAPPED_LEVELS = new Set(["high", "xhigh", "max"]);

type Compact = typeof import("@earendil-works/pi-coding-agent").compact;

export function createCompactionGuard(compact: Compact) {
  return function (pi: ExtensionAPI) {
    let failures = 0;

    pi.on("session_before_compact", async (event, ctx: ExtensionContext) => {
      const { preparation, customInstructions, reason, signal } = event;
      const model = ctx.model;
      if (!model) return;

      if (reason === "threshold" && failures >= MAX_FAILURES) {
        ctx.ui.notify(
          `Compaction skipped: it failed ${failures} times in a row. Run /compact to try again.`,
          "warning",
        );
        return { cancel: true };
      }

      const level = pi.getThinkingLevel();
      const thinking = CAPPED_LEVELS.has(level) ? "medium" : level;
      const instructions = customInstructions
        ? `${customInstructions}\n\n${BUDGET_INSTRUCTIONS}`
        : BUDGET_INSTRUCTIONS;
      const stream = (m: any, context: any, options: any) => ctx.modelRegistry.streamSimple(m, context, options);

      try {
        const result = await compact(preparation, model, undefined, undefined, instructions, signal, thinking, stream);
        failures = 0;
        return { compaction: result };
      } catch (error) {
        if (signal.aborted) return { cancel: true };
        failures++;
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Compaction failed (${failures} in a row): ${message}`, "error");
        return { cancel: true };
      }
    });
  };
}

export default createCompactionGuard(async (...args) => {
  const { compact } = await import("@earendil-works/pi-coding-agent");
  return compact(...args);
});
