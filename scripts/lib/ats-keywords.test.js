const test = require("node:test");
const assert = require("node:assert/strict");
const { extractTerms, hasTerm, impliedEvidence, roleProfileFor } = require("./ats-keywords");

const terms = (text) => extractTerms(text).map((item) => item.term);

test("aliases map posting wording to one canonical term", () => {
  const found = terms("Experience with k8s, Postgres, IaC and continuous integration on Amazon Web Services.");
  for (const term of ["Kubernetes", "PostgreSQL", "Infrastructure as Code", "CI/CD", "AWS"]) {
    assert.ok(found.includes(term), `${term} not detected`);
  }
});

test("word boundaries prevent partial and generic matches", () => {
  assert.equal(hasTerm("Java", "JavaScript and TypeScript"), false);
  assert.equal(hasTerm("SQL", "MySQL, PostgreSQL and NoSQL"), false);
  assert.equal(hasTerm("Git", "GitHub Actions"), false);
  assert.equal(hasTerm(".NET", "ASP.NET Core"), false);
  assert.equal(hasTerm("REST APIs", "the rest of the team"), false);
  assert.equal(hasTerm("Go", "we go live weekly"), false);
  assert.equal(hasTerm("C#", "C# and .NET 8"), true);
  assert.equal(hasTerm("CI/CD", "GitHub Actions CI/CD"), true);
  assert.equal(hasTerm("Node.js", "Node.js services"), true);
});

test("a phrase matching a term and its alias is counted once", () => {
  const net = extractTerms(".NET 8 Web API").find((item) => item.term === ".NET");
  assert.equal(net.count, 1);
});

test("implied evidence names the printed tool without counting the term as present", () => {
  assert.equal(hasTerm("Infrastructure as Code", "Provisioned AWS with Terraform"), false);
  assert.deepEqual(impliedEvidence("Infrastructure as Code", "Provisioned AWS with Terraform"), ["Terraform"]);
  assert.deepEqual(impliedEvidence("Monitoring", "CloudWatch alarms"), ["Amazon CloudWatch"]);
  assert.deepEqual(impliedEvidence("Linux", "Terraform"), []);
});

test("target roles map to keyword profiles", () => {
  assert.equal(roleProfileFor("Junior DevOps Engineer").id, "devops");
  assert.equal(roleProfileFor("Site Reliability Engineer").id, "devops");
  assert.equal(roleProfileFor("Associate Software Engineer | Java, .NET").id, "dotnet");
  assert.equal(roleProfileFor("Backend Developer").id, "backend");
  assert.equal(roleProfileFor(""), null);
});
