// Text formatting shared by the Handlebars helpers in generate-pdf.js and the
// ATS readiness checks, so the report compares the PDF with exactly what the
// templates print.

// Project names often come straight from a GitHub repository slug
// ("AutoML-Lab-Automated-Model-Training-Pipeline", "Main-DocMind-AI"). ATS
// keyword matching and recruiters both read words, so print the slug as words
// and drop a leading or trailing "Main" repository marker. Names that are not
// slugs ("MediQueue", "Next.js Portfolio") are returned unchanged.
function projectTitle(value) {
  const raw = String(value || "").trim();
  if (!/^[\w.]+([-_][\w.]+)+$/.test(raw)) return raw;
  const words = raw.split(/[-_]+/).filter(Boolean);
  while (words.length > 1 && /^main$/i.test(words[0])) words.shift();
  while (words.length > 1 && /^main$/i.test(words[words.length - 1])) words.pop();
  return words.join(" ");
}

// Common misspellings fixed only in the rendered text of templates that use
// the atsText helper; resume.json is never modified.
const ATS_TEXT_CORRECTIONS = {
  Teraform: "Terraform",
  Superbase: "Supabase",
  projekts: "projects",
};

function atsText(value) {
  let text = String(value || "");
  for (const [incorrect, corrected] of Object.entries(ATS_TEXT_CORRECTIONS)) {
    text = text.replace(new RegExp(String.raw`\b${incorrect}\b`, "gi"), corrected);
  }
  return text;
}

// "https://www.linkedin.com/in/someone/" -> "www.linkedin.com/in/someone"
function stripProtocol(url) {
  return String(url || "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

module.exports = { atsText, projectTitle, stripProtocol };
