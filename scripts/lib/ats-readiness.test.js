const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("./fixtures/ats-sample-resume.json");
const { prepareResumeView } = require("./resume-view");
const {
  METRIC_PATTERN,
  buildReadinessReport,
  fontFamily,
  formatReportMarkdown,
  formatReportSummary,
  sectionKind,
} = require("./ats-readiness");

const HEADINGS = ["Professional Summary", "Technical Skills", "Work Experience", "Projects", "Education", "Certifications"];
const HTML = HEADINGS.map((heading) => `<h2>${heading}</h2>`).join("\n");

function pdfText({ bullet = "•", headings = HEADINGS.map((heading) => heading.toUpperCase()), contact = true } = {}) {
  const { view } = prepareResumeView(fixture, {});
  const bullets = [...view.work, ...view.projects].flatMap((entry) => entry.highlights).map((text) => `${bullet} ${text}`);
  return [
    "Alex Example",
    "Junior DevOps Engineer",
    contact ? "alex.example@example.com | +1 555 010 0199 | Springfield, United States" : "alex.example@example.com",
    contact ? "example.com | www.linkedin.com/in/alex-example | github.com/alex-example" : "",
    headings[0], fixture.basics.summary,
    headings[1], "Cloud and DevOps: AWS, Terraform, Docker, Kubernetes, GitHub Actions, Linux",
    headings[2], ...bullets,
    headings[3], headings[4], "BSc in Computer Science", "Sep 2021 - Jun 2024",
    headings[5], "Example Cloud Practitioner - Example Academy",
  ].join("\n");
}

function pdfFacts(overrides = {}) {
  return {
    text: pdfText(overrides.textOptions),
    pages: 1,
    fontSizes: [{ size: 10, characters: 300 }, { size: 10.5, characters: 2000 }, { size: 22, characters: 12 }],
    minFontSize: 10,
    bodyFontSize: 10.5,
    baseFonts: ["ArialMT", "Arial-BoldMT"],
    fontFamilies: ["Arial"],
    textRuns: 120,
    splitWordJoins: 0,
    splitSamples: [],
    ...overrides,
  };
}

function report(pdf = pdfFacts(), env = {}, extra = {}) {
  const { view, profile, tailoring, templateName } = prepareResumeView(fixture, env);
  return buildReadinessReport({ sourceData: fixture, view, html: HTML, pdf, profile, tailoring, templateName, ...extra });
}

const byId = (result, id) => result.checks.find((item) => item.id === id);

test("a clean single-column PDF passes every parsing, contact and typography check", () => {
  const result = report();
  for (const id of ["text-layer", "text-runs", "section-names", "reading-order", "bullets", "glyphs", "pages", "contact", "min-font", "body-font", "font-family"]) {
    assert.equal(byId(result, id).status, "pass", `${id}: ${byId(result, id).details}`);
  }
  assert.equal(result.kind, "internal-ats-readiness");
  assert.match(result.disclaimer, /not an external ATS checker score/);
});

test("drawn list markers, small text, extra fonts and letter-spacing are reported", () => {
  const pdf = pdfFacts({
    textOptions: { bullet: "", headings: ["P R O F E S S I O N A L SUMMARY", ...HEADINGS.slice(1).map((heading) => heading.toUpperCase())] },
    minFontSize: 9.5,
    bodyFontSize: 9.8,
    baseFonts: ["ArialMT", "AAAAAA+Lobster-Regular"],
    fontFamilies: ["Arial", "Lobster"],
    pages: 3,
  });
  const result = report(pdf);
  assert.equal(byId(result, "bullets").status, "fail");
  assert.equal(byId(result, "glyphs").status, "fail");
  assert.equal(byId(result, "min-font").status, "warn");
  assert.equal(byId(result, "body-font").status, "fail");
  assert.equal(byId(result, "font-family").status, "fail");
  assert.equal(byId(result, "pages").status, "fail");
  assert.ok(result.recommendations.some((item) => /real "•" text character/.test(item.text)));
});

test("words split across PDF text runs fail the text-run check", () => {
  const result = report(pdfFacts({ textRuns: 4600, splitWordJoins: 3200, splitSamples: ["E|D", "D|U"] }));
  const runs = byId(result, "text-runs");
  assert.equal(runs.status, "fail");
  assert.match(runs.details, /3200 places/);
  assert.ok(result.recommendations.some((item) => /whole CSS pixels/.test(item.text)));
  assert.equal(byId(report(pdfFacts({ splitWordJoins: 1 })), "text-runs").status, "pass");
});

test("missing contact details are named", () => {
  const result = report(pdfFacts({ textOptions: { contact: false } }));
  assert.equal(byId(result, "contact").status, "fail");
  assert.match(byId(result, "contact").details, /phone.*location.*LinkedIn/);
});

test("measurable results ignore version numbers", () => {
  assert.ok(METRIC_PATTERN.test("Automated 12 GitHub Actions workflows"));
  assert.ok(METRIC_PATTERN.test("CI running 341 pytest tests"));
  assert.ok(METRIC_PATTERN.test("cut build time by 40%"));
  assert.ok(METRIC_PATTERN.test("resolved 150+ production bugs"));
  assert.equal(METRIC_PATTERN.test("Built a .NET 8 Web API with OAuth 2.0"), false);
  assert.equal(METRIC_PATTERN.test("Stored files in S3 and ran EC2 hosts"), false);
  assert.equal(METRIC_PATTERN.test("Next.js 14 App Router frontend"), false);
});

test("keyword coverage separates printed, implied, saved-but-hidden and missing terms", () => {
  const result = report(pdfFacts(), { JOB_DESCRIPTION: "Terraform, Infrastructure as Code, Monitoring, Ansible, Jenkins, Docker" });
  const { keywords } = result;
  assert.equal(keywords.source, "job-description");
  assert.ok(keywords.matched.includes("Terraform"));
  assert.ok(keywords.matched.includes("Docker"));
  assert.deepEqual(keywords.impliedPrinted.map((item) => item.term), ["Infrastructure as Code"]);
  const hidden = Object.fromEntries(keywords.savedNotPrinted.map((item) => [item.term, item.where]));
  assert.match(hidden.Monitoring.join(), /Main-Infra-Lab/);
  assert.match(hidden.Ansible.join(), /excluded from CV/);
  assert.deepEqual(keywords.missing, ["Jenkins"]);
  assert.ok(result.recommendations.some((item) => /Jenkins.*only where it is true/.test(item.text)));
});

test("a better-matching bullet hidden by the bullet limit is pointed out", () => {
  const result = report(pdfFacts(), {});
  assert.equal(result.target.source, "target-role");
  assert.ok(result.recommendations.some((item) => /Main-Infra-Lab.*move it into the first two bullets/.test(item.text)));
});

test("external checker scores are shown beside, never inside, the internal score", () => {
  const without = report();
  const withExternal = report(pdfFacts(), {}, { externalScores: [{ checker: "Some Checker", score: 61 }] });
  assert.equal(withExternal.internalReadinessScore, without.internalReadinessScore);
  assert.deepEqual(withExternal.externalScores, [{ checker: "Some Checker", score: 61, date: null }]);
  assert.match(formatReportMarkdown(withExternal), /External ATS checker scores \(entered manually/);
  assert.match(formatReportMarkdown(without), /External ATS checker score: not measured/);
});

test("the console summary carries scores and statuses but no resume content", () => {
  const summary = formatReportSummary(report());
  assert.match(summary, /internal, not an external ATS score/);
  for (const secret of [fixture.basics.email, fixture.basics.phone, fixture.work[0].highlights[0], fixture.basics.name]) {
    assert.equal(summary.includes(secret), false);
  }
});

test("section names and font families are normalised", () => {
  assert.equal(sectionKind("WORK EXPERIENCE"), "experience");
  assert.equal(sectionKind("Technical Skills"), "skills");
  assert.equal(sectionKind("My Journey"), null);
  assert.equal(fontFamily("AAAAAB+Arial-BoldMT"), "Arial");
  assert.equal(fontFamily("ArialMT"), "Arial");
  assert.equal(fontFamily("LiberationSans-Bold"), "LiberationSans");
});
