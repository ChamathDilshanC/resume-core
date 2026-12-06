// End to end: render the fictional sample resume through the real Signal (ATS)
// template with headless Chrome and check the PDF as a parser reads it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./fixtures/ats-sample-resume.json");
const { prepareResumeView } = require("./resume-view");
const { analyzePdf, buildReadinessReport } = require("./ats-readiness");
const { renderResumeHtml, renderPdf } = require("../../generate-pdf");

test("Signal PDF of the sample resume passes every structural ATS check", { timeout: 120000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "signal-ats-"));
  try {
    const { view, profile, tailoring, templateName } = prepareResumeView(fixture, {});
    const html = await renderResumeHtml(view, templateName);
    const pdfPath = path.join(dir, "sample.pdf");
    await renderPdf(html, pdfPath);
    const pdf = await analyzePdf(await fs.readFile(pdfPath));
    const report = buildReadinessReport({ sourceData: fixture, view, html, pdf, profile, tailoring, templateName });

    assert.ok(pdf.minFontSize >= 10, `smallest text ${pdf.minFontSize}pt`);
    assert.ok(pdf.bodyFontSize >= 10 && pdf.bodyFontSize <= 12);
    assert.equal(pdf.fontFamilies.length, 1, pdf.baseFonts.join(", "));
    assert.ok(pdf.pages <= 2);
    // Fractional font sizes or kerning would split words into separate text runs.
    assert.equal(pdf.splitWordJoins, 0, `split words: ${pdf.splitSamples.join(", ")}`);
    // Repository-slug names print as words.
    assert.match(pdf.text, /Main Infra Lab|Infra Lab/);
    assert.doesNotMatch(pdf.text, /Hidden-Project/);
    for (const id of ["text-layer", "text-runs", "section-names", "reading-order", "bullets", "glyphs", "pages", "contact", "min-font", "body-font", "font-family"]) {
      const result = report.checks.find((item) => item.id === id);
      assert.equal(result.status, "pass", `${id}: ${result.details}`);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
