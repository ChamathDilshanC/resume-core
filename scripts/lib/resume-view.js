// Builds the in-memory view a template renders. The saved resume.json is never
// modified: JobMail targets, Signal compaction and job-description tailoring
// all happen on a copy.

const { buildTargetProfile, tailorProjects } = require("./ats-optimize");

const DEFAULT_TEMPLATE = "default";
const SIGNAL_TEMPLATE = "signal-ats";

// RESUME_TEMPLATE_OVERRIDE (a one-off render, e.g. a Discord /cv request) wins
// over the saved choice; RESUME_TEMPLATE is only a fallback when none is saved.
function templateNameFor(sourceData, env = {}) {
  return env.RESUME_TEMPLATE_OVERRIDE || sourceData.template || env.RESUME_TEMPLATE || DEFAULT_TEMPLATE;
}

// Drops subject-result rows with no subject so templates can join the rest
// with ", " without stray separators.
function withCleanResults(edu) {
  if (!Array.isArray(edu?.results)) return edu;
  const results = edu.results
    .map((row) => ({ subject: String(row?.subject || "").trim(), grade: String(row?.grade || "").trim() }))
    .filter((row) => row.subject);
  return { ...edu, results };
}

// "show" / "hide" force the closing declaration; anything else means auto:
// shown with a target role, hidden for a general-purpose CV.
function declarationHidden(choice, role) {
  if (choice === "show") return false;
  if (choice === "hide") return true;
  return !role;
}

// env: { TARGET_ROLE, TARGET_COMPANY, JOB_DESCRIPTION, RESUME_TEMPLATE, RESUME_TEMPLATE_OVERRIDE,
//        TARGET_EXPLICIT, DECLARATION }
//
// By default (JobMail) a blank TARGET_ROLE / TARGET_COMPANY keeps the saved
// values. With TARGET_EXPLICIT=true (Discord /cv) the request is the whole
// truth: a blank role means no headline, a blank company means the generic
// "your esteemed organization" declaration, and DECLARATION decides the
// declaration instead of the saved checkbox.
// Returns { view, templateName, profile, tailoring }.
function prepareResumeView(sourceData, env = {}) {
  const templateName = templateNameFor(sourceData, env);
  const signal = templateName === SIGNAL_TEMPLATE;
  const resumeFormat = sourceData.resumeFormat || {};
  const includedCount = (sourceData.projects || []).filter((project) => project.includeInResume !== false).length;
  const projectLimit = Number.isFinite(resumeFormat.projectLimit)
    ? resumeFormat.projectLimit
    : (signal ? 3 : includedCount);

  // JobMail tailored generations are intentionally transient: the worker
  // overlays the requested target on a private copy and never commits it back
  // to resume-data or replaces the user's canonical Drive PDF.
  const targetRole = String(env.TARGET_ROLE || "").trim();
  const targetCompany = String(env.TARGET_COMPANY || "").trim();
  const jobDescription = String(env.JOB_DESCRIPTION || "").trim();
  const explicit = env.TARGET_EXPLICIT === "true";
  const basics = explicit
    ? {
        ...(sourceData.basics || {}),
        label: targetRole,
        targetCompany,
        ...(jobDescription ? { jobDescription } : {}),
        hideDeclaration: declarationHidden(String(env.DECLARATION || ""), targetRole),
      }
    : {
        ...(sourceData.basics || {}),
        ...(targetRole ? { label: targetRole } : {}),
        ...(targetCompany ? { targetCompany } : {}),
        ...(jobDescription ? { jobDescription } : {}),
      };
  // Without a target role the CV is general-purpose, so the closing
  // declaration is left out unless the user explicitly asked for it.
  if (typeof basics.hideDeclaration !== "boolean") {
    basics.hideDeclaration = !String(basics.label || "").trim();
  }

  const profile = buildTargetProfile({ jobDescription, targetRole: basics.label });
  const { projects, tailoring } = tailorProjects(sourceData.projects, profile, {
    limit: projectLimit,
    signal,
    bulletLimit: 2,
    techLimit: 10,
  });

  const view = {
    ...sourceData,
    basics,
    projects,
    education: (sourceData.education || []).map(withCleanResults),
    references: signal && resumeFormat.includeReferences !== true ? [] : sourceData.references,
  };
  return { view, templateName, profile, tailoring };
}

module.exports = { prepareResumeView, templateNameFor, DEFAULT_TEMPLATE, SIGNAL_TEMPLATE };
