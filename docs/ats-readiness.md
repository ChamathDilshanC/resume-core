# ATS readiness and job-description tailoring

`generate-pdf.js` checks every PDF it renders the way resume parsers read it and
writes two files beside `resume.pdf` (both gitignored):

- `ats-report.md`: score, every check with its points, and recommendations
  ordered by the points they would recover.
- `ats-report.json`: the same data for tools.

`npm run ats-report` produces the same report for an existing PDF, optionally
against a job description.

## Internal score, not an external ATS score

The **internal readiness score** is DevResume's own heuristic. It is not the
score of Jobscan, Resume Worded, Enhancv, ResumeGo or an employer's applicant
tracking system:

- every checker uses its own, mostly unpublished, criteria, so the same PDF
  gets different numbers on different sites;
- Jobscan-style "match rates" score keyword overlap with one posting;
- real applicant tracking systems parse a resume into fields and let recruiters
  search and rank; they do not give a universal score.

The report keeps the two apart. External scores you measure yourself can be
recorded with `--external "Checker=score"`; they are listed in their own
section and never change the internal score.

## What the checks measure

| Check | Points | Passes when |
| --- | ---: | --- |
| Searchable text layer | 8 | Name and email are in the extracted text |
| Words written as whole text runs | 8 | At most 1% of words are split across PDF text-show operations |
| Standard section names | 7 | Every heading is a standard name, Summary/Skills/Experience/Education exist, and each heading is its own line |
| Text order matches visual order | 4 | Headings are extracted in printed order |
| Bullet characters in the text layer | 6 | One "•" character per rendered bullet |
| Clean words and characters | 4 | No letter-spaced words, icon glyphs or unmapped characters |
| At most 2 pages | 6 | |
| Contact details at the top of the body | 10 | Email, phone, location and LinkedIn URL above the first section |
| No text smaller than 10pt | 6 | Measured from the PDF, not the CSS |
| Body text 10-12pt | 4 | Most characters are 10-12pt |
| One standard font family | 5 | Embedded fonts are one standard family (Arial, Calibri and their metric twins) |
| Measurable achievements | 15 | At least 60% of rendered bullets state a number with a unit, a "10+", a percentage or money; version numbers such as ".NET 8" do not count |
| Keyword coverage | 15 | 80% of a job description's weighted terms, or 70% of the target role's expected terms, are printed |
| Dates on every role and qualification | 4 | Every work and education entry has YYYY-MM dates |
| Summary aligned with the target role | 3 | The summary names the target field and a few matching terms, in at most 90 words |
| Specific, verifiable wording | 3 | No weak openers ("Responsible for") or unsupported adjectives ("scalable", "multiple") without a number |

Checks that cannot be measured (no target role and no job description) are left
out of the score instead of counted as failures.

### Why "whole text runs" matters

Chrome writes text as PDF text-show operations. At font sizes that are not a
whole number of CSS pixels (10pt = 13.33px, 13pt = 17.33px, 22pt = 29.33px) it
writes **one operation per character**, and at kerning pairs it splits a word in
two ("EDUCA" + "TION"). PyMuPDF, pdfplumber, pypdf and pdftotext rebuild words
from character positions, so they show nothing wrong. Parsers that join
operations with spaces read "E D U C A T I O N".

Measured on the same resume content with ResumeGo's free checker:

| Signal template | Text runs on page 1 | ResumeGo | Email, LinkedIn, Education, Work History found |
| --- | ---: | --- | --- |
| Fractional sizes, kerning on | 449 | 63/100 (D) | none of the four |
| Whole-pixel sizes, kerning off | 64 | 87/100 (B) | all four |

The Signal template therefore uses only sizes that are multiples of 0.75pt and
`font-kerning: none`; `signal-layout.test.js` enforces both.

## Keywords

Keywords come from `scripts/lib/ats-keywords.js`, a vocabulary of skills and
technologies with the aliases postings use (k8s, Postgres, IaC, RESTful, ...).
The target is:

1. the job description, when one is supplied (`JOB_DESCRIPTION`, or
   `--jd-file`): every vocabulary term it mentions, weighted by repetition (up
   to 3); otherwise
2. the target role (`TARGET_ROLE`, else `basics.label`): the expected terms for
   that kind of role (DevOps, backend, frontend, Java, .NET, mobile, data/ML,
   general software engineering).

Each target term lands in one bucket:

- **Printed**: in the PDF text. Only these count toward coverage.
- **Implied by a printed term**: the PDF shows a tool that is an instance of the
  term (Terraform for Infrastructure as Code, CloudWatch for Monitoring, pytest
  for Automated Testing). ATS search is literal, so this does not count; the
  report suggests adding the plain term next to the tool.
- **In your saved resume but not printed**: in `resume.json` (a bullet cut by
  the bullet limit, a technology after the tenth, an excluded project, evidence
  notes), with where it was found.
- **Not found anywhere**: the report says to add it only where it is true.

## Job-description tailoring

With a job description, `scripts/lib/ats-optimize.js` tailors the in-memory view:

- included projects are ranked by relevance (ties keep your saved order) before
  the project limit applies;
- a Signal project prints its two most relevant saved bullets, in their saved
  order;
- Tech lines list matching technologies first before the ten-item limit.

Tailoring **only selects and orders saved content**. It never writes, rewrites
or adds text; `ats-optimize.test.js` checks that every printed bullet and
technology exists in the saved project. Excluded projects stay excluded.
Without a job description, the saved order is kept exactly, so the admin
preview and the generated PDF match; the report then points out any bullet cut
by the limit that matches the target role better than a printed one.

## Command line

```bash
node scripts/ats-report.js \
  --json data/resume.json \
  --pdf resume.pdf \
  --role "Junior DevOps Engineer" \
  --jd-file posting.txt \
  --external "ResumeGo=87" \
  --out ats-report
```

All flags are optional. The PDF should be generated from the same resume, role
and job description, because the report compares the PDF with the view the
template rendered.

## Privacy

`resume-core` is public, so workflow logs are public. The console line contains
only the score and check statuses. The full report quotes bullets and contact
checks, so it is written to the runner's disk only: it is gitignored and not
part of any uploaded artifact.

## Limitations

- The score is a heuristic. It cannot predict a particular checker's number or
  an employer's ranking.
- Keyword detection is vocabulary-based. Terms outside the vocabulary (company
  products, domain words) are not measured; extend `TERMS` when needed.
- The measurable-result check recognises numbers with common units. A result
  phrased without a number ("halved build time") is not counted.
- The report recommends; it never edits `resume.json`. Numbers and claims must
  come from evidence the candidate can show.
