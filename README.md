# ClientShield

Check a new client before you start unpaid work.

Paste a client's website and email address. ClientShield looks at public records for those domains and tells you, in plain words, what looks normal and what does not.

**Try it: https://jeetvaghela12.github.io/clientshield/**

[![Tests](https://github.com/jeetvaghela12/clientshield/actions/workflows/tests.yml/badge.svg)](https://github.com/jeetvaghela12/clientshield/actions/workflows/tests.yml)
[![Deploy site](https://github.com/jeetvaghela12/clientshield/actions/workflows/deploy.yml/badge.svg)](https://github.com/jeetvaghela12/clientshield/actions/workflows/deploy.yml)

![ClientShield checking a client](docs/screenshot.png)

## Why I made this

Freelancers often do a "small test task" or a first draft before any money changes hands. Sometimes the client was never going to pay. I wanted a quick way to look at a new client before saying yes, so I first built ClientShield in 22 hours at the GIFT IFIH Young Builders' Program Hackathon.

## What it checks

- **Does the domain exist?** A website or email domain that does not exist is a clear warning.
- **How old is the domain?** It reads the registration date from RDAP, the public registration data for domains. Fake businesses often use domains that are only a few weeks old.
- **Can the email domain receive mail?** It looks up the MX (mail server) records.
- **Is it a throwaway email service?** It checks a public list of more than 10,000 disposable email domains.
- **Is it a free email address?** Gmail and similar are fine on their own, but worth a note when the client also claims a company website.
- **Does the email match the website?** A company usually writes from its own domain.
- **Is the email domain set up properly?** It looks for SPF and DMARC records, which most real companies use to stop people faking their email.

Each warning adds points. 0 to 1 points is **Low**, 2 to 3 is **Medium**, 4 or more is **High**. The full table is on the page. A lookup that fails never adds points, it just says it could not check.

These are signals, not proof. A low score does not mean a client is safe, and a high score does not prove fraud. It is a reason to ask more questions, like a video call or a small paid first task.

## How it works

There is no server. The page is plain HTML, CSS and JavaScript with no libraries, hosted on GitHub Pages, so it is always online.

The checks run in your browser:

- DNS records come from Google Public DNS, with Cloudflare as a backup, using their DNS over HTTPS JSON API.
- Registration dates come from the RDAP server for each top-level domain. IANA publishes which server to ask, and rdap.org is used if that list cannot be loaded.
- The disposable email list is a file in this repository.

Nothing you type is sent to me or saved on a server. Your last 10 checks are kept in your own browser, and you can clear them.

## What changed from the hackathon version

The hackathon version was a Streamlit app with a FastAPI backend. To get a demo working in 22 hours, some parts of it were placeholders:

- the login accepted any email and password,
- the "checks run" counter and the history list were sample data,
- the "report written to AWS S3" message was not connected to anything,
- the sanctions check only matched a test name,
- the disposable email check was not part of the live demo, and domain age only worked for .com domains.

The old README also listed UK Companies House, GLEIF and Google Web Risk checks. Those were planned but never built.

Version 2 removes all of that. Every result on the page now comes from a real lookup, domain age works for any top-level domain that publishes RDAP data, and there are tests for every rule. The old code is still in the git history.

## Run it on your computer

You need Node.js 20 or newer for the tests, and any small web server for the page.

```
npm test
python -m http.server 8000 --directory site
```

On Windows, use `py` instead of `python`. Then open http://localhost:8000

## Project layout

```
site/index.html              the page
site/app.js                  form, results and recent checks
site/checks.js               DNS, RDAP and disposable email lookups
site/score.js                the scoring rules, with no network calls
site/disposable-domains.txt  list of throwaway email domains
tests/                       unit tests (node:test, fake network answers)
.github/workflows/           tests and deploy to GitHub Pages
```

## Limits

- Some country domains do not publish a registration date, so the age shows as unknown.
- Domains with non-Latin letters are not supported yet.
- A careful scammer can use an old domain or a real company's name. ClientShield only catches the easy cases.
- The disposable email list was last updated in November 2026. New throwaway services appear all the time.

## Credits

- Disposable email list: [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains), public domain (CC0).
- RDAP server list: [IANA](https://data.iana.org/rdap/dns.json).

## License

MIT. See [LICENSE](LICENSE).
