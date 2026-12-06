# ATS readiness and job-description tailoring

`generate-pdf.js` checks every PDF it renders the way resume parsers read it and
writes two files beside `resume.pdf` (both gitignored):

- `ats-report.md`: the scores, a score per category, every check with its
  points, recommendations ordered by the points they would recover, missing
  information, keyword and job-description match, and PDF parsing facts.
- `ats-report.json`: the same data for tools.

`npm run ats-report` produces the same report for an existing PDF, optionally
against a job description. `npm run verify:templates` renders one resume
through all six templates and checks every PDF (see "Verification").

## Three scores, never combined

| Score | What it measures | Where it comes from |
| --- | --- | --- |
| Internal readiness | Whether the PDF parses cleanly and the content follows resume conventions | Computed by `scripts/lib/ats-readiness.js` from the PDF and `resume.json` |
| Job-description match | How much of one posting's weighted keywords the PDF prints; required terms count more than nice-to-haves | Computed only when a job description is supplied |
| External | A number a person measured on an outside checker (ResumeGo, Jobscan, Enhancv, Resume Worded, ...) | Entered by hand with `--external "Checker=score"` |

The internal score is DevResume's own heuristic. It is **not** the score of
any outside checker or of an employer's applicant tracking system:

- every checker uses its own, mostly unpublished, criteria, so the same PDF
  gets different numbers on different sites;
- Jobscan-style "match rates" score keyword overlap with one posting;
- real applicant tracking systems parse a resume into fields and let recruiters
  search and rank; they do not give a universal score.

An external score is only ever a number someone measured. The pipeline never
estimates one, and external scores never change the internal score.

## Templates

All six templates follow the same rendering rules, enforced by
`scripts/lib/templates-ats.test.js` and checked end to end in
`scripts/lib/ats-pipeline.test.js`:

| Template | Font | Body | Notes |
| --- | --- | --- | --- |
| `signal-ats` | Arial | 10.5pt | Single column, compact; tailoring limits projects and bullets to fit 2 pages |
| `default` | Calibri (Carlito on Linux) | 10.5pt | Optional photo floats beside the header text |
| `apex-ats` | Arial | 10.5pt | Prints saved bullets; the page fit trims low-priority project bullets to stay within 2 pages |
| `clarity-ats` | Arial | 10.5pt | Same as Apex with a lighter header |
| `iconic` | Arial | 10.5pt | Centred header; no remote web font |
| `ultra` | Arial | 10.5pt | Blue accents; headings at weight 700 |

### Rendering rules

1. **Whole-pixel font sizes and kerning off.** Chrome writes text as PDF
   text-show operations. At sizes that are not a whole number of CSS pixels
   (10pt = 13.33px, 13pt = 17.33px) it writes one operation per character, and
   at kerning pairs it splits a word ("EDUCA" + "TION"). Every size is a
   multiple of 0.75pt (10.5pt = 14px, 11.25pt = 15px, 12pt = 16px), and
   `font-kerning: none` plus `font-feature-settings: "kern" 0, "liga" 0` are set.
2. **No letter-spacing**, which writes letters as separate runs.
3. **A real "•" character** for bullets (`li::before { content: "\2022" }`),
   so parsers see one bullet per item instead of a list-marker image.
4. **No `position: relative/absolute`** on text. Chrome paints positioned
   elements after normal flow, so a positioned header lands at the end of the
   text layer and the name is read last.
5. **A space between side-by-side text** (a `&nbsp;` before flex-aligned dates),
   or parsers read "Example LtdJan 2026".
6. **Contact details in the body, at the top**, as text: email, phone,
   location, and profile URLs printed without `https://` but linked.
7. **Standard section names** (Summary, Skills, Experience, Projects,
   Education, Certifications), each on its own line.
8. **Standard fonts only**, no remote `@import`, and no weight 800/900 (on
   Windows that selects Arial Black, a different family).
9. **References print only when `basics.includeReferences` is true.**

Measured on the same resume content with ResumeGo's free checker:

| Signal template | Text runs on page 1 | ResumeGo | Email, LinkedIn, Education, Work History found |
| --- | ---: | --- | --- |
| Fractional sizes, kerning on | 449 | 63/100 (D) | none of the four |
| Whole-pixel sizes, kerning off | 64 | 87/100 (B) | all four |

### Font compatibility

Templates name Arial or Calibri first and their metric-compatible twins next
(`Arial, "Liberation Sans", Arimo, Helvetica` and `Calibri, Carlito`). The
GitHub runners install `fonts-liberation` and `fonts-crosextra-carlito`, so a
PDF rendered on Linux has the same line breaks and page count as one rendered
on Windows; only the embedded font name differs. `verify-templates.js
--compare` reports such differences between two runs.

## What the internal score measures

| Category | Check | Points | Passes when |
| --- | --- | ---: | --- |
| PDF parsing | Searchable text layer | 8 | Name and email are in the extracted text |
| PDF parsing | Words written as whole, separated text runs | 8 | At most 1% of words are split across text operations, and no two words are joined without a space |
| PDF parsing | Bullet characters in the text layer | 6 | One "•" per rendered bullet |
| PDF parsing | Clean words and characters | 4 | No letter-spaced words, icon glyphs or unmapped characters |
| PDF parsing | At most 2 pages | 6 | |
| PDF parsing | Extracted text is complete | 6 | Name, summary, headings, roles, employers, project titles, bullets and institutions are all in the text |
| PDF parsing | Working hyperlinks | 3 | Email, phone and profile links are well formed, and profile URLs are also printed as text |
| PDF parsing | No clipped, overflowing or hidden text | 3 | Nothing overflows the page width, is clipped, or is hidden (white, transparent, `visibility: hidden`, opacity 0 or under 4px) |
| Structure | Standard section names | 7 | Every heading is standard, Summary/Skills/Experience/Education exist, each heading is its own line |
| Structure | Text order matches visual order | 4 | Headings are extracted in printed order |
| Structure | Dates on every role and qualification | 4 | Every work and education entry has YYYY-MM (or YYYY/YYYY) dates |
| Structure | Reverse-chronological, consistent dates | 2 | Entries run newest first, no end before start, no future start |
| Structure | Consistent project names | 2 | A printed project title is not a repository slug or cased differently from its description |
| Contact | Contact details at the top of the body | 10 | Email, phone, location and LinkedIn above the first section |
| Typography | No text smaller than 10pt | 6 | Measured from the PDF, not the CSS |
| Typography | Body text 10-12pt | 4 | Most characters are 10-12pt |
| Typography | One standard font family | 5 | Embedded fonts are one standard family |
| Content quality | Measurable achievements | 15 | 60% of bullets state a number with a unit, a "10+", a percentage or money; version numbers (".NET 8") do not count |
| Content quality | Summary aligned with the target role | 3 | Names the target field and matching terms in at most 90 words |
| Content quality | Specific, verifiable wording | 3 | No weak openers, first person, or unsupported adjectives ("scalable", "enterprise-grade") without a number |
| Content quality | No duplicate skills or repetitive bullets | 3 | No skill listed twice, no duplicate bullet, no opener used in more than 30% of bullets |
| Content quality | Concise bullets and sentences | 2 | Bullets up to 35 words, summary sentences up to 40 |
| Content quality | Listed skills shown in work | 3 | 60% of listed skills appear in experience, projects, certifications or education |
| Keywords | Keyword coverage | 15 | 80% of a job description's weighted terms, or 70% of the target role's expected terms, are printed |
| Keywords | Natural keyword use | 2 | No term repeated more than 8 times in prose and no skill category over 15 items |

Checks that cannot be measured (for example layout when the PDF was not
rendered by the pipeline, or keywords with no target role) are reported as
"n/a" and left out of the score instead of counted as failures.

The checks never reward hidden text: hidden, white or tiny text fails the
layout check, and repeated keywords fail the keyword-stuffing check.

## Keywords

Keywords come from `scripts/lib/ats-keywords.js`, a vocabulary of skills and
technologies with the aliases postings use (k8s, Postgres, IaC, OIDC, ECR, ...).
The target is:

1. the job description, when one is supplied (`JOB_DESCRIPTION`, or
   `--jd-file`); otherwise
2. the target role (`TARGET_ROLE`, else `basics.label`): the expected terms for
   that kind of role (DevOps, backend, frontend, Java, .NET, mobile, data/ML,
   general software engineering).

Each target term lands in one bucket:

- **Printed**: in the PDF text. Only these count toward coverage.
- **Implied by a printed term**: the PDF shows an instance of the term
  (Terraform for Infrastructure as Code). ATS search is literal, so this does
  not count; the report suggests adding the plain term next to the tool.
- **In your saved resume but not printed**: a bullet cut by the bullet limit,
  a technology after the tenth, an excluded project, evidence notes.
- **Not found anywhere**: the report says to add it only where it is true.

## Job-description analysis and tailoring

`parseJobDescription` in `scripts/lib/ats-optimize.js` reads the posting line
by line:

- lines under "Requirements", "Must have", "Qualifications", "What you'll
  bring", ... are **required**; lines under "Nice to have", "Preferred",
  "Bonus", ... are **preferred**; lines under "About us", "Responsibilities",
  "Benefits", ... are **mentioned**;
- an inline phrase overrides the section ("Kubernetes is a plus" is preferred,
  "must have Docker" is required); a list item is never a heading;
- a term required anywhere stays required;
- "2+ years", "3-5 years" sets the requested experience (the smallest number).

Weights: preferred terms count 1; others count their repetitions (up to 3),
plus 2 when required. The job-description match section lists required,
preferred and other coverage separately, the missing required terms, the
requested versus stated years of experience, and how relevant each printed
project is.

With a job description, the in-memory view is tailored:

- included projects are ranked by relevance (ties keep your saved order) before
  the project limit applies;
- a Signal project prints its two most relevant saved bullets, in saved order;
- Tech lines list matching technologies first before the ten-item limit.

Tailoring **only selects and orders saved content**. It never writes, rewrites
or adds text; tests check that every printed bullet and technology exists in
the saved resume. Excluded projects stay excluded. Without a job description
the saved order is kept exactly, so the admin preview and the PDF match.

## Two-page fit

Every template is held to two pages (`resumeFormat.maxPages`, default 2).
`generate-pdf.js` renders the resume and, when the PDF is longer, `scripts/lib/page-fit.js`
removes content in this order, re-rendering after each step:

1. Work experience, skills, education, certifications, the summary and contact
   details are never shortened, and fonts, sizes and spacing never change.
2. A project bullet is removed from the project that prints the most bullets, down to two
   per project. The bullet removed is the least important: lowest relevance to the job
   description (or target role), then one without a measurable result, then the latest in
   saved order.
3. Projects then shrink to one bullet each, last project first.
4. Only then is the last (lowest-ranked) project dropped, and at least two projects stay.

Nothing is rewritten or added. Every omission is listed in the report's Tailoring section, and a
resume that still cannot fit is reported as over the limit rather than hollowed out.
`resumeFormat.fitToPages: false` turns fitting off.

## Command line

```bash
node scripts/ats-report.js \
  --json data/resume.json \
  --pdf resume.pdf \
  --role "Junior DevOps Engineer" \
  --jd-file posting.txt \
  --external "ResumeGo=87" \
  --out ats-report

# Render the resume with one template first, then check that PDF (adds the layout check)
node scripts/ats-report.js --json data/resume.json --template ultra --render --out tmp/ultra
```

All flags are optional. The PDF should be generated from the same resume, role
and job description, because the report compares the PDF with the view the
template rendered.

## Verification

```bash
npm test                                    # unit, template-rule and PDF tests for all six templates
npm run verify:templates                    # fictional sample resume -> ats-verification/
node scripts/verify-templates.js --resume data/resume.json --out tmp/real --jd-file posting.txt
node scripts/verify-templates.js --out tmp/linux --compare ats-verification/summary.json
python scripts/verify-pdf-extraction.py ats-verification --png --require-all
```

`verify-templates.js` writes, per template, the PDF, its report (`.md`,
`.json`), the strings the PDF must contain (`-expect.json`), and a
`summary.json` with pages, split words, fonts and a hash of the extracted
text. Its console table contains only template ids, numbers and statuses. It
exits non-zero when any PDF-parsing, structure, contact or typography check
does not pass.

`verify-pdf-extraction.py` reads each PDF with PyMuPDF, pdfplumber, pypdf and
pdftotext and checks that every extractor finds the name, email, phone,
profile URLs, project titles and section headings (each on its own line, in
order) and the bullet characters, and that the extractors agree on at least 97%
of words. `--png` writes page previews for visual review. Install the
extractors with `pip install pymupdf pdfplumber pypdf` and Poppler for
`pdftotext`.

## CI dry run

`.github/workflows/verify-ats.yml` runs on every pull request, on pushes to
`main` and on demand. On an Ubuntu runner it installs the Liberation and
Carlito fonts and Poppler, runs `npm test`, renders the **fictional** sample
resume (`scripts/lib/fixtures/ats-sample-resume.json`) through every template
with and without a sample job description, cross-checks the four extractors,
and uploads the PDFs, reports and previews as the `ats-verification-linux`
artifact for 14 days.

It is a dry run: `permissions: contents: read`, no secrets, no checkout of
`resume-data`, and no email, Gmail, Outlook, Google Drive, Telegram or Discord
step. `scripts/lib/verify-workflow.test.js` fails if any of that changes.

## Privacy

`resume-core` is public, so workflow logs and artifacts are public. CI only
ever renders the fictional sample resume. In the delivery workflows the console
line contains only scores and check statuses; the full report quotes bullets
and contact details, so it stays on the runner's disk, gitignored and outside
every uploaded artifact. Verification output for a real resume
(`ats-verification*/`, `tmp/`) is gitignored. Upload a real resume to an
outside checker only if you accept that site's terms.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| "Words written as whole text runs" fails | A font size that is not a whole number of px, kerning, or letter-spacing | Use multiples of 0.75pt; set `font-kerning: none`; remove `letter-spacing` |
| Joined words ("LtdJan 2026") | Two flex items with no space between them | Put `&nbsp;` at the start of the second item |
| Name read last / reading-order fails | A positioned (`relative`/`absolute`) header | Lay the header out with normal flow or flex |
| Two font families | Weight 800/900 (Arial Black) or a font missing on the machine | Use weight 700; install Liberation/Carlito on Linux |
| More pages on Linux than Windows | Missing metric-compatible fonts | `apt-get install fonts-liberation fonts-crosextra-carlito` |
| Apex or Clarity runs to 3 pages | They print every saved bullet | Set a project limit or shorten bullets |
| An extractor is "missing" in `verify-pdf-extraction.py` | The Python package or Poppler is not installed | Install it, or drop `--require-all` locally |

## Limitations

- The internal score is a heuristic. It cannot predict a particular checker's
  number or an employer's ranking, and a 95+ internal score is not a 95+
  external score.
- Keyword detection is vocabulary-based. Terms outside the vocabulary (company
  products, domain words) are not measured; extend `TERMS` when needed.
- The measurable-result check recognises numbers with common units. A result
  phrased without a number ("halved build time") is not counted.
- Section, completeness and keyword checks read text with pdf.js; the Python
  script covers four more extractors, but commercial ATS parsers are closed
  and may still differ.
- The report recommends; it never edits `resume.json`. Numbers and claims must
  come from evidence the candidate can show.
