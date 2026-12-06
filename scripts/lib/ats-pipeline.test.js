// End to end: render the fictional sample resume through every template with
// headless Chrome and check each PDF as a parser reads it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./fixtures/ats-sample-resume.json");
const { prepareResumeView } = require("./resume-view");
const { analyzePdf, buildReadinessReport } = require("./ats-readiness");
const { renderResumeHtml, renderPdf, renderFittedPdf } = require("../../generate-pdf");

const TEMPLATES = ["signal-ats", "default", "apex-ats", "clarity-ats", "iconic", "ultra"];
const STRUCTURAL = ["text-layer", "text-runs", "section-names", "reading-order", "bullets", "glyphs", "pages",
  "completeness", "links", "layout", "contact", "min-font", "body-font", "font-family"];

async function render(sourceData, env = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devresume-ats-"));
  try {
    const { view, profile, tailoring, templateName } = prepareResumeView(sourceData, env);
    const html = await renderResumeHtml(view, templateName);
    const pdfPath = path.join(dir, "resume.pdf");
    const layout = await renderPdf(html, pdfPath);
    const pdf = await analyzePdf(await fs.readFile(pdfPath));
    const report = buildReadinessReport({ sourceData, view, html, pdf, layout, profile, tailoring, templateName });
    return { view, html, pdf, layout, report, tailoring };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

for (const template of TEMPLATES) {
  test(`${template}: the sample resume PDF passes every structural ATS check`, { timeout: 120000 }, async () => {
    const { pdf, report } = await render({ ...fixture, template });
    assert.ok(pdf.minFontSize >= 10, `smallest text ${pdf.minFontSize}pt`);
    assert.ok(pdf.bodyFontSize >= 10 && pdf.bodyFontSize <= 12);
    assert.equal(pdf.fontFamilies.length, 1, pdf.baseFonts.join(", "));
    assert.ok(pdf.pages <= 2);
    // Fractional font sizes or kerning would split words into separate text runs;
    // side-by-side text without a space would join two words.
    assert.equal(pdf.splitWordJoins, 0, `split words: ${pdf.splitSamples.join(", ")}`);
    assert.equal(pdf.unspacedJoins, 0, `joined words: ${pdf.unspacedSamples.join(", ")}`);
    // The name and contact lines are the first text a parser reads.
    assert.match(pdf.text.trimStart(), /^Alex Example/);
    assert.match(pdf.text, /linkedin\.com\/in\/alex-example/);
    assert.match(pdf.text, /Main Infra Lab|Infra Lab/);
    assert.doesNotMatch(pdf.text, /Hidden-Project/);
    for (const id of STRUCTURAL) {
      const result = report.checks.find((item) => item.id === id);
      assert.equal(result.status, "pass", `${id}: ${result.details}`);
    }
  });
}

test("references print only when the owner opts in", { timeout: 120000 }, async () => {
  const withReferences = {
    ...fixture,
    template: "default",
    references: [{ name: "Jordan Referee", reference: "Engineering Manager | Example Corp | +1 555 010 0100" }],
  };
  const hidden = await render({ ...withReferences, basics: { ...fixture.basics, includeReferences: false } });
  assert.doesNotMatch(hidden.pdf.text, /Jordan Referee/);
  const shown = await render({ ...withReferences, basics: { ...fixture.basics, includeReferences: true } });
  assert.match(shown.pdf.text, /Jordan Referee/);
});

test("job-description tailoring prints only saved content and is reported separately", { timeout: 120000 }, async () => {
  const jobDescription = [
    "Requirements:",
    "- 2+ years with Terraform and AWS",
    "- Docker and GitHub Actions CI/CD",
    "Nice to have:",
    "- Kubernetes",
  ].join("\n");
  const { view, pdf, report, tailoring } = await render({ ...fixture, template: "signal-ats" }, { JOB_DESCRIPTION: jobDescription });
  assert.equal(tailoring.applied, true);
  const saved = new Set(fixture.projects.flatMap((project) => project.highlights));
  for (const project of view.projects) for (const bullet of project.highlights) assert.ok(saved.has(bullet), `not saved: ${bullet}`);
  assert.ok(report.jobDescriptionMatch, "a job-description match is reported");
  assert.equal(report.jobDescriptionMatch.experience.requestedYears, 2);
  assert.deepEqual(report.jobDescriptionMatch.preferred.map((item) => item.term), ["Kubernetes"]);
  assert.ok(report.jobDescriptionMatch.required.some((item) => item.term === "Terraform" && item.printed));
  assert.ok(pdf.pages <= 2);
});

// A resume long enough that Apex and Clarity (which print every saved bullet)
// run past two pages unless the page fit leaves low-priority project bullets out.
function longResume(template) {
  const filler = (project, index) => ({
    ...fixture.projects[0],
    name: `Project ${project}`,
    repoFullName: `example/project-${project}`,
    description: `Fictional project ${project} used only by automated tests to fill the page.`,
    includeInResume: true,
    highlights: [
      `Built service ${project} with a REST API serving ${10 + index} fictional client teams`,
      `Wrote ${20 + index} automated tests and ran them in GitHub Actions for project ${project}`,
      `Documented the ${project} module layout in the repository README`,
      `Tuned the ${project} landing page styling for narrow screens`,
    ],
    technologies: ["Python", "FastAPI", "Docker", "PostgreSQL"],
  });
  return { ...fixture, template, projects: ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa"].map(filler) };
}

for (const template of ["apex-ats", "clarity-ats"]) {
  test(`${template}: a long resume is fitted to two pages without touching experience`, { timeout: 180000 }, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devresume-fit-"));
    try {
      const source = longResume(template);
      const unfitted = await renderFittedPdf({ ...source, resumeFormat: { fitToPages: false } }, {}, path.join(dir, "full.pdf"));
      assert.ok(unfitted.pages > 2, `the unfitted resume must overflow for this test to mean anything (${unfitted.pages} pages)`);

      const fitted = await renderFittedPdf(source, {}, path.join(dir, "fit.pdf"));
      assert.ok(fitted.pages <= 2, `${fitted.pages} pages after fitting`);
      assert.ok(fitted.tailoring.pageFit.removedSteps > 0);
      // Experience, skills, education and the summary are printed exactly as saved.
      assert.deepEqual(fitted.view.work, unfitted.view.work);
      assert.deepEqual(fitted.view.skills, unfitted.view.skills);
      assert.deepEqual(fitted.view.education, unfitted.view.education);
      assert.equal(fitted.view.basics.summary, unfitted.view.basics.summary);
      // Only saved bullets are printed, every project keeps at least one, and every omission is reported.
      const saved = new Set(source.projects.flatMap((p) => p.highlights));
      for (const p of fitted.view.projects) {
        assert.ok(p.highlights.length >= 1);
        for (const bullet of p.highlights) assert.ok(saved.has(bullet));
      }
      const printed = fitted.view.projects.reduce((total, p) => total + p.highlights.length, 0);
      const omitted = fitted.tailoring.hiddenBullets.length;
      assert.equal(printed + omitted, source.projects.reduce((total, p) => total + p.highlights.length, 0));
      // The measurable bullets outlast the unmeasured ones.
      const kept = new Set(fitted.view.projects.flatMap((p) => p.highlights));
      const styling = [...saved].filter((text) => /landing page styling/.test(text));
      assert.ok(styling.filter((text) => kept.has(text)).length <= [...saved].filter((text) => /automated tests/.test(text) && kept.has(text)).length);
      // The fitted PDF still passes every structural check.
      const pdf = await analyzePdf(fitted.pdfBuffer);
      assert.equal(pdf.splitWordJoins, 0);
      assert.ok(pdf.minFontSize >= 10 && pdf.bodyFontSize >= 10);
      const report = buildReadinessReport({ sourceData: source, view: fitted.view, html: fitted.html, pdf, layout: fitted.layout,
        profile: fitted.profile, tailoring: fitted.tailoring, templateName: template, maxPages: 2 });
      for (const id of STRUCTURAL) {
        const result = report.checks.find((item) => item.id === id);
        assert.equal(result.status, "pass", `${id}: ${result.details}`);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}
