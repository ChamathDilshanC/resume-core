#!/usr/bin/env node
// Worker for the Discord CV bot (generate-discord-resume.yml).
//
// resume-admin answers the Discord slash/context-menu command, seals the
// request with DISCORD_RELAY_KEY and dispatches this workflow. Here we open
// the sealed request, generate the PDF from the private resume-data checkout
// with the requested role/company/job description/template, and edit the
// bot's original "thinking…" reply so it carries the PDF.
//
// This runs in a public repository's Actions logs, so it never prints the
// request: generate-pdf.js runs with its stdout discarded (it logs the display
// name, which contains the role) and any error text is redacted before it is
// logged or sent back.
//
//   node scripts/discord-cv.js                  generate and reply
//   node scripts/discord-cv.js --report-failure  only tell Discord the run failed
//                                                (used when an earlier step broke)

const path = require("node:path");
const { spawn } = require("node:child_process");
const { openRelayPayload, validateRelayRequest } = require("./lib/discord-relay");
const {
  fileBlob,
  inspectPdf,
  postMultipart,
  readDisplayName,
  redactSecrets,
  requireEnv,
} = require("./lib/delivery-utils");

const ROOT = path.join(__dirname, "..");
const DISCORD_API = "https://discord.com/api/v10";
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

function originalMessageUrl(request) {
  return `${DISCORD_API}/webhooks/${request.applicationId}/${request.interactionToken}/messages/@original`;
}

function describeTarget({ role, company, useSaved = false }) {
  if (role && company) return `CV for ${role} at ${company}`;
  if (role) return `CV for ${role}`;
  if (company) return `CV for ${company}`;
  return useSaved ? "CV with your saved role" : "general-purpose CV";
}

function runUrl(env) {
  if (!env.GITHUB_REPOSITORY || !env.GITHUB_RUN_ID) return "";
  return `${env.GITHUB_SERVER_URL || "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}

// Values that must never appear in public logs or be echoed back verbatim.
function sensitiveValues(request) {
  const jdLines = String(request.jobDescription || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= 8);
  return [request.interactionToken, request.role, request.company, request.jobDescription, ...jdLines];
}

async function editOriginalText(request, content, { fetchImpl = global.fetch } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(originalMessageUrl(request), {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: { parse: [] } }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Discord rejected the status update (${response.status}).`);
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Discord status update timed out.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function editOriginalWithPdf(request, content, pdf, displayName, { fetchImpl, sleep } = {}) {
  await postMultipart({
    url: originalMessageUrl(request),
    method: "PATCH",
    service: "Discord",
    secrets: [request.interactionToken],
    fetchImpl,
    sleep,
    timeoutMs: 30_000,
    createForm: () => {
      const form = new FormData();
      form.append("payload_json", JSON.stringify({
        content: content.slice(0, 2000),
        allowed_mentions: { parse: [] },
        attachments: [{ id: 0, filename: displayName, description: "Generated resume PDF" }],
      }));
      form.append("files[0]", fileBlob(pdf), displayName);
      return form;
    },
  });
}

// The request applied through the env variables resume-view.js reads. Unless
// use_saved was chosen, blanks mean "none" (TARGET_EXPLICIT), not "saved".
function generatorEnv(request, env) {
  return {
    ...env,
    TARGET_ROLE: request.role,
    TARGET_COMPANY: request.company,
    JOB_DESCRIPTION: request.jobDescription,
    RESUME_TEMPLATE_OVERRIDE: request.template,
    TARGET_EXPLICIT: request.useSaved ? "" : "true",
    DECLARATION: request.declaration || "",
  };
}

// Runs generate-pdf.js in a child process with the request applied.
function runGenerator(request, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, "generate-pdf.js")], {
      cwd: ROOT,
      env: generatorEnv(request, env),
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve();
      const lastLine = stderr.trim().split("\n").filter(Boolean).pop() || `exit code ${code}`;
      reject(new Error(`PDF generation failed: ${lastLine.replace(/^Error:\s*/, "").slice(0, 300)}`));
    });
  });
}

function openRequest(env, now) {
  const sealed = requireEnv(env, "DISCORD_CV_PAYLOAD");
  const secret = requireEnv(env, "DISCORD_RELAY_KEY");
  return validateRelayRequest(openRelayPayload(sealed, secret), { requestId: env.DISCORD_CV_REQUEST_ID, now });
}

async function runDiscordCv(options = {}) {
  const env = options.env || process.env;
  const logger = options.logger || console;
  const fetchImpl = options.fetchImpl || global.fetch;
  const generate = options.generate || runGenerator;
  const now = options.now ?? Date.now();
  const pdfPath = options.pdfPath || path.join(ROOT, "resume.pdf");
  const namePath = options.namePath || path.join(ROOT, "resume-name.txt");

  const request = openRequest(env, now);
  if (env.GITHUB_ACTIONS === "true") logger.log(`::add-mask::${request.interactionToken}`);
  const secrets = sensitiveValues(request);
  const target = describeTarget(request);

  try {
    await editOriginalText(request, `⏳ Generating your ${target}… this usually takes 2–3 minutes.`, { fetchImpl });
    await generate(request, env);
    const pdf = inspectPdf(pdfPath, MAX_UPLOAD_BYTES);
    const displayName = readDisplayName(namePath, "resume.pdf");
    const templateNote = request.template ? ` (${request.template} template)` : "";
    await editOriginalWithPdf(request, `✅ Your ${target} is ready${templateNote}.`, pdf, displayName, {
      fetchImpl,
      sleep: options.sleep,
    });
    logger.log("[discord-cv] CV generated and delivered to Discord.");
    return { delivered: true };
  } catch (error) {
    const reason = redactSecrets(error.message, secrets);
    logger.error(`[discord-cv] ${reason}`);
    const link = runUrl(env);
    await editOriginalText(
      request,
      `❌ DevResume couldn't generate your CV: ${reason}${link ? `\nRun: ${link}` : ""}`,
      { fetchImpl },
    ).catch((replyError) => logger.error(`[discord-cv] ${redactSecrets(replyError.message, secrets)}`));
    throw new Error(reason);
  }
}

async function reportFailure(options = {}) {
  const env = options.env || process.env;
  const request = openRequest(env, options.now ?? Date.now());
  const link = runUrl(env);
  await editOriginalText(
    request,
    `❌ DevResume couldn't generate your CV: the workflow failed before generation started.${link ? `\nRun: ${link}` : ""}`,
    { fetchImpl: options.fetchImpl || global.fetch },
  );
}

if (require.main === module) {
  const task = process.argv.includes("--report-failure") ? reportFailure : runDiscordCv;
  task().catch((error) => {
    // Error text was already redacted; relay/validation errors carry no request data.
    console.error(`[discord-cv] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { runDiscordCv, reportFailure, describeTarget, sensitiveValues, generatorEnv };
