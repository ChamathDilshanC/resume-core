const test = require("node:test");
const assert = require("node:assert/strict");
const { compactOnce, fitToPageLimit } = require("./page-fit");
const { buildTargetProfile } = require("./ats-optimize");

const project = (name, highlights) => ({ name, description: "d", highlights, technologies: ["Python"] });
const baseView = () => ({
  basics: { name: "Alex Example", summary: "Summary stays." },
  work: [{ name: "Example Ltd", highlights: ["Work bullet one", "Work bullet two"] }],
  skills: [{ name: "Cloud", keywords: [{ name: "AWS" }] }],
  education: [{ institution: "Example University" }],
  projects: [
    project("Alpha", ["Cut build time by 40% for 12 services", "Wrote documentation for the repo", "Styled the landing page"]),
    project("Beta", ["Ran 57 pytest tests in CI", "Added a dark mode toggle", "Refactored the settings module"]),
    project("Gamma", ["Built a REST API", "Added caching"]),
  ],
});
const newTailoring = (view) => ({
  applied: false,
  projectOrder: view.projects.map((p) => p.name),
  projectsOmitted: [],
  hiddenBullets: [],
  printedBullets: Object.fromEntries(view.projects.map((p) => [p.name, p.highlights])),
});
const noProfile = { source: "none", terms: [] };

test("the least important bullet goes first: unmeasured before measured, latest first", () => {
  const view = baseView();
  const tailoring = newTailoring(view);
  const next = compactOnce(view, noProfile, tailoring);
  // Alpha and Beta both have 3 bullets; the later project (Beta) loses a bullet first.
  assert.equal(next.projects[1].highlights.length, 2);
  assert.ok(next.projects[1].highlights.includes("Ran 57 pytest tests in CI"), "the measurable bullet stays");
  assert.equal(tailoring.hiddenBullets[0].project, "Beta");
  assert.equal(tailoring.hiddenBullets[0].reason, "page-limit");
  assert.equal(view.projects[1].highlights.length, 3, "the input view is never modified");
});

test("job-description relevance outranks everything else", () => {
  const profile = buildTargetProfile({ jobDescription: "Requirements:\n- Terraform and AWS" });
  const view = baseView();
  view.projects[0].highlights = ["Cut build time by 40% for 12 services", "Provisioned AWS with Terraform", "Wrote the contributing guide"];
  const next = compactOnce({ ...view, projects: [view.projects[0]] }, profile, null, { minProjects: 1 });
  assert.ok(next.projects[0].highlights.includes("Provisioned AWS with Terraform"));
  assert.ok(!next.projects[0].highlights.includes("Wrote the contributing guide"));
});

test("work, skills, education, summary and contact are never touched", () => {
  const view = baseView();
  let current = view;
  for (let step = 0; step < 50; step += 1) {
    const next = compactOnce(current, noProfile, null);
    if (!next) break;
    current = next;
  }
  assert.deepEqual(current.work, view.work);
  assert.deepEqual(current.skills, view.skills);
  assert.deepEqual(current.education, view.education);
  assert.deepEqual(current.basics, view.basics);
});

test("bullets shrink to the minimum, then to one, before a project is dropped; two projects always stay", () => {
  const view = baseView();
  const tailoring = newTailoring(view);
  const sizes = [];
  let current = view;
  for (let step = 0; step < 50; step += 1) {
    const next = compactOnce(current, noProfile, tailoring);
    if (!next) break;
    current = next;
    sizes.push(current.projects.map((p) => p.highlights.length).join(","));
  }
  assert.ok(sizes.includes("2,2,2"), `reaches the two-bullet floor: ${sizes}`);
  assert.ok(sizes.indexOf("2,2,1") > sizes.indexOf("2,2,2"));
  assert.ok(sizes.indexOf("2,2,1") >= 0 && sizes.findIndex((s) => s.split(",").length === 2) > sizes.indexOf("1,1,1"));
  assert.equal(current.projects.length, 2);
  assert.deepEqual(tailoring.projectsOmitted, ["Gamma"]);
  assert.deepEqual(tailoring.projectOrder, ["Alpha", "Beta"]);
});

test("fitToPageLimit stops as soon as the render fits, and reports what it did", async () => {
  const view = baseView();
  const tailoring = newTailoring(view);
  // Pretend each removed bullet saves one fifth of a page; 8 bullets = 2.4 pages.
  const render = async (candidate) => {
    const bullets = candidate.projects.reduce((total, p) => total + p.highlights.length, 0);
    return { pages: Math.ceil(bullets / 4) };
  };
  const fitted = await fitToPageLimit({ view, profile: noProfile, tailoring, maxPages: 2, render });
  assert.equal(fitted.fits, true);
  assert.equal(fitted.result.pages, 2);
  assert.equal(fitted.removed, 0, "8 bullets already fit 2 pages in this model");
  const tooLong = async (candidate) => ({ pages: candidate.projects.reduce((t, p) => t + p.highlights.length, 0) > 6 ? 3 : 2 });
  const second = await fitToPageLimit({ view: baseView(), profile: noProfile, tailoring: newTailoring(view), maxPages: 2, render: tooLong });
  assert.equal(second.fits, true);
  assert.equal(second.removed, 2);
});

test("a resume that cannot fit is reported honestly instead of being hollowed out", async () => {
  const view = baseView();
  const tailoring = newTailoring(view);
  const fitted = await fitToPageLimit({ view, profile: noProfile, tailoring, maxPages: 2, render: async () => ({ pages: 5 }) });
  assert.equal(fitted.fits, false);
  assert.equal(tailoring.pageFit.fits, false);
  assert.equal(fitted.view.projects.length, 2);
  assert.ok(fitted.view.projects.every((p) => p.highlights.length === 1));
  assert.deepEqual(fitted.view.work, view.work);
});
