// What went to which model, for the Model Mix keys and the cost dial.
import { CLAUDE_LOGS } from "../usage-index.js";

export const TOKEN_COUNTS = {
	all: (t) => t.input + t.output + t.cacheWrite + t.cacheRead,
	"no-cache-read": (t) => t.input + t.output + t.cacheWrite,
	io: (t) => t.input + t.output,
};

/** Usage per model family (or per model) over some days, largest first. */
export function modelItems(index, days, s) {
	const format = index.format ?? CLAUDE_LOGS;
	const groups = new Map();
	for (const [model, t] of index.byModel(days)) {
		const { id: family, name: familyName } = format.family(model);
		const key = s.group === "model" ? model : family;
		const name = s.group === "model" ? format.label(model) : familyName;
		const item = groups.get(key) ?? { name, family, tokens: 0, cost: 0 };
		item.tokens += TOKEN_COUNTS[s.count ?? "all"](t);
		item.cost += t.cost;
		groups.set(key, item);
	}
	const items = [...groups.values()].map((item) => ({ ...item, value: s.metric === "cost" ? item.cost : item.tokens }));
	const total = items.reduce((sum, item) => sum + item.value, 0);
	return { total, items: items.filter((item) => item.value > 0).map((item) => ({ ...item, share: item.value / total })).sort((a, b) => b.value - a.value) };
}
