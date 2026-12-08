const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("./fixtures/ats-sample-resume.json");
const { prepareResumeView } = require("./resume-view");

const withReferences = {
  ...fixture,
  references: [{ name: "Referee", reference: "Example Cloud Ltd" }],
};

test("JobMail targets overlay a copy and never touch the saved resume", () => {
  const before = JSON.stringify(withReferences);
  const { view, profile } = prepareResumeView(withReferences, {
    TARGET_ROLE: "Platform Engineer",
    TARGET_COMPANY: "Example Corp",
    JOB_DESCRIPTION: "Terraform and Kubernetes on AWS",
  });
  assert.equal(view.basics.label, "Platform Engineer");
  assert.equal(view.basics.targetCompany, "Example Corp");
  assert.equal(profile.source, "job-description");
  assert.equal(JSON.stringify(withReferences), before);
});

test("Signal hides references unless opted in and limits projects to three", () => {
  const { view, templateName } = prepareResumeView(withReferences, {});
  assert.equal(templateName, "signal-ats");
  assert.deepEqual(view.references, []);
  assert.ok(view.projects.length <= 3);
  const optedIn = prepareResumeView({ ...withReferences, resumeFormat: { includeReferences: true } }, {});
  assert.equal(optedIn.view.references.length, 1);
});

test("other templates print every included project in full", () => {
  const { view } = prepareResumeView({ ...withReferences, template: "default" }, {});
  assert.deepEqual(view.projects.map((project) => project.name), ["Sample-Web-Shop", "Main-Infra-Lab"]);
  assert.equal(view.projects[1].highlights.length, 3);
  assert.equal(view.projects[1].description, "Infrastructure playground.");
  assert.equal(view.references.length, 1);
});

test("a CV without a target role hides the declaration unless asked for it", () => {
  const general = { ...fixture, basics: { ...fixture.basics, label: "" } };
  delete general.basics.hideDeclaration;
  assert.equal(prepareResumeView(general, {}).view.basics.hideDeclaration, true);
  assert.equal(prepareResumeView({ ...general, basics: { ...general.basics, hideDeclaration: false } }, {}).view.basics.hideDeclaration, false);
  // A JobMail target role turns the general CV into a tailored one again.
  assert.equal(prepareResumeView(general, { TARGET_ROLE: "Platform Engineer" }).view.basics.hideDeclaration, false);
  const tailored = { ...fixture, basics: { ...fixture.basics, label: "DevOps Engineer" } };
  delete tailored.basics.hideDeclaration;
  assert.equal(prepareResumeView(tailored, {}).view.basics.hideDeclaration, false);
});

test("education subject results drop blank rows and render in every template", async () => {
  const { renderResumeHtml } = require("../../generate-pdf");
  const withResults = {
    ...fixture,
    education: [{
      institution: "Example College", area: "Commerce", studyType: "GCE Advanced Level", endDate: "2022",
      results: [{ subject: " ", grade: "A" }, { subject: "Accounting", grade: "B" }, { subject: "Economics", grade: "C" }, { subject: "Business Studies", grade: "" }],
    }],
  };
  for (const name of ["apex-ats", "clarity-ats", "default", "iconic", "signal-ats", "ultra"]) {
    const { view } = prepareResumeView({ ...withResults, template: name }, {});
    assert.deepEqual(view.education[0].results.map((row) => row.subject), ["Accounting", "Economics", "Business Studies"]);
    const html = await renderResumeHtml({ ...view, basics: { ...view.basics, image: "" } }, name);
    assert.match(html, /Results: Accounting \(B\), Economics \(C\), Business Studies</, name);
  }
});
