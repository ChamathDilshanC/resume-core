const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const templateDir = path.join(__dirname, "..", "..", "templates", "signal-ats");

test("Signal ATS template uses conventional sections and plain-text contact structure", () => {
  const html = fs.readFileSync(path.join(templateDir, "template.html"), "utf8");
  assert.match(html, /<h2>Technical Skills<\/h2>/);
  assert.match(html, /<h2>Work Experience<\/h2>/);
  assert.match(html, /<h2>Projects<\/h2>/);
  assert.match(html, /mailto:/);
  assert.match(html, /basics\.hideDeclaration/);
  assert.match(html, /basics\.targetCompany/);
  assert.doesNotMatch(html, /<table\b|position\s*:\s*absolute|<textarea\b/i);
});

test("Signal ATS CSS avoids flex, grid, tables, and text-box positioning", () => {
  const css = fs.readFileSync(path.join(templateDir, "styles.css"), "utf8");
  assert.doesNotMatch(css, /\b(grid-template|display\s*:\s*(grid|flex)|position\s*:\s*absolute)\b/i);
  assert.doesNotMatch(css, /(^|[,{]\s*)table\b/i);
});

test("Signal profile photo is contained at the top of the header", () => {
  const html = fs.readFileSync(path.join(templateDir, "template.html"), "utf8");
  const css = fs.readFileSync(path.join(templateDir, "styles.css"), "utf8");
  const header = html.slice(html.indexOf('<header class="header">'), html.indexOf("</header>"));
  assert.ok(header.indexOf('class="profile-photo"') < header.indexOf('class="header-main"'));
  assert.match(css, /\.header\s*\{[^}]*display:\s*flow-root;/s);
});

test("Signal contact details stay in two compact rows", () => {
  const html = fs.readFileSync(path.join(templateDir, "template.html"), "utf8");
  assert.match(html, /mailto:/);
  assert.match(html, /\|\s*<a href="tel:/);
  assert.match(html, /\|\s*<a href="/);
  const contactRows = html.match(/<p class="contact">[\s\S]*?<\/p>/g) || [];
  assert.equal(contactRows.length, 2);
  assert.doesNotMatch(contactRows[0], /<br\s*\/?\s*>/i);
  assert.doesNotMatch(contactRows[1], /<br\s*\/?\s*>/i);
  const projectSection = html.slice(html.indexOf('<h2>Projects</h2>'), html.indexOf("<h2>Education</h2>"));
  assert.doesNotMatch(projectSection, /<div class="entry-title">/);
});

test("PDF exporter defines a default compact project limit and searchable-text checks", () => {
  const generator = fs.readFileSync(path.join(templateDir, "..", "..", "generate-pdf.js"), "utf8");
  assert.match(generator, /projectLimit\s*[^;]*3|resumeFormat\.projectLimit/);
  assert.match(generator, /pdf-parse/);
  assert.match(generator, /no searchable text|searchable PDF text|text extraction/);
  assert.match(generator, /maximum is 2/);
});

test("Signal keeps every font at 10pt or larger, no letter-spacing, and text bullets", () => {
  const css = fs.readFileSync(path.join(templateDir, "styles.css"), "utf8");
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)pt/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length > 0);
  for (const size of sizes) assert.ok(size >= 10, `font-size ${size}pt is below 10pt`);
  assert.doesNotMatch(css, /letter-spacing/);
  assert.match(css, /\.highlights li::before\s*\{[^}]*content:\s*"\\2022"/);
});

test("Signal font sizes are whole CSS pixels and kerning is off, so Chrome writes whole words", () => {
  const css = fs.readFileSync(path.join(templateDir, "styles.css"), "utf8");
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)pt/g)].map((m) => Number(m[1]));
  for (const size of sizes) {
    const px = (size * 4) / 3;
    assert.ok(Math.abs(px - Math.round(px)) < 1e-9, `font-size ${size}pt is ${px.toFixed(2)}px; use a multiple of 0.75pt`);
  }
  assert.doesNotMatch(css, /font-size:\s*[\d.]+(px|em|rem)/, "keep sizes in pt so this test sees them");
  assert.match(css, /font-kerning:\s*none/);
});

test("Signal prints repository-slug project names as words", () => {
  const html = fs.readFileSync(path.join(templateDir, "template.html"), "utf8");
  assert.match(html, /<h3>\{\{projectTitle name\}\}<\/h3>/);
});
