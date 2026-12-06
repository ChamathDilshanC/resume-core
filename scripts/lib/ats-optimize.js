// Job-description-aware tailoring for the rendered resume view.
//
// Tailoring only SELECTS and REORDERS content the candidate already saved:
// which projects are printed, which of a project's saved bullets fill the
// bullet limit, and which technologies come first on its Tech line. It never
// writes, rewrites or adds a word, so a tailored resume can claim nothing the
// saved resume does not.

const { extractTerms, hasTerm, roleProfileFor } = require("./ats-keywords");

// Job-description sections and phrases that mark a skill as required or as a
// nice-to-have. A line inherits the importance of the section it is in; an
// inline phrase ("... is a plus", "must have ...") overrides the section.
const PREFERRED_SECTION = /^(?:nice[\s-]to[\s-]haves?|preferred(?: qualifications| skills| experience)?|bonus(?: points| skills)?|desirable(?: skills)?|good to have|pluses|additional (?:skills|qualifications)|it would be great if)\b/i;
const REQUIRED_SECTION = /^(?:requirements?|required(?: qualifications| skills| experience)?|must[\s-]haves?|minimum qualifications|basic qualifications|qualifications|what you(?:'|’)?ll (?:need|bring)|what we(?:'|’)?re looking for|you (?:have|bring|should have)|who you are|skills(?: and experience)?|technical skills|key skills|about you|experience)\b/i;
const NEUTRAL_SECTION = /^(?:about (?:us|the (?:role|team|company))|responsibilities|what you(?:'|’)?ll do|the role|role overview|benefits|perks|what we offer|why join|our stack|tech stack|how to apply)\b/i;
const PREFERRED_INLINE = /\b(?:nice[\s-]to[\s-]have|preferred|is a plus|are a plus|a plus|bonus|desirable|good to have|advantageous|ideally|familiarity with|exposure to)\b/i;
const REQUIRED_INLINE = /\b(?:required|must have|must-have|mandatory|essential|strong (?:experience|knowledge|understanding)|proficien(?:t|cy) (?:in|with)|solid (?:experience|knowledge|understanding)|hands-on experience)\b/i;

function headingText(line) {
  // A list item ("- Must have Docker") is content, never a heading.
  if (/^[-*•·]\s/.test(line)) return "";
  const text = line.replace(/^#+\s*/, "").replace(/^\*\*|\*\*$/g, "").replace(/[:\s]+$/, "").trim();
  // A heading is a short line: a title, not a sentence.
  return text && text.split(/\s+/).length <= 6 && !/[.!?]$/.test(text) ? text : "";
}

// Reads a job description line by line and returns, for every vocabulary term
// it mentions: { term, category, count, importance: "required" | "preferred"
// | "mentioned" }, plus the years of experience it asks for (or null).
function parseJobDescription(jobDescription) {
  const byTerm = new Map();
  let section = "mentioned";
  for (const rawLine of String(jobDescription || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = headingText(line);
    if (heading && PREFERRED_SECTION.test(heading)) { section = "preferred"; continue; }
    if (heading && REQUIRED_SECTION.test(heading)) { section = "required"; continue; }
    if (heading && NEUTRAL_SECTION.test(heading)) { section = "mentioned"; continue; }
    const importance = PREFERRED_INLINE.test(line) ? "preferred" : REQUIRED_INLINE.test(line) ? "required" : section;
    for (const { term, category, count } of extractTerms(line)) {
      const entry = byTerm.get(term) || { term, category, count: 0, mentions: new Set() };
      entry.count += count;
      entry.mentions.add(importance);
      byTerm.set(term, entry);
    }
  }
  const terms = [...byTerm.values()].map(({ term, category, count, mentions }) => ({
    term,
    category,
    count,
    // Required anywhere wins; "preferred" only when that is the sole context.
    importance: mentions.has("required") ? "required" : mentions.has("mentioned") ? "mentioned" : "preferred",
  }));
  const years = [...String(jobDescription || "").matchAll(/(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?(?:years?|yrs?)\b/gi)]
    .map((match) => Number(match[1]))
    .filter((value) => value > 0 && value < 30);
  return { terms, experienceYears: years.length ? Math.min(...years) : null };
}

// Weight of a job-description term: required terms count most, nice-to-haves
// least; repetition in the posting adds up to 3.
function termWeight({ importance, count }) {
  if (importance === "preferred") return 1;
  return Math.min(count, 3) + (importance === "required" ? 2 : 0);
}

// The target terms a resume is measured against.
// source: "job-description" (terms found in the posting, weighted by whether
// they are required and how often the posting repeats them), "target-role"
// (the expectations for the role title when no posting is supplied), or "none".
function buildTargetProfile({ jobDescription, targetRole } = {}) {
  const description = String(jobDescription || "").trim();
  if (description) {
    const parsed = parseJobDescription(description);
    const terms = parsed.terms
      .map((entry) => ({ term: entry.term, category: entry.category, importance: entry.importance, weight: termWeight(entry) }))
      .sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term));
    if (terms.length) {
      return { source: "job-description", role: String(targetRole || "").trim(), terms, experienceYears: parsed.experienceYears };
    }
  }
  const role = roleProfileFor(targetRole);
  if (role) {
    return {
      source: "target-role",
      role: String(targetRole || "").trim(),
      roleProfile: role.id,
      terms: role.terms.map((term) => ({ term, weight: 1 })),
    };
  }
  return { source: "none", role: String(targetRole || "").trim(), terms: [] };
}

function relevance(text, profile) {
  let score = 0;
  for (const { term, weight } of profile.terms) {
    if (hasTerm(term, text)) score += weight;
  }
  return score;
}

function projectText(project) {
  return [
    project.name,
    project.description,
    ...(project.highlights || []),
    ...(project.technologies || []),
    project.evidence?.problem,
    project.evidence?.contribution,
  ].filter(Boolean).join("\n");
}

// Stable ranking: higher relevance first, the candidate's own order breaks ties.
function rankByRelevance(items, scoreOf) {
  return items
    .map((item, index) => ({ item, index, score: scoreOf(item) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
}

// Picks `limit` bullets by relevance but prints them in the candidate's saved
// order, so a tailored project still reads the way it was written.
function selectBullets(highlights, profile, limit) {
  const bullets = (highlights || []).filter((item) => String(item || "").trim());
  if (bullets.length <= limit) return { selected: bullets, hidden: [] };
  const ranked = rankByRelevance(bullets, (text) => relevance(text, profile));
  const keep = new Set(ranked.slice(0, limit).map((entry) => entry.index));
  return {
    selected: bullets.filter((_, index) => keep.has(index)),
    hidden: bullets.filter((_, index) => !keep.has(index)),
  };
}

function orderTechnologies(technologies, profile) {
  const list = (technologies || []).map((item) => String(item).trim()).filter(Boolean);
  if (profile.source === "none") return list;
  return rankByRelevance(list, (tech) => relevance(tech, profile)).map((entry) => entry.item);
}

// Tailors the included projects of a resume to a job description.
// options: { limit, bulletLimit, techLimit, signal } where signal applies the
// Signal (ATS) compaction (empty description, bullet and tech limits).
// Returns { projects, tailoring }.
function tailorProjects(projects, profile, options = {}) {
  const included = (projects || []).filter((project) => project.includeInResume !== false);
  const jobTailored = profile.source === "job-description";
  const ordered = jobTailored
    ? rankByRelevance(included, (project) => relevance(projectText(project), profile)).map((entry) => entry.item)
    : included;
  const limit = options.limit > 0 ? options.limit : ordered.length;
  const chosen = ordered.slice(0, limit);
  const tailoring = {
    applied: jobTailored,
    projectOrder: chosen.map((project) => project.name),
    projectsOmitted: ordered.slice(limit).map((project) => project.name),
    hiddenBullets: [],
    printedBullets: {},
  };

  const rendered = chosen.map((project) => {
    if (!options.signal) return project;
    const bulletLimit = options.bulletLimit ?? 2;
    const { selected, hidden } = jobTailored
      ? selectBullets(project.highlights, profile, bulletLimit)
      : {
          selected: (project.highlights || []).slice(0, bulletLimit),
          hidden: (project.highlights || []).slice(bulletLimit),
        };
    tailoring.printedBullets[project.name] = selected.filter((text) => String(text || "").trim());
    for (const text of hidden) tailoring.hiddenBullets.push({ project: project.name, text });
    const technologies = jobTailored ? orderTechnologies(project.technologies, profile) : project.technologies || [];
    return {
      ...project,
      description: "",
      highlights: selected,
      technologies: technologies.slice(0, options.techLimit ?? 10),
    };
  });

  return { projects: rendered, tailoring };
}

module.exports = {
  buildTargetProfile,
  parseJobDescription,
  projectText,
  relevance,
  selectBullets,
  orderTechnologies,
  tailorProjects,
};
