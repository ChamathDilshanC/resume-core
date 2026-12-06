# Signal (ATS)

A single-column A4 CV built around the questions a recruiter answers in the first
few seconds. Template ID: `signal-ats`. It is discovered through `meta.json`, like
the other layouts, so it appears in resume-admin's Templates tab after this folder
is pushed to resume-core.

## What the layout answers

| Recruiter question | Where it is answered |
| --- | --- |
| Who is this candidate? | Name, target headline, plain-text contact and profile links |
| Is this person relevant to the role? | Professional Summary, then Core Skills (focused categories) |
| What did they actually do? | Work Experience and Projects: scope line, then evidence bullets |
| Have they grown? | Reverse-chronological roles with right-aligned dates; use one work entry per promotion |
| Is it worth a call? | Short, factual text; links to a live site where one exists |

Skills are connected to evidence: each project prints its own **Tech:** line, so the
tools in Core Skills are visibly used in real work. Evidence notes (problem, contribution,
result, AI use) are drafting inputs for the AI and are never printed.

## ATS safety

- One column, no tables, decorative icons, rating bars, text boxes or remote fonts; the optional
  profile photo stays in the header and never changes the text flow below it.
- Standard section names: Professional Summary, Core Skills, Work Experience,
  Projects, Education, Certifications, References.
- Arial only (Liberation Sans, its metric-compatible twin, on the Linux CI runners), nothing
  below 10pt: body, contact, dates and Tech lines 10.5pt, entry titles 11.25pt, headline 12pt,
  section headings 13.5pt, name 22.5pt (Jobscan's 10-12pt body guidance). No letter-spacing.
- Every size is a whole number of CSS pixels (pt x 4/3) and kerning is off. At fractional
  sizes (10pt = 13.33px, 13pt = 17.33px) or at kerning pairs, Chrome writes a word as
  several PDF text runs, and parsers that join runs with spaces read "E D U C A T I O N".
  Measured with ResumeGo on the same content: 63/100 with split runs, 87/100 without; the
  split version also lost the email address, LinkedIn URL, Education and Work History.
  `signal-layout.test.js` and the `text-runs` readiness check guard both rules.
- Bullets are a real "•" text character, so they appear in the extracted text and parsers can
  tell where each bullet starts even when it wraps.
- Project names saved as repository slugs ("AutoML-Lab-Automated-Model-Training-Pipeline",
  "Main-DocMind-AI") print as words ("AutoML Lab Automated Model Training Pipeline", "DocMind AI").
- Selectable text, real hyperlinks, dates in the same entry heading.
- Dates follow the title and organization in the same block flow, so the text
  order stays title, organization, dates.
- The closing declaration is optional and is hidden when `basics.hideDeclaration` is
  true. The target company is included when `basics.targetCompany` is set. The photo
  renders only when `basics.includeProfileImage` and `basics.image` are set.
  References print only when `basics.includeReferences` is true.
- Contact details are in the body, not a page header or footer.

No template guarantees a universal ATS score or that every vendor parses it.

## ATS readiness report and job-description tailoring

Every `generate-pdf.js` run writes `ats-report.md` and `ats-report.json` beside
`resume.pdf`: an internal readiness score from the generated PDF (text runs, section
names, bullets, contact details, font sizes and fonts, page count) and the content
(measurable results, keyword coverage, dates, summary, wording), with a recommendation
for every lost point. It is not an external ATS checker score. When a job description
is supplied (JobMail tailored CVs), projects, project bullets and Tech lines are chosen
and ordered by relevance from saved content only. See
[docs/ats-readiness.md](../../docs/ats-readiness.md).

## Working with the AI setup

The template renders the same `resume.json` fields as the other layouts, so the
existing pipeline needs no changes:

- **Project drafts** (`description`, `highlights`) fill the scope line and bullets.
  Write each bullet as action, concrete work, tools, and a result only if it is known.
- **Project Priority** controls order: put the most relevant projects first.
- **Include in generated CV** hides projects without deleting them, per application.
- **Target role / job description** in Basics steer the AI drafts and are not printed.

Select **Signal (ATS)** in Templates, then use **Regenerate PDF**.
