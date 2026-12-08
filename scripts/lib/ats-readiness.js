// ATS readiness report: checks a generated resume PDF the way resume parsers
// and ATS checkers read it, and turns every lost point into a recommendation.
//
// Three different numbers can describe a resume, and the report never mixes them:
//   1. internalReadinessScore: DevResume's own heuristic, computed here from
//      the PDF and the saved resume data;
//   2. jobDescriptionMatch.score: how much of one job description's weighted
//      keywords the PDF prints (only when a job description is supplied);
//   3. externalScores: scores a person measured with an outside checker
//      (Jobscan, Resume Worded, Enhancv, ResumeGo, ...) and entered by hand.
// None of them is a guarantee of how an employer's applicant tracking system
// will rank the resume.

const pdfParse = require("pdf-parse");
const { extractTerms, hasTerm, impliedEvidence } = require("./ats-keywords");
const { projectText, relevance } = require("./ats-optimize");
const { atsText, projectTitle, stripProtocol } = require("./text-format");

const DISCLAIMER =
  "Internal readiness score computed by DevResume from the generated PDF and the saved resume data. " +
  "It is not an external ATS checker score: Jobscan, Resume Worded, Enhancv and employer systems use their own " +
  "criteria, and real applicant tracking systems usually rank against one job posting rather than give a universal score.";

const LIMITATIONS = [
  "The internal score is a heuristic. It cannot predict a particular checker's number or an employer's ranking.",
  "Keyword detection is vocabulary-based (scripts/lib/ats-keywords.js); terms outside the vocabulary are not measured.",
  "The measurable-result check recognises numbers with common units; a result phrased without a number is not counted.",
  "Text extraction is checked with pdf.js (pdf-parse). Other parsers may differ; scripts/verify-pdf-extraction.py compares PyMuPDF, pdfplumber, pypdf and pdftotext.",
  "The report recommends; it never edits resume.json. Numbers and claims must come from evidence the candidate can show.",
];

// Section names parsers recognise without guessing.
const STANDARD_SECTIONS = new Map([
  ["summary", ["summary", "professional summary", "career summary", "profile", "professional profile", "objective", "career objective"]],
  ["skills", ["skills", "technical skills", "core skills", "key skills", "skills and tools", "core competencies"]],
  ["experience", ["experience", "work experience", "professional experience", "employment history", "work history", "relevant experience"]],
  ["projects", ["projects", "personal projects", "key projects", "selected projects", "academic projects"]],
  ["education", ["education", "education and training", "academic background"]],
  ["certifications", ["certifications", "certificates", "licenses and certifications", "licenses & certifications", "courses"]],
  ["other", ["references", "awards", "achievements", "publications", "languages", "volunteer experience", "volunteering", "interests", "declaration"]],
]);
const REQUIRED_SECTIONS = ["summary", "skills", "experience", "education"];

// ATS-safe font families as they appear in PDF BaseFont names (subset prefix
// and style suffixes removed). Liberation Sans and Arimo are metric-compatible
// Arial substitutes; Carlito is the Calibri substitute.
const STANDARD_FONTS = /^(arial|arialmt|helvetica|calibri|carlito|liberationsans|arimo|cambria|caladea|georgia|garamond|timesnewroman|timesnewromanps|times|tinos|verdana|tahoma|trebuchet|segoeui|roboto|opensans|lato|sourcesanspro|dejavusans)$/i;

// A measurable result: a percentage, a "10+", money, a multiplier, or a number
// attached to a countable unit, optionally through up to two words ("341 pytest
// tests", "12 GitHub Actions workflows"). A number right after a technology
// name is a version, not a result (".NET 8 Web API", "Next.js 14", "Java 17
// services"), and "S3" or "EC2" never start a number, so neither counts.
const VERSION_GUARD = String.raw`(?<!(?:\S*[A-Za-z]\S*[.#+]\S*|\S*[.#+]\S*[A-Za-z]\S*|java|python|angular|vue|react|node|php|laravel|spring|boot|django|rails|ubuntu|debian|windows|macos|ios|android|oauth|http|tls|ssl|ipv|version|v|es|html|css|level|phase|sprint|step|stage|tier|layer|gen|generation)\s)`;
const METRIC_QUALIFIER = String.raw`(?:[A-Za-z][\w/-]*\s+){0,2}`;
const METRIC_PATTERN = new RegExp(
  [
    String.raw`\d+(?:\.\d+)?\s*%`,
    String.raw`\b\d[\d,]*\+`,
    String.raw`[$€£]\s?\d`,
    String.raw`\b\d+(?:\.\d+)?\s*x\b`,
    String.raw`${VERSION_GUARD}\b\d[\d,.]*\s*${METRIC_QUALIFIER}(?:k|m|ms|s|sec|secs|seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times|users?|clients?|customers?|projects?|bugs?|issues?|tickets?|defects?|tests?|test cases|endpoints?|apis?|services?|microservices|requests?|deployments?|releases?|pages?|screens?|records?|rows?|files?|documents?|teams?|members?|engineers?|developers?|students?|countries|languages|apps|applications?|features?|modules?|components?|repositories|repos?|pipelines?|workflows?|models?|pull requests|prs|commits?|downloads?|stars?|branches|sites?|stores?|integrations?|migrations?|jobs?|queries|tables?|reports?|checks?|environments?|regions?)\b`,
  ].join("|"),
  "i"
);

const WEAK_OPENERS = /^(worked on|responsible for|helped( with)?|assisted( with)?|involved in|participated in|tasked with|duties included|utili[sz]ed|handled|did|made)\b/i;
const VAGUE_WORDS = /\b(scalable|robust|seamless(ly)?|cutting[- ]edge|state[- ]of[- ]the[- ]art|world[- ]class|various|multiple|passionate|results[- ]driven|hard[- ]working|team player|synergy|best[- ]in[- ]class|enterprise[- ]grade|high[- ]performance|optimi[sz]ed)\b/i;
const FIRST_PERSON = /(^|[^A-Za-z/])(I|me|my|mine)(?![A-Za-z/])/;
const ODD_GLYPHS = /[✓✔★☆➤►▪■◆●○◦❖➢→-�]/u;
const LETTER_SPACED = /\b(?:[A-Z] ){3,}[A-Z]\b/;
const SOURCE_DATE = /^(\d{4}(-\d{1,2}(-\d{1,2})?)?|\d{4}\/\d{4}|present|current|now)$/i;
const MAX_BULLET_WORDS = 35;
const MAX_SENTENCE_WORDS = 40;
const MAX_TERM_REPEATS = 8;
const MAX_SKILLS_PER_CATEGORY = 15;

const CATEGORIES = ["PDF parsing", "Structure", "Contact", "Typography", "Content quality", "Keywords"];

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

// Letters and digits only: compares printed text with saved text regardless
// of where lines wrapped and which spaces or bullet characters a parser kept.
function squash(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9@.+#]/g, "");
}

function decodeEntities(value) {
  return String(value)
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&#x3D;/g, "=").replace(/&#x60;/g, "`")
    .replace(/&nbsp;/g, " ");
}

function words(value) {
  return clean(value).split(" ").filter(Boolean).length;
}

// ---------------------------------------------------------------- PDF facts

function fontFamily(baseFont) {
  return baseFont
    .replace(/^[A-Z]{6}\+/, "")
    .replace(/[-,](Bold|Italic|Oblique|BoldItalic|BoldOblique|Regular|Roman|Medium|Light|Semibold|SemiBold|Black|Heavy|Book)\w*$/i, "")
    .replace(/(MT|PS|PSMT)$/i, "")
    .replace(/[\s_-]/g, "");
}

function unescapePdfString(value) {
  return value.replace(/\\([()\\])/g, "$1");
}

// Reads what a parser gets from the PDF: text in pdf-parse's default line
// layout, page count, font sizes (weighted by visible characters), embedded
// font families, link targets, and how Chrome split the text into runs.
async function analyzePdf(buffer) {
  const sizeChars = new Map();
  let textRuns = 0;
  let splitWordJoins = 0;
  let unspacedJoins = 0;
  const splitSamples = [];
  const unspacedSamples = [];
  const parsed = await pdfParse(buffer, {
    pagerender: async (page) => {
      const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
      let lastY;
      let text = "";
      for (const item of content.items) {
        text += lastY === item.transform[5] || lastY === undefined ? item.str : `\n${item.str}`;
        lastY = item.transform[5];
        const visible = item.str.replace(/\s/g, "").length;
        if (!visible) continue;
        const size = Math.round(Math.hypot(item.transform[0], item.transform[1]) * 10) / 10;
        sizeChars.set(size, (sizeChars.get(size) || 0) + visible);
      }
      // The same page with pdf.js's run merging off: each item is one text
      // operation as the PDF wrote it. A letter on both sides of a boundary on
      // the same line is either a word split across operations (the runs
      // touch) or two words with no space character between them (a visible
      // gap). Parsers that join operations with spaces read the first as two
      // words; parsers that concatenate them read the second as one word.
      const runs = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: true });
      textRuns += runs.items.length;
      for (let index = 1; index < runs.items.length; index += 1) {
        const before = runs.items[index - 1];
        const after = runs.items[index];
        if (before.transform[5] !== after.transform[5] || !/[A-Za-z0-9]$/.test(before.str) || !/^[A-Za-z0-9]/.test(after.str)) continue;
        const size = Math.hypot(before.transform[0], before.transform[1]) || 10;
        const gap = after.transform[4] - (before.transform[4] + before.width);
        if (gap < size * 0.2) {
          splitWordJoins += 1;
          if (splitSamples.length < 5) splitSamples.push(`${before.str.slice(-12)}|${after.str.slice(0, 12)}`);
        } else {
          unspacedJoins += 1;
          if (unspacedSamples.length < 5) unspacedSamples.push(`${before.str.slice(-12)}|${after.str.slice(0, 12)}`);
        }
      }
      return text;
    },
  });
  const raw = buffer.toString("latin1");
  const baseFonts = [...new Set([...raw.matchAll(/\/BaseFont\s*\/([^\s/\]>]+)/g)].map((match) => match[1].replace(/^[A-Z]{6}\+/, "")))];
  const families = [...new Set(baseFonts.map(fontFamily))];
  const links = [...raw.matchAll(/\/URI\s*\(((?:\\.|[^\\)])*)\)/g)].map((match) => unescapePdfString(match[1]));
  const sizes = [...sizeChars.entries()].sort((a, b) => a[0] - b[0]);
  const bodyFontSize = sizes.length ? [...sizes].sort((a, b) => b[1] - a[1])[0][0] : null;
  return {
    text: parsed.text || "",
    pages: parsed.numpages,
    fontSizes: sizes.map(([size, characters]) => ({ size, characters })),
    minFontSize: sizes.length ? sizes[0][0] : null,
    bodyFontSize,
    baseFonts,
    fontFamilies: families,
    links,
    textRuns,
    splitWordJoins,
    splitSamples,
    unspacedJoins,
    unspacedSamples,
  };
}

// ------------------------------------------------------------ view helpers

function renderedHeadings(html) {
  return [...String(html || "").matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map((match) => clean(decodeEntities(match[1].replace(/<[^>]+>/g, ""))))
    .filter(Boolean);
}

function sectionKind(heading) {
  const name = clean(heading).toLowerCase();
  for (const [kind, names] of STANDARD_SECTIONS) {
    if (names.includes(name)) return kind;
  }
  return null;
}

function renderedBullets(view) {
  const bullets = [];
  for (const work of view.work || []) {
    for (const text of work.highlights || []) {
      if (clean(text)) bullets.push({ section: "Work Experience", entry: clean(work.position || work.name), text: clean(text) });
    }
  }
  for (const project of view.projects || []) {
    for (const text of project.highlights || []) {
      if (clean(text)) bullets.push({ section: "Projects", entry: clean(project.name), text: clean(text) });
    }
  }
  return bullets;
}

// Where in the SAVED resume a term appears, for terms the PDF does not print.
function savedLocations(sourceData, term) {
  const places = [];
  const add = (where, ...texts) => {
    const joined = texts.filter(Boolean).map((text) => (Array.isArray(text) ? text.join("\n") : String(text))).join("\n");
    if (!joined) return;
    if (hasTerm(term, joined)) {
      places.push(where);
      return;
    }
    const related = impliedEvidence(term, joined);
    if (related.length) places.push(`${where} (as ${related.join(", ")})`);
  };
  const basics = sourceData.basics || {};
  add("Professional Summary", basics.summary);
  for (const skill of sourceData.skills || []) add(`Skills: ${clean(skill.name) || "uncategorised"}`, skill.keywords);
  for (const work of sourceData.work || []) add(`Work: ${clean(work.position || work.name)}`, work.summary, work.highlights);
  for (const project of sourceData.projects || []) {
    const label = `Project: ${clean(project.name)}${project.includeInResume === false ? " (excluded from CV)" : ""}`;
    add(label, project.description, project.highlights, project.technologies,
      project.evidence?.problem, project.evidence?.contribution, project.evidence?.result);
  }
  for (const cert of sourceData.certificates || []) add("Certifications", cert.name);
  for (const edu of sourceData.education || []) add("Education", edu.area, edu.studyType, edu.courses, resultSubjects(edu));
  return places;
}

// Subject names from an education entry's graded results (e.g. GCE A/L).
function resultSubjects(edu) {
  return (edu.results || []).map((result) => result && result.subject).filter(Boolean);
}

// Text that shows a skill being used: roles, projects (saved, including their
// evidence notes) and qualifications. The summary and skills list are claims,
// not evidence, so they are left out.
function evidenceText(sourceData) {
  const parts = [];
  for (const work of sourceData.work || []) parts.push(work.position, work.summary, ...(work.highlights || []));
  for (const project of sourceData.projects || []) parts.push(projectText(project), project.description);
  for (const cert of sourceData.certificates || []) parts.push(cert.name, cert.issuer);
  for (const edu of sourceData.education || []) parts.push(edu.area, edu.studyType, ...(edu.courses || []), ...resultSubjects(edu));
  return parts.filter(Boolean).join("\n");
}

// "AWS (Lambda, ECS Fargate)" -> "AWS"; "JWT/OAuth" -> ["JWT/OAuth", "JWT", "OAuth"].
function skillBase(keyword) {
  return clean(String(keyword).replace(/\([^)]*\)/g, ""));
}

function skillVariants(keyword) {
  const base = skillBase(keyword);
  return [...new Set([base, ...base.split(/\s+and\s+|\/|,/).map(clean).filter(Boolean), ...extractTerms(base).map((entry) => entry.term)])];
}

function parseDate(value, { end = false } = {}) {
  const text = clean(value);
  if (!text) return null;
  if (/^(present|current|now)$/i.test(text)) return Infinity;
  const range = text.match(/^(\d{4})\/(\d{4})$/);
  if (range) return Number(range[2]) * 12 + (end ? 11 : 0);
  const match = text.match(/^(\d{4})(?:-(\d{1,2}))?/);
  if (!match) return null;
  return Number(match[1]) * 12 + (match[2] ? Number(match[2]) - 1 : end ? 11 : 0);
}

// ------------------------------------------------------------------ checks

function check(id, category, label, weight, ratio, details, recommendations = []) {
  const bounded = Math.max(0, Math.min(1, ratio));
  const status = bounded >= 0.999 ? "pass" : bounded >= 0.5 ? "warn" : "fail";
  return {
    id, category, label, weight,
    earned: Math.round(weight * bounded * 10) / 10,
    status,
    details,
    recommendations: status === "pass" ? [] : recommendations,
  };
}

function notApplicable(id, category, label, details) {
  return { id, category, label, weight: 0, earned: 0, status: "n/a", details, recommendations: [] };
}

function textLayerCheck(pdf, view) {
  const text = pdf.text;
  const name = clean(view.basics?.name);
  const email = clean(view.basics?.email);
  const problems = [];
  if (clean(text).length < 400) problems.push("the PDF has little or no extractable text");
  if (name && !text.toLowerCase().includes(name.toLowerCase())) problems.push("the candidate name is not in the text layer");
  if (email && !text.includes(email)) problems.push("the email address is not in the text layer");
  return check("text-layer", "PDF parsing", "Searchable text layer", 8, problems.length ? 0 : 1,
    problems.length ? problems.join("; ") : `${clean(text).length} characters extracted; name and email present`,
    ["Export text, not images: remove text drawn as graphics and check the PDF text can be selected."]);
}

function sectionCheck(pdf, headings) {
  const lines = new Set(pdf.text.split("\n").map((line) => clean(line).toLowerCase()));
  const kinds = headings.map(sectionKind);
  const nonStandard = headings.filter((_, index) => !kinds[index]);
  const missingRequired = REQUIRED_SECTIONS.filter((kind) => !kinds.includes(kind));
  const notOwnLine = headings.filter((heading) => !lines.has(heading.toLowerCase()));
  const parts = 3;
  const ratio = (parts - (nonStandard.length ? 1 : 0) - (missingRequired.length ? 1 : 0) - (notOwnLine.length ? 1 : 0)) / parts;
  const recommendations = [];
  if (nonStandard.length) recommendations.push(`Rename non-standard section headings (${nonStandard.join(", ")}) to names such as Professional Summary, Technical Skills, Work Experience, Projects, Education or Certifications.`);
  if (missingRequired.length) recommendations.push(`Add the missing core sections: ${missingRequired.join(", ")}.`);
  if (notOwnLine.length) recommendations.push(`Make each heading a line of its own in the text layer (${notOwnLine.join(", ")}).`);
  return check("section-names", "Structure", "Standard section names", 7, ratio,
    `Headings: ${headings.join(", ") || "none found"}`, recommendations);
}

function readingOrderCheck(pdf, headings) {
  const lower = pdf.text.toLowerCase();
  const positions = headings.map((heading) => {
    const match = new RegExp(`(^|\\n)${heading.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(\\n|$)`).exec(lower);
    return match ? match.index : -1;
  });
  const found = positions.filter((position) => position >= 0);
  const ordered = found.every((position, index) => index === 0 || position > found[index - 1]);
  return check("reading-order", "Structure", "Text order matches visual order", 4, ordered && found.length === headings.length ? 1 : 0,
    ordered ? "Section headings are extracted in the order they are printed" : "Section headings are extracted out of order",
    ["Keep a single-column layout: columns, tables, floats and text boxes make parsers read sections out of order."]);
}

function textRunCheck(pdf) {
  const count = words(pdf.text) || 1;
  const joins = pdf.splitWordJoins || 0;
  const unspaced = pdf.unspacedJoins || 0;
  const ratio = (joins + unspaced) / count;
  // 1% or less passes; 20% or more of words split scores nothing.
  const score = ratio <= 0.01 ? 1 : Math.max(0, 1 - (ratio - 0.01) / 0.19);
  const details = [];
  if (joins) details.push(`${joins} places where a word is split across PDF text runs (for example ${(pdf.splitSamples || []).map((sample) => `"${sample}"`).join(", ")})`);
  if (unspaced) details.push(`${unspaced} places where two words on one line have no space character between them (for example ${(pdf.unspacedSamples || []).map((sample) => `"${sample}"`).join(", ")})`);
  const recommendations = [];
  if (joins) recommendations.push("Use font sizes that are whole CSS pixels (pt x 4/3: 10.5pt, 11.25pt, 12pt, 13.5pt) and turn kerning off (font-kerning: none). Fractional sizes and kerning pairs make Chrome split words into separate PDF text runs, which some ATS parsers read as \"E D U C A T I O N\" and then miss the email address and section headings.");
  if (unspaced) recommendations.push("Put a real space (or a separator such as \"|\") between text that sits side by side, for example a right-aligned date after a company name; parsers that concatenate text runs otherwise read \"LtdJan 2026\".");
  return check("text-runs", "PDF parsing", "Words written as whole, separated text runs", 8, score,
    details.length ? `${details.join("; ")}; ${pdf.textRuns} runs for ${count} words` : `${pdf.textRuns} text runs; no word is split across runs or joined to its neighbour`,
    recommendations);
}

function bulletCheck(pdf, bullets) {
  const found = (pdf.text.match(/•/g) || []).length;
  if (!bullets.length) return notApplicable("bullets", "PDF parsing", "Bullet characters in the text layer", "No achievement bullets are rendered");
  return check("bullets", "PDF parsing", "Bullet characters in the text layer", 6, found >= bullets.length ? 1 : found / bullets.length,
    `${found} "•" characters extracted for ${bullets.length} rendered bullets`,
    ["Render bullets as a real \"•\" text character (not a drawn list marker or icon) so parsers can see where each bullet starts."]);
}

function glyphCheck(pdf) {
  const problems = [];
  if (LETTER_SPACED.test(pdf.text)) problems.push("letter-spaced words are extracted as separate letters");
  if (ODD_GLYPHS.test(pdf.text)) problems.push("icons, symbol bullets or unmapped glyphs are in the text layer");
  return check("glyphs", "PDF parsing", "Clean words and characters", 4, problems.length ? 0 : 1,
    problems.length ? problems.join("; ") : "No letter-spaced words, icon glyphs or unmapped characters",
    ["Remove letter-spacing from headings and replace icons or symbol bullets with plain text and the standard \"•\"."]);
}

function pageCheck(pdf, maxPages) {
  return check("pages", "PDF parsing", `At most ${maxPages} pages`, 6, pdf.pages <= maxPages ? 1 : 0,
    `${pdf.pages} page(s)`,
    [`Trim the resume to ${maxPages} pages: fewer projects (resumeFormat.projectLimit) or shorter bullets, or use the Signal (ATS) template, which prints the two strongest bullets per project.`]);
}

// Everything the template rendered must be in the extracted text: name,
// headings, roles, employers, project titles, summary and every bullet. A
// miss means text was clipped, hidden, drawn as an image or mangled.
function completenessCheck(pdf, view, headings) {
  const text = squash(pdf.text);
  const items = [];
  const add = (label, value) => { if (clean(value)) items.push({ label, value: clean(value) }); };
  add("name", view.basics?.name);
  add("summary", view.basics?.summary);
  for (const heading of headings) add("heading", heading);
  for (const work of view.work || []) {
    add("role", work.position);
    add("employer", work.name);
  }
  for (const project of view.projects || []) add("project title", projectTitle(project.name));
  for (const bullet of renderedBullets(view)) add("bullet", bullet.text);
  for (const edu of view.education || []) add("qualification", edu.institution);
  const missing = items.filter((item) => !text.includes(squash(item.value)) && !text.includes(squash(atsText(item.value))));
  return check("completeness", "PDF parsing", "Extracted text is complete", 6, items.length ? 1 - missing.length / items.length * 4 : 1,
    missing.length
      ? `${missing.length} of ${items.length} rendered items are not in the extracted text: ${missing.slice(0, 4).map((item) => `${item.label} "${item.value.slice(0, 40)}"`).join("; ")}`
      : `All ${items.length} rendered items (name, headings, roles, employers, project titles, summary, bullets, institutions) are in the extracted text`,
    ["Find out why rendered text is missing from the PDF text layer: clipped or hidden elements, text drawn as an image, or ligatures and symbols that do not map to Unicode."]);
}

function linkCheck(pdf, view) {
  if (!Array.isArray(pdf.links)) return notApplicable("links", "PDF parsing", "Working hyperlinks", "Link targets were not read from this PDF");
  const malformed = pdf.links.filter((link) => {
    if (/^mailto:/i.test(link)) return !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(link);
    if (/^tel:/i.test(link)) return decodeURIComponent(link).replace(/\D/g, "").length < 7;
    if (/^https?:\/\//i.test(link)) {
      try {
        const url = new URL(link);
        return !url.hostname.includes(".") || /\s|undefined|null/.test(link);
      } catch { return true; }
    }
    return true;
  });
  const text = squash(pdf.text);
  const profiles = [view.basics?.url, ...(view.basics?.profiles || []).map((profile) => profile.url)].filter(Boolean);
  const unprinted = profiles.filter((url) => !text.includes(squash(stripProtocol(url).replace(/^www\./i, ""))));
  const ratio = 1 - (malformed.length ? 0.5 : 0) - (unprinted.length ? 0.5 : 0);
  const details = [`${pdf.links.length} link(s)`];
  if (malformed.length) details.push(`malformed: ${malformed.slice(0, 3).join(", ")}`);
  if (unprinted.length) details.push(`profile URL shown only as link text: ${unprinted.join(", ")}`);
  if (!malformed.length && !unprinted.length) details.push("every link target is well formed and every profile URL is printed as text");
  const recommendations = [];
  if (malformed.length) recommendations.push(`Fix malformed link targets (${malformed.slice(0, 3).join(", ")}).`);
  if (unprinted.length) recommendations.push("Print profile URLs as visible text (for example linkedin.com/in/name): parsers read the text, not the link target.");
  return check("links", "PDF parsing", "Working hyperlinks", 3, ratio, details.join("; "), recommendations);
}

function layoutCheck(layout) {
  if (!layout) return notApplicable("layout", "PDF parsing", "No clipped, overflowing or hidden text", "Layout was not measured (the PDF was not rendered in this run)");
  const { overflowing = [], clipped = [], hidden = [] } = layout;
  const ratio = hidden.length ? 0 : 1 - (overflowing.length ? 0.5 : 0) - (clipped.length ? 0.5 : 0);
  const details = [];
  if (overflowing.length) details.push(`${overflowing.length} element(s) extend past the page margin (${overflowing.slice(0, 2).join("; ")})`);
  if (clipped.length) details.push(`${clipped.length} element(s) clip their text (${clipped.slice(0, 2).join("; ")})`);
  if (hidden.length) details.push(`${hidden.length} element(s) hold text a reader cannot see (${hidden.slice(0, 2).join("; ")})`);
  return check("layout", "PDF parsing", "No clipped, overflowing or hidden text", 3, ratio,
    details.length ? details.join("; ") : "Every text element fits the printable width and is visible",
    [
      ...(overflowing.length || clipped.length ? ["Let long text wrap (overflow-wrap: anywhere for URLs) instead of running past the margin or being clipped."] : []),
      ...(hidden.length ? ["Remove invisible text (white, transparent or tiny). Hidden keywords are treated as manipulation by recruiters and some ATS."] : []),
    ]);
}

function contactCheck(pdf, view, headings) {
  const firstHeading = headings[0] ? pdf.text.toLowerCase().indexOf(headings[0].toLowerCase()) : -1;
  const header = firstHeading > 0 ? pdf.text.slice(0, firstHeading) : pdf.text.slice(0, 600);
  const basics = view.basics || {};
  const digits = (value) => String(value || "").replace(/\D/g, "");
  const location = [clean(basics.location?.city), clean(basics.location?.region)].filter(Boolean);
  const items = [
    ["email", Boolean(basics.email) && header.includes(clean(basics.email))],
    ["phone", Boolean(digits(basics.phone)) && digits(header).includes(digits(basics.phone))],
    ["location", location.some((part) => header.includes(part))],
    ["LinkedIn URL", /linkedin\.com\/in\//i.test(header)],
  ];
  const missing = items.filter(([, ok]) => !ok).map(([name]) => name);
  return check("contact", "Contact", "Contact details at the top of the body", 10, (items.length - missing.length) / items.length,
    missing.length ? `Missing from the top of page 1: ${missing.join(", ")}` : "Email, phone, location and LinkedIn URL are in the body text above the first section",
    missing.map((name) => `Add your ${name} to the contact lines under your name (not in a page header or footer).`));
}

function fontSizeCheck(pdf) {
  return check("min-font", "Typography", "No text smaller than 10pt", 6, pdf.minFontSize >= 10 ? 1 : pdf.minFontSize >= 9 ? 0.5 : 0,
    `Smallest text ${pdf.minFontSize}pt; sizes used: ${pdf.fontSizes.map((entry) => `${entry.size}pt`).join(", ")}`,
    ["Raise every text size to at least 10pt; Jobscan recommends 10-12pt body text."]);
}

function bodySizeCheck(pdf) {
  const size = pdf.bodyFontSize;
  return check("body-font", "Typography", "Body text 10-12pt", 4, size >= 10 && size <= 12 ? 1 : 0,
    `Most text is ${size}pt`, ["Set the body text between 10pt and 12pt."]);
}

function fontFamilyCheck(pdf) {
  const families = pdf.fontFamilies;
  const nonStandard = families.filter((family) => !STANDARD_FONTS.test(family));
  const ratio = (families.length <= 1 ? 0.5 : 0) + (nonStandard.length ? 0 : 0.5);
  return check("font-family", "Typography", "One standard font family", 5, ratio,
    `Embedded fonts: ${pdf.baseFonts.join(", ") || "none"}`,
    [
      ...(families.length > 1 ? ["Use one font family for the whole resume."] : []),
      ...(nonStandard.length ? [`Replace non-standard fonts (${nonStandard.join(", ")}) with Arial, Calibri or another standard font.`] : []),
    ]);
}

function metricsCheck(bullets) {
  if (!bullets.length) return { result: notApplicable("metrics", "Content quality", "Measurable achievements", "No bullets rendered"), unquantified: [] };
  const unquantified = bullets.filter((bullet) => !METRIC_PATTERN.test(bullet.text));
  const quantified = bullets.length - unquantified.length;
  const target = 0.6;
  const result = check("metrics", "Content quality", "Measurable achievements", 15, quantified / bullets.length / target,
    `${quantified} of ${bullets.length} rendered bullets state a measurable result (target: at least ${Math.round(target * 100)}%)`,
    ["Add a verified number to more bullets: users, requests, tests, response time, error rate, deployments, time saved. Use only numbers you can show (repository, CI run, client message, analytics)."]);
  return { result, unquantified };
}

function keywordCheck(pdf, profile, sourceData, tailoring) {
  if (!profile.terms.length) {
    return {
      result: notApplicable("keywords", "Keywords", "Keyword coverage", "No job description or recognised target role to measure against"),
      keywords: { source: profile.source, matched: [], impliedPrinted: [], savedNotPrinted: [], missing: [] },
    };
  }
  const matched = [];
  const impliedPrinted = [];
  const savedNotPrinted = [];
  const missing = [];
  let matchedWeight = 0;
  let totalWeight = 0;
  for (const { term, weight } of profile.terms) {
    totalWeight += weight;
    if (hasTerm(term, pdf.text)) {
      matched.push(term);
      matchedWeight += weight;
      continue;
    }
    // Not counted as covered: an ATS keyword search is literal.
    const printedRelated = impliedEvidence(term, pdf.text);
    if (printedRelated.length) {
      impliedPrinted.push({ term, by: printedRelated });
      continue;
    }
    const places = savedLocations(sourceData, term);
    if (places.length) savedNotPrinted.push({ term, where: places });
    else missing.push(term);
  }
  const coverage = matchedWeight / totalWeight;
  const target = profile.source === "job-description" ? 0.8 : 0.7;
  const against = profile.source === "job-description" ? "the job description" : `the target role "${profile.role}"`;
  const recommendations = [];
  for (const item of impliedPrinted) {
    recommendations.push(`You already print ${item.by.join(", ")}: also use the literal term "${item.term}" (for example "${item.term} (${item.by[0]})") so a keyword search finds it.`);
  }
  if (savedNotPrinted.length) {
    recommendations.push(`Print terms you already have evidence for: ${savedNotPrinted.map((item) => `${item.term} (in ${item.where[0]})`).join("; ")}.`);
  }
  for (const hint of betterHiddenBullets(tailoring, profile)) {
    recommendations.push(`In ${hint.project}, a bullet that is not printed matches the target better (${hint.terms.join(", ")}) than a printed one: move it into the first two bullets.`);
  }
  if (missing.length) {
    recommendations.push(`Not found anywhere in your saved resume: ${missing.join(", ")}. Add one only where it is true, in a bullet that shows how you used it.`);
  }
  return {
    result: check("keywords", "Keywords", "Keyword coverage", 15, coverage / target,
      `${Math.round(coverage * 100)}% of weighted terms from ${against} are printed (target: ${Math.round(target * 100)}%)`,
      recommendations),
    keywords: { source: profile.source, coverage: Math.round(coverage * 1000) / 10, matched, impliedPrinted, savedNotPrinted, missing },
  };
}

// Bullets cut by the per-project limit that would score higher against the
// target than a bullet that is printed. Tailored runs already pick by
// relevance, so this only fires for the saved order.
function betterHiddenBullets(tailoring, profile) {
  if (!tailoring || tailoring.applied || !profile.terms.length) return [];
  const hints = [];
  for (const hidden of tailoring.hiddenBullets || []) {
    const printed = tailoring.printedBullets?.[hidden.project] || [];
    const hiddenScore = relevance(hidden.text, profile);
    const weakestPrinted = Math.min(...printed.map((text) => relevance(text, profile)));
    if (printed.length && hiddenScore > weakestPrinted) {
      hints.push({
        project: hidden.project,
        terms: profile.terms.map((item) => item.term).filter((term) => hasTerm(term, hidden.text)),
      });
    }
  }
  return hints;
}

// Terms printed so often they read as stuffing, and skill categories long
// enough to look like a keyword dump.
function stuffingCheck(pdf, sourceData) {
  // Count mentions in prose: URLs and email addresses are not keyword use, and
  // "GitHub Actions" is not another mention of "GitHub".
  const prose = pdf.text.replace(/\S+@\S+|(?:https?:\/\/)?(?:www\.)?[\w-]+(?:\.[\w-]+)+\/\S*|\b[\w-]+\.(?:com|io|app|dev|org|net|lk|ai)\b\S*/gi, " ");
  const counts = extractTerms(prose);
  const repeated = counts
    .map((entry) => ({
      ...entry,
      count: entry.count - counts
        .filter((other) => other.term !== entry.term && other.term.toLowerCase().includes(entry.term.toLowerCase()))
        .reduce((total, other) => total + other.count, 0),
    }))
    .filter((entry) => entry.count > MAX_TERM_REPEATS);
  const longCategories = (sourceData.skills || []).filter((skill) => (skill.keywords || []).length > MAX_SKILLS_PER_CATEGORY);
  const problems = [
    ...repeated.map((entry) => `"${entry.term}" printed ${entry.count} times`),
    ...longCategories.map((skill) => `skill category "${clean(skill.name)}" lists ${skill.keywords.length} items`),
  ];
  return check("keyword-stuffing", "Keywords", "Natural keyword use", 2, problems.length ? 0.5 : 1,
    problems.length ? problems.join("; ") : `No term printed more than ${MAX_TERM_REPEATS} times; no skill category over ${MAX_SKILLS_PER_CATEGORY} items`,
    ["Mention a skill where you used it rather than repeating it; keep each skill category to the tools you can discuss in an interview."]);
}

function datesCheck(sourceData) {
  const problems = [];
  for (const work of sourceData.work || []) {
    const label = clean(work.position || work.name);
    if (!clean(work.startDate)) problems.push(`${label}: no start date`);
    for (const value of [work.startDate, work.endDate]) {
      if (clean(value) && !SOURCE_DATE.test(clean(value))) problems.push(`${label}: "${clean(value)}" is not YYYY-MM`);
    }
  }
  for (const edu of sourceData.education || []) {
    const label = clean(edu.studyType || edu.area || edu.institution);
    if (!clean(edu.startDate) && !clean(edu.endDate)) problems.push(`${label}: no dates`);
  }
  const entries = (sourceData.work || []).length + (sourceData.education || []).length;
  return check("dates", "Structure", "Dates on every role and qualification", 4, entries ? 1 - problems.length / entries : 1,
    problems.length ? problems.join("; ") : "Every role and qualification has parseable dates",
    ["Give every work and education entry a start and end date as YYYY-MM (or an end year) so the parser can compute experience."]);
}

// Roles are listed newest first (current roles may lead), no role ends before
// it starts, and no role starts in the future.
function chronologyCheck(sourceData, now = new Date()) {
  const current = now.getFullYear() * 12 + now.getMonth();
  const entries = (sourceData.work || []).map((work) => ({
    label: clean(work.position || work.name),
    start: parseDate(work.startDate),
    end: parseDate(work.endDate, { end: true }),
  })).filter((entry) => entry.start !== null);
  const problems = [];
  for (const entry of entries) {
    if (entry.end !== null && entry.end !== Infinity && entry.end < entry.start) problems.push(`${entry.label}: ends before it starts`);
    if (entry.start > current + 1) problems.push(`${entry.label}: starts in the future`);
  }
  const descending = (key) => entries.every((entry, index) => index === 0 || (entries[index - 1][key] ?? -1) >= (entry[key] ?? -1));
  if (entries.length > 1 && !descending("start") && !descending("end")) {
    problems.push(`roles are not in reverse-chronological order (${entries.map((entry) => entry.label).join(", ")})`);
  }
  return check("chronology", "Structure", "Reverse-chronological, consistent dates", 2, problems.length ? 0.5 : 1,
    problems.length ? problems.join("; ") : "Roles are newest first and every date range is consistent",
    ["List roles newest first (by start date, or with current roles first) and check each end date is after its start date."]);
}

// Printed project titles read as names, and a project is written the same way
// in its title and its saved description ("MediQueue", not "Mediqueue"). Reads
// the saved projects: Signal clears descriptions from the rendered view.
function projectNameCheck(sourceData) {
  const problems = [];
  for (const project of (sourceData.projects || []).filter((item) => item.includeInResume !== false)) {
    const title = projectTitle(project.name);
    if (/[A-Za-z0-9][-_][A-Za-z0-9]/.test(title) && !/\s/.test(title)) problems.push(`"${title}" reads as a repository slug`);
    const description = String(project.description || "");
    const lower = description.toLowerCase().indexOf(title.toLowerCase());
    if (title && lower >= 0 && !description.includes(title)) {
      problems.push(`"${title}" is written "${description.slice(lower, lower + title.length)}" in its description`);
    }
  }
  return check("project-names", "Structure", "Consistent project names", 2, problems.length ? 0.5 : 1,
    problems.length ? problems.join("; ") : "Project titles are words and match how each project is written in its description",
    ["Write each project name the same way everywhere (title, description, bullets) and use the product name, not the repository slug."]);
}

function summaryCheck(view, profile) {
  const summary = clean(view.basics?.summary);
  const count = summary ? words(summary) : 0;
  const recommendations = [];
  let ratio = 1;
  if (!summary) {
    ratio = 0;
    recommendations.push("Add a 2-3 sentence Professional Summary.");
  } else {
    if (count > 90) { ratio -= 0.5; recommendations.push(`Shorten the summary to about 40-80 words (now ${count}).`); }
    const label = clean(view.basics?.label);
    const roleWords = label.toLowerCase().split(/[^a-z0-9#.+]+/).filter((word) => word.length > 3 && !/^(junior|senior|associate|engineer|developer|intern)$/.test(word));
    const top = profile.terms.slice(0, 8).map((item) => item.term);
    const mentioned = top.filter((term) => hasTerm(term, summary));
    if (roleWords.length && !roleWords.some((word) => summary.toLowerCase().includes(word))) {
      ratio -= 0.5;
      recommendations.push(`The headline targets "${label}" but the summary never says ${roleWords.map((word) => `"${word}"`).join(" or ")}: open the summary with the target field and your matching evidence.`);
    } else if (top.length && mentioned.length < 2) {
      ratio -= 0.25;
      recommendations.push(`Mention two or three of your strongest matching terms in the summary (${top.slice(0, 4).join(", ")}) where your work supports them.`);
    }
  }
  return check("summary", "Content quality", "Summary aligned with the target role", 3, ratio,
    summary ? `${count} words` : "No summary", recommendations);
}

function phrasingCheck(bullets, view) {
  const flagged = bullets.filter((bullet) => WEAK_OPENERS.test(bullet.text) || FIRST_PERSON.test(bullet.text) ||
    (VAGUE_WORDS.test(bullet.text) && !METRIC_PATTERN.test(bullet.text)));
  const summaryFirstPerson = FIRST_PERSON.test(clean(view.basics?.summary));
  const penalty = (bullets.length ? flagged.length / bullets.length * 2 : 0) + (summaryFirstPerson ? 0.25 : 0);
  const quote = (bullet) => (bullet.text.match(WEAK_OPENERS) || bullet.text.match(FIRST_PERSON) || bullet.text.match(VAGUE_WORDS) || [""])[0].trim();
  return {
    result: check("phrasing", "Content quality", "Specific, verifiable wording", 3, 1 - penalty,
      flagged.length || summaryFirstPerson
        ? [flagged.length ? `${flagged.length} bullet(s) use weak, first-person or unverifiable wording` : "", summaryFirstPerson ? "the summary uses first-person pronouns" : ""].filter(Boolean).join("; ")
        : "No weak openers, first-person pronouns or unsupported adjectives",
      [
        ...flagged.map((bullet) => `${bullet.entry}: replace vague wording ("${quote(bullet)}") with what you built and a verified result.`),
        ...(summaryFirstPerson ? ["Write the summary without \"I\", \"me\" or \"my\" (\"Builds ...\", not \"I build ...\")."] : []),
      ]),
    flagged,
  };
}

// Skills listed twice, bullets repeated, and the same opening verb on many bullets.
function repetitionCheck(sourceData, bullets) {
  const seen = new Map();
  for (const skill of sourceData.skills || []) {
    for (const keyword of skill.keywords || []) {
      const key = skillBase(keyword).toLowerCase();
      if (!key) continue;
      seen.set(key, [...(seen.get(key) || []), clean(skill.name)]);
    }
  }
  const duplicateSkills = [...seen.entries()].filter(([, places]) => places.length > 1).map(([key]) => key);
  const duplicateBullets = bullets.filter((bullet, index) => bullets.findIndex((other) => other.text.toLowerCase() === bullet.text.toLowerCase()) !== index);
  const openers = new Map();
  for (const bullet of bullets) {
    const verb = bullet.text.split(" ")[0].toLowerCase();
    openers.set(verb, (openers.get(verb) || 0) + 1);
  }
  const overused = [...openers.entries()].filter(([, count]) => count > 3 && count / bullets.length > 0.3).map(([verb, count]) => `"${verb}" opens ${count} bullets`);
  const problems = [
    ...(duplicateSkills.length ? [`skills listed more than once: ${duplicateSkills.join(", ")}`] : []),
    ...(duplicateBullets.length ? [`${duplicateBullets.length} bullet(s) repeated word for word`] : []),
    ...overused,
  ];
  return check("repetition", "Content quality", "No duplicate skills or repetitive bullets", 3, 1 - problems.length * 0.4,
    problems.length ? problems.join("; ") : "No duplicate skills, repeated bullets or overused opening verbs",
    [
      ...(duplicateSkills.length ? [`List each skill once (${duplicateSkills.join(", ")}).`] : []),
      ...(duplicateBullets.length ? ["Remove repeated bullets."] : []),
      ...(overused.length ? ["Vary the opening verbs (built, automated, provisioned, tested, delivered) so each bullet reads as a distinct result."] : []),
    ]);
}

function concisenessCheck(view, bullets) {
  const longBullets = bullets.filter((bullet) => words(bullet.text) > MAX_BULLET_WORDS);
  const sentences = clean(view.basics?.summary).split(/(?<=[.!?])\s+/).filter(Boolean);
  const longSentences = sentences.filter((sentence) => words(sentence) > MAX_SENTENCE_WORDS);
  const flagged = longBullets.length + longSentences.length;
  const total = bullets.length + sentences.length || 1;
  return check("conciseness", "Content quality", "Concise bullets and sentences", 2, 1 - flagged / total * 3,
    flagged
      ? [longBullets.length ? `${longBullets.length} bullet(s) over ${MAX_BULLET_WORDS} words` : "", longSentences.length ? `${longSentences.length} summary sentence(s) over ${MAX_SENTENCE_WORDS} words` : ""].filter(Boolean).join("; ")
      : `Every bullet is at most ${MAX_BULLET_WORDS} words and every summary sentence at most ${MAX_SENTENCE_WORDS}`,
    longBullets.map((bullet) => `${bullet.entry}: split or shorten "${bullet.text.slice(0, 60)}..." (${words(bullet.text)} words).`)
      .concat(longSentences.length ? ["Split long summary sentences."] : []));
}

// Listed skills that no role, project or qualification shows being used.
// A skill without evidence is not necessarily untrue, but it is the first
// thing an interviewer probes.
function skillEvidenceCheck(sourceData) {
  const evidence = evidenceText(sourceData);
  const keywords = (sourceData.skills || []).flatMap((skill) => skill.keywords || []).map(clean).filter(Boolean);
  if (!keywords.length) return { result: notApplicable("skills-evidence", "Content quality", "Listed skills shown in work", "No skills listed"), unsupported: [] };
  const unsupported = keywords.filter((keyword) => !skillVariants(keyword).some((variant) => hasTerm(variant, evidence)));
  const evidenced = keywords.length - unsupported.length;
  const target = 0.6;
  return {
    result: check("skills-evidence", "Content quality", "Listed skills shown in work", 3, evidenced / keywords.length / target,
      `${evidenced} of ${keywords.length} listed skills appear in a role, project or qualification (target: at least ${Math.round(target * 100)}%)` +
        (unsupported.length ? `; not shown anywhere: ${unsupported.slice(0, 12).join(", ")}${unsupported.length > 12 ? ", ..." : ""}` : ""),
      ["Show listed skills in a bullet or project where you used them, or keep only skills you can discuss with an example."]),
    unsupported,
  };
}

// Information a reader or parser would look for and the saved resume lacks.
function missingInformation(sourceData, view) {
  const missing = [];
  const basics = sourceData.basics || {};
  if (!clean(basics.email)) missing.push("Email address");
  if (!clean(basics.phone)) missing.push("Phone number");
  if (!clean(basics.location?.city) && !clean(basics.location?.countryCode)) missing.push("Location (city, country)");
  const networks = (basics.profiles || []).map((profile) => clean(profile.network).toLowerCase());
  if (!networks.includes("linkedin")) missing.push("LinkedIn profile URL");
  if (!networks.includes("github")) missing.push("GitHub profile URL (useful for engineering roles)");
  for (const work of sourceData.work || []) {
    if (!(work.highlights || []).some(clean)) missing.push(`Achievements for ${clean(work.position || work.name)}`);
  }
  for (const edu of sourceData.education || []) {
    if (!clean(edu.startDate) && !clean(edu.endDate)) missing.push(`Dates for ${clean(edu.studyType || edu.area)} (${clean(edu.institution)})`);
  }
  const undatedCerts = (sourceData.certificates || []).filter((cert) => !clean(cert.date));
  if (undatedCerts.length) missing.push(`Dates for ${undatedCerts.length} certification(s): ${undatedCerts.map((cert) => clean(cert.name)).join(", ")}`);
  for (const project of view.projects || []) {
    if (!(project.links || []).some((link) => clean(link.url))) missing.push(`A link (live site or repository) for ${projectTitle(project.name)}`);
  }
  return missing;
}

// How much of one job description the PDF prints, kept apart from the
// internal readiness score. Required terms are weighted more than nice-to-haves.
function jobDescriptionMatch(pdf, profile, sourceData) {
  if (profile.source !== "job-description") return null;
  const groups = { required: [], preferred: [], mentioned: [] };
  let matchedWeight = 0;
  let totalWeight = 0;
  for (const { term, weight, importance = "mentioned" } of profile.terms) {
    const printed = hasTerm(term, pdf.text);
    groups[importance].push({ term, printed });
    totalWeight += weight;
    if (printed) matchedWeight += weight;
  }
  const coverage = (list) => (list.length ? Math.round((list.filter((item) => item.printed).length / list.length) * 1000) / 10 : null);
  const statedYears = (clean(sourceData.basics?.summary).match(/(\d{1,2})\s*\+?\s*years?/i) || [])[1];
  const projects = (sourceData.projects || [])
    .filter((project) => project.includeInResume !== false)
    .map((project) => ({
      name: projectTitle(project.name),
      relevance: relevance(projectText(project), profile),
      terms: profile.terms.map((item) => item.term).filter((term) => hasTerm(term, projectText(project))),
    }))
    .sort((a, b) => b.relevance - a.relevance);
  return {
    kind: "job-description-keyword-match",
    note: "Share of the job description's weighted keywords printed in the PDF. Separate from the internal readiness score and from any external checker.",
    score: totalWeight ? Math.round((matchedWeight / totalWeight) * 100) : 0,
    requiredCoverage: coverage(groups.required),
    preferredCoverage: coverage(groups.preferred),
    otherCoverage: coverage(groups.mentioned),
    required: groups.required,
    preferred: groups.preferred,
    mentioned: groups.mentioned,
    missingRequired: groups.required.filter((item) => !item.printed).map((item) => item.term),
    experience: { requestedYears: profile.experienceYears ?? null, statedYears: statedYears ? Number(statedYears) : null },
    projects,
  };
}

// ------------------------------------------------------------------ report

// input: { sourceData, view, html, pdf (from analyzePdf), layout (from
//          renderPdf, optional), profile, tailoring, templateName, maxPages,
//          externalScores, now }
function buildReadinessReport(input) {
  const { sourceData, view, html, pdf, layout = null, profile, tailoring = null, templateName, maxPages = 2, externalScores = [], now = new Date() } = input;
  const headings = renderedHeadings(html);
  const bullets = renderedBullets(view);
  const metrics = metricsCheck(bullets);
  const keywords = keywordCheck(pdf, profile, sourceData, tailoring);
  const phrasing = phrasingCheck(bullets, view);
  const skillEvidence = skillEvidenceCheck(sourceData);
  const jdMatch = jobDescriptionMatch(pdf, profile, sourceData);

  const checks = [
    textLayerCheck(pdf, view),
    textRunCheck(pdf),
    sectionCheck(pdf, headings),
    readingOrderCheck(pdf, headings),
    bulletCheck(pdf, bullets),
    glyphCheck(pdf),
    pageCheck(pdf, maxPages),
    completenessCheck(pdf, view, headings),
    linkCheck(pdf, view),
    layoutCheck(layout),
    contactCheck(pdf, view, headings),
    fontSizeCheck(pdf),
    bodySizeCheck(pdf),
    fontFamilyCheck(pdf),
    metrics.result,
    keywords.result,
    stuffingCheck(pdf, sourceData),
    datesCheck(sourceData),
    chronologyCheck(sourceData, now),
    projectNameCheck(sourceData),
    summaryCheck(view, profile),
    phrasing.result,
    repetitionCheck(sourceData, bullets),
    concisenessCheck(view, bullets),
    skillEvidence.result,
  ];

  const scored = checks.filter((item) => item.status !== "n/a");
  const possible = scored.reduce((total, item) => total + item.weight, 0);
  const earned = scored.reduce((total, item) => total + item.earned, 0);
  const score = possible ? Math.round((earned / possible) * 100) : 0;

  const categories = CATEGORIES.map((category) => {
    const inCategory = scored.filter((item) => item.category === category);
    const categoryPossible = inCategory.reduce((total, item) => total + item.weight, 0);
    const categoryEarned = Math.round(inCategory.reduce((total, item) => total + item.earned, 0) * 10) / 10;
    return { category, earned: categoryEarned, possible: categoryPossible, score: categoryPossible ? Math.round((categoryEarned / categoryPossible) * 100) : null };
  }).filter((entry) => entry.possible);

  const recommendations = scored
    .filter((item) => item.recommendations.length)
    .sort((a, b) => (b.weight - b.earned) - (a.weight - a.earned))
    .flatMap((item) => item.recommendations.map((text) => ({ check: item.id, pointsAvailable: Math.round((item.weight - item.earned) * 10) / 10, text })));

  const idsWith = (status) => checks.filter((item) => item.status === status).map((item) => item.id);

  return {
    kind: "internal-ats-readiness",
    disclaimer: DISCLAIMER,
    generatedAt: now.toISOString(),
    templateName,
    internalReadinessScore: score,
    scores: {
      internalReadiness: { score, note: "DevResume heuristic; not an external ATS checker score." },
      jobDescriptionMatch: jdMatch ? { score: jdMatch.score, note: jdMatch.note } : null,
      external: "see externalScores (entered manually; never part of the internal score)",
    },
    categories,
    summary: { passed: idsWith("pass"), warnings: idsWith("warn"), failed: idsWith("fail"), notApplicable: idsWith("n/a") },
    target: { source: profile.source, role: profile.role, roleProfile: profile.roleProfile || null, terms: profile.terms.length },
    checks,
    recommendations,
    missingInformation: missingInformation(sourceData, view),
    keywords: keywords.keywords,
    jobDescriptionMatch: jdMatch,
    bullets: {
      rendered: bullets.length,
      quantified: bullets.length - metrics.unquantified.length,
      unquantified: metrics.unquantified,
      vague: phrasing.flagged,
    },
    skills: { unsupported: skillEvidence.unsupported },
    tailoring,
    pdf: {
      pages: pdf.pages,
      characters: clean(pdf.text).length,
      words: words(pdf.text),
      minFontSize: pdf.minFontSize,
      bodyFontSize: pdf.bodyFontSize,
      fontSizes: pdf.fontSizes,
      fonts: pdf.baseFonts,
      fontFamilies: pdf.fontFamilies,
      textRuns: pdf.textRuns,
      splitWordJoins: pdf.splitWordJoins,
      unspacedJoins: pdf.unspacedJoins || 0,
      links: Array.isArray(pdf.links) ? pdf.links.length : null,
      headings,
    },
    layout,
    externalScores: externalScores.map(({ checker, score: value, date }) => ({ checker, score: value, date: date || null })),
    limitations: LIMITATIONS,
  };
}

const STATUS_LABEL = { pass: "PASS", warn: "WARN", fail: "FAIL", "n/a": "N/A" };
const escapeCell = (value) => String(value).replace(/\|/g, "\\|");

function formatReportMarkdown(report) {
  const lines = [];
  lines.push("# ATS readiness report", "");
  lines.push(`Template: \`${report.templateName}\` · generated ${report.generatedAt}`, "");
  lines.push("## Scores (three different numbers, never combined)", "");
  lines.push(`1. **Internal readiness score: ${report.internalReadinessScore}/100.** ${report.disclaimer}`);
  lines.push(report.jobDescriptionMatch
    ? `2. **Job-description keyword match: ${report.jobDescriptionMatch.score}/100.** ${report.jobDescriptionMatch.note}`
    : "2. Job-description keyword match: no job description supplied.");
  if (report.externalScores.length) {
    lines.push("3. External ATS checker scores (entered manually, measured outside DevResume):");
    for (const entry of report.externalScores) lines.push(`   - ${entry.checker}: ${entry.score}${entry.date ? ` (${entry.date})` : ""}`);
  } else {
    lines.push("3. External ATS checker score: not measured. Run the PDF through a checker and record it with `--external \"Checker=score\"`.");
  }
  lines.push("");
  const target = report.target.source === "job-description"
    ? `the supplied job description (${report.target.terms} terms)`
    : report.target.source === "target-role"
      ? `the target role "${report.target.role}" (${report.target.roleProfile} profile, ${report.target.terms} terms)`
      : "no target (keyword coverage not measured)";
  lines.push(`Keywords measured against ${target}.`, "");

  lines.push("## Score by category", "", "| Category | Points | Score |", "| --- | ---: | ---: |");
  for (const entry of report.categories) lines.push(`| ${entry.category} | ${entry.earned}/${entry.possible} | ${entry.score} |`);
  lines.push("");
  lines.push(`Passed: ${report.summary.passed.length} · Warnings: ${report.summary.warnings.join(", ") || "none"} · Failed: ${report.summary.failed.join(", ") || "none"}${report.summary.notApplicable.length ? ` · Not measured: ${report.summary.notApplicable.join(", ")}` : ""}`, "");

  lines.push("## Checks", "", "| Status | Category | Check | Points | Details |", "| --- | --- | --- | ---: | --- |");
  for (const item of report.checks) {
    const points = item.status === "n/a" ? "-" : `${item.earned}/${item.weight}`;
    lines.push(`| ${STATUS_LABEL[item.status]} | ${item.category} | ${item.label} | ${points} | ${escapeCell(item.details)} |`);
  }
  lines.push("");

  if (report.recommendations.length) {
    lines.push("## Recommendations (most points first)", "");
    for (const item of report.recommendations) lines.push(`- **${item.check}** (+${item.pointsAvailable} pts available): ${item.text}`);
    lines.push("");
  }

  if (report.missingInformation.length) {
    lines.push("## Missing information", "", "Add these only where you have the real value:", "");
    for (const item of report.missingInformation) lines.push(`- ${item}`);
    lines.push("");
  }

  if (report.keywords.source !== "none" && (report.keywords.matched.length || report.keywords.missing.length || report.keywords.savedNotPrinted.length)) {
    lines.push("## Keywords", "");
    lines.push(`- Coverage: ${report.keywords.coverage}% of weighted terms printed`);
    lines.push(`- Printed (${report.keywords.matched.length}): ${report.keywords.matched.join(", ") || "none"}`);
    lines.push(`- Implied by a printed term but not written out (${report.keywords.impliedPrinted.length}): ${report.keywords.impliedPrinted.map((item) => `${item.term} [via ${item.by.join(", ")}]`).join(", ") || "none"}`);
    lines.push(`- In your saved resume but not printed (${report.keywords.savedNotPrinted.length}): ${report.keywords.savedNotPrinted.map((item) => `${item.term} [${item.where.join("; ")}]`).join(", ") || "none"}`);
    lines.push(`- Not found anywhere (${report.keywords.missing.length}): ${report.keywords.missing.join(", ") || "none"}. Add only what is true.`);
    lines.push("");
  }

  const match = report.jobDescriptionMatch;
  if (match) {
    const pct = (value) => (value === null ? "n/a" : `${value}%`);
    const list = (items) => items.map((item) => `${item.term}${item.printed ? "" : " (missing)"}`).join(", ") || "none";
    lines.push("## Job-description match", "");
    lines.push(`- Required skills printed: ${pct(match.requiredCoverage)} — ${list(match.required)}`);
    lines.push(`- Preferred skills printed: ${pct(match.preferredCoverage)} — ${list(match.preferred)}`);
    lines.push(`- Other skills mentioned: ${pct(match.otherCoverage)} — ${list(match.mentioned)}`);
    if (match.experience.requestedYears !== null) {
      lines.push(`- Experience: the posting asks for ${match.experience.requestedYears}+ years; the summary states ${match.experience.statedYears ?? "no number of"} years.`);
    }
    lines.push(`- Project relevance: ${match.projects.map((project) => `${project.name} (${project.relevance}${project.terms.length ? `: ${project.terms.join(", ")}` : ""})`).join("; ") || "no projects"}`);
    lines.push("");
  }

  if (report.bullets.unquantified.length) {
    lines.push("## Bullets without a measurable result", "");
    for (const bullet of report.bullets.unquantified) lines.push(`- ${bullet.section} / ${bullet.entry}: ${bullet.text}`);
    lines.push("");
  }

  if (report.tailoring) {
    lines.push("## Tailoring", "");
    lines.push(report.tailoring.applied
      ? "Job-description tailoring applied: projects, project bullets and Tech lines were chosen and ordered by relevance from saved content only."
      : "No job description supplied: projects and bullets are printed in your saved order.");
    lines.push(`- Projects printed: ${report.tailoring.projectOrder.join(", ") || "none"}`);
    if (report.tailoring.pageFit?.removedSteps) {
      const fit = report.tailoring.pageFit;
      lines.push(`- Page fit: ${fit.removedSteps} lower-priority project bullet(s) or project(s) left out to keep the resume within ${fit.maxPages} pages (${fit.fits ? "fits" : "still over the limit"}). Work experience, skills, education and the summary are never shortened.`);
    }
    if (report.tailoring.projectsOmitted.length) lines.push(`- Projects not printed (limit): ${report.tailoring.projectsOmitted.join(", ")}`);
    for (const hidden of report.tailoring.hiddenBullets) lines.push(`- Bullet not printed (limit) in ${hidden.project}: ${hidden.text}`);
    lines.push("");
  }

  lines.push("## PDF parsing", "");
  lines.push(`- Pages: ${report.pdf.pages}; words: ${report.pdf.words}; characters: ${report.pdf.characters}`);
  lines.push(`- Section headings in reading order: ${report.pdf.headings.join(", ") || "none"}`);
  lines.push(`- Text runs: ${report.pdf.textRuns}; words split across runs: ${report.pdf.splitWordJoins}; words joined without a space: ${report.pdf.unspacedJoins}`);
  lines.push(`- Font sizes: ${report.pdf.fontSizes.map((entry) => `${entry.size}pt`).join(", ")} (body ${report.pdf.bodyFontSize}pt, smallest ${report.pdf.minFontSize}pt)`);
  lines.push(`- Fonts: ${report.pdf.fonts.join(", ")} (families: ${report.pdf.fontFamilies.join(", ")})`);
  lines.push(`- Hyperlinks: ${report.pdf.links ?? "not read"}`);
  lines.push(`- Layout: ${report.layout ? `${report.layout.overflowing.length} overflowing, ${report.layout.clipped.length} clipped, ${report.layout.hidden.length} hidden element(s)` : "not measured"}`);
  lines.push("");

  lines.push("## Limitations", "");
  for (const item of report.limitations) lines.push(`- ${item}`);
  lines.push("");
  return lines.join("\n");
}

// One line per check with no resume content, safe for public CI logs.
function formatReportSummary(report) {
  const statuses = report.checks.map((item) => `${item.id}=${STATUS_LABEL[item.status]}`).join(" ");
  const match = report.jobDescriptionMatch ? ` | job-description match ${report.jobDescriptionMatch.score}/100` : "";
  return `ATS readiness (internal, not an external ATS score): ${report.internalReadinessScore}/100${match} | ${statuses}`;
}

module.exports = {
  CATEGORIES,
  DISCLAIMER,
  METRIC_PATTERN,
  analyzePdf,
  buildReadinessReport,
  fontFamily,
  formatReportMarkdown,
  formatReportSummary,
  jobDescriptionMatch,
  renderedHeadings,
  sectionKind,
};
