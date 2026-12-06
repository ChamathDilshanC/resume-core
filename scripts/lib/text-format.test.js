const test = require("node:test");
const assert = require("node:assert/strict");
const { atsText, projectTitle, stripProtocol } = require("./text-format");

test("repository slugs print as words without a Main marker", () => {
  assert.equal(projectTitle("AutoML-Lab-Automated-Model-Training-Pipeline"), "AutoML Lab Automated Model Training Pipeline");
  assert.equal(projectTitle("Main-DocMind-AI"), "DocMind AI");
  assert.equal(projectTitle("VibeNet-Main"), "VibeNet");
  assert.equal(projectTitle("MediQueue"), "MediQueue");
  assert.equal(projectTitle("Next.js Portfolio"), "Next.js Portfolio");
});

test("URLs print without the protocol or trailing slash", () => {
  assert.equal(stripProtocol("https://www.linkedin.com/in/someone/"), "www.linkedin.com/in/someone");
  assert.equal(stripProtocol("http://example.com"), "example.com");
});

test("known misspellings are fixed in rendered text only", () => {
  assert.equal(atsText("Teraform and Superbase projekts"), "Terraform and Supabase projects");
  assert.equal(atsText("Terraformed"), "Terraformed");
});
