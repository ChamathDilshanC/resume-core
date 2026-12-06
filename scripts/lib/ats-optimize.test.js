const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("./fixtures/ats-sample-resume.json");
const { buildTargetProfile, tailorProjects } = require("./ats-optimize");

const JD = "Junior DevOps Engineer: Terraform, AWS (ECS, IAM, VPC), CloudWatch monitoring, Docker, GitHub Actions CI/CD, Linux.";

test("target profile comes from the job description, else the role, else nothing", () => {
  assert.equal(buildTargetProfile({ jobDescription: JD, targetRole: "Anything" }).source, "job-description");
  const role = buildTargetProfile({ targetRole: "Junior DevOps Engineer" });
  assert.equal(role.source, "target-role");
  assert.equal(role.roleProfile, "devops");
  assert.equal(buildTargetProfile({ targetRole: "Chef" }).source, "none");
});

test("without a job description the saved order and Signal limits are unchanged", () => {
  const profile = buildTargetProfile({ targetRole: "Junior DevOps Engineer" });
  const { projects, tailoring } = tailorProjects(fixture.projects, profile, { limit: 3, signal: true, bulletLimit: 2, techLimit: 10 });
  assert.equal(tailoring.applied, false);
  assert.deepEqual(projects.map((project) => project.name), ["Sample-Web-Shop", "Main-Infra-Lab"]);
  assert.deepEqual(projects[1].highlights, fixture.projects[1].highlights.slice(0, 2));
  assert.deepEqual(projects[1].technologies, fixture.projects[1].technologies);
  assert.equal(projects[0].description, "");
  assert.equal(tailoring.hiddenBullets.length, 1);
});

test("a job description ranks projects and picks the most relevant saved bullets", () => {
  const profile = buildTargetProfile({ jobDescription: JD });
  const { projects, tailoring } = tailorProjects(fixture.projects, profile, { limit: 1, signal: true, bulletLimit: 2, techLimit: 10 });
  assert.equal(tailoring.applied, true);
  assert.deepEqual(projects.map((project) => project.name), ["Main-Infra-Lab"]);
  // The README bullet loses to the Terraform and CloudWatch bullets, which keep their saved order.
  assert.deepEqual(projects[0].highlights, fixture.projects[1].highlights.slice(1));
  assert.equal(projects[0].technologies[0], "Terraform");
  assert.deepEqual(tailoring.projectsOmitted, ["Sample-Web-Shop"]);
});

test("tailoring never adds content and never prints excluded projects", () => {
  const profile = buildTargetProfile({ jobDescription: `${JD} Ansible` });
  const { projects } = tailorProjects(fixture.projects, profile, { limit: 5, signal: true, bulletLimit: 2, techLimit: 10 });
  const savedBullets = new Set(fixture.projects.flatMap((project) => project.highlights));
  const savedTech = new Set(fixture.projects.flatMap((project) => project.technologies));
  for (const project of projects) {
    assert.notEqual(project.name, "Hidden-Project");
    for (const bullet of project.highlights) assert.ok(savedBullets.has(bullet), `invented bullet: ${bullet}`);
    for (const tech of project.technologies) assert.ok(savedTech.has(tech), `invented technology: ${tech}`);
  }
});
