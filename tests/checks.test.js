import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  domainFromInput, parentDomain, sameSite, parseDnsAnswer, rdapBaseFor, registrationDate,
  parseDisposableList, lookupRegistration, gatherFacts, resetCaches,
} from "../site/checks.js";

/* A fake fetch: routes maps a URL prefix to a response body (or a status number, or an Error). */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    const value = key === undefined ? 404 : routes[key];
    if (value instanceof Error) throw value;
    if (typeof value === "number") return { ok: false, status: value, json: async () => ({}), text: async () => "" };
    return {
      ok: true,
      status: 200,
      json: async () => value,
      text: async () => (typeof value === "string" ? value : JSON.stringify(value)),
    };
  };
  fn.calls = calls;
  return fn;
}

const dns = (status, answers = []) => ({ Status: status, Answer: answers });
const BOOTSTRAP = { services: [[["com", "net"], ["https://rdap.verisign.com/com/v1/"]], [["in"], ["https://rdap.registry.in/"]]] };

beforeEach(() => resetCaches());

test("domainFromInput accepts URLs, emails and bare domains", () => {
  assert.equal(domainFromInput("https://www.Acme.com/about?x=1"), "acme.com");
  assert.equal(domainFromInput("jane@mail.acme.co.uk"), "mail.acme.co.uk");
  assert.equal(domainFromInput("  acme.in.  "), "acme.in");
  assert.equal(domainFromInput("acme.com:8080/path"), "acme.com");
  assert.equal(domainFromInput("not a domain"), null);
  assert.equal(domainFromInput("<script>.com"), null);
  assert.equal(domainFromInput(""), null);
});

test("parentDomain and sameSite", () => {
  assert.equal(parentDomain("shop.acme.com"), "acme.com");
  assert.equal(parentDomain("acme.com"), null);
  assert.ok(sameSite("mail.acme.com", "acme.com"));
  assert.ok(!sameSite("acme.com", "notacme.com"));
});

test("parseDnsAnswer reads records and the does-not-exist status", () => {
  assert.deepEqual(parseDnsAnswer(dns(3), "MX"), { exists: false, records: [] });
  assert.deepEqual(parseDnsAnswer(dns(0, [{ type: 15, data: "10 mx1.acme.com." }, { type: 5, data: "x" }]), "MX"),
    { exists: true, records: ["mx1.acme.com"] });
  assert.deepEqual(parseDnsAnswer(dns(0, [{ type: 16, data: "\"v=spf1 include:a\" \" ~all\"" }]), "TXT").records,
    ["v=spf1 include:a ~all"]);
  assert.throws(() => parseDnsAnswer(dns(2), "A"));
});

test("rdapBaseFor picks the https server for the top-level domain", () => {
  assert.equal(rdapBaseFor("acme.com", BOOTSTRAP), "https://rdap.verisign.com/com/v1/");
  assert.equal(rdapBaseFor("acme.in", BOOTSTRAP), "https://rdap.registry.in/");
  assert.equal(rdapBaseFor("acme.zz", BOOTSTRAP), null);
});

test("registrationDate finds the registration event", () => {
  const rdap = { events: [{ eventAction: "expiration", eventDate: "2030-01-01T00:00:00Z" },
    { eventAction: "registration", eventDate: "2019-03-12T10:00:00Z" }] };
  assert.equal(registrationDate(rdap), "2019-03-12T10:00:00.000Z");
  assert.equal(registrationDate({}), null);
});

test("parseDisposableList skips blanks and comments", () => {
  const list = parseDisposableList("# list\nMailinator.com\n\nyopmail.com\r\n");
  assert.deepEqual([...list], ["mailinator.com", "yopmail.com"]);
});

test("lookupRegistration falls back to the parent domain", async () => {
  const fetchFn = fakeFetch({
    "https://data.iana.org/": BOOTSTRAP,
    "https://rdap.verisign.com/com/v1/domain/shop.acme.com": 404,
    "https://rdap.verisign.com/com/v1/domain/acme.com": { events: [{ eventAction: "registration", eventDate: "2015-01-01T00:00:00Z" }] },
  });
  const result = await lookupRegistration("shop.acme.com", fetchFn);
  assert.deepEqual(result, { status: "found", domain: "acme.com", registeredOn: "2015-01-01T00:00:00.000Z" });
});

test("lookupRegistration uses rdap.org when the bootstrap file cannot be loaded", async () => {
  const fetchFn = fakeFetch({
    "https://data.iana.org/": new Error("blocked"),
    "https://rdap.org/domain/acme.com": { events: [{ eventAction: "registration", eventDate: "2020-05-01T00:00:00Z" }] },
  });
  const result = await lookupRegistration("acme.com", fetchFn);
  assert.equal(result.status, "found");
  assert.ok(fetchFn.calls.includes("https://rdap.org/domain/acme.com"));
});

test("gatherFacts for a company with a website and its own email", async () => {
  const fetchFn = fakeFetch({
    "https://dns.google/resolve?name=acme.com&type=A": dns(0, [{ type: 1, data: "1.2.3.4" }]),
    "https://dns.google/resolve?name=acme.com&type=MX": dns(0, [{ type: 15, data: "1 mx.acme.com." }]),
    "https://dns.google/resolve?name=acme.com&type=TXT": dns(0, [{ type: 16, data: "v=spf1 -all" }]),
    "https://dns.google/resolve?name=_dmarc.acme.com&type=TXT": dns(0, [{ type: 16, data: "v=DMARC1; p=reject" }]),
    "disposable-domains.txt": "mailinator.com\n",
    "https://data.iana.org/": BOOTSTRAP,
    "https://rdap.verisign.com/com/v1/domain/acme.com": { events: [{ eventAction: "registration", eventDate: "2015-01-01T00:00:00Z" }] },
  });
  const facts = await gatherFacts({ website: "acme.com", email: "acme.com" }, fetchFn);
  assert.deepEqual(facts.website, { domain: "acme.com", exists: true });
  assert.deepEqual(facts.email, {
    domain: "acme.com", free: false, disposable: false, exists: true,
    mailServers: ["mx.acme.com"], spf: true, dmarc: "reject",
  });
  assert.equal(facts.registration.status, "found");
});

test("gatherFacts tries the second DNS server and marks failed lookups as null", async () => {
  const fetchFn = fakeFetch({
    "https://dns.google/": new Error("network"),
    "https://cloudflare-dns.com/dns-query?name=acme.com&type=MX": dns(0, []),
    "https://cloudflare-dns.com/": new Error("network"),
    "disposable-domains.txt": "",
    "https://data.iana.org/": BOOTSTRAP,
    "https://rdap.verisign.com/": 500,
  });
  const facts = await gatherFacts({ website: null, email: "acme.com" }, fetchFn);
  assert.deepEqual(facts.email.mailServers, []);
  assert.equal(facts.email.spf, null);
  assert.equal(facts.email.dmarc, null);
  assert.equal(facts.registration.status, "unknown");
});

test("gatherFacts does not look up free email providers beyond MX", async () => {
  const fetchFn = fakeFetch({ "https://dns.google/resolve?name=gmail.com&type=MX": dns(0, [{ type: 15, data: "5 gmail-smtp-in.l.google.com." }]) });
  const facts = await gatherFacts({ website: null, email: "gmail.com" }, fetchFn);
  assert.equal(facts.email.free, true);
  assert.equal(facts.registration, null);
  assert.equal(fetchFn.calls.length, 1);
});
