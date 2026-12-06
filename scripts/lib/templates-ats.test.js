// Static ATS rules every template must keep. They encode measured failures:
// fractional pixel sizes and kerning split words into per-character PDF text
// runs, positioned headers move the name and contact lines to the end of the
// text layer, drawn list markers leave no bullet character, and remote fonts
// render differently online and offline.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const TEMPLATES_DIR = path.join(__dirname, "..", "..", "templates");
const TEMPLATES = fs.readdirSync(TEMPLATES_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(TEMPLATES_DIR, entry.name, "template.html")))
  .map((entry) => entry.name);

const read = (template, file) => fs.readFileSync(path.join(TEMPLATES_DIR, template, file), "utf8");
const css = (template) => read(template, "styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
const html = (template) => read(template, "template.html").replace(/<!--[\s\S]*?-->|\{\{!--[\s\S]*?--\}\}/g, "");

test("all six templates are covered", () => {
  assert.deepEqual([...TEMPLATES].sort(), ["apex-ats", "clarity-ats", "default", "iconic", "signal-ats", "ultra"]);
});

for (const template of TEMPLATES) {
  test(`${template}: font sizes are whole CSS pixels and at least 10pt`, () => {
    const styles = css(template);
    const sizes = [...styles.matchAll(/font-size:\s*([\d.]+)pt/g)].map((match) => Number(match[1]));
    assert.ok(sizes.length > 0, "the body size is set in pt");
    for (const size of sizes) {
      assert.ok(size >= 10, `font-size ${size}pt is below 10pt`);
      const px = (size * 4) / 3;
      assert.ok(Math.abs(px - Math.round(px)) < 1e-9, `font-size ${size}pt is ${px.toFixed(2)}px; use a multiple of 0.75pt`);
    }
    assert.doesNotMatch(styles, /font-size:\s*[\d.]+(px|em|rem|%)/, "keep sizes in pt so this test sees them");
  });

  test(`${template}: kerning, ligatures and letter-spacing are off`, () => {
    const styles = css(template);
    assert.match(styles, /font-kerning:\s*none/);
    assert.match(styles, /font-feature-settings:\s*"kern" 0, "liga" 0/);
    assert.doesNotMatch(styles, /letter-spacing/);
  });

  test(`${template}: one local font family, no remote fonts, no synthetic black weights`, () => {
    const styles = css(template);
    assert.doesNotMatch(styles, /@import|@font-face|fonts\.googleapis|url\(\s*["']?https?:/i);
    assert.doesNotMatch(read(template, "template.html"), /<link[^>]+stylesheet|fonts\.googleapis/i);
    // Weight 800/900 picks Arial Black on Windows but bold Liberation Sans on Linux.
    assert.doesNotMatch(styles, /font-weight:\s*(800|900)/);
    assert.match(styles, /Arial|Calibri/);
  });

  test(`${template}: bullets are a real "•" character`, () => {
    const styles = css(template);
    assert.match(styles, /li::before\s*\{[^}]*content:\s*"\\2022"/);
    assert.doesNotMatch(styles, /list-style:\s*(disc|circle|square)/);
  });

  test(`${template}: nothing is positioned or laid out in columns`, () => {
    const styles = css(template);
    assert.doesNotMatch(styles, /position\s*:\s*(absolute|relative|fixed)/, "positioned boxes are painted after the normal flow");
    assert.doesNotMatch(styles, /grid-template|column-count|columns\s*:/);
    assert.doesNotMatch(html(template), /<table\b|<textarea\b/i);
  });

  test(`${template}: contact details print as text above the first section`, () => {
    const markup = html(template);
    const firstSection = markup.search(/<h2\b/);
    const header = markup.slice(0, firstSection);
    assert.match(header, /basics\.email/);
    assert.match(header, /basics\.phone/);
    assert.match(header, /basics\.location\.city/);
    assert.match(header, /stripProtocol (this\.)?url/, "profile URLs are printed, not hidden behind a username");
  });

  test(`${template}: project names print as words and references are opt-in`, () => {
    const markup = html(template);
    assert.match(markup, /\{\{projectTitle (this\.)?name\}\}/);
    const references = markup.indexOf("references.length");
    if (references >= 0) {
      assert.ok(markup.lastIndexOf("{{#if basics.includeReferences}}", references) >= 0, "references print only when basics.includeReferences is true");
    }
  });

  test(`${template}: section headings are standard names`, () => {
    const { sectionKind } = require("./ats-readiness");
    const headings = [...html(template).matchAll(/<h2\b[^>]*>([^<{]+)<\/h2>/g)].map((match) => match[1].trim());
    assert.ok(headings.length >= 4);
    for (const heading of headings) assert.ok(sectionKind(heading), `"${heading}" is not a standard section name`);
  });
}
