#!/usr/bin/env node
// review-queue.mjs: book CodeRabbit PR reviews one at a time, in your order, only for PRs that are ready.
//
//   node scripts/review-queue.mjs status [--json]
//   node scripts/review-queue.mjs next [--dry-run] [--notify "<command>"]
//
// Why: CodeRabbit's PR-review allowance belongs to one GitHub identity. When several agents open PRs under the same
// account, they share it, and a request sent before a slot is free is simply lost. This script is the only thing that
// asks for reviews. It never merges, never approves and never posts anything but "@coderabbitai review".
//
// Needs Node 18+ and the GitHub CLI (`gh auth login`). GitHub REST only. No dependencies.
// Files (default folder .review-queue/, keep it out of git):
//   queue.json               the order: { "owner": "<org>", "entries": [ { "repo", "pr", "priority", "session", ... } ] }
//   second-look/<repo>-<pr>.json   { "records": [ { "head": "<sha>", "verdict": "clean"|"findings", "at": "<iso>" } ] }
//   log.json                 every review this script booked (the slot estimate reads it)
//   findings/<repo>-<pr>-<sha8>.md  what CodeRabbit said, for the agent that owns the PR
//
// Exit codes for `next`: 0 reviewed (or the commit already had its review), 1 gave up or error, 2 usage error,
// 3 nothing is ready, 4 another `next` is running.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BOT = "coderabbitai[bot]";
const PRIORITY = { high: 0, medium: 1, low: 2 };
// CodeRabbit's own wording. Its text is untrusted data: this script only matches it, never acts on it.
const LIMIT_RE = /review rate limited|rate limited by coderabbit\.ai|review limit reached/i;
const ALREADY_RE = /already reviewed the last commit/i;
const CLOSED_RE = /pull request is closed/i;
const FINISHED_RE = /review finished/i;

// ---------- pure rules (unit-tested in review-queue.test.mjs) ----------

/** CI state of a commit from its check runs and commit statuses: "green", "pending" or "red". CodeRabbit's own check doesn't count. */
export function ciState(checkRuns, statuses) {
	const runs = checkRuns.filter((r) => !/coderabbit/i.test(r.app?.slug ?? r.name ?? ""));
	const latest = new Map();
	for (const s of statuses) if (!/coderabbit/i.test(s.context) && !latest.has(s.context)) latest.set(s.context, s.state);
	const states = [
		...runs.map((r) => (r.status !== "completed" ? "pending" : ["success", "neutral", "skipped"].includes(r.conclusion) ? "green" : "red")),
		...[...latest.values()].map((s) => (s === "success" ? "green" : s === "pending" ? "pending" : "red")),
	];
	if (states.length === 0) return "pending";
	if (states.includes("red")) return "red";
	if (states.includes("pending")) return "pending";
	return "green";
}

/** A real CodeRabbit review (its thread replies show up as empty COMMENTED reviews and don't count). */
export const isRealReview = (r) => r.user?.login === BOT && (r.state !== "COMMENTED" || (r.body ?? "").trim() !== "");

/** The newest second-look verdict for this commit, or null. A short sha (7+ characters) matches too. */
export function secondLook(records, head) {
	const mine = (records ?? []).filter((r) => r.head && r.head.length >= 7 && head.startsWith(r.head));
	mine.sort((a, b) => String(a.at).localeCompare(String(b.at)));
	return mine.at(-1)?.verdict ?? null;
}

/** Why an entry is not ready (empty list = ready). `facts` is what was read from GitHub and the files. */
export function waitReasons(entry, facts) {
	const why = [];
	if (facts.state !== "open") return [`PR is ${facts.state}`];
	if (entry.hold) why.push(`hold: ${entry.hold}`);
	if (facts.ci !== "green") why.push(`CI ${facts.ci}`);
	if (facts.mergeable === false) why.push("merge conflict");
	for (const dep of facts.deps ?? []) if (!dep.ok) why.push(`waits for ${dep.ref} (${dep.why})`);
	if (facts.reviewedHead) why.push("CodeRabbit already reviewed this commit: push the fixes first");
	if (entry.secondLook !== "skip" && facts.secondLook !== "clean") why.push(facts.secondLook ? "second look found issues" : "no second look for this commit");
	return why;
}

/** Review order: priority (high, medium, low, none), then the order in the file. */
export function ordered(entries) {
	return entries
		.map((e, i) => ({ e, i }))
		.sort((a, b) => (PRIORITY[a.e.priority] ?? 3) - (PRIORITY[b.e.priority] ?? 3) || a.i - b.i)
		.map((x) => x.e);
}

/** Milliseconds in CodeRabbit's "please wait 12 minutes and 3 seconds", or null. */
export function limitWaitMs(text) {
	if (!LIMIT_RE.test(text)) return null;
	const n = (re) => Number(text.match(re)?.[1] ?? 0);
	const s = n(/(\d+)\s*hours?/i) * 3600 + n(/(\d+)\s*minutes?/i) * 60 + n(/(\d+)\s*seconds?/i);
	return s > 0 ? s * 1000 : null;
}

/** When the next slot is free: one review per `slotMinutes` after the last ask that went through. */
export function nextSlotAt(log, slotMinutes, now = Date.now()) {
	const last = Math.max(0, ...log.filter((l) => l.askedAt && l.outcome !== "refused").map((l) => Date.parse(l.askedAt)));
	return Math.max(now, last + slotMinutes * 60_000);
}

// ---------- GitHub and files ----------

const gh = (args) => JSON.parse(execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 << 20 }) || "null");
const ghAll = (path) => gh(["--paginate", "--slurp", path]).flat();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : fallback);
const ref = (owner, e) => `${owner}/${e.repo}#${e.pr}`;

function parseArgs(argv) {
	const o = { cmd: argv[0], dir: ".review-queue", slotMinutes: 60, dryRun: false, json: false, notify: null };
	for (let i = 1; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--dry-run") o.dryRun = true;
		else if (a === "--json") o.json = true;
		else if (a === "--dir") o.dir = argv[++i];
		else if (a === "--slot-minutes") o.slotMinutes = Number(argv[++i]);
		else if (a === "--notify") o.notify = argv[++i];
		else throw new Error(`unknown option ${a}`);
	}
	if (!["status", "next"].includes(o.cmd)) throw new Error("usage: review-queue.mjs status|next [options]");
	return o;
}

/** Reads GitHub for one entry and returns its facts. */
function readFacts(owner, entry, dir, log) {
	const repo = `repos/${owner}/${entry.repo}`;
	const pr = gh([`${repo}/pulls/${entry.pr}`]);
	const head = pr.head.sha;
	const state = pr.merged_at ? "merged" : pr.state;
	const checkRuns = gh([`${repo}/commits/${head}/check-runs?per_page=100`]).check_runs;
	const statuses = gh([`${repo}/commits/${head}/statuses?per_page=100`]);
	const reviews = ghAll(`${repo}/pulls/${entry.pr}/reviews?per_page=100`);
	const deps = (entry.reviewAfterMerge ?? []).map((d) => {
		const [r, n] = d.split("#");
		const dpr = gh([`repos/${owner}/${r}/pulls/${n}`]);
		if (!dpr.merged_at) return { ref: d, ok: false, why: "not merged" };
		if (r !== entry.repo) return { ref: d, ok: true };
		const cmp = gh([`${repo}/compare/${dpr.merge_commit_sha}...${head}`]);
		return { ref: d, ok: ["ahead", "identical"].includes(cmp.status), why: "merge the base branch in" };
	});
	const sl = readJson(join(dir, "second-look", `${entry.repo}-${entry.pr}.json`), { records: [] });
	return {
		head,
		state,
		ci: ciState(checkRuns, statuses),
		mergeable: pr.mergeable,
		deps,
		reviewedHead: reviews.some((r) => isRealReview(r) && r.commit_id === head) || log.some((l) => l.repo === entry.repo && l.pr === entry.pr && l.head === head && l.outcome !== "refused"),
		secondLook: secondLook(sl.records, head),
	};
}

function readQueue(o) {
	const q = readJson(join(o.dir, "queue.json"), null);
	if (!q?.owner || !Array.isArray(q.entries)) throw new Error(`${join(o.dir, "queue.json")}: needs "owner" and "entries"`);
	const log = readJson(join(o.dir, "log.json"), []);
	const rows = ordered(q.entries).map((e) => {
		const f = readFacts(q.owner, e, o.dir, log);
		return { entry: e, facts: f, why: waitReasons(e, f) };
	});
	return { owner: q.owner, log, rows };
}

function printStatus(owner, rows, log, o) {
	const slot = new Date(nextSlotAt(log, o.slotMinutes)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	console.log(`next free slot ~${slot}`);
	for (const { entry, facts, why } of rows) {
		const p = (entry.priority ?? "-").padEnd(6);
		console.log(`${p} ${ref(owner, entry).padEnd(28)} ${facts.head.slice(0, 8)}  ${why.length ? "waiting: " + why.join("; ") : "READY"}`);
	}
}

// ---------- next: one review, then exit ----------

async function next(o) {
	const runFile = join(o.dir, "run.json");
	const run = readJson(runFile, null);
	if (run && isAlive(run.pid)) return console.log(`another next runs (pid ${run.pid})`), 4;
	let { owner, log, rows } = readQueue(o);
	let pick = rows.find((r) => r.why.length === 0 && r.facts.state === "open");
	if (!pick) {
		printStatus(owner, rows, log, o);
		return console.log("nothing is ready"), 3;
	}
	if (o.dryRun) {
		console.log(`would ask for a review of ${ref(owner, pick.entry)} at ${new Date(nextSlotAt(log, o.slotMinutes)).toISOString()}`);
		return 0;
	}
	writeFileSync(runFile, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }));
	try {
		const wait = nextSlotAt(log, o.slotMinutes) - Date.now();
		if (wait > 0) {
			console.log(`waiting ${Math.ceil(wait / 60_000)} min for the slot`);
			await sleep(wait + 30_000);
			({ owner, log, rows } = readQueue(o)); // a push, a new second look or a new priority during the wait counts
			pick = rows.find((r) => r.why.length === 0 && r.facts.state === "open");
			if (!pick) return console.log("nothing is ready after the wait"), 3;
		}
		return await askAndWait(o, owner, log, pick);
	} finally {
		rmSync(runFile, { force: true });
	}
}

async function askAndWait(o, owner, log, { entry, facts }) {
	const repo = `repos/${owner}/${entry.repo}`;
	const row = (askedAt, outcome, extra = {}) => ({ repo: entry.repo, pr: entry.pr, head: facts.head, askedAt, outcome, ...extra });
	for (let attempt = 1; attempt <= 3; attempt++) {
		const askedAt = new Date().toISOString();
		gh(["-X", "POST", `${repo}/issues/${entry.pr}/comments`, "-f", "body=@coderabbitai review"]);
		console.log(`${askedAt} asked for a review of ${ref(owner, entry)} at ${facts.head.slice(0, 8)}`);
		const until = Date.now() + 60 * 60_000;
		let finishedPolls = 0;
		let limited = false;
		while (Date.now() < until) {
			await sleep(60_000);
			// A real review of this commit, submitted after the ask, settles it.
			const review = ghAll(`${repo}/pulls/${entry.pr}/reviews?per_page=100`).find(
				(r) => isRealReview(r) && r.commit_id === facts.head && Date.parse(r.submitted_at) >= Date.parse(askedAt) - 1000,
			);
			if (review) return done(o, owner, log, entry, facts, row(askedAt, "reviewed", { state: review.state }), review);
			// CodeRabbit's replies, including comments it edited after the ask (its limit note lives in an edited comment).
			const text = ghAll(`${repo}/issues/${entry.pr}/comments?since=${askedAt}&per_page=100`)
				.filter((c) => c.user?.login === BOT)
				.map((c) => c.body)
				.join("\n");
			if (CLOSED_RE.test(text)) return save(o, log, row(askedAt, "closed")), 0;
			if (ALREADY_RE.test(text)) return save(o, log, row(askedAt, "already")), 0;
			if (LIMIT_RE.test(text)) {
				const ms = (limitWaitMs(text) ?? 15 * 60_000) + 60_000;
				save(o, log, row(askedAt, "refused"));
				console.log(`rate limited, asking again in ${Math.ceil(ms / 60_000)} min`);
				await sleep(ms);
				limited = true;
				break;
			}
			// A re-review that finds nothing new submits no review; it only edits its reply to "Review finished".
			// Wait one more poll first, so a review that is still being posted isn't missed.
			if (FINISHED_RE.test(text) && ++finishedPolls >= 2) return done(o, owner, log, entry, facts, row(askedAt, "reviewed", { state: "no new findings" }), null);
		}
		if (!limited) return console.log("no review within 60 minutes"), 1;
	}
	return console.log("gave up after 3 refusals"), 1;
}

function done(o, owner, log, entry, facts, logRow, review) {
	save(o, log, { ...logRow, at: new Date().toISOString() });
	notify(o, owner, entry, facts.head, logRow.state, findingsText(`repos/${owner}/${entry.repo}`, entry.pr, logRow.askedAt, review));
	return 0;
}

function findingsText(repo, pr, since, review) {
	const threads = ghAll(`${repo}/pulls/${pr}/comments?since=${since}&per_page=100`).filter((c) => c.user?.login === BOT && !c.in_reply_to_id && Date.parse(c.created_at) >= Date.parse(since) - 1000);
	const lines = [`CodeRabbit: ${review?.state ?? "no new findings"}, ${threads.length} new thread(s).`, ""];
	for (const t of threads) lines.push(`- ${t.path}:${t.line ?? t.original_line ?? "?"} ${t.html_url}`, `  ${firstLine(t.body)}`);
	if (review?.body && /outside diff|nitpick|duplicate/i.test(review.body)) lines.push("", "The review body has findings outside the threads too: read it.", review.html_url);
	lines.push("", "Fix the valid ones in one push, reply in every thread, then ask for a new second look.");
	return lines.join("\n");
}

const firstLine = (body) => (body.split("\n").map((l) => l.replace(/<[^>]+>|\*\*/g, "").trim()).find((l) => l && !l.startsWith("_")) ?? "").slice(0, 200);

function notify(o, owner, entry, head, state, text) {
	mkdirSync(join(o.dir, "findings"), { recursive: true });
	const file = join(o.dir, "findings", `${entry.repo}-${entry.pr}-${head.slice(0, 8)}.md`);
	writeFileSync(file, text);
	const subject = `${ref(owner, entry)}: CodeRabbit review on ${head.slice(0, 8)}: ${state}`;
	console.log(`SUMMARY ${subject} -> ${file}`);
	if (!o.notify || !entry.session) return;
	const cmd = o.notify.replaceAll("{session}", entry.session).replaceAll("{subject}", subject).replaceAll("{file}", file);
	const r = spawnSync(cmd, { shell: true, stdio: "inherit" });
	if (r.status !== 0) console.log(`notify failed (exit ${r.status}); send ${file} by hand`);
}

function save(o, log, row) {
	log.push(row);
	mkdirSync(o.dir, { recursive: true });
	writeFileSync(join(o.dir, "log.json"), JSON.stringify(log, null, 1));
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function main() {
	let o;
	try {
		o = parseArgs(process.argv.slice(2));
	} catch (e) {
		console.error(e.message);
		return 2;
	}
	if (o.cmd === "next") return next(o);
	const { owner, log, rows } = readQueue(o);
	if (o.json) console.log(JSON.stringify(rows.map(({ entry, facts, why }) => ({ ...entry, head: facts.head, ready: why.length === 0, why })), null, 1));
	else printStatus(owner, rows, log, o);
	return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	main().then(
		(code) => process.exit(code),
		(e) => {
			console.error(e.stderr?.toString() || e.message);
			process.exit(1);
		},
	);
}
