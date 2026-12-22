// Which sessions belong to one Claude account. Its logs do not say, and profiles may even share one
// `projects` folder (a symlink), but each profile keeps its own history.jsonl of prompts with session ids.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountDir } from "./login.js";

/**
 * Session ids in a profile's prompt history, read again whenever the file changes. Sessions without typed
 * prompts (the SDK, the desktop app, editor extensions) are in no history: they belong to no account here.
 * @returns {() => Set<string>}
 */
export function accountSessions(account, home = os.homedir()) {
	const file = path.join(accountDir(account, home), "history.jsonl");
	let stamp = "";
	let ids = new Set();
	return () => {
		try {
			const st = fs.statSync(file);
			const now = `${st.ino}:${st.size}:${st.mtimeMs}`;
			if (now !== stamp) {
				const found = new Set();
				for (const line of fs.readFileSync(file, "utf8").split("\n")) {
					try {
						const id = JSON.parse(line)?.sessionId;
						if (typeof id === "string") found.add(id);
					} catch {
						// an empty line, or one still being written
					}
				}
				ids = found;
				stamp = now;
			}
		} catch {
			// no history here, or not readable just now: keep what is known
		}
		return ids;
	};
}
