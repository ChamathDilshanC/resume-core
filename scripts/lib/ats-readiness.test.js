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
    unspacedJoins: 0,
    unspacedSamples: [],
    links: ["mailto:alex.example@example.com", "https://www.linkedin.com/in/alex-example/", "https://github.com/alex-example"],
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

// ------------------------------------------------- checks added for all templates

test("words joined without a space are reported with the text-run check", () => {
  const result = report(pdfFacts({ unspacedJoins: 40, unspacedSamples: ["Ltd|Jan 2026"] }));
  const runs = byId(result, "text-runs");
  assert.notEqual(runs.status, "pass");
  assert.match(runs.details, /no space character/);
  assert.ok(result.recommendations.some((item) => /LtdJan 2026/.test(item.text)));
});

test("text that was rendered but not extracted fails the completeness check", () => {
  const complete = byId(report(), "completeness");
  assert.equal(complete.status, "fail", "the synthetic text omits roles and project titles");
  const { view } = prepareResumeView(fixture, {});
  const full = [pdfText(), ...view.work.flatMap((work) => [work.position, work.name]), "Sample Web Shop", "Main Infra Lab", "Example University"].join("\n");
  assert.equal(byId(report(pdfFacts({ text: full })), "completeness").status, "pass");
  const missingBullet = full.replace(view.work[0].highlights[0], "");
  const result = byId(report(pdfFacts({ text: missingBullet })), "completeness");
  assert.notEqual(result.status, "pass");
  assert.match(result.details, /bullet/);
});

test("malformed links and profile URLs hidden behind link text are reported", () => {
  assert.equal(byId(report(), "links").status, "pass");
  const result = byId(report(pdfFacts({ links: ["mailto:not-an-email", "https://undefined"] })), "links");
  assert.equal(result.status, "warn");
  assert.match(result.details, /malformed/);
  const hidden = byId(report(pdfFacts({ textOptions: { contact: false } })), "links");
  assert.match(hidden.details, /shown only as link text/);
  assert.equal(byId(report(pdfFacts({ links: undefined })), "links").status, "n/a");
});

test("hidden, clipped and overflowing text fail the layout check", () => {
  assert.equal(byId(report(), "layout").status, "n/a", "not measured without a render");
  const clean = report(pdfFacts(), {}, { layout: { overflowing: [], clipped: [], hidden: [] } });
  assert.equal(byId(clean, "layout").status, "pass");
  const hidden = report(pdfFacts(), {}, { layout: { overflowing: [], clipped: [], hidden: ["span: white keywords"] } });
  assert.equal(byId(hidden, "layout").status, "fail");
  assert.ok(hidden.recommendations.some((item) => /Hidden keywords/.test(item.text)));
  const overflow = report(pdfFacts(), {}, { layout: { overflowing: ["p: long url"], clipped: [], hidden: [] } });
  assert.equal(byId(overflow, "layout").status, "warn");
});

test("roles out of reverse-chronological order or with inverted dates are flagged", () => {
  assert.equal(byId(report(), "chronology").status, "pass");
  const reordered = { ...fixture, work: [{ ...fixture.work[0], startDate: "2023-01", endDate: "2023-06" }, { ...fixture.work[1], startDate: "2025-01", endDate: "2025-07" }] };
  const { view, profile, tailoring, templateName } = prepareResumeView(reordered, {});
  const result = buildReadinessReport({ sourceData: reordered, view, html: HTML, pdf: pdfFacts(), profile, tailoring, templateName });
  assert.equal(byId(result, "chronology").status, "warn");
  assert.match(byId(result, "chronology").details, /reverse-chronological/);
  const inverted = { ...fixture, work: [{ ...fixture.work[0], startDate: "2025-07", endDate: "2025-01" }] };
  const built = prepareResumeView(inverted, {});
  const invertedReport = buildReadinessReport({ sourceData: inverted, ...built, html: HTML, pdf: pdfFacts() });
  assert.match(byId(invertedReport, "chronology").details, /ends before it starts/);
});

test("a project written differently in its title and description is flagged", () => {
  assert.equal(byId(report(), "project-names").status, "pass");
  const renamed = { ...fixture, projects: [{ ...fixture.projects[0], name: "Mediqueue", description: "MediQueue is a queue platform." }] };
  const built = prepareResumeView(renamed, {});
  const result = buildReadinessReport({ sourceData: renamed, ...built, html: HTML, pdf: pdfFacts() });
  assert.equal(byId(result, "project-names").status, "warn");
  assert.match(byId(result, "project-names").details, /"Mediqueue" is written "MediQueue"/);
});

test("duplicate skills, repeated bullets and overused openers are flagged", () => {
  assert.equal(byId(report(), "repetition").status, "pass");
  const repeated = {
    ...fixture,
    skills: [...fixture.skills, { name: "Cloud", keywords: ["AWS (Lambda, S3)"] }],
  };
  const built = prepareResumeView(repeated, {});
  const result = buildReadinessReport({ sourceData: repeated, ...built, html: HTML, pdf: pdfFacts() });
  assert.notEqual(byId(result, "repetition").status, "pass");
  assert.match(byId(result, "repetition").details, /skills listed more than once: aws/);
});

test("long bullets fail the conciseness check", () => {
  assert.equal(byId(report(), "conciseness").status, "pass");
  const long = `Built ${"a very long and winding description of infrastructure work ".repeat(5)}`;
  const wordy = { ...fixture, work: [{ ...fixture.work[0], highlights: [long] }, fixture.work[1]] };
  const built = prepareResumeView(wordy, {});
  const result = buildReadinessReport({ sourceData: wordy, ...built, html: HTML, pdf: pdfFacts() });
  assert.notEqual(byId(result, "conciseness").status, "pass");
  assert.match(byId(result, "conciseness").details, /over 35 words/);
});

test("keyword stuffing counts prose mentions, not URLs or longer terms", () => {
  assert.equal(byId(report(), "keyword-stuffing").status, "pass");
  const urls = `${pdfText()}\n${"github.com/alex-example ".repeat(12)}${"GitHub Actions and GitHub ".repeat(4)}`;
  assert.equal(byId(report(pdfFacts({ text: urls })), "keyword-stuffing").status, "pass");
  const stuffed = `${pdfText()}\n${"Terraform ".repeat(12)}`;
  const result = byId(report(pdfFacts({ text: stuffed })), "keyword-stuffing");
  assert.equal(result.status, "warn");
  assert.match(result.details, /"Terraform" printed \d+ times/);
});

test("listed skills without evidence in any role or project are named", () => {
  const unsupported = { ...fixture, skills: [{ name: "Languages", keywords: ["Python", "Haskell", "COBOL", "Fortran", "Elixir"] }] };
  const built = prepareResumeView(unsupported, {});
  const result = buildReadinessReport({ sourceData: unsupported, ...built, html: HTML, pdf: pdfFacts() });
  const evidence = byId(result, "skills-evidence");
  assert.notEqual(evidence.status, "pass");
  assert.match(evidence.details, /Haskell/);
  assert.deepEqual(result.skills.unsupported, ["Haskell", "COBOL", "Fortran", "Elixir"]);
});

test("first-person pronouns and unsupported adjectives are flagged, CI/CD is not", () => {
  const phrased = {
    ...fixture,
    work: [{ ...fixture.work[0], highlights: ["I built my first pipeline", "Shipped an optimized, scalable API", "Automated CI/CD with GitHub Actions for 4 services"] }],
  };
  const built = prepareResumeView(phrased, {});
  const result = buildReadinessReport({ sourceData: phrased, ...built, html: HTML, pdf: pdfFacts() });
  assert.equal(result.bullets.vague.length, 2);
  assert.ok(result.bullets.vague.every((bullet) => !/CI\/CD/.test(bullet.text)));
});

test("the report breaks the score down by category and lists missing information", () => {
  const result = report();
  const categories = result.categories.map((entry) => entry.category);
  assert.deepEqual(categories, ["PDF parsing", "Structure", "Contact", "Typography", "Content quality", "Keywords"]);
  const possible = result.categories.reduce((total, entry) => total + entry.possible, 0);
  const earned = result.categories.reduce((total, entry) => total + entry.earned, 0);
  assert.equal(Math.round((earned / possible) * 100), result.internalReadinessScore);
  assert.deepEqual([...result.summary.passed, ...result.summary.warnings, ...result.summary.failed, ...result.summary.notApplicable].sort(),
    result.checks.map((item) => item.id).sort());
  assert.ok(result.missingInformation.some((item) => /certification/.test(item)), "undated certification is listed");
  const markdown = formatReportMarkdown(result);
  for (const heading of ["## Scores (three different numbers, never combined)", "## Score by category", "## Checks", "## PDF parsing", "## Limitations", "## Missing information"]) {
    assert.ok(markdown.includes(heading), heading);
  }
});

test("the job-description match is a separate number with required and preferred skills", () => {
  const jobDescription = "About the role\nYou will automate releases.\nRequirements:\n- 3+ years of Terraform and AWS\n- Jenkins\nNice to have:\n- Kubernetes experience is a plus";
  const withJd = report(pdfFacts(), { JOB_DESCRIPTION: jobDescription });
  const match = withJd.jobDescriptionMatch;
  assert.equal(match.kind, "job-description-keyword-match");
  assert.deepEqual(match.required.map((item) => item.term).sort(), ["AWS", "Jenkins", "Terraform"]);
  assert.deepEqual(match.preferred.map((item) => item.term), ["Kubernetes"]);
  assert.deepEqual(match.missingRequired, ["Jenkins"]);
  assert.equal(match.experience.requestedYears, 3);
  assert.equal(withJd.scores.jobDescriptionMatch.score, match.score);
  assert.notEqual(withJd.scores.internalReadiness.score, undefined);
  assert.match(formatReportMarkdown(withJd), /Job-description keyword match: \d+\/100/);
  assert.match(formatReportSummary(withJd), /job-description match \d+\/100/);
  assert.equal(report().jobDescriptionMatch, null);
});
