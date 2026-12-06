#!/usr/bin/env node
// Renders one resume through every template and checks each PDF the way ATS
// parsers read it. Verification only: it never reads secrets, never commits,
// and never sends, uploads or delivers anything.
//
//   node scripts/verify-templates.js [--resume <resume.json>] [--out <dir>]
//     [--templates signal-ats,default] [--jd-file posting.txt]
//     [--compare <other-run>/summary.json]
//
// --resume     resume to render (default: the fictional sample resume in
//              scripts/lib/fixtures/ats-sample-resume.json, safe for public CI)
// --out        output folder (default: ats-verification)
// --templates  comma-separated template ids (default: every folder in templates/)
// --jd-file    job description, to verify job-description tailoring as well
// --compare    summary.json from another run (for example Windows vs Linux):
//              prints page, line and text differences per template
//
// Writes, per template: <id>.pdf, <id>-report.json, <id>-report.md and
// <id>-expect.json (the strings scripts/verify-pdf-extraction.py must find),
// plus summary.json. The console shows statuses and numbers only, never resume
// content, so the output is safe for public workflow logs.
//
// Exit code 1 when any structural check fails for any template (text layer,
// text runs, sections, reading order, bullets, glyphs, completeness, links,
// layout, contact, fonts) or the Signal (ATS) PDF is over two pages.

const crypto = require("node:crypto");
const fs = require("fs-extra");
const path = require("node:path");
const { prepareResumeView } = require("./lib/resume-view");
const { analyzePdf, buildReadinessReport, formatReportMarkdown } = require("./lib/ats-readiness");
const { projectTitle, stripProtocol } = require("./lib/text-format");
const { renderFittedPdf } = require("../generate-pdf");

const ROOT = path.join(__dirname, "..");
const FIXTURE = path.join(__dirname, "lib", "fixtures", "ats-sample-resume.json");
const STRUCTURAL_CHECKS = [
  "text-layer", "text-runs", "section-names", "reading-order", "bullets", "glyphs", "completeness",
  "links", "layout", "contact", "min-font", "body-font", "font-family",
];
const PAGE_LIMITED = new Map([["signal-ats", 2]]);

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`Expected "--flag value" pairs, got "${flag}"`);
    }
    args[flag.slice(2)] = value;
  }
  return args;
}

async function templateIds() {
  const entries = await fs.readdir(path.join(ROOT, "templates"), { withFileTypes: true });
  const ids = [];
  for (const entry of entries) {
    if (entry.isDirectory() && await fs.pathExists(path.join(ROOT, "templates", entry.name, "template.html"))) ids.push(entry.name);
  }
  return ids.sort((a, b) => (a === "signal-ats" ? -1 : b === "signal-ats" ? 1 : a.localeCompare(b)));
}

function squash(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9@.+#]/g, "");
}

// Strings every extractor must find in the PDF, from what the template rendered.
function expectations(view, report) {
  const basics = view.basics || {};
  const profiles = (basics.profiles || []).filter((profile) => profile.url);
  return {
    name: basics.name || "",
    email: basics.email || "",
    phoneDigits: String(basics.phone || "").replace(/\D/g, ""),
    profileUrls: profiles.map((profile) => stripProtocol(profile.url).replace(/^www\./i, "")),
    headings: report.pdf.headings,
    projectTitles: (view.projects || []).map((project) => projectTitle(project.name)),
    bullets: report.bullets.rendered,
    maxPages: PAGE_LIMITED.get(report.templateName) || null,
  };
}

async function verifyTemplate(templateName, sourceData, jobDescription, out) {
  const env = jobDescription ? { JOB_DESCRIPTION: jobDescription } : {};
  const pdfPath = path.join(out, `${templateName}.pdf`);
  // The same fitted render the generator uses, so a PDF checked here is the one it would deliver.
  const { view, profile, tailoring, html, layout, pdfBuffer } = await renderFittedPdf({ ...sourceData, template: templateName }, env, pdfPath);
  const pdf = await analyzePdf(pdfBuffer);
  const report = buildReadinessReport({ sourceData, view, html, pdf, layout, profile, tailoring, templateName, maxPages: 2 });
  await fs.writeJson(path.join(out, `${templateName}-report.json`), report, { spaces: 2 });
  await fs.writeFile(path.join(out, `${templateName}-report.md`), formatReportMarkdown(report), "utf8");
  await fs.writeJson(path.join(out, `${templateName}-expect.json`), expectations(view, report), { spaces: 2 });

  const status = Object.fromEntries(report.checks.map((item) => [item.id, item.status]));
  const failures = STRUCTURAL_CHECKS.filter((id) => status[id] && status[id] !== "pass" && status[id] !== "n/a");
  const pageLimit = PAGE_LIMITED.get(templateName);
  if (pageLimit && pdf.pages > pageLimit) failures.push(`pages>${pageLimit}`);
  return {
    template: templateName,
    internalReadinessScore: report.internalReadinessScore,
    jobDescriptionMatch: report.jobDescriptionMatch ? report.jobDescriptionMatch.score : null,
    tailoringApplied: Boolean(tailoring?.applied),
    pages: pdf.pages,
    lines: pdf.text.split("\n").filter((line) => line.trim()).length,
    words: report.pdf.words,
    textSha256: crypto.createHash("sha256").update(squash(pdf.text)).digest("hex").slice(0, 16),
    textRuns: pdf.textRuns,
    splitWordJoins: pdf.splitWordJoins,
    unspacedJoins: pdf.unspacedJoins,
    minFontSize: pdf.minFontSize,
    bodyFontSize: pdf.bodyFontSize,
    fonts: pdf.baseFonts,
    status,
    failures,
  };
}

function printTable(results) {
  const header = ["template", "score", "pages", "split", "unspaced", "min pt", "fonts", "result"];
  const rows = results.map((row) => [
    row.template, String(row.internalReadinessScore), String(row.pages), String(row.splitWordJoins), String(row.unspacedJoins),
    String(row.minFontSize), row.fonts.join("+"), row.failures.length ? `FAIL: ${row.failures.join(", ")}` : "ok",
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column].length)));
  const line = (cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join("  ");
  console.log(line(header));
  for (const row of rows) console.log(line(row));
}

function compareRuns(current, other) {
  console.log(`\nComparison with ${other.platform} (${other.generatedAt}):`);
  for (const row of current.results) {
    const peer = other.results.find((entry) => entry.template === row.template);
    if (!peer) { console.log(`  ${row.template}: not in the other run`); continue; }
    const diffs = [];
    if (row.pages !== peer.pages) diffs.push(`pages ${peer.pages} -> ${row.pages}`);
    if (row.lines !== peer.lines) diffs.push(`text lines ${peer.lines} -> ${row.lines}`);
    if (row.textSha256 !== peer.textSha256) diffs.push("extracted text differs");
    if (row.splitWordJoins !== peer.splitWordJoins) diffs.push(`split words ${peer.splitWordJoins} -> ${row.splitWordJoins}`);
    console.log(`  ${row.template}: ${diffs.length ? diffs.join("; ") : "same pages, lines and extracted text"} (fonts ${peer.fonts.join("+")} vs ${row.fonts.join("+")})`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const resumePath = path.resolve(args.resume || FIXTURE);
  const out = path.resolve(args.out || path.join(ROOT, "ats-verification"));
  const jobDescription = args["jd-file"] ? await fs.readFile(path.resolve(args["jd-file"]), "utf8") : "";
  const templates = args.templates ? args.templates.split(",").map((id) => id.trim()).filter(Boolean) : await templateIds();
  const sourceData = await fs.readJson(resumePath);
  await fs.ensureDir(out);

  console.log(`Verifying ${templates.length} template(s) from ${args.resume ? "the supplied resume" : "the fictional sample resume"}${jobDescription ? " with a job description" : ""} on ${process.platform}.`);
  const results = [];
  for (const templateName of templates) results.push(await verifyTemplate(templateName, sourceData, jobDescription, out));

  const summary = { generatedAt: new Date().toISOString(), platform: `${process.platform}-${process.arch}`, node: process.version, fixture: !args.resume, results };
  await fs.writeJson(path.join(out, "summary.json"), summary, { spaces: 2 });
  printTable(results);
  if (args.compare) compareRuns(summary, await fs.readJson(path.resolve(args.compare)));

  const failed = results.filter((row) => row.failures.length);
  if (failed.length) {
    console.error(`\n${failed.length} template(s) failed structural ATS checks. See ${path.relative(process.cwd(), out)}/<template>-report.md.`);
    process.exit(1);
  }
  console.log(`\nAll ${results.length} template(s) passed the structural ATS checks. Output: ${path.relative(process.cwd(), out) || out}`);
}

main().catch((error) => {
  console.error(`Template verification failed: ${error.message}`);
  process.exit(1);
});
