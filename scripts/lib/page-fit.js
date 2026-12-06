// Fits a rendered resume into a page limit by printing fewer project bullets,
// and only if that is not enough, fewer projects.
//
// Rules, in order:
//   1. Work experience, skills, education, certifications, the summary and
//      contact details are never shortened.
//   2. Fonts, sizes and spacing are never changed: the template's design stays.
//   3. A project bullet is removed only while its project still prints at least
//      `minBullets` bullets. The bullet removed is the least important one:
//      the lowest relevance to the job description (or target role), then one
//      without a measurable result, then the latest in saved order. Bullets are
//      taken from the project printing the most bullets first, so projects stay
//      balanced.
//   4. When every project is at `minBullets`, the lowest-ranked projects (the
//      last printed: least relevant when tailored, last in the owner's order
//      otherwise) shrink to a single bullet, last project first.
//   5. Only then is the lowest-ranked project dropped, while at least
//      `minProjects` stay.
//   6. Nothing is rewritten or added, and every removal is recorded in
//      `tailoring` so the readiness report lists it.

const { relevance } = require("./ats-optimize");
const { METRIC_PATTERN } = require("./ats-readiness");


function bulletRank(text, index, profile) {
  return {
    relevance: profile && profile.source !== "none" ? relevance(text, profile) : 0,
    measurable: METRIC_PATTERN.test(text) ? 1 : 0,
    index,
  };
}

// Lower sorts first = removed first.
function compareRank(a, b) {
  return a.relevance - b.relevance || a.measurable - b.measurable || b.index - a.index;
}

// One step: returns a new, more compact view, or null when the rules allow no
// further removal. `tailoring` is updated in place with what was removed.
function compactOnce(view, profile, tailoring, { minBullets = 2, minProjects = 2 } = {}) {
  const projects = view.projects || [];
  let target = -1;
  projects.forEach((project, index) => {
    const count = (project.highlights || []).length;
    if (count <= minBullets) return;
    // Most bullets first; on a tie, the later (lower-ranked) project.
    if (target < 0 || count >= (projects[target].highlights || []).length) target = index;
  });
  // Every project is at the minimum: shrink the last project that still has a
  // second bullet to one bullet before dropping anything.
  if (target < 0 && minBullets > 1) {
    for (let index = projects.length - 1; index >= 0; index -= 1) {
      if ((projects[index].highlights || []).length > 1) { target = index; break; }
    }
  }

  if (target >= 0) {
    const project = projects[target];
    const ranked = (project.highlights || [])
      .map((text, index) => ({ text, index, rank: bulletRank(text, index, profile) }))
      .sort((a, b) => compareRank(a.rank, b.rank));
    const removed = ranked[0];
    const highlights = project.highlights.filter((_, index) => index !== removed.index);
    if (tailoring) {
      tailoring.hiddenBullets.push({ project: project.name, text: removed.text, reason: "page-limit" });
      tailoring.printedBullets[project.name] = highlights;
    }
    return { ...view, projects: projects.map((item, index) => (index === target ? { ...item, highlights } : item)) };
  }

  if (projects.length > minProjects) {
    const dropped = projects[projects.length - 1];
    if (tailoring) {
      tailoring.projectsOmitted.push(dropped.name);
      tailoring.projectOrder = tailoring.projectOrder.filter((name) => name !== dropped.name);
      for (const text of dropped.highlights || []) {
        tailoring.hiddenBullets.push({ project: dropped.name, text, reason: "page-limit" });
      }
    }
    return { ...view, projects: projects.slice(0, -1) };
  }
  return null;
}

// Renders `view` with `render(view) -> { pages, ... }` and compacts it until it
// fits `maxPages` or the rules allow nothing more. Returns
// { view, result, removed: number of steps, fits }.
async function fitToPageLimit({ view, profile, tailoring, maxPages = 2, render, minBullets, minProjects }) {
  let current = view;
  let result = await render(current);
  let removed = 0;
  while (result.pages > maxPages) {
    const next = compactOnce(current, profile, tailoring, { minBullets, minProjects });
    if (!next) break;
    current = next;
    removed += 1;
    result = await render(current);
  }
  if (tailoring) tailoring.pageFit = { maxPages, pages: result.pages, removedSteps: removed, fits: result.pages <= maxPages };
  return { view: current, result, removed, fits: result.pages <= maxPages };
}

module.exports = { compactOnce, fitToPageLimit, bulletRank };
