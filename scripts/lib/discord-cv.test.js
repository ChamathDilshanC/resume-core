const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { sealRelayPayload, openRelayPayload, validateRelayRequest } = require("./discord-relay");
const { runDiscordCv, reportFailure, describeTarget, generatorEnv } = require("../discord-cv");
const { templateNameFor, prepareResumeView } = require("./resume-view");

const KEY = "test-relay-key-0123456789abcdefghijklmnop";
const NOW = 1_800_000_000_000;
const TOKEN = "aW50ZXJhY3Rpb246MTIzNDU2Nzg5.test_token-value";

function request(overrides = {}) {
  return {
    requestId: "11111111-2222-4333-8444-555555555555",
    applicationId: "123456789012345678",
    interactionToken: TOKEN,
    role: "Platform Engineer",
    company: "Example Corp",
    jobDescription: "We need Terraform and Kubernetes on AWS.\nOn-call rotation included.",
    template: "",
    expiresAt: NOW + 10 * 60_000,
    ...overrides,
  };
}

// Shared with resume-admin/lib/discord/relay.test.mts: both sides must produce
// and accept exactly this value for the same input and IV.
const CROSS_REPO_VECTOR = {
  payload: { requestId: "vector", role: "Software Engineer" },
  iv: Buffer.alloc(12, 7),
};

test("relay payloads round-trip and reject tampering or a wrong key", () => {
  const sealed = sealRelayPayload(request(), KEY);
  assert.match(sealed, /^v1\.[A-Za-z0-9_-]+$/);
  assert.equal(sealed.includes("Platform"), false);
  assert.deepEqual(openRelayPayload(sealed, KEY), request());

  const flipped = sealed.slice(0, -2) + (sealed.endsWith("A") ? "B" : "A") + sealed.slice(-1);
  assert.throws(() => openRelayPayload(flipped, KEY), /could not be decrypted/);
  assert.throws(() => openRelayPayload(sealed, `${KEY}-other`), /could not be decrypted/);
  assert.throws(() => openRelayPayload("v2.abc", KEY), /Unsupported/);
  assert.throws(() => sealRelayPayload(request(), "short"), /at least 32/);
});

test("relay format matches resume-admin's implementation", () => {
  const sealed = sealRelayPayload(CROSS_REPO_VECTOR.payload, KEY, { iv: CROSS_REPO_VECTOR.iv });
  assert.equal(sealed, "v1.BwcHBwcHBwcHBwcHfnPP9TJvyQrDehv6rFVA2ociIZJFcv1usPxMyKXAzru-LJ--VXjhG6JozoFgnfikZhFwMvDpTD6phQ3iP4xKRYc");
});

test("relay requests are validated before any work starts", () => {
  const valid = validateRelayRequest(request(), { requestId: request().requestId, now: NOW });
  assert.equal(valid.role, "Platform Engineer");
  assert.throws(() => validateRelayRequest(request(), { requestId: "other", now: NOW }), /this run/);
  assert.throws(() => validateRelayRequest(request({ expiresAt: NOW - 1 }), { now: NOW }), /expired/);
  assert.throws(() => validateRelayRequest(request({ template: "../secrets" }), { now: NOW }), /Unknown template/);
  assert.throws(() => validateRelayRequest(request({ interactionToken: "bad token!" }), { now: NOW }), /interaction token/);
  assert.throws(() => validateRelayRequest(request({ applicationId: "abc" }), { now: NOW }), /application id/);
  assert.equal(validateRelayRequest(request({ role: "  Lead \n  Engineer " }), { now: NOW }).role, "Lead Engineer");
});

test("a one-off template override wins over the saved template", () => {
  assert.equal(templateNameFor({ template: "signal-ats" }, { RESUME_TEMPLATE_OVERRIDE: "apex-ats" }), "apex-ats");
  assert.equal(templateNameFor({ template: "signal-ats" }, { RESUME_TEMPLATE_OVERRIDE: "" }), "signal-ats");
});

test("describeTarget names the role and company when given", () => {
  assert.equal(describeTarget({ role: "SE", company: "Acme" }), "CV for SE at Acme");
  assert.equal(describeTarget({ role: "", company: "" }), "general-purpose CV");
});

function fakeDiscord() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "1" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

function capturingLogger() {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)), error: (line) => lines.push(String(line)) };
}

function workDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "discord-cv-"));
  return { dir, pdfPath: path.join(dir, "resume.pdf"), namePath: path.join(dir, "resume-name.txt") };
}

function env(payload) {
  return {
    DISCORD_CV_PAYLOAD: sealRelayPayload(payload, KEY),
    DISCORD_CV_REQUEST_ID: payload.requestId,
    DISCORD_RELAY_KEY: KEY,
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: "owner/resume-core",
    GITHUB_RUN_ID: "42",
  };
}

test("the worker generates with the requested target and edits the reply with the PDF", async () => {
  const { calls, fetchImpl } = fakeDiscord();
  const logger = capturingLogger();
  const files = workDir();
  let generatedWith;
  await runDiscordCv({
    env: env(request({ template: "apex-ats" })),
    fetchImpl,
    logger,
    now: NOW,
    ...files,
    generate: async (req) => {
      generatedWith = req;
      fs.writeFileSync(files.pdfPath, "%PDF-1.4 test");
      fs.writeFileSync(files.namePath, "Chamath Dilshan Platform Engineer Resume.pdf");
    },
  });

  assert.equal(generatedWith.role, "Platform Engineer");
  assert.equal(generatedWith.company, "Example Corp");
  assert.equal(generatedWith.template, "apex-ats");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.init.method, "PATCH");
    assert.equal(call.url, `https://discord.com/api/v10/webhooks/123456789012345678/${TOKEN}/messages/@original`);
  }
  assert.match(JSON.parse(calls[0].init.body).content, /Generating your CV for Platform Engineer at Example Corp/);
  const form = calls[1].init.body;
  const payload = JSON.parse(form.get("payload_json"));
  assert.match(payload.content, /ready \(apex-ats template\)/);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(form.get("files[0]").name, "Chamath Dilshan Platform Engineer Resume.pdf");

  const logs = logger.lines.join("\n");
  assert.match(logs, new RegExp(`::add-mask::${TOKEN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const withoutMask = logger.lines.filter((line) => !line.startsWith("::add-mask::")).join("\n");
  assert.equal(withoutMask.includes(TOKEN), false);
  assert.equal(logs.includes("Platform Engineer"), false);
  assert.equal(logs.includes("Example Corp"), false);
});

test("a failed generation is reported to Discord and logged without request data", async () => {
  const { calls, fetchImpl } = fakeDiscord();
  const logger = capturingLogger();
  await assert.rejects(
    runDiscordCv({
      env: env(request()),
      fetchImpl,
      logger,
      now: NOW,
      ...workDir(),
      generate: async () => { throw new Error("PDF generation failed: Platform Engineer at Example Corp broke"); },
    }),
    /\[REDACTED\] at \[REDACTED\] broke/,
  );
  assert.equal(calls.length, 2);
  const reply = JSON.parse(calls[1].init.body).content;
  assert.match(reply, /couldn't generate your CV/);
  assert.match(reply, /actions\/runs\/42/);
  assert.equal(reply.includes("Platform Engineer"), false);
  assert.equal(logger.lines.join("\n").includes("Example Corp"), false);
});

test("an expired or foreign request stops before touching Discord", async () => {
  const { calls, fetchImpl } = fakeDiscord();
  await assert.rejects(
    runDiscordCv({ env: env(request({ expiresAt: NOW - 1 })), fetchImpl, logger: capturingLogger(), now: NOW, generate: async () => {} }),
    /expired/,
  );
  const foreign = { ...env(request()), DISCORD_CV_REQUEST_ID: "someone-else" };
  await assert.rejects(runDiscordCv({ env: foreign, fetchImpl, logger: capturingLogger(), now: NOW, generate: async () => {} }), /this run/);
  assert.equal(calls.length, 0);
});

test("--report-failure only edits the reply with a failure notice", async () => {
  const { calls, fetchImpl } = fakeDiscord();
  await reportFailure({ env: env(request()), fetchImpl, now: NOW });
  assert.equal(calls.length, 1);
  assert.match(JSON.parse(calls[0].init.body).content, /failed before generation started/);
});

test("the Discord workflow keeps the request sealed and uploads no artifact", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "..", "..", ".github", "workflows", "generate-discord-resume.yml"), "utf8");
  assert.match(workflow, /contents: read/);
  assert.doesNotMatch(workflow, /upload-artifact/);
  assert.doesNotMatch(workflow, /TARGET_ROLE|JOB_DESCRIPTION|DISCORD_WEBHOOK_URL/);
  assert.match(workflow, /DISCORD_RELAY_KEY: \$\{\{ secrets\.DISCORD_RELAY_KEY \}\}/);
  assert.match(workflow, /if: failure\(\) && steps\.generate\.outcome == 'skipped'/);
});

const savedResume = {
  template: "default",
  basics: { name: "Alex Morgan", label: "Junior Software Engineer", targetCompany: "Saved Corp", hideDeclaration: false },
  projects: [],
};

test("Discord requests are explicit: blank role and company mean none, not the saved ones", () => {
  const general = prepareResumeView(savedResume, { TARGET_EXPLICIT: "true", TARGET_ROLE: "", TARGET_COMPANY: "" }).view.basics;
  assert.equal(general.label, "");
  assert.equal(general.targetCompany, "");
  assert.equal(general.hideDeclaration, true, "no role: declaration hidden by default");

  const roleOnly = prepareResumeView(savedResume, { TARGET_EXPLICIT: "true", TARGET_ROLE: "DevOps Engineer" }).view.basics;
  assert.equal(roleOnly.label, "DevOps Engineer");
  assert.equal(roleOnly.targetCompany, "", "generic 'your esteemed organization' wording");
  assert.equal(roleOnly.hideDeclaration, false);

  const forcedShow = prepareResumeView(savedResume, { TARGET_EXPLICIT: "true", DECLARATION: "show" }).view.basics;
  assert.equal(forcedShow.hideDeclaration, false);
  const forcedHide = prepareResumeView(savedResume, { TARGET_EXPLICIT: "true", TARGET_ROLE: "SE", DECLARATION: "hide" }).view.basics;
  assert.equal(forcedHide.hideDeclaration, true);

  // JobMail and the normal pipeline keep falling back to the saved values.
  const jobmail = prepareResumeView(savedResume, { TARGET_ROLE: "", TARGET_COMPANY: "" }).view.basics;
  assert.equal(jobmail.label, "Junior Software Engineer");
  assert.equal(jobmail.targetCompany, "Saved Corp");
  assert.equal(jobmail.hideDeclaration, false);
});

test("use_saved switches the worker back to saved values for blanks", () => {
  const explicit = generatorEnv(request({ role: "", company: "", declaration: "show" }), {});
  assert.equal(explicit.TARGET_EXPLICIT, "true");
  assert.equal(explicit.DECLARATION, "show");
  assert.equal(generatorEnv(request({ useSaved: true }), {}).TARGET_EXPLICIT, "");
  assert.equal(describeTarget({ role: "", company: "", useSaved: true }), "CV with your saved role");
});

test("relay requests carry a validated declaration choice and use_saved flag", () => {
  const valid = validateRelayRequest(request({ declaration: "hide", useSaved: true }), { now: NOW });
  assert.equal(valid.declaration, "hide");
  assert.equal(valid.useSaved, true);
  const defaults = validateRelayRequest(request(), { now: NOW });
  assert.equal(defaults.declaration, "");
  assert.equal(defaults.useSaved, false);
  assert.throws(() => validateRelayRequest(request({ declaration: "maybe" }), { now: NOW }), /declaration/);
  assert.equal(validateRelayRequest(request({ useSaved: "yes" }), { now: NOW }).useSaved, false);
});
