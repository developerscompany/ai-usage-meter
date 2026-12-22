// The touch strip of a Stream Deck + dial: views, forecast and error states.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { accountSessions } from "../src/account-sessions.js";
import { bothLimitsAction, extraAction } from "../src/actions/limits.js";
import { costAction, tokensAction } from "../src/actions/series.js";
import { forecastSpend } from "../src/render/dial.js";
import { UsageIndex } from "../src/usage-index.js";
import { assistantLines } from "./fixtures.js";

const visible = (svg) => [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
const now = new Date(2026, 11, 21, 12); // 20.5 of December's 31 days are over
const svc = (extra, o = {}) => ({ data: extra === undefined ? null : { extra }, error: null, fetchedAt: now.getTime(), stale: () => false, ...o });
const show = (view, limits, o = {}) => extraAction.dial.render({ settings: extraAction.normalize({ view }), limits, now: o.now ?? now, updating: o.updating });
const extra = (spent, limit) => ({ enabled: true, spent, limit, used: limit ? (spent / limit) * 100 : null });

test("a dial shows spend, what is left and a forecast", () => {
	assert.deepEqual(visible(show("used", svc(extra(412, 600)))), ["SPEND", "68%", "$412 / $600", "Resets Jan 1"]);
	assert.deepEqual(visible(show("left", svc(extra(412, 600)))), ["LEFT", "32%", "$188 of $600", "Resets Jan 1"]);
	assert.deepEqual(visible(show("forecast", svc(extra(205, 600)))), ["FORECAST", "52%", "~$310 by Jan 1", "On pace", "$10/day"]);
	assert.deepEqual(visible(show("forecast", svc(extra(410, 600)))), ["FORECAST", "103%", "~$620 by Jan 1", "Limit Dec 31", "$20/day"]);
	assert.deepEqual(visible(show("forecast", svc(extra(650, 600)))).slice(3), ["Limit reached", "$31.71/day"]);
});

test("spend over the limit, without a limit and at zero", () => {
	assert.equal(visible(show("used", svc(extra(650, 600))))[1], "108%");
	assert.deepEqual(visible(show("left", svc(extra(650, 600)))).slice(1, 3), ["0%", "$0 of $600"]);
	assert.deepEqual(visible(show("used", svc(extra(412, null)))), ["SPEND", "$412 spent", "Resets Jan 1", "no limit"]);
	assert.deepEqual(visible(show("forecast", svc(extra(205, null)))), ["FORECAST", "~$310 by Jan 1", "no limit", "$10/day"]);
	assert.ok(!/NaN|Infinity|undefined|null/.test(["used", "left", "forecast"].map((v) => show(v, svc(extra(0, 600)))).join("")));
});

test("no forecast from a month's first hours", () => {
	const early = new Date(2026, 11, 1, 5);
	assert.equal(forecastSpend({ spent: 9, limit: 600, startsAt: new Date(2026, 11, 1).getTime(), resetsAt: new Date(2027, 0, 1).getTime(), now: early.getTime() }), null);
	assert.ok(visible(show("forecast", svc(extra(9, 600)), { now: early })).includes("Too early to tell"));
});

test("states without current numbers", () => {
	assert.ok(visible(show("used", svc(undefined))).includes("loading…"));
	assert.ok(visible(show("used", svc(undefined, { error: { code: "expired" } }))).includes("login expired"));
	assert.ok(visible(show("used", svc({ enabled: false }))).includes("not enabled"));
	assert.ok(visible(show("used", svc(extra(412, 600), { error: { code: "expired" } }))).includes("login expired"));
	assert.ok(visible(show("used", svc(extra(412, 600)), { updating: true })).includes("updating…"));
});

test("turning goes round in both directions and mends an unknown view", () => {
	const s = extraAction.normalize({ view: "nonsense" });
	const seen = [s.view];
	for (const step of [1, 1, 1, -1]) {
		extraAction.dial.turn(s, step);
		seen.push(s.view);
	}
	assert.deepEqual(seen, ["used", "left", "forecast", "used", "forecast"]);
});

/** Two profiles that share one log folder, with a session of each and one that is in neither history. */
function sharedLogs() {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "dial-"));
	const logs = path.join(home, ".claude", "projects", "p");
	fs.mkdirSync(logs, { recursive: true });
	fs.mkdirSync(path.join(home, ".claude-personal"));
	fs.symlinkSync(path.join(home, ".claude", "projects"), path.join(home, ".claude-personal", "projects"));
	const know = (dir, id) => fs.appendFileSync(path.join(home, dir, "history.jsonl"), `${JSON.stringify({ display: "hi", sessionId: id })}\n`);
	const log = (id, model, output) => fs.appendFileSync(path.join(logs, `${id}.jsonl`), `${assistantLines({ at: new Date(2026, 11, 21, 9), tokens: { output }, sessionId: id, model }).join("\n")}\n`);
	know(".claude", "w1");
	know(".claude-personal", "p1");
	log("w1", "claude-opus-5-5", 1_000_000);
	log("p1", "claude-sonnet-5-5", 1_000_000);
	log("sdk", "claude-haiku-5-5", 1_000_000);
	const index = (account) => new UsageIndex(() => [path.join(home, ".claude", "projects")], { now: () => now, sessionsOf: account ? accountSessions(account, home) : null });
	return { know, log, index };
}

test("cost of one account, although both write into the same log folder", async () => {
	const { know, log, index } = sharedLogs();
	const [all, work, personal] = [index(""), index("~/.claude"), index("~/.claude-personal")];
	for (const i of [all, work, personal]) await i.refresh();
	const models = (i) => [...i.byModel(["2026-12-21"]).keys()].sort();
	assert.deepEqual(models(all), ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
	assert.deepEqual(models(work), ["claude-opus-5-5"]);
	assert.deepEqual(models(personal), ["claude-sonnet-5-5"]);
	assert.deepEqual([...work.skipped].sort(), ["p1", "sdk"]);

	// logged before the history names it: counted from the next scan on, once
	const before = work.sum(["2026-12-21"]);
	log("w2", "claude-opus-5-5", 1_000_000);
	await work.refresh();
	assert.equal(work.sum(["2026-12-21"]).cost, before.cost);
	know(".claude", "w2");
	await work.refresh();
	await work.refresh();
	assert.equal(work.sum(["2026-12-21"]).output, 2 * before.output);
	assert.equal(work.sum(["2026-12-21"]).requests, 2);
});

test("a cost dial: periods, model mix and states", async () => {
	const { index } = sharedLogs();
	const usage = index("");
	const cost = (view, o = {}) => visible(costAction.dial.render({ settings: costAction.normalize({ view, tag: "W" }), usage, now, ...o }));
	assert.deepEqual(cost("today"), ["COST", "W", "scanning…"]);
	await usage.refresh();
	const total = usage.sum(["2026-12-21"]).cost;
	assert.deepEqual(cost("today").slice(0, 4), ["TODAY", "W", `$${total.toFixed(total < 9.995 ? 2 : 1)}`, "API cost"]);
	assert.match(cost("today")[4], /^~\$.*\/h$/);
	assert.equal(cost("week")[0], "7 DAYS");
	assert.equal(cost("month")[0], "DEC");
	assert.match(cost("models").join("|"), /^DEC MIX\|W\|\$[\d.]+\|Opus \d+%\|Sonnet \d+%\|Haiku \d+%$/);
	assert.ok(cost("today", { updating: true }).includes("updating…"));
	const s = costAction.normalize({});
	const seen = [1, 1, 1, 1].map((step) => (costAction.dial.turn(s, step), s.view));
	assert.deepEqual(seen, ["week", "month", "models", "today"]);
});

test("a limits dial: both limits, left or used, and a plan without them", () => {
	const at = now.getTime() + 2 * 3_600_000;
	const windows = { fiveHour: { used: 25.4, resetsAt: at }, sevenDay: { used: 85, resetsAt: at } };
	const limits = (w, o = {}) => ({ data: {}, error: null, fetchedAt: now.getTime(), stale: () => false, window: (n) => w[n] ?? null, ...o });
	const draw = (settings, svc) => visible(bothLimitsAction.dial.render({ settings: bothLimitsAction.normalize(settings), limits: svc, now }));
	const five = draw({ tag: "P" }, limits(windows));
	assert.deepEqual([five[0], five[1], five[2], five[4]], ["5-HOUR", "P", "75%", "Weekly 15% left"]);
	assert.match(five[3], /^Resets /);
	const week = draw({ view: "sevenDay", show: "used" }, limits(windows));
	assert.deepEqual([week[0], week[1], week[3]], ["WEEKLY", "85%", "5-hour 25% used"]);
	assert.ok(draw({}, limits({})).includes("not on this plan"));
	assert.ok(draw({}, limits({}, { data: null, error: { code: "expired" } })).includes("login expired"));
	assert.ok(draw({}, limits({}, { data: null })).includes("loading…"));
});

test("a tokens dial: totals, output and cache share, counted as set, per account", async () => {
	const { index } = sharedLogs();
	const [all, work] = [index(""), index("~/.claude")];
	const tokens = (usage, settings) => visible(tokensAction.dial.render({ settings: tokensAction.normalize(settings), usage, now }));
	assert.deepEqual(tokens(all, {}), ["TOKENS", "scanning…"]);
	await all.refresh();
	await work.refresh();
	assert.deepEqual(tokens(all, { tag: "W" }), ["TODAY", "W", "3.00M", "out 3.00M"], "nothing was read, so there is no cache share");
	assert.deepEqual(tokens(work, {}), ["TODAY", "1.00M", "out 1.00M"]);
	const mix = tokens(all, { view: "models" });
	assert.deepEqual(mix.slice(0, 2), ["DEC MIX", "3.00M"]);
	assert.deepEqual(mix.slice(2).sort(), ["Haiku 33%", "Opus 33%", "Sonnet 33%"], "equal shares, in any order");

	const totals = { input: 100_000, output: 200_000, cacheWrite: 900_000, cacheRead: 9_000_000, requests: 1, cost: 1 };
	const usage = { lastScan: {}, roots: ["x"], days: new Map(), sum: () => totals, day: () => totals, hour: () => totals };
	assert.deepEqual(tokens(usage, {}).slice(1), ["10.2M", "out 0.20M", "cache 90%"]);
	assert.equal(tokens(usage, { count: "io" })[1], "0.30M");
	assert.deepEqual(tokensAction.needs(tokensAction.normalize({ account: "~/.claude" })), [{ kind: "usage", provider: "claude", arg: "", account: "~/.claude" }]);
});
