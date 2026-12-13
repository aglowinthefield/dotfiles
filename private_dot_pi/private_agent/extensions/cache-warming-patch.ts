// Patches pi's installed build so idle cache warming survives end-of-turn context rebuilds.
// Upstream bug: https://github.com/earendil-works/pi/issues/10956 (open since 2026-10-14).
// Pi checks that the conversation is unchanged by comparing message objects, but every
// end-of-turn rebuild creates new objects for custom, summary and edited messages, so
// warming stops with "conversation context changed". The patch compares those messages by
// what the model sees instead. Pi updates install a fresh copy, so this reapplies it on
// session start; it takes effect from the next pi start. Delete this file once #10956 ships.
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MARKER = "/*pi-10956*/";
const SAME =
	"{let other=currentMessages[index];if(other===message)return true;" +
	"if(!other||other.role!==message.role)return false;" +
	"let key=m=>JSON.stringify([m.content,m.summary,m.toolCallId,m.isError,m.customType]);" +
	`return key(message)===key(other)}${MARKER}`;
const TARGETS = [
	"messages.every((message,index)=>currentMessages[index]===message)",
	"messages.every((message, index) => currentMessages[index] === message)",
];

function packageRoot(): string | undefined {
	let dir = dirname(realpathSync(process.argv[1] ?? ""));
	while (dir !== dirname(dir)) {
		if (existsSync(join(dir, "package.json")) && dir.endsWith("pi-coding-agent")) return dir;
		dir = dirname(dir);
	}
	return undefined;
}

function candidateFiles(root: string): string[] {
	const chunks = join(root, "dist", "bundle", "chunks");
	const files = existsSync(chunks) ? readdirSync(chunks).map((f) => join(chunks, f)) : [];
	return [...files.filter((f) => f.endsWith(".js")), join(root, "dist", "core", "sdk.js")];
}

/** Returns "patched", "already" or "missing" (pi changed the code; check whether #10956 shipped). */
export function applyPatch(root: string): "patched" | "already" | "missing" {
	let patched = false;
	let already = false;
	for (const file of candidateFiles(root)) {
		if (!existsSync(file)) continue;
		const source = readFileSync(file, "utf8");
		if (source.includes(MARKER)) already = true;
		let next = source;
		for (const target of TARGETS) {
			next = next.replace(target, "messages.every((message,index)=>" + SAME + ")");
		}
		if (next !== source) {
			writeFileSync(file, next);
			patched = true;
		}
	}
	return patched ? "patched" : already ? "already" : "missing";
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		const root = packageRoot();
		if (!root) return;
		let result: ReturnType<typeof applyPatch>;
		try {
			result = applyPatch(root);
		} catch (error) {
			ctx.ui.notify(`cache-warming-patch failed: ${String(error)}`, "warning");
			return;
		}
		if (result === "patched") {
			ctx.ui.notify("Patched pi for #10956 (cache warming). Restart pi to use it.", "info");
		} else if (result === "missing") {
			ctx.ui.notify(
				"cache-warming-patch: pi's code changed. Check whether #10956 is fixed, then delete the extension.",
				"warning",
			);
		}
	});
}
