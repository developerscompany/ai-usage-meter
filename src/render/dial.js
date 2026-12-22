// Images for the touch strip above a Stream Deck + dial: 200×100, one pixmap that fills the dial's segment.
import { formatMoney, percentParts } from "../format.js";
import { logo } from "./logos.js";
import { FAMILY_COLORS } from "./models.js";
import { COLORS, FONT, bar, esc, labelWidth, levelColor, rect, text, textWidth } from "./svg.js";

export const DIAL_WIDTH = 200;
export const DIAL_HEIGHT = 100;
/** What turning a dial goes through: monthly spend, tokens or API cost, plan limits. */
export const DIAL_VIEWS = ["used", "left", "forecast"];
export const USAGE_VIEWS = ["today", "week", "month", "models"];
export const LIMIT_VIEWS = ["fiveHour", "sevenDay"];

/** A dial's turn: one view on or back, round and round. */
export const turnThrough = (views) => (s, step) => {
	s.view = views[(views.indexOf(s.view) + step + views.length) % views.length];
};

const DAY_MS = 86_400_000;
const LEFT = 12;
const RIGHT = 188;

const svg = (parts) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${DIAL_WIDTH}" height="${DIAL_HEIGHT}" viewBox="0 0 ${DIAL_WIDTH} ${DIAL_HEIGHT}" font-family="${FONT}"><rect width="${DIAL_WIDTH}" height="${DIAL_HEIGHT}" fill="${COLORS.bg}"/>${parts.join("")}</svg>`;

/** Text that gets smaller letters until it fits into `width` pixels. */
function fitted(x, y, max, width, fill, value, o) {
	let size = max;
	while (size > 10 && textWidth(value, size) > width) size--;
	return text(x, y, size, fill, esc(value), o);
}

function top(label, { tag, logo: mark, value, color } = {}) {
	const x = LEFT + (mark ? 23 : 0);
	// the label gives way to the number beside it
	const room = RIGHT - x - (value ? textWidth(value, 24) + 8 : 0) - (tag ? labelWidth(tag, 11) + 6 : 0);
	let size = 15;
	while (size > 10 && labelWidth(label, size) > room) size--;
	return [
		mark ? logo(mark, LEFT, 9, 18) : "",
		text(x, 24, size, COLORS.white, esc(label), { anchor: "start" }),
		tag ? text(x + labelWidth(label, size) + 6, 24, 11, COLORS.gray, esc(tag), { anchor: "start" }) : "",
		value ? text(RIGHT, 27, 24, color ?? COLORS.white, esc(value), { anchor: "end" }) : "",
	];
}

/** The strip for "loading", "no login" and error states. */
export function dialMessage(label, message, { detail = "", color = COLORS.orange, tag, logo: mark } = {}) {
	return svg([...top(label, { tag, logo: mark }), fitted(LEFT, 58, 18, RIGHT - LEFT, color, message, { anchor: "start" }), detail ? fitted(LEFT, 82, 14, RIGHT - LEFT, COLORS.gray, detail, { anchor: "start" }) : ""]);
}

/**
 * Where a month's spend is heading if the average so far holds. Nothing in a month's first day: a few
 * hours say too little about the other thirty days.
 * @returns {{ total: number, perDay: number, hitsAt: number | null } | null} hitsAt: when the limit is reached, if before the reset
 */
export function forecastSpend({ spent, limit, startsAt, resetsAt, now }) {
	const elapsed = now - startsAt;
	if (elapsed < DAY_MS || resetsAt <= now) return null;
	const perMs = spent / elapsed;
	const total = spent + perMs * (resetsAt - now);
	const hitsAt = limit > 0 && spent < limit && total >= limit ? now + (limit - spent) / perMs : null;
	return { total, perDay: perMs * DAY_MS, hitsAt };
}

/**
 * A month's spend against its limit.
 * @param {string} view one of DIAL_VIEWS
 * @param {{ spent: number, limit: number | null, used: number, startsAt: number, resetsAt: number, now: number, warn: number,
 *           danger: number, tag?: string, logo?: string | null, note?: string, stale?: boolean, day: (ms: number) => string }} o
 *        note: replaces the bottom line, for what is wrong with the numbers or "updating…"
 */
export function renderSpendDial(view, o) {
	const { spent, limit, used, resetsAt, warn, danger, day } = o;
	const head = { tag: o.tag, logo: o.logo };
	const width = RIGHT - LEFT;
	const capped = limit !== null && limit > 0;
	const money = (y, value) => fitted(LEFT, y, 20, width, COLORS.text, value, { anchor: "start" });
	const bottom = (value, color = COLORS.gray, right = "") => [
		text(LEFT, 90, 14, o.note ? COLORS.orange : color, esc(o.note || value), { anchor: "start" }),
		right && !o.note ? text(RIGHT, 90, 14, COLORS.gray, esc(right), { anchor: "end" }) : "",
	];
	const resets = `Resets ${day(resetsAt)}`;
	const body = (parts) => svg(o.stale ? [`<g opacity="0.45">${parts.join("")}</g>`] : parts);

	if (view === "forecast") {
		const f = forecastSpend(o);
		if (!f) return body([...top("FORECAST", head), money(52, "Too early to tell"), ...bottom(resets)]);
		const share = capped ? (f.total / limit) * 100 : 0;
		const over = capped && (f.hitsAt !== null || spent >= limit);
		const color = !capped ? COLORS.white : over ? COLORS.red : levelColor(share, danger, 100);
		const outlook = !capped ? "no limit" : spent >= limit ? "Limit reached" : f.hitsAt !== null ? `Limit ${day(f.hitsAt)}` : "On pace";
		return body([
			...top("FORECAST", { ...head, value: capped ? `${Math.min(999, Math.round(share))}%` : "", color }),
			money(52, `~${formatMoney(Math.round(f.total))} by ${day(resetsAt)}`),
			capped ? bar(LEFT, 62, width, 9, share / 100, color) : "",
			...bottom(outlook, capped ? color : COLORS.gray, `${formatMoney(f.perDay)}/day`),
		]);
	}
	if (!capped) return body([...top("SPEND", head), money(54, `${formatMoney(spent)} spent`), ...bottom(resets, COLORS.gray, "no limit")]);
	const color = levelColor(used, warn, danger);
	const parts = percentParts(used);
	if (view === "left") {
		return body([
			...top("LEFT", { ...head, value: `${parts.left}%`, color }),
			money(52, `${formatMoney(Math.max(0, limit - spent))} of ${formatMoney(limit)}`),
			bar(LEFT, 62, width, 9, parts.left / 100, color),
			...bottom(resets),
		]);
	}
	return body([
		// over the limit it says by how much, where a key stops at 100%
		...top("SPEND", { ...head, value: `${Math.min(999, Math.floor(used))}%`, color }),
		money(52, `${formatMoney(spent)} / ${formatMoney(limit)}`),
		bar(LEFT, 62, width, 9, used / 100, color),
		...bottom(resets),
	]);
}

/** The bottom line: what it says and something at its right, or a note in place of both. */
const footer = (note, left, right = "", color = COLORS.gray) =>
	note ? [text(LEFT, 90, 14, COLORS.orange, esc(note), { anchor: "start" })] : [text(LEFT, 90, 14, color, esc(left), { anchor: "start" }), right ? text(RIGHT, 90, 14, COLORS.gray, esc(right), { anchor: "end" }) : ""];

/** Tokens or API cost of a period, with a bar per hour or day. */
export function renderUsageDial({ label, total, foot, bars, tag, logo: mark, note }) {
	const width = RIGHT - LEFT;
	const step = width / bars.length;
	const gap = bars.length > 14 ? 1.5 : 4;
	const most = Math.max(...bars.map((b) => b.value), 0);
	const height = 30;
	const base = 70;
	return svg([
		...top(label, { tag, logo: mark, value: total }),
		...bars.map((b, i) => {
			const h = most > 0 && b.value > 0 ? Math.max(2, (b.value / most) * height) : 1;
			return rect(LEFT + i * step + gap / 2, base - h, step - gap, h, b.value > 0 ? (b.today ? COLORS.orange : COLORS.teal) : COLORS.track, { rx: Math.min(2, h / 2) });
		}),
		...footer(note, ...foot),
	]);
}

/** Which models a period's tokens or cost went to. */
export function renderModelsDial({ label, total, items, tag, logo: mark, note }) {
	const head = top(`${label} MIX`, { tag, logo: mark, value: total });
	if (!items.length) return svg([...head, text(LEFT, 58, 16, COLORS.gray, "no usage", { anchor: "start" }), ...footer(note, "")]);
	const out = [rect(LEFT, 40, RIGHT - LEFT, 14, COLORS.track, { rx: 3 })];
	let x = LEFT;
	for (const item of items) {
		const w = item.share * (RIGHT - LEFT);
		if (w >= 0.5) out.push(rect(x, 40, w, 14, FAMILY_COLORS[item.family] ?? COLORS.gray));
		x += w;
	}
	// two rows of two names; a note takes the second row
	items.slice(0, note ? 2 : 4).forEach((item, i) => {
		const left = LEFT + (i % 2) * 92;
		const y = 73 + Math.floor(i / 2) * 18;
		const share = item.share < 0.01 ? "<1%" : `${Math.round(item.share * 100)}%`;
		out.push(`<circle cx="${left + 4}" cy="${y - 4.5}" r="4" fill="${FAMILY_COLORS[item.family] ?? COLORS.gray}"/>`);
		out.push(text(left + 12, y, 13, COLORS.text, esc(`${item.name} ${share}`), { anchor: "start" }));
	});
	return svg([...head, ...out, ...(note ? footer(note, "") : [])]);
}

const LIMIT_NAMES = { fiveHour: ["5-HOUR", "5-hour"], sevenDay: ["WEEKLY", "Weekly"] };

/** One plan limit large, with the other in the bottom line. */
export function renderLimitDial(name, { main, other, resets, show, warn, danger, tag, logo: mark, note, stale }) {
	const [label] = LIMIT_NAMES[name];
	const [, otherLabel] = LIMIT_NAMES[name === "fiveHour" ? "sevenDay" : "fiveHour"];
	const shown = (w) => percentParts(w.used)[show === "left" ? "left" : "used"];
	const foot = footer(note, other ? `${otherLabel} ${shown(other)}% ${show}` : "");
	const color = main ? levelColor(main.used, warn, danger) : COLORS.gray;
	const parts = main
		? [...top(label, { tag, logo: mark, value: `${shown(main)}%`, color }), fitted(LEFT, 50, 16, RIGHT - LEFT, COLORS.text, resets, { anchor: "start" }), bar(LEFT, 61, RIGHT - LEFT, 9, shown(main) / 100, color), ...foot]
		: [...top(label, { tag, logo: mark }), text(LEFT, 54, 16, COLORS.gray, "not on this plan", { anchor: "start" }), ...foot];
	return svg(stale ? [`<g opacity="0.45">${parts.join("")}</g>`] : parts);
}
