/* Turn the facts from checks.js into a risk level with plain-English reasons.
 *
 * This file has no network calls, so every rule is covered by the tests.
 * Each reason has a tone: "good", "warn", "bad" or "info".
 */

const DAY_MS = 24 * 60 * 60 * 1000;

// Points needed for each level.
export const LEVELS = [
  { level: "HIGH", min: 4 },
  { level: "MEDIUM", min: 2 },
  { level: "LOW", min: 0 },
];

export function levelFor(points) {
  return LEVELS.find((entry) => points >= entry.min).level;
}

function ageText(days) {
  if (days < 60) return `${days} days`;
  if (days < 730) return `${Math.round(days / 30)} months`;
  return `${Math.floor(days / 365)} years`;
}

function dateText(iso) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function scoreClient(facts, now = new Date()) {
  const reasons = [];
  let points = 0;
  const add = (tone, text, extra = 0) => {
    reasons.push({ tone, text, points: extra });
    points += extra;
  };

  const { website, email, registration } = facts;

  // 1. Does the website domain exist at all?
  if (website) {
    if (website.exists === false) {
      add("bad", `The website domain ${website.domain} does not exist.`, 3);
    } else if (website.exists === null) {
      add("info", `Could not check whether ${website.domain} exists.`);
    }
  }

  // 2. How old is the company domain?
  if (registration && !(website && website.exists === false)) {
    const name = registration.domain;
    if (registration.status === "found") {
      const days = Math.max(0, Math.floor((now - new Date(registration.registeredOn)) / DAY_MS));
      if (days < 90) {
        add("bad", `${name} was registered only ${ageText(days)} ago (${dateText(registration.registeredOn)}). Fake businesses often use brand new domains.`, 3);
      } else if (days < 365) {
        add("warn", `${name} is less than a year old (registered ${dateText(registration.registeredOn)}).`, 1);
      } else {
        add("good", `${name} was registered ${ageText(days)} ago (${dateText(registration.registeredOn)}).`);
      }
    } else {
      add("info", `Could not find when ${name} was registered. Some country domains do not share this.`);
    }
  }

  // 3. The email address.
  if (email) {
    const name = email.domain;
    if (email.disposable === true) {
      add("bad", `${name} is a throwaway email service. Real clients almost never write from one.`, 4);
    } else if (email.exists === false) {
      add("bad", `The email domain ${name} does not exist, so this address cannot work.`, 3);
    } else if (email.mailServers && email.mailServers.length === 0) {
      add("bad", `${name} has no mail server, so it cannot receive email.`, 2);
    } else if (email.mailServers && email.mailServers.length > 0) {
      const count = email.mailServers.length;
      add("good", `${name} has ${count} mail ${count === 1 ? "server" : "servers"}.`);
    } else {
      add("info", `Could not check the mail servers of ${name}.`);
    }

    if (email.free) {
      if (website && website.exists !== false) {
        add("warn", `The email is from ${name}, a free provider, but the client has its own website. A company usually writes from its own domain.`, 1);
      } else {
        add("info", `The email is from ${name}, a free provider. Many real freelancers and small clients use one, so this alone is fine.`);
      }
    } else if (email.disposable !== true && email.exists !== false) {
      if (website && website.exists !== false && !sameSiteName(name, website.domain)) {
        add("warn", `The email domain ${name} does not match the website ${website.domain}.`, 1);
      }
      if (email.dmarc) {
        add("good", `${name} has a DMARC policy (p=${email.dmarc}), which makes its email harder to fake.`);
      } else if (email.dmarc === false && email.spf === true) {
        add("info", `${name} has SPF but no DMARC record.`);
      } else if (email.dmarc === false && email.spf === false) {
        add("warn", `${name} has no SPF or DMARC record. Most real companies set these up to stop email spoofing.`, 1);
      } else if (email.dmarc === null || email.spf === null) {
        add("info", `Could not check the email security records of ${name}.`);
      }
    }
  }

  return { level: levelFor(points), points, reasons };
}

function sameSiteName(a, b) {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}
