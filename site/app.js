/* ClientShield page: reads the form, runs the checks and shows the result.
 * All text from the person or from the network is added with textContent, never as HTML.
 */
import { domainFromInput, gatherFacts } from "./checks.js?v=dev";
import { scoreClient } from "./score.js?v=dev";

const HISTORY_KEY = "clientshield-history";
const HISTORY_MAX = 10;
const ICONS = { good: "✓", warn: "!", bad: "✕", info: "?" };
const LEVEL_ICONS = { LOW: "✓", MEDIUM: "!", HIGH: "✕" };
const LEVEL_TEXT = {
  LOW: "Nothing worrying found",
  MEDIUM: "A few things are worth asking about",
  HIGH: "Several warning signs",
};

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "className") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

// ---------- Form ----------

function setFieldError(input, errorNode, message) {
  input.setAttribute("aria-invalid", message ? "true" : "false");
  errorNode.textContent = message || "";
  errorNode.hidden = !message;
}

function readForm() {
  const name = $("client-name").value.trim().slice(0, 80);
  const websiteText = $("client-website").value.trim();
  const emailText = $("client-email").value.trim();
  const website = websiteText ? domainFromInput(websiteText) : null;
  const email = emailText ? domainFromInput(emailText) : null;

  setFieldError($("client-website"), $("website-error"), websiteText && !website ? "That does not look like a website address." : "");
  setFieldError($("client-email"), $("email-error"), emailText && !email ? "That does not look like an email address or domain." : "");

  const formError = $("form-error");
  formError.hidden = true;
  if ((websiteText && !website) || (emailText && !email)) return null;
  if (!website && !email) {
    formError.textContent = "Enter a website, an email address, or both.";
    formError.hidden = false;
    return null;
  }
  return { name, website, email };
}

async function runCheck(input) {
  const button = $("check-button");
  const result = $("result");
  button.disabled = true;
  button.textContent = "Checking...";
  result.hidden = false;
  result.replaceChildren(el("p", { className: "loading", text: "Looking up public records..." }));

  try {
    const facts = await gatherFacts({ website: input.website, email: input.email });
    const score = scoreClient(facts);
    renderResult(input, facts, score);
    saveHistory({ name: input.name, domain: input.website || input.email, level: score.level, at: new Date().toISOString(), input });
  } catch (error) {
    console.error(error);
    result.replaceChildren(el("p", { className: "loading", text: "Something went wrong while checking. Please try again." }));
  } finally {
    button.disabled = false;
    button.textContent = "Check client";
  }
}

// ---------- Result ----------

function yesNo(value, yes = "Yes", no = "No") {
  if (value === null || value === undefined) return "Could not check";
  return value ? yes : no;
}

function renderResult(input, facts, score) {
  const level = score.level;
  const checked = [input.website, input.email && input.email !== input.website ? input.email : null].filter(Boolean).join(" and ");

  const verdict = el("div", { className: `verdict ${level.toLowerCase()}` }, [
    el("span", { className: "verdict-icon", "aria-hidden": "true", text: LEVEL_ICONS[level] }),
    el("div", {}, [
      el("p", { className: "verdict-level", text: `${level} RISK` }),
      el("p", { className: "verdict-sub", text: `${LEVEL_TEXT[level]}. ${score.points} ${score.points === 1 ? "point" : "points"} for ${checked}.` }),
    ]),
  ]);

  const reasons = el("ul", { className: "reasons" }, score.reasons.map((reason) => el("li", {}, [
    el("span", { className: `tone ${reason.tone}`, "aria-hidden": "true", text: ICONS[reason.tone] }),
    el("span", { text: reason.text }),
    el("span", { className: "reason-points", text: reason.points ? `+${reason.points}` : "" }),
  ])));

  const rows = [];
  if (facts.website) rows.push(["Website", facts.website.domain], ["Domain exists", yesNo(facts.website.exists)]);
  if (facts.registration) {
    const r = facts.registration;
    rows.push(["Registered", r.status === "found" ? `${r.registeredOn.slice(0, 10)} (${r.domain})` : "Not found"]);
  }
  if (facts.email) {
    const e = facts.email;
    rows.push(["Email domain", e.domain]);
    rows.push(["Mail servers", e.mailServers === null ? "Could not check" : (e.mailServers.slice(0, 3).join(", ") || "None")]);
    if (!e.free) {
      rows.push(["Throwaway service", yesNo(e.disposable)]);
      rows.push(["SPF record", yesNo(e.spf)]);
      rows.push(["DMARC policy", e.dmarc === null ? "Could not check" : (e.dmarc || "None")]);
    } else {
      rows.push(["Type", "Free email provider"]);
    }
  }
  const details = el("dl", { className: "details" }, rows.flatMap(([term, value]) => [el("dt", { text: term }), el("dd", { text: value })]));

  const disclaimer = el("p", { className: "disclaimer", text: "These are signals, not proof. If something looks off, ask for a video call or a small paid first task." });

  $("result").replaceChildren(verdict, reasons, details, disclaimer);
}

// ---------- History (this browser only) ----------

function loadHistory() {
  try {
    const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(items) ? items.filter((item) => item && item.domain && item.level) : [];
  } catch {
    return [];
  }
}

function saveHistory(entry) {
  try {
    const items = [entry, ...loadHistory()].slice(0, HISTORY_MAX);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Private windows can refuse storage. The check still works.
  }
  renderHistory();
}

function renderHistory() {
  const items = loadHistory();
  $("history-card").hidden = items.length === 0;
  $("history").replaceChildren(...items.map((item) => {
    const date = new Date(item.at);
    const button = el("button", { type: "button", className: "link", text: "Check again" });
    button.addEventListener("click", () => {
      fillForm(item.input || { name: item.name, website: item.domain, email: "" });
      const input = readForm();
      if (input) runCheck(input);
    });
    return el("li", {}, [
      el("div", { className: "who" }, [el("strong", { text: item.name || item.domain }), el("span", { text: item.domain })]),
      el("span", { className: `pill ${String(item.level).toLowerCase()}`, text: item.level }),
      el("div", {}, [
        Number.isNaN(date.getTime()) ? null : el("time", { datetime: item.at, text: date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) }),
        " ",
        button,
      ]),
    ]);
  }));
}

function fillForm({ name = "", website = "", email = "" }) {
  $("client-name").value = name || "";
  $("client-website").value = website || "";
  $("client-email").value = email || "";
}

// ---------- Start ----------

$("check-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = readForm();
  if (input) runCheck(input);
});

for (const button of document.querySelectorAll("[data-email]")) {
  button.addEventListener("click", () => {
    fillForm({ name: button.dataset.name, website: button.dataset.website, email: button.dataset.email });
    const input = readForm();
    if (input) runCheck(input);
  });
}

$("clear-history").addEventListener("click", () => {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Nothing to clear.
  }
  renderHistory();
});

renderHistory();
