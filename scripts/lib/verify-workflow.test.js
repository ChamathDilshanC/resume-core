// The ATS verification workflow and scripts must never deliver a resume or
// touch private data: they run on every pull request in a public repository.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
// Git on Windows checks files out with CRLF; the rules below are about content.
const workflow = fs.readFileSync(path.join(ROOT, ".github", "workflows", "verify-ats.yml"), "utf8").replace(/\r\n/g, "\n");
const DELIVERY = /send-(email|telegram|discord|deliveries)|upload-to-drive|sync-drive|commit-and-push|nodemailer|googleapis|gmail|outlook|smtp|telegram|discord/i;

function steps(yaml) {
  return yaml.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");
}

test("verification workflow runs only on pull requests, pushes and manual dispatch", () => {
  const on = workflow.match(/^on:\n([\s\S]*?)\n\S/m)[1];
  const triggers = [...on.matchAll(/^ {2}([a-z_]+):/gm)].map((match) => match[1]);
  assert.deepEqual(triggers, ["pull_request", "push", "workflow_dispatch"]);
  assert.match(workflow, /permissions:\n {2}contents: read/);
});

test("verification workflow reads no secrets, no private data and runs no delivery step", () => {
  const body = steps(workflow);
  assert.doesNotMatch(body, /secrets\./);
  assert.doesNotMatch(body, /resume-data|RESUME_DATA_PAT|RESUME_JSON_PATH/);
  assert.doesNotMatch(body, DELIVERY);
  assert.doesNotMatch(body, /generate-pdf\.js|git push|gh release/);
  assert.match(body, /verify-templates\.js --out ats-verification\b/, "renders the fictional fixture by default");
});

test("verification scripts load no delivery or upload modules", () => {
  for (const file of ["scripts/verify-templates.js", "scripts/verify-pdf-extraction.py", "scripts/ats-report.js"]) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    const imports = [...source.matchAll(/require\(["']([^"']+)["']\)|^\s*(?:from\s+(\S+)\s+)?import\s+(\S+)/gm)].map((match) => match[1] || match[2] || match[3]);
    for (const name of imports) assert.doesNotMatch(String(name), DELIVERY, `${file} imports ${name}`);
  }
});

test("the public fixture is fictional", () => {
  const fixture = require("./fixtures/ats-sample-resume.json");
  assert.match(fixture.basics.email, /@example\.com$/);
  assert.match(fixture.basics.phone, /555/);
  assert.ok(!fixture.references || fixture.references.length === 0);
});
