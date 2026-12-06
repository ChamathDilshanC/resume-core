#!/usr/bin/env node
// ATS readiness report for an existing PDF.
//
//   node scripts/ats-report.js [--json data/resume.json] [--pdf resume.pdf]
//     [--template signal-ats] [--render] [--role "Junior DevOps Engineer"]
//     [--jd-file posting.txt] [--external "Resume Worded=78"] [--out ats-report]
//
// --json      saved resume (default: RESUME_JSON_PATH or data/resume.json)
// --pdf       PDF to check (default: resume.pdf). It should be generated from
//             the same resume, template, role and job description.
// --template  template the PDF was made with (default: the resume's own)
// --render    render the PDF now (to <out>.pdf) instead of reading --pdf; also
//             measures clipped, overflowing and hidden text
// --role      target role (default: TARGET_ROLE, else basics.label)
// --jd-file   job description text file (default: JOB_DESCRIPTION env)
// --external  an external ATS checker score you measured yourself; repeatable.
//             It is printed beside, never merged into, the internal score.
// --out       output path without extension (default: ats-report)
//
// Writes <out>.json and <out>.md and prints a one-line summary with no resume
// content. The report has three separate numbers: the internal readiness
// score, the job-description match (with --jd-file) and the external scores
// you entered; they are never combined.

const fs = require("fs-extra");
const path = require("path");
const { prepareResumeView } = require("./lib/resume-view");
const { analyzePdf, buildReadinessReport, formatReportMarkdown, formatReportSummary } = require("./lib/ats-readiness");
const { renderResumeHtml, renderFittedPdf } = require("../generate-pdf");

const ROOT = path.join(__dirname, "..");

function parseArgs(argv) {
  const args = { external: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}`);
    if (flag === "--render") {
      args.render = true;
      continue;
    }
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
    index += 1;
    if (flag === "--external") {
      const match = value.match(/^(.+?)=(\d+(?:\.\d+)?)$/);
      if (!match) throw new Error(`--external must look like "Checker=score", got "${value}"`);
      args.external.push({ checker: match[1].trim(), score: Number(match[2]), date: new Date().toISOString().slice(0, 10) });
    } else {
      args[flag.slice(2)] = value;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const jsonPath = path.resolve(args.json || process.env.RESUME_JSON_PATH || path.join(ROOT, "data", "resume.json"));
  const pdfPath = path.resolve(args.pdf || path.join(ROOT, "resume.pdf"));
  const out = path.resolve(args.out || path.join(ROOT, "ats-report"));
  const jobDescription = args["jd-file"]
    ? await fs.readFile(path.resolve(args["jd-file"]), "utf8")
    : process.env.JOB_DESCRIPTION || "";

  const saved = await fs.readJson(jsonPath);
  const sourceData = args.template ? { ...saved, template: args.template } : saved;
  const env = {
    ...process.env,
    TARGET_ROLE: args.role || process.env.TARGET_ROLE || "",
    JOB_DESCRIPTION: jobDescription,
  };
  let { view, templateName, profile, tailoring } = prepareResumeView(sourceData, env);
  let html;
  let layout = null;
  let checkedPdf = pdfPath;
  if (args.render) {
    checkedPdf = `${out}.pdf`;
    ({ view, templateName, profile, tailoring, html, layout } = await renderFittedPdf(sourceData, env, checkedPdf));
  } else {
    html = await renderResumeHtml(view, templateName);
  }
  const pdf = await analyzePdf(await fs.readFile(checkedPdf));
  const report = buildReadinessReport({
    sourceData, view, html, pdf, layout, profile, tailoring, templateName, maxPages: 2, externalScores: args.external,
  });

  await fs.writeJson(`${out}.json`, report, { spaces: 2 });
  await fs.writeFile(`${out}.md`, formatReportMarkdown(report), "utf8");
  console.log(formatReportSummary(report));
  console.log(`Report written to ${out}.md and ${out}.json`);
}

main().catch((error) => {
  console.error(`ATS report failed: ${error.message}`);
  process.exit(1);
});
