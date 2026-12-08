// node --test scripts/
import assert from "node:assert/strict";
import { test } from "node:test";
import { ciState, isRealReview, limitWaitMs, nextSlotAt, ordered, secondLook, waitReasons } from "./review-queue.mjs";

const run = (conclusion, status = "completed", slug = "github-actions") => ({ status, conclusion, app: { slug } });

test("ciState: green, pending, red; CodeRabbit's own check is ignored", () => {
	assert.equal(ciState([run("success"), run("skipped")], []), "green");
	assert.equal(ciState([run(null, "in_progress")], []), "pending");
	assert.equal(ciState([run("success"), run("failure")], []), "red");
	assert.equal(ciState([run("success"), run(null, "in_progress", "coderabbitai")], []), "green");
	assert.equal(ciState([], []), "pending");
	assert.equal(ciState([run("success")], [{ context: "deploy", state: "failure" }, { context: "deploy", state: "success" }]), "red");
});

test("isRealReview: empty COMMENTED reviews are thread replies", () => {
	const u = { login: "coderabbitai[bot]" };
	assert.equal(isRealReview({ user: u, state: "COMMENTED", body: "" }), false);
	assert.equal(isRealReview({ user: u, state: "COMMENTED", body: "**Actionable comments posted: 2**" }), true);
	assert.equal(isRealReview({ user: u, state: "APPROVED", body: "" }), true);
	assert.equal(isRealReview({ user: { login: "someone" }, state: "APPROVED", body: "" }), false);
});

test("secondLook: newest record for this commit counts, short shas match", () => {
	const recs = [
		{ head: "abcdef1234", verdict: "findings", at: "2026-01-01T10:00:00Z" },
		{ head: "abcdef1", verdict: "clean", at: "2026-01-01T11:00:00Z" },
		{ head: "9999999", verdict: "clean", at: "2026-01-01T12:00:00Z" },
	];
	assert.equal(secondLook(recs, "abcdef1234567890"), "clean");
	assert.equal(secondLook(recs, "1111111"), null);
});

test("waitReasons: every gate", () => {
	const ok = { state: "open", ci: "green", mergeable: true, deps: [], reviewedHead: false, secondLook: "clean" };
	assert.deepEqual(waitReasons({}, ok), []);
	assert.deepEqual(waitReasons({}, { ...ok, mergeable: null }), [], "GitHub still computing counts as no conflict");
	assert.match(waitReasons({ hold: "design check" }, ok)[0], /hold/);
	assert.match(waitReasons({}, { ...ok, ci: "red" })[0], /CI red/);
	assert.match(waitReasons({}, { ...ok, mergeable: false })[0], /conflict/);
	assert.match(waitReasons({}, { ...ok, reviewedHead: true })[0], /already reviewed/);
	assert.match(waitReasons({}, { ...ok, secondLook: null })[0], /no second look/);
	assert.deepEqual(waitReasons({ secondLook: "skip" }, { ...ok, secondLook: null }), []);
	assert.match(waitReasons({}, { ...ok, deps: [{ ref: "app#1", ok: false, why: "not merged" }] })[0], /app#1/);
	assert.deepEqual(waitReasons({}, { ...ok, state: "merged" }), ["PR is merged"]);
});

test("ordered: priority first, then file order", () => {
	const e = [{ pr: 1 }, { pr: 2, priority: "low" }, { pr: 3, priority: "high" }, { pr: 4, priority: "high" }];
	assert.deepEqual(ordered(e).map((x) => x.pr), [3, 4, 2, 1]);
});

test("limitWaitMs reads CodeRabbit's wait time", () => {
	assert.equal(limitWaitMs("Review rate limited. Please wait **12 minutes and 30 seconds** before requesting another review."), 750_000);
	assert.equal(limitWaitMs("Review limit reached, available in 1 hours and 5 minutes"), 3_900_000);
	assert.equal(limitWaitMs("Review triggered."), null);
});

test("nextSlotAt: one hour after the last ask that went through", () => {
	const now = Date.parse("2026-01-01T12:00:00Z");
	const log = [{ askedAt: "2026-01-01T11:30:00Z", outcome: "reviewed" }, { askedAt: "2026-01-01T11:50:00Z", outcome: "refused" }];
	assert.equal(nextSlotAt(log, 60, now), Date.parse("2026-01-01T12:30:00Z"));
	assert.equal(nextSlotAt([], 60, now), now);
});
