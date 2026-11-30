# Online Resume — implementation plan

Status: proposed. No site code will be written until this plan is reviewed.

## 1. Goal

Replace the 2019 ASP.NET Core 2.1 prototype on branch `modern` with a small,
modern .NET site that renders Scott's resume and a page for each featured
project. The site is content-only: no uploads, no Azure services, no database,
no login, and no runtime writes.

Hard constraints:

- Target the newest SDK installed: **.NET 10** (`10.0.115`; ASP.NET Core
  runtime `10.0.15` is also installed).
- Keep the C# model names and intent: `IResume`, `ResumeSkill`,
  `ResumeTextBlock`, and controllers that serve the resume.
- Drop Azure Key Vault, Azure Blob upload, and Autofac.
- Keep all content in **one** data file that the LaTeX resume repository can
  consume later.
- Put **no street address and no phone number** in the site or the data file.
  City/region is allowed. Email is supported but left unset until Scott
  decides which address to publish.
- Output must be deployable as a prerendered static site or a small container.
- Never push. Local commits only.

## 2. Decisions at a glance

| Area | Decision |
| --- | --- |
| Runtime / SDK | .NET 10 (`net10.0`), C# 14 |
| Web stack | ASP.NET Core MVC with Razor views |
| DI | Built-in `Microsoft.Extensions.DependencyInjection` |
| Content format | Plan 9 `ndb`-style `key=value` table: `data/resume.tab` |
| Rendering | Server-rendered HTML, then prerendered to `dist/` at build time |
| Primary deployment | Static files (`dist/`) on any web server or CDN |
| Optional packaging | Multi-stage Dockerfile ending in `nginx:alpine` |
| Tests | xUnit v3 + `Microsoft.AspNetCore.Mvc.Testing` + AngleSharp + local HTML snapshots |
| JavaScript | None required; CSS-only presentation |
| External assets | None; no CDN fonts or scripts |

## 3. Stack and why

### .NET 10 + ASP.NET Core MVC

The existing code is MVC controllers with Razor-style server rendering. Keeping
MVC preserves the intent of `ViewResumeController` and makes the project pages
ordinary controller actions. The built-in DI container is enough:

- one singleton resume repository,
- one data loader,
- no third-party container.

Autofac, Key Vault configuration, and Blob storage packages are removed. The
app has no secrets and needs no `UserSecretsId`.

`Startup.cs` is replaced by the modern minimal hosting model in `Program.cs`
(`WebApplication.CreateBuilder` / `Build` / `Run`). This is the current .NET
template shape, not a rewrite of the application's behavior.

### Static prerender as the primary artifact

The site has no per-request state, authentication, uploads, or database. Every
page is a pure function of `data/resume.tab`. Prerendering is therefore the
best fit:

- cheapest and simplest to host (any static host, object storage, or CDN),
- no server process to patch or monitor,
- no runtime attack surface beyond the static files,
- pages are complete HTML and work without JavaScript,
- the same MVC code can still run as a normal web app for local development.

The trade-off is that content edits require a rebuild. That is acceptable for
a resume and is exactly what the "one data file" workflow implies.

A small `nginx:alpine` container is included as optional packaging for hosts
that prefer a container. It only serves the prerendered files; it is not a
second application architecture.

### What is removed

- `Controllers/UploadResumeController.cs` and the Blob upload interface/class.
- `Utility/IOCContainers.cs` (empty Autofac placeholder).
- `Utility/UploadToBlob.cs` and `Interfaces/UploadInterface/IUploadToBlob.cs`.
- Key Vault configuration in `Program.cs`.
- Autofac, Azure Identity/Storage, Newtonsoft.Json, and MVC code-generation
  package references.
- The IIS Express / Web Deploy publish profile and `libman.json`.
- The MSTest placeholder test project (replaced with xUnit tests).
- `IResume.PhoneNumber`; no phone number is carried anywhere.

## 4. Planned repository layout

```
.
├── PLAN.md
├── README.md                     # build, edit, deploy instructions
├── OnlineResume.sln
├── data/
│   └── resume.tab                # the only content source
├── OnlineResume/
│   ├── OnlineResume.csproj
│   ├── Program.cs                # host + `--prerender <dir>` entry point
│   ├── Controllers/
│   │   ├── ViewResumeController.cs
│   │   ├── ProjectsController.cs
│   │   └── ResumeApiController.cs
│   ├── Interfaces/
│   │   ├── IResume.cs
│   │   ├── ResumeParts/IResumeSkill.cs
│   │   ├── ResumeParts/IResumeTextBlock.cs
│   │   └── ResumeParts/IResumeProject.cs
│   ├── Models/
│   │   ├── Resume.cs
│   │   └── ResumeParts/{ResumeSkill,ResumeTextBlock,ResumeProject}.cs
│   ├── Content/
│   │   ├── TabTable.cs           # generic ndb-style parser
│   │   └── ResumeDataLoader.cs   # tab records -> model, validation
│   ├── Prerender/
│   │   └── StaticSiteGenerator.cs
│   ├── Views/
│   │   ├── Shared/_Layout.cshtml
│   │   ├── ViewResume/Index.cshtml
│   │   ├── Projects/{Index,Details}.cshtml
│   │   └── Shared/NotFound.cshtml
│   └── wwwroot/site.css
├── OnlineResume.Tests/
│   ├── OnlineResume.Tests.csproj
│   ├── ParserTests.cs
│   ├── ContentTests.cs
│   ├── PageTests.cs
│   ├── SnapshotTests.cs
│   ├── PrerenderTests.cs
│   └── Snapshots/*.html
├── Dockerfile
├── .dockerignore
└── .ref/                         # git-ignored read-only reference clones
```

`data/resume.tab` stays outside the web project so the LaTeX repository can
share it without depending on the .NET project directory. The web project
copies it to its output directory as `data/resume.tab`; `RESUME_DATA` can
override the path.

## 5. Content model

### 5.1 One data file: `data/resume.tab`

Format: Plan 9 `ndb`-style records. A record starts with an unindented
`type=...` line; fields are indented `key=value` lines. Repeated keys accumulate
in order. Blank lines are ignored. A line whose first non-space character is
`#` is a comment.

```text
# data/resume.tab
type=profile
	first_name=Scott
	middle_name=J.
	last_name=Guyton
	headline=AI-augmented systems architect
	region=Renton, Washington
	github=https://github.com/kiljoy001
	linkedin=https://www.linkedin.com/in/scottjguyton/
	paragraph=Experienced technology professional ...
	# email is intentionally unset until Scott chooses the public address

type=skill
	category=AI orchestration
	item=Claude Code (primary), Gemini, DeepSeek, Ollama
	item=Expert prompt engineering and output validation

type=experience
	title=AI-Augmented Systems Researcher
	organization=Independent
	location=Remote
	start=Oct 2023
	end=Present
	bullet=Direct AI to analyze codebases of 5,000+ files ...
	bullet=Use AI to produce formal verification proofs ...

type=education
	institution=University of Washington
	credential=Master of Cybersecurity & Leadership
	end=June 2024

type=certification
	name=Certified Information Systems Security Professional (CISSP)
	issuer=ISC2
	credential_id=1816046
	date=January 2024

type=project
	slug=fog
	name=Fog
	tagline=Plan 9 on a resilient cluster
	language=C# / .NET 10
	status=Active
	repo=https://github.com/kiljoy001/Fog
	featured=true
	paragraph=Fog is a distributed, fault-tolerant Plan 9-style runtime ...
	highlight=Microsoft Orleans virtual actors provide a single system image ...
```

#### Why this format instead of JSON

- It is line-oriented plain text: readable with `cat`, searchable with `grep`,
  and diff-friendly when a bullet changes.
- It is the native shape of Plan 9 `ndb` tables and of Scott's `libtab` work, so
  the site's content format matches the systems it documents.
- A LaTeX-side consumer can parse it with a short `awk`/`rc` script; JSON would
  require a parser or a conversion step.
- It avoids JSON's quoting and comma noise for prose-heavy resume bullets.
- The grammar is deliberately small: `type`, indented `key=value`, repeated
  keys, comments. No nested objects, no escapes beyond "one line per value".

The cost is that the format is custom and needs validation. That is handled by
a strict parser with line-numbered errors and a test suite.

#### Record types and required fields

| Type | Required | Optional / repeated |
| --- | --- | --- |
| `profile` | `first_name`, `last_name`, `headline`, `region` | `middle_name`, `email`, `github`, `linkedin`, `website`, repeated `paragraph` |
| `skill` | `category` | repeated `item`; `rating` is accepted but not rendered |
| `experience` | `title`, `organization`, `start`, `end` | `location`, `description`, repeated `bullet` |
| `education` | `institution`, `credential` | `location`, `start`, `end`, repeated `detail` |
| `certification` | `name` | `issuer`, `credential_id`, `date` |
| `project` | `slug`, `name`, `tagline`, `repo` | `language`, `status`, `period`, `featured`, repeated `paragraph`, repeated `highlight` |

Validation rules:

- exactly one `profile` record;
- at least one skill, experience, education, and project record;
- project slugs are unique, lowercase, and `[a-z0-9-]+`;
- every project has a repository URL and at least one paragraph;
- unknown keys are errors (typos should not silently disappear);
- empty required values are errors;
- the parser reports the file name and line number;
- the parser rejects `phone`, `address`, `street`, and similar keys by policy,
  so the forbidden data cannot be reintroduced by accident.

The last rule is a guard, not a general-purpose field restriction: the data
loader explicitly rejects contact fields that the site must not publish.

### 5.2 C# model mapping

Keep the existing names:

- `IResume` / `Resume`: name parts, headline, region, optional email, links,
  summary paragraphs, `List<IResumeSkill>`, `List<IResumeTextBlock>`
  (`Experience`, `Education`), `List<IResumeProject>`, and certifications.
- `IResumeSkill` / `ResumeSkill`: keep `SkillName` (mapped from `category`) and
  `SelfSkillRating` for source compatibility; add `Details` for the repeated
  `item` values. `SelfSkillRating` is not rendered and stays `0` until Scott
  decides whether he wants ratings at all.
- `IResumeTextBlock` / `ResumeTextBlock`: keep `Title`, `StartDate`, `EndDate`,
  `Description`; add `Subtitle`, `Location`, and `Highlights` for the richer
  resume entries.
- `IResumeProject` / `ResumeProject`: extends the text-block shape with `Slug`,
  `Tagline`, `RepositoryUrl`, `Language`, `Status`, `Period`, `Paragraphs`, and
  `Featured`.

`IResume.PhoneNumber` is removed. The site has no property that can hold a
phone number.

The data loader returns a fully validated `IResume` singleton. Startup fails
fast with a readable error if the data file is missing or invalid.

### 5.3 Content sources and exclusions

- Experience, skills, education, and certifications come from
  `.ref/resume/tech_resume_ai_honest.tex` (read-only reference clone).
- `.ref/resume/cv.tex` is an older food-service resume. It is used only to
  identify the old street address and phone number that must **not** appear.
  None of its content is copied.
- Project text is paraphrased from each public repository's README, with the
  repository linked on the page. Claims are kept as claims (for example, "the
  README reports over 1,600 tests"), not invented metrics.
- No private repository names are published. The Harvey work is described only
  from the public `kiljoy001/harvey-danger` `arm32-port` branch and its
  `ports/goyave` documentation.

## 6. Pages and routes

| Route | Controller / view | Content |
| --- | --- | --- |
| `/` | `ViewResumeController.Index` | Full resume: header, summary, skills, experience, education/certifications, selected projects, contact links |
| `/projects` | `ProjectsController.Index` | All featured projects as cards with tagline, language, status, repo link |
| `/projects/{slug}` | `ProjectsController.Details` | One project: summary, factual paragraphs, highlights, repository link, back link |
| `/api/resume.json` | `ResumeApiController.Get` | The same resume model as JSON, for reuse and testing |
| `/404.html` | generated | Static not-found page for nginx/static hosts |
| `/robots.txt` | generated | Allow all; sitemap only if `SITE_BASE_URL` is configured |
| `/sitemap.xml` | generated when `SITE_BASE_URL` is set | Absolute URLs for all pages |

Unknown `/projects/{slug}` returns 404. The HTML pages use directory-style URLs
(`/projects/fog/`) so the prerendered output is `projects/fog/index.html`.

### Design and accessibility

- One semantic layout: skip link, header, `<main>`, footer, `<nav>`.
- Responsive single-column reading layout, max line length around 72ch.
- System font stack; no external fonts.
- Dark/light colors via `prefers-color-scheme`.
- Visible focus styles and keyboard-friendly links.
- Print stylesheet that hides navigation and expands all content for a clean
  paper/PDF print of the resume.
- Project pages include the repository URL as visible text as well as a link.
- No JavaScript required for any page.

## 7. Project content plan

Each project gets a page and a row in `data/resume.tab`. Descriptions below are
the intended facts to expand from the READMEs.

| Project | Source | Page focus |
| --- | --- | --- |
| **Fog** | `kiljoy001/Fog` README | Distributed Plan 9-style runtime on .NET 10 + Orleans; single system image inside a cluster, 9P2000 outside; gefs copy-on-write storage with Tendermint BFT; BDD, Coyote, and Stryker mutation testing (README reports 1,600+ tests). |
| **NinePSharp** | `kiljoy001/NinePSharp` README | Modular .NET 9P toolkit and server; F# parser; namespace/Orleans adapters; NuGet packages; BDD/xUnit/FsCheck, coverage and mutation gates. |
| **dp9ik.net** | `kiljoy001/dp9ik.net` README | Managed .NET implementation of 9front dp9ik: AuthPAK/SPAKE2-EE over Ed448, p9any client/server, form 1 and form 0 tickets, TLS-PSK; BouncyCastle, no native code. |
| **go-dp9ik** | `kiljoy001/go-dp9ik` README | Go library for dp9ik using CGo around drawterm's C crypto; low-level protocol plus reusable `p9auth` server verifier; tested against a live 9front auth server. Not a standalone auth server. |
| **factotum-dp9ik** | `kiljoy001/factotum-dp9ik` README | Standalone plan9port factotum with dp9ik support, extracted from plan9port PR #786; statically built `factotum`, `passwd`, `netkey`; p9sk1 and dp9ik. |
| **libtab** | `kiljoy001/libtab` README | Plan 9 `ndb`-syntax tabular storage in C; content-addressed rows, hashed/signed cells via Monocypher, streaming writer, example/property/sanitizer tests; Go and Python bindings. |
| **vtfs** | `kiljoy001/vtfs` README | 9P file server exposing a persistent `rc` terminal as files (`input`, `screen`, `ctl`, `status`); quiescence contract; MCP client; no pty, no per-command exec. |
| **rcpud** | `kiljoy001/rcpud` README | 9P-native remote shell and graphics daemon for Linux; drawterm cpu protocol, dp9ik auth through factotum, TLS-PSK, exportfs namespace, wsysmsg graphics (graphics path still WIP). |
| **objective-9c** | `kiljoy001/objective-9c` README and CHANGELOG | `o9` language that transpiles to Plan 9 C; CSP actors, 9P method facade, `.tab` data, namespace shaping; v0.4.0 on 9front; native end-to-end tests. |
| **9mint** | `kiljoy001/9mint` README and `PLAN9.md` | Maintained fork of Tendermint Core v0.34.24 with native Plan 9/9front support; committed vendor tree and five dependency patches; builds and runs on 9front amd64; engine/ABCI/RPC unchanged. |
| **Harvey ARM32 tablet bring-up** | public `kiljoy001/harvey-danger` branch `arm32-port`, `ports/goyave/README.md` and `docs/hardware.md` | Board-independent ARMv7-A core (MMU, high vectors, PL011, GIC-400, generic timer, scheduler context switch) booting on QEMU `virt`; `goyave` hardware inventory for the Samsung Galaxy Tab E Lite / Tab 3 Lite (SM-T113/SM-T116, Spreadtrum SC8830, 1 GiB RAM, 1024x600 panel, Melfas touch); no device attached yet. |

The Harvey page will say plainly that this is a bring-up in progress: hardware
inventory complete, QEMU ARMv7-A core booting, physical-device work not yet
demonstrated. It will not imply a working tablet port.

Private repositories are not named. Before adding any private repository name
or private-project detail, the plan is to ask Scott.

## 8. Build and deploy

### Local development

```sh
dotnet restore
dotnet build -c Release
dotnet test -c Release
dotnet run --project OnlineResume
```

### Prerender

```sh
dotnet run --project OnlineResume -c Release -- --prerender dist
```

Output:

```
dist/
├── index.html
├── 404.html
├── robots.txt
├── sitemap.xml            # only when SITE_BASE_URL is set
├── api/resume.json
├── projects/index.html
├── projects/<slug>/index.html
└── site.css
```

The generator:

1. starts the real ASP.NET Core pipeline on a loopback ephemeral port;
2. enumerates routes from the loaded `IResume` (not from a hand-maintained
   list);
3. fetches each route with `HttpClient`;
4. writes the response body to the matching `index.html` path;
5. copies `wwwroot` assets;
6. fails the process on any non-200 response or missing asset.

This keeps preview and production on one rendering path.

### Static deployment

Upload `dist/` to any static host. Root-path deployment is assumed, so links
and assets use `/...` absolute paths. If the site must live under a subpath,
set `SITE_BASE_PATH` and adjust the `<base>`/link helper; this is documented as
a known limitation rather than silently guessed.

### Optional container

A multi-stage `Dockerfile` builds and prerenders with the .NET 10 SDK, then
copies `dist/` into `nginx:alpine`. `nginx.conf` adds:

- `try_files $uri $uri/ =404;`
- `error_page 404 /404.html;`
- long cache for hashed/static assets, short cache for HTML.

```sh
docker build -t online-resume .
docker run --rm -p 8080:80 online-resume
```

No CI workflow is added, because the repository is local-only and must never
push. The README documents the commands instead.

## 9. Tests (written before implementation)

Test project: `OnlineResume.Tests` (xUnit v3).

Packages:

- `Microsoft.NET.Test.Sdk`
- `xunit.v3` + `xunit.runner.visualstudio`
- `Microsoft.AspNetCore.Mvc.Testing` (10.0.x)
- `AngleSharp` for DOM assertions
- `coverlet.collector` for coverage (optional, no threshold gate initially)

### Test groups

1. **Parser tests** (`ParserTests.cs`)
   - parses a profile, skills, experience, education, certification, projects;
   - preserves repeated `bullet`, `paragraph`, and `item` order;
   - accepts `=` inside values;
   - ignores comments and blank lines;
   - rejects unknown keys with file and line number;
   - rejects missing required fields;
   - rejects a second profile record;
   - rejects duplicate project slugs;
   - rejects malformed indentation and `type` lines;
   - rejects forbidden contact keys (`phone`, `address`, `street`).

2. **Content tests** (`ContentTests.cs`)
   - the real `data/resume.tab` loads and validates;
   - exactly one profile, at least one of each required section;
   - every project slug matches `[a-z0-9-]+` and is unique;
   - every project has a repository URL and at least one paragraph;
   - the data file contains no phone number pattern and no street address
     pattern;
   - the required public projects from the brief are present.

3. **Page tests** (`PageTests.cs`, `WebApplicationFactory<Program>`)
   - `/` returns 200 and contains the name, summary, all section headings, and
     project links;
   - `/projects` returns 200 and lists every project;
   - every `/projects/{slug}` returns 200 with the project's name, tagline,
     repository link, and at least one paragraph;
   - unknown slug returns 404;
   - `/api/resume.json` returns 200 with the expected shape and no phone field;
   - every internal link found on the rendered pages resolves to 200;
   - every page has `<html lang="en">`, a `<title>`, exactly one `<h1>`, and a
     skip link;
   - rendered HTML contains no phone number pattern and no street address.

4. **HTML snapshot tests** (`SnapshotTests.cs`)
   - a small local `HtmlSnapshot` helper normalizes line endings and trailing
     whitespace, compares against committed `Snapshots/*.html`, and writes a
     `.received.html` file on mismatch;
   - snapshots for `/`, `/projects`, one project page, and `/api/resume.json`;
   - `UPDATE_SNAPSHOTS=1` rewrites the committed files intentionally.

5. **Prerender tests** (`PrerenderTests.cs`)
   - running the generator into a temp directory produces `index.html`,
     `projects/index.html`, every project page, `api/resume.json`, and
     `site.css`;
   - generated `index.html` is byte-identical to the response from `/` apart
     from the normalization used by the snapshot helper;
   - no generated page contains a phone number or street address.

### TDD sequence

The test project and failing tests are committed first, together with only the
minimal public types needed to compile them. The next commit makes the parser
and data loader pass. UI tests come before the views, and prerender tests come
before the generator. Each commit should leave `dotnet build` clean; test
failures are expected only on the red commit.

### Checks before each commit

```sh
dotnet build -c Release -warnaserror
dotnet test -c Release
```

At the end, also run the real prerender and inspect the output:

```sh
dotnet run --project OnlineResume -c Release -- --prerender dist
find dist -type f | sort
```

## 10. Implementation sequence

1. **Plan** — this file, plus `.ref/` and `dist/` in `.gitignore`. Commit.
2. **Tests first** — solution/project upgrade to .NET 10, xUnit test project,
   parser/content/page/snapshot/prerender tests, minimal types to compile.
   Commit (red where appropriate).
3. **Content and model** — `data/resume.tab`, ndb parser, loader, validation,
   model implementations. Commit (green).
4. **Site** — controllers, Razor layout/views, CSS, 404, JSON endpoint. Commit
   (green).
5. **Prerender and packaging** — static generator, Dockerfile, nginx config,
   README. Commit (green).
6. **Cleanup and verification** — remove the 2.1 leftovers, run the full test
   suite and prerender, inspect the output, update README. Commit.

Commit subjects are plain and descriptive, with no co-author or tool
attribution lines. Nothing is pushed.

## 11. Out of scope

- File upload, Blob storage, Key Vault, authentication, or any write path.
- A CMS or database.
- Sending email or a contact form.
- Analytics, tracking, or third-party scripts.
- Publishing a phone number or street address.
- Naming private repositories.
- Deployment to a live host or any `git push`.

## 12. Open questions for Scott

1. **Email:** leave it out for now, use `scott@rentonsoftworks.com` (from the
   AI resume), or use another address? The data format supports `email=`, and
   the view renders it only when set.
2. **Project wording:** the plan uses README facts. Is there any claim that
   should be softened or emphasized?
3. **Harvey naming:** the public branch documents the `goyave` tablet
   (SM-T113/SM-T116). Is it acceptable to name that device on the public site,
   or should the page say only "ARMv7 tablet bring-up"?
4. **Deployment target:** root of a domain, or a subpath? Root is assumed.
5. **JSON endpoint:** keep `/api/resume.json` as a public artifact, or make the
   site HTML-only?

## 13. Acceptance criteria

- `dotnet build -c Release -warnaserror` succeeds on .NET 10.
- `dotnet test -c Release` passes.
- `dotnet run --project OnlineResume -c Release -- --prerender dist` produces a
  complete static site with no broken internal links.
- The rendered site and `data/resume.tab` contain no phone number and no street
  address.
- All eleven project entries have a page with factual, README-derived content.
- The only external content dependencies are links to public repositories and
  profile pages; no CDN assets.
- The old Azure/Autofac/upload code is gone.
- `git status` is clean after each commit, and no commit is pushed.
