import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreClient, levelFor } from "../site/score.js";

const NOW = new Date("2026-11-30T12:00:00Z");
const registered = (domain, iso) => ({ status: "found", domain, registeredOn: iso });
const goodEmail = (domain) => ({ domain, free: false, disposable: false, exists: true, mailServers: ["mx." + domain], spf: true, dmarc: "reject" });
const tones = (result) => result.reasons.map((reason) => reason.tone);

test("levels", () => {
  assert.equal(levelFor(0), "LOW");
  assert.equal(levelFor(1), "LOW");
  assert.equal(levelFor(2), "MEDIUM");
  assert.equal(levelFor(4), "HIGH");
});

test("an established company with a matching, well set up email is LOW", () => {
  const result = scoreClient({
    website: { domain: "acme.com", exists: true },
    email: goodEmail("acme.com"),
    registration: registered("acme.com", "2015-01-01T00:00:00Z"),
  }, NOW);
  assert.equal(result.level, "LOW");
  assert.equal(result.points, 0);
  assert.deepEqual(tones(result), ["good", "good", "good"]);
  assert.match(result.reasons[0].text, /11 years ago/);
});

test("a brand new domain is HIGH together with any other warning", () => {
  const result = scoreClient({
    website: { domain: "acme-pay.com", exists: true },
    email: { ...goodEmail("acme-pay.com"), spf: false, dmarc: false },
    registration: registered("acme-pay.com", "2026-11-10T00:00:00Z"),
  }, NOW);
  assert.equal(result.points, 4);
  assert.equal(result.level, "HIGH");
  assert.match(result.reasons[0].text, /registered only 20 days ago/);
});

test("a throwaway email is HIGH on its own", () => {
  const result = scoreClient({
    website: null,
    email: { domain: "mailinator.com", free: false, disposable: true, exists: true, mailServers: ["x"], spf: null, dmarc: null },
    registration: null,
  }, NOW);
  assert.equal(result.level, "HIGH");
  assert.equal(result.reasons.length, 1);
});

test("a website that does not exist", () => {
  const result = scoreClient({
    website: { domain: "nope-acme.com", exists: false },
    email: null,
    registration: { status: "not_found", domain: "nope-acme.com" },
  }, NOW);
  assert.equal(result.points, 3);
  assert.equal(result.level, "MEDIUM");
  assert.equal(result.reasons.length, 1);
});

test("Gmail alone is fine, Gmail next to a company website is a warning", () => {
  const gmail = { domain: "gmail.com", free: true, disposable: false, exists: true, mailServers: ["g"], spf: null, dmarc: null };
  const alone = scoreClient({ website: null, email: gmail, registration: null }, NOW);
  assert.equal(alone.level, "LOW");
  assert.deepEqual(tones(alone), ["good", "info"]);

  const withSite = scoreClient({
    website: { domain: "acme.com", exists: true },
    email: gmail,
    registration: registered("acme.com", "2015-01-01T00:00:00Z"),
  }, NOW);
  assert.equal(withSite.points, 1);
  assert.equal(withSite.level, "LOW");
  assert.ok(withSite.reasons.some((reason) => reason.tone === "warn" && /free provider/.test(reason.text)));
});

test("an email domain that does not match the website", () => {
  const result = scoreClient({
    website: { domain: "acme.com", exists: true },
    email: goodEmail("acme-billing.net"),
    registration: registered("acme.com", "2015-01-01T00:00:00Z"),
  }, NOW);
  assert.equal(result.points, 1);
  assert.ok(result.reasons.some((reason) => /does not match the website acme.com/.test(reason.text)));
});

test("a subdomain email counts as the same site", () => {
  const result = scoreClient({
    website: { domain: "acme.com", exists: true },
    email: goodEmail("mail.acme.com"),
    registration: registered("acme.com", "2015-01-01T00:00:00Z"),
  }, NOW);
  assert.equal(result.points, 0);
});

test("an email domain without mail servers", () => {
  const result = scoreClient({
    website: null,
    email: { ...goodEmail("acme.com"), mailServers: [] },
    registration: registered("acme.com", "2015-01-01T00:00:00Z"),
  }, NOW);
  assert.equal(result.points, 2);
  assert.equal(result.level, "MEDIUM");
});

test("lookups that failed never add points", () => {
  const result = scoreClient({
    website: { domain: "acme.com", exists: null },
    email: { domain: "acme.com", free: false, disposable: null, exists: null, mailServers: null, spf: null, dmarc: null },
    registration: { status: "unknown", domain: "acme.com" },
  }, NOW);
  assert.equal(result.points, 0);
  assert.ok(result.reasons.every((reason) => reason.tone === "info"));
});

test("a domain less than a year old adds one point", () => {
  const result = scoreClient({
    website: { domain: "acme.com", exists: true },
    email: null,
    registration: registered("acme.com", "2026-05-01T00:00:00Z"),
  }, NOW);
  assert.equal(result.points, 1);
  assert.equal(result.reasons[0].tone, "warn");
});

test("an email domain that does not exist", () => {
  const result = scoreClient({
    website: null,
    email: { domain: "acme-mail.com", free: false, disposable: false, exists: false, mailServers: [], spf: false, dmarc: false },
    registration: { status: "not_found", domain: "acme-mail.com" },
  }, NOW);
  assert.equal(result.points, 3);
  assert.ok(result.reasons.some((reason) => /does not exist/.test(reason.text)));
});

test("SPF without DMARC is only a note", () => {
  const result = scoreClient({
    website: null,
    email: { ...goodEmail("acme.com"), dmarc: false },
    registration: registered("acme.com", "2015-01-01T00:00:00Z"),
  }, NOW);
  assert.equal(result.points, 0);
  assert.ok(result.reasons.some((reason) => reason.tone === "info" && /SPF but no DMARC/.test(reason.text)));
});
