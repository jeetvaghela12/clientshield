/* Public lookups for ClientShield.
 *
 * Everything here runs in the browser and only reads public records:
 * DNS (through DNS over HTTPS) and domain registration data (RDAP).
 * Every function that uses the network takes a fetch function, so the tests
 * can pass a fake one and run offline.
 */

const TIMEOUT_MS = 8000;

// DNS over HTTPS servers with a JSON API. The second one is only used if the first fails.
const DNS_SERVERS = [
  (name, type) => `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`,
  (name, type) => `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
];

const DNS_TYPE_CODES = { A: 1, MX: 15, TXT: 16 };

// IANA publishes which RDAP server answers for each top-level domain.
const RDAP_BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const RDAP_FALLBACK_BASE = "https://rdap.org/";

const DISPOSABLE_LIST_URL = "disposable-domains.txt?v=dev";

// Big free email services. A client writing from one of these is common and fine on
// its own, but worth a note when the client also claims a company website.
export const FREE_EMAIL_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "yahoo.co.uk", "ymail.com",
  "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com", "mac.com",
  "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net", "mail.com", "zoho.com",
  "zohomail.in", "yandex.com", "yandex.ru", "rediffmail.com", "qq.com", "163.com",
]);

const DOMAIN_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/* Turn what a person typed (a URL, an email address or a bare domain) into a domain.
 * Returns null if it does not look like a domain. */
export function domainFromInput(value) {
  let text = String(value ?? "").trim().toLowerCase();
  if (!text) return null;
  if (text.includes("@")) text = text.slice(text.lastIndexOf("@") + 1);
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  text = text.split(/[/?#:]/)[0].replace(/\.$/, "");
  if (text.startsWith("www.")) text = text.slice(4);
  return DOMAIN_PATTERN.test(text) ? text : null;
}

/* "shop.acme.com" -> "acme.com". Returns null for a two-part domain. */
export function parentDomain(domain) {
  const parts = domain.split(".");
  return parts.length > 2 ? parts.slice(1).join(".") : null;
}

/* True if both domains belong to the same site, for example acme.com and mail.acme.com. */
export function sameSite(a, b) {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function withTimeout(options = {}) {
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
    return { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) };
  }
  return options;
}

// ---------- DNS ----------

/* Read a DNS over HTTPS JSON answer. Status 3 means the name does not exist. */
export function parseDnsAnswer(data, type) {
  if (data.Status === 3) return { exists: false, records: [] };
  if (data.Status !== 0) throw new Error(`DNS lookup failed with status ${data.Status}`);
  const code = DNS_TYPE_CODES[type];
  const records = (data.Answer || [])
    .filter((answer) => answer.type === code)
    .map((answer) => cleanRecord(String(answer.data), type));
  return { exists: true, records };
}

function cleanRecord(data, type) {
  if (type === "TXT") {
    // TXT data can come quoted and split into several quoted parts.
    return data.trim().replace(/^"|"$/g, "").replace(/"\s+"/g, "");
  }
  if (type === "MX") {
    const parts = data.trim().split(/\s+/);
    return parts[parts.length - 1].replace(/\.$/, "");
  }
  return data.trim();
}

export async function dnsLookup(name, type, fetchFn = fetch) {
  let lastError = new Error("No DNS server answered");
  for (const url of DNS_SERVERS) {
    try {
      const response = await fetchFn(url(name, type), withTimeout({ headers: { accept: "application/dns-json" } }));
      if (!response.ok) throw new Error(`DNS lookup failed: HTTP ${response.status}`);
      return parseDnsAnswer(await response.json(), type);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

// ---------- Registration date (RDAP) ----------

let bootstrapPromise = null;

/* Which RDAP server to ask for this domain, from IANA's bootstrap file. */
export function rdapBaseFor(domain, bootstrap) {
  const tld = domain.split(".").pop();
  for (const [tlds, urls] of bootstrap.services || []) {
    if (tlds.includes(tld)) {
      const url = urls.find((candidate) => candidate.startsWith("https://"));
      if (!url) return null;
      return url.endsWith("/") ? url : `${url}/`;
    }
  }
  return null;
}

/* The registration date in an RDAP answer, as an ISO string, or null. */
export function registrationDate(rdap) {
  for (const event of rdap.events || []) {
    if (String(event.eventAction).toLowerCase() === "registration" && event.eventDate) {
      const date = new Date(event.eventDate);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
  }
  return null;
}

async function rdapBase(domain, fetchFn) {
  try {
    if (!bootstrapPromise) {
      bootstrapPromise = fetchFn(RDAP_BOOTSTRAP_URL, withTimeout()).then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      });
    }
    return rdapBaseFor(domain, await bootstrapPromise) || RDAP_FALLBACK_BASE;
  } catch {
    bootstrapPromise = null;
    return RDAP_FALLBACK_BASE;
  }
}

/* When was this domain registered? Tries the domain, then its parent. */
export async function lookupRegistration(domain, fetchFn = fetch) {
  const names = [domain];
  const parent = parentDomain(domain);
  if (parent) names.push(parent);

  for (const name of names) {
    let response;
    try {
      const base = await rdapBase(name, fetchFn);
      response = await fetchFn(`${base}domain/${encodeURIComponent(name)}`,
        withTimeout({ headers: { accept: "application/rdap+json" } }));
    } catch {
      return { status: "unknown", domain: name };
    }
    if (response.status === 404) continue;
    if (!response.ok) return { status: "unknown", domain: name };
    const registeredOn = registrationDate(await response.json());
    return registeredOn ? { status: "found", domain: name, registeredOn } : { status: "unknown", domain: name };
  }
  return { status: "not_found", domain };
}

/* Only for the tests. */
export function resetCaches() {
  bootstrapPromise = null;
  disposablePromise = null;
}

// ---------- Throwaway email services ----------

let disposablePromise = null;

export function parseDisposableList(text) {
  return new Set(text.split(/\r?\n/).map((line) => line.trim().toLowerCase()).filter((line) => line && !line.startsWith("#")));
}

export async function isDisposable(domain, fetchFn = fetch) {
  if (!disposablePromise) {
    disposablePromise = fetchFn(DISPOSABLE_LIST_URL).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    }).then(parseDisposableList);
  }
  let list;
  try {
    list = await disposablePromise;
  } catch (error) {
    disposablePromise = null;
    throw error;
  }
  return list.has(domain) || Boolean(parentDomain(domain) && list.has(parentDomain(domain)));
}

// ---------- Everything together ----------

const quiet = (promise) => promise.catch(() => null);

/* Run every lookup for a website domain and an email domain (either may be null).
 * A lookup that fails is returned as null and shown as "could not check". */
export async function gatherFacts({ website, email }, fetchFn = fetch) {
  const free = Boolean(email && FREE_EMAIL_PROVIDERS.has(email));

  const [site, mx, txt, dmarc, disposable] = await Promise.all([
    website ? quiet(dnsLookup(website, "A", fetchFn)) : null,
    email ? quiet(dnsLookup(email, "MX", fetchFn)) : null,
    email && !free ? quiet(dnsLookup(email, "TXT", fetchFn)) : null,
    email && !free ? quiet(dnsLookup(`_dmarc.${email}`, "TXT", fetchFn)) : null,
    email && !free ? quiet(isDisposable(email, fetchFn)) : false,
  ]);

  // The domain whose age matters: the website, or the email domain if it is a company's own.
  const company = website || (email && !free && disposable !== true ? email : null);
  const registration = company ? await lookupRegistration(company, fetchFn) : null;

  const facts = { website: null, email: null, registration };
  if (website) {
    facts.website = { domain: website, exists: site ? site.exists : null };
  }
  if (email) {
    const dmarcRecord = dmarc && dmarc.records.find((record) => record.toLowerCase().startsWith("v=dmarc1"));
    const policy = dmarcRecord && (dmarcRecord.match(/;\s*p=([a-z]+)/i) || [])[1];
    facts.email = {
      domain: email,
      free,
      disposable,
      exists: mx ? mx.exists : null,
      mailServers: mx ? mx.records : null,
      spf: txt ? txt.records.some((record) => record.toLowerCase().startsWith("v=spf1")) : null,
      dmarc: dmarc ? (dmarcRecord ? (policy || "none").toLowerCase() : false) : null,
    };
  }
  return facts;
}
