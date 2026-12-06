// Job-description-aware tailoring for the rendered resume view.
//
// Tailoring only SELECTS and REORDERS content the candidate already saved:
// which projects are printed, which of a project's saved bullets fill the
// bullet limit, and which technologies come first on its Tech line. It never
// writes, rewrites or adds a word, so a tailored resume can claim nothing the
// saved resume does not.

const { extractTerms, hasTerm, roleProfileFor } = require("./ats-keywords");

// The target terms a resume is measured against.
// source: "job-description" (terms found in the posting, weighted by how often
// the posting repeats them), "target-role" (the expectations for the role
// title when no posting is supplied), or "none".
function buildTargetProfile({ jobDescription, targetRole } = {}) {
  const description = String(jobDescription || "").trim();
  if (description) {
    const terms = extractTerms(description).map(({ term, category, count }) => ({
      term,
      category,
      weight: Math.min(count, 3),
    }));
    if (terms.length) return { source: "job-description", role: String(targetRole || "").trim(), terms };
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

module.exports = { buildTargetProfile, relevance, selectBullets, orderTechnologies, tailorProjects };
