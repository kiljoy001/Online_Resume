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
- The site is **Blazor**.
- Keep the C# model names and intent: `IResume`, `ResumeSkill`,
  `ResumeTextBlock`. The old controllers' intent (serve the resume and project
  pages) is preserved as Blazor page components.
- Drop Azure Key Vault, Azure Blob upload, and Autofac.
- Keep all content in **one** data file that the LaTeX resume repository can
  consume later.
- Put **no street address and no phone number** in the site or the data file.
  City/region is allowed. Email is supported but left unset until Scott
  decides which address to publish.
- Output must be deployable as a prerendered static site or a small container.
- Test components with **bUnit, written first**.
- Never push. Local commits only.
- Do not use the GitHub CLI. Public reference repositories are cloned read-only
  with plain `git` into the git-ignored `.ref/` directory.

## 2. Hosting model: Blazor static SSR, prerendered for static deployment

The site uses a **Blazor Web App with static server-side rendering (static
SSR)**. It does **not** use Blazor WebAssembly, Interactive Server, or
Interactive Auto.

How it works:

- Pages are ordinary Razor components (`.razor`) with `@page` routes.
- `AddRazorComponents()` and `MapRazorComponents<App>()` serve them through
  the ASP.NET Core endpoint pipeline.
- No component declares `@rendermode`. There is no SignalR circuit, no
  WebAssembly runtime, and no client-side component execution.
- At build time the app is started on loopback, every route is requested, and
  the returned HTML is written to `dist/`. That is the **prerender** step.
- `dist/` is deployed to any static host. `dotnet run` serves the same
  components dynamically for local development.

Why this model:

- The resume has no client-side state. Interactivity would add cost without
  adding capability.
- Static SSR produces complete HTML: fast first paint, clean printing,
  search-engine friendly, and readable with JavaScript disabled.
- Blazor WebAssembly would ship the .NET runtime and app assemblies to every
  visitor, add startup time, and require JavaScript for content that is
  entirely static. It is the wrong trade-off for a resume.
- Static SSR keeps the Blazor component model and bUnit testing without
  committing to a browser runtime.
- Build-time prerendering gives the cheapest deployment: no server process,
  no TLS termination in the app, no patching, and no runtime attack surface
  beyond the static files.

Terminology: "prerender" here means running the static SSR endpoints at build
time and saving the HTML. It is not Blazor's interactive-WASM prerender
feature, because there is no interactive render mode.

A small `nginx:alpine` container is included as optional packaging. It only
serves `dist/`; it is not a second architecture.

## 3. Decisions at a glance

| Area | Decision |
| --- | --- |
| Runtime / SDK | .NET 10 (`net10.0`), C# 14 |
| UI | Blazor Web App, Razor components |
| Render mode | Static SSR only; no interactive render mode |
| Client runtime | None; no Blazor WebAssembly, no `blazor.web.js` |
| DI | Built-in `Microsoft.Extensions.DependencyInjection` |
| Content format | Plan 9 `ndb`-style `key=value` table: `data/resume.tab` |
| Build output | Prerendered HTML in `dist/` |
| Primary deployment | Static files on any web server or CDN |
| Optional packaging | Multi-stage Dockerfile ending in `nginx:alpine` |
| Tests | xUnit v3 + bUnit 2.x, component tests written first |
| JavaScript | None required; CSS-only presentation |
| External assets | None; no CDN fonts or scripts |

## 4. Stack and why

### Blazor components instead of MVC

The old `ViewResumeController` existed to return the resume view. That intent
becomes `Components/Pages/ResumePage.razor`. Project pages become
`Projects.razor` and `Project.razor`. The upload controller is removed
entirely.

The shared model stays in C# and is injected into components:

- `IResume` / `Resume`
- `IResumeSkill` / `ResumeSkill`
- `IResumeTextBlock` / `ResumeTextBlock`
- `IResumeProject` / `ResumeProject`

There are no MVC controllers. A minimal API endpoint may still expose
`/api/resume.json`; that is data export, not page rendering.

### .NET 10 and built-in DI

The app uses `WebApplication.CreateBuilder`, `AddRazorComponents`, and
`MapRazorComponents<App>`. One singleton data repository and one loader are
registered in the built-in container. Autofac, Key Vault configuration, and
Blob storage packages are removed. The app has no secrets and needs no
`UserSecretsId`.

### What is removed

- `Controllers/UploadResumeController.cs` and the Blob upload interface/class.
- `Utility/IOCContainers.cs` (empty Autofac placeholder).
- `Utility/UploadToBlob.cs` and `Interfaces/UploadInterface/IUploadToBlob.cs`.
- Key Vault configuration in `Program.cs`.
- Autofac, Azure Identity/Storage, Newtonsoft.Json, and MVC code-generation
  package references.
- The IIS Express / Web Deploy publish profile and `libman.json`.
- The MSTest placeholder test project (replaced with xUnit + bUnit).
- `IResume.PhoneNumber`; no phone number is carried anywhere.
- `Startup.cs`; replaced by modern `Program.cs` hosting.

## 5. Planned repository layout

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
│   ├── Components/
│   │   ├── App.razor             # HTML document, HeadOutlet, Routes
│   │   ├── Routes.razor          # Router + NotFound
│   │   ├── _Imports.razor
│   │   ├── Layout/MainLayout.razor
│   │   ├── Layout/SiteHeader.razor
│   │   ├── Layout/SiteFooter.razor
│   │   ├── Pages/ResumePage.razor
│   │   ├── Pages/Projects.razor
│   │   ├── Pages/Project.razor
│   │   ├── Pages/NotFound.razor
│   │   └── Shared/{ProjectCard,SectionHeading,SkillList,TextBlock}.razor
│   ├── Content/
│   │   ├── TabTable.cs           # generic ndb-style parser
│   │   └── ResumeDataLoader.cs   # tab records -> model, validation
│   ├── Prerender/
│   │   └── StaticSiteGenerator.cs
│   ├── Interfaces/
│   │   ├── IResume.cs
│   │   ├── ResumeParts/IResumeSkill.cs
│   │   ├── ResumeParts/IResumeTextBlock.cs
│   │   └── ResumeParts/IResumeProject.cs
│   ├── Models/
│   │   ├── Resume.cs
│   │   └── ResumeParts/{ResumeSkill,ResumeTextBlock,ResumeProject}.cs
│   └── wwwroot/site.css
├── OnlineResume.Tests/
│   ├── OnlineResume.Tests.csproj
│   ├── ParserTests.cs
│   ├── ContentTests.cs
│   ├── ResumePageTests.cs
│   ├── ProjectsPageTests.cs
│   ├── ProjectPageTests.cs
│   ├── LayoutTests.cs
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

## 6. Content model

### 6.1 One data file: `data/resume.tab`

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
	kind=software
	language=C# / .NET 10
	status=Active
	repo=https://github.com/kiljoy001/Fog
	featured=true
	paragraph=Fog is a distributed, fault-tolerant Plan 9-style runtime ...
	highlight=Microsoft Orleans virtual actors provide a single system image ...
	limitation=Native driver coverage is separate from the LKL driver-host path.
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
| `project` | `slug`, `name`, `tagline`, `repo` | `kind` (`software` or `hardware`), `language`, `status`, `period`, `featured`, repeated `paragraph`, repeated `highlight`, repeated `limitation` |

Validation rules:

- exactly one `profile` record;
- at least one skill, experience, education, and project record;
- project slugs are unique, lowercase, and `[a-z0-9-]+`;
- every project has a repository URL and at least one paragraph;
- `kind`, when present, is `software` or `hardware`; absent means `software`;
- every `hardware` project has at least one `limitation` record;
- unknown keys are errors (typos should not silently disappear);
- empty required values are errors;
- the parser reports the file name and line number;
- the parser rejects `phone`, `address`, `street`, and similar keys by policy,
  so the forbidden data cannot be reintroduced by accident.

The last rule is a guard, not a general-purpose field restriction: the data
loader explicitly rejects contact fields that the site must not publish.

### 6.2 C# model mapping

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
  `Tagline`, `Kind` (`Software` or `Hardware`), `RepositoryUrl`, `Language`,
  `Status`, `Period`, `Paragraphs`, `Highlights`, `Limitations`, and
  `Featured`.

`IResume.PhoneNumber` is removed. The site has no property that can hold a
phone number.

The data loader returns a fully validated `IResume` singleton. Startup fails
fast with a readable error if the data file is missing or invalid.

### 6.3 Content sources and exclusions

- Experience, skills, education, and certifications come from
  `.ref/resume/tech_resume_ai_honest.tex` (read-only reference clone).
- `.ref/resume/cv.tex` is an older food-service resume. It is used only to
  identify the old street address and phone number that must **not** appear.
  None of its content is copied.
- Project text is paraphrased from each public repository's README, with the
  repository linked on the page. Claims are kept as claims (for example, "the
  README reports over 1,600 tests"), not invented metrics.
- No private repository names are published. The two Harvey hardware projects
  are described from the public `kiljoy001/harvey-danger` `arm32-port` branch,
  its public `ports/goyave` and LKL documentation, and the public
  `kiljoy001/focaltech-ft8009-isa` repository.
- The `ports/goyave` README is Phase 0 and says no device is attached. Scott's
  later device results supersede that line for the site: the 32-bit ARM port
  booted on discarded tablets and the Melfas touch path works. The page will
  describe those later results while keeping the incomplete parts explicit.

Reference repositories are cloned with plain `git`, not the GitHub CLI:

```sh
git clone --depth 1 --single-branch https://github.com/kiljoy001/<repo> .ref/<repo>
```

`9mint` uses its `9mint` branch. `harvey-danger` uses a sparse checkout of
`ports/goyave`, `doc/drivers`, and the ARM64/LKL build files from the public
`arm32-port` branch. `focaltech-ft8009-isa` is cloned in full. `.ref/` is
git-ignored and is never committed.

## 7. Pages, routes, and components

| Route | Component | Content |
| --- | --- | --- |
| `/` | `Pages/ResumePage.razor` | Full resume: header, summary, skills, experience, education/certifications, selected software projects, a hardware bring-up subsection with both Harvey projects, contact links |
| `/projects` | `Pages/Projects.razor` | All projects grouped into Software and Hardware bring-up, with tagline, language, status, repo link |
| `/projects/{Slug}` | `Pages/Project.razor` | One project: summary, factual paragraphs, highlights, a "Current limits" section when `limitation` records exist, repository link, back link |
| `/not-found` | `Pages/NotFound.razor` | Not-found content; prerendered as `404.html` |
| `/api/resume.json` | minimal API | The same resume model as JSON, for reuse and testing |
| `/robots.txt` | generated | Allow all; sitemap only if `SITE_BASE_URL` is configured |
| `/sitemap.xml` | generated when `SITE_BASE_URL` is set | Absolute URLs for all pages |

`Pages/Project.razor` receives `[Parameter] public string Slug { get; set; }`.
If the slug is unknown, it renders the not-found component instead of throwing.
Unknown `/projects/{slug}` produces a 404 in the static host via `404.html`.

The HTML pages use directory-style URLs (`/projects/fog/`) so the prerendered
output is `projects/fog/index.html`.

### Design and accessibility

- One semantic layout: skip link, header, `<main>`, footer, `<nav>`.
- Responsive single-column reading layout, max line length around 72ch.
- System font stack; no external fonts.
- Dark/light colors via `prefers-color-scheme`.
- Visible focus styles and keyboard-friendly links.
- Print stylesheet that hides navigation and expands all content for a clean
  paper/PDF print of the resume.
- Project pages include the repository URL as visible text as well as a link.
- Hardware projects carry a visible "Hardware bring-up" label; the projects
  page groups software and hardware separately.
- No JavaScript required for any page. The `_framework/blazor.web.js` script is
  not referenced; navigation is ordinary anchor navigation.

## 8. Project content plan

Each project gets a page and a row in `data/resume.tab`. Descriptions below are
the intended facts to expand from the READMEs and, for the two hardware
projects, Scott's later device results.

| Project | Source | Page focus |
| --- | --- | --- |
| **Fog** | `.ref/Fog/README.md` | Distributed Plan 9-style runtime on .NET 10 + Orleans; single system image inside a cluster, 9P2000 outside; gefs copy-on-write storage with Tendermint BFT; BDD, Coyote, and Stryker mutation testing (README reports 1,600+ tests). |
| **NinePSharp** | `.ref/NinePSharp/README.md` | Modular .NET 9P toolkit and server; F# parser; namespace/Orleans adapters; NuGet packages; BDD/xUnit/FsCheck, coverage and mutation gates. |
| **dp9ik.net** | `.ref/dp9ik.net/README.md` | Managed .NET implementation of 9front dp9ik: AuthPAK/SPAKE2-EE over Ed448, p9any client/server, form 1 and form 0 tickets, TLS-PSK; BouncyCastle, no native code. |
| **go-dp9ik** | `.ref/go-dp9ik/README.md` | Go library for dp9ik using CGo around drawterm's C crypto; low-level protocol plus reusable `p9auth` server verifier; tested against a live 9front auth server. Not a standalone auth server. |
| **factotum-dp9ik** | `.ref/factotum-dp9ik/README.md` | Standalone plan9port factotum with dp9ik support, extracted from plan9port PR #786; statically built `factotum`, `passwd`, `netkey`; p9sk1 and dp9ik. |
| **libtab** | `.ref/libtab/README.md` | Plan 9 `ndb`-syntax tabular storage in C; content-addressed rows, hashed/signed cells via Monocypher, streaming writer, example/property/sanitizer tests; Go and Python bindings. |
| **vtfs** | `.ref/vtfs/README.md` | 9P file server exposing a persistent `rc` terminal as files (`input`, `screen`, `ctl`, `status`); quiescence contract; MCP client; no pty, no per-command exec. |
| **rcpud** | `.ref/rcpud/README.md` | 9P-native remote shell and graphics daemon for Linux; drawterm cpu protocol, dp9ik auth through factotum, TLS-PSK, exportfs namespace, wsysmsg graphics (graphics path still WIP). |
| **objective-9c** | `.ref/objective-9c/README.md` and `CHANGELOG.md` | `o9` language that transpiles to Plan 9 C; CSP actors, 9P method facade, `.tab` data, namespace shaping; v0.4.0 on 9front; native end-to-end tests. |
| **9mint** | `.ref/9mint/README.md` and `PLAN9.md` | Maintained fork of Tendermint Core v0.34.24 with native Plan 9/9front support; committed vendor tree and five dependency patches; builds and runs on 9front amd64; engine/ABCI/RPC unchanged. |
| **Harvey on Samsung Galaxy Tab E Lite / Tab 3 Lite** (`harvey-goyave`) | `.ref/harvey-danger/ports/goyave/README.md`, `docs/hardware.md`, plus Scott's later device results | New 32-bit ARM (ARMv7-A) Harvey port on discarded SM-T113/SM-T116 tablets: Spreadtrum SC8830, 4x Cortex-A7, 1 GB RAM. The device has no UART, so the screen is the only output. Boot was fixed by cleaning the page table to memory before enabling the MMU, because the bootloader hands over with caches on. The Melfas MMS-449 touch controller was brought up from the vendor sources and reverse-engineered firmware; multi-touch works. The PMIC/ADI rail, I2C, and GPIO were brought up. Kernel sanitizers (UBSan, stack protector, pool poisoning) were used to hunt faults on the device. Status: incremental bring-up, not a complete port. |
| **Harvey on Motorola Moto G** (`harvey-borneo`) | `.ref/harvey-danger/doc/drivers/lkl.md`, `.ref/focaltech-ft8009-isa/README.md` | Harvey boots on the Motorola Moto G (borneo, Qualcomm SM6115). Linux drivers are hosted through LKL (Linux Kernel Library) behind 9P as the first step before native drivers. The FocalTech FT8009 touch MCU's undocumented instruction set was reconstructed, with a Ghidra SLEIGH processor module published at `kiljoy001/focaltech-ft8009-isa`; its README reports 0 unknown `.w` instructions across 27,283 disassembled instructions and 401 functions in slot A. Status: LKL hosting is the first step; native drivers and a complete phone port are not claimed. |

The two Harvey pages will state plainly what is done and what is not. The
tablet page will not imply a complete daily-driver port, and the phone page
will not imply native drivers or a finished phone port. Both pages will have a
"Current limits" section fed by `limitation` records.

Private repositories are not named. Before adding any private repository name
or private-project detail, the plan is to ask Scott.

## 9. Build and deploy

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

1. starts the real Blazor static-SSR pipeline on a loopback ephemeral port;
2. enumerates routes from the loaded `IResume` (not from a hand-maintained
   list);
3. fetches each route with `HttpClient`;
4. writes the response body to the matching `index.html` path;
5. copies `wwwroot` assets;
6. fails the process on any non-200 response or missing asset.

This keeps local preview and production on one rendering path.

### Static deployment

Upload `dist/` to any static host. Root-path deployment is assumed, so links
and assets use `/...` absolute paths. If the site must live under a subpath,
set `SITE_BASE_PATH` and adjust the link helper; this is documented as a known
limitation rather than silently guessed.

### Optional container

A multi-stage `Dockerfile` builds and prerenders with the .NET 10 SDK, then
copies `dist/` into `nginx:alpine`. `nginx.conf` adds:

- `try_files $uri $uri/ =404;`
- `error_page 404 /404.html;`
- long cache for static assets, short cache for HTML.

```sh
docker build -t online-resume .
docker run --rm -p 8080:80 online-resume
```

No CI workflow is added, because the repository is local-only and must never
push. The README documents the commands instead.

## 10. Tests (bUnit component tests first)

Test project: `OnlineResume.Tests`.

Packages:

- `Microsoft.NET.Test.Sdk`
- `xunit.v3` (4.x)
- `xunit.runner.visualstudio`
- `bunit` (2.15.x)
- `coverlet.collector` for coverage (optional, no threshold gate initially)

bUnit is the primary component test tool. It renders Razor components, supplies
services, and compares markup with semantic HTML diffing, so tests do not
depend on MVC test plumbing or a browser.

### Test groups

1. **Component tests** (written first)
   - `ResumePageTests`: render `Pages/ResumePage` with a known `IResume`; assert
     the name, headline, summary, every section heading, skills, jobs,
     education, certifications, selected software projects, and the hardware
     bring-up subsection containing both Harvey projects; assert no phone
     number or street address appears.
   - `ProjectsPageTests`: render `Pages/Projects`; assert the Software and
     Hardware bring-up groups, every project card, both Harvey entries, and
     each card's name, tagline, language, status, and repository link.
   - `ProjectPageTests`: render `Pages/Project` with `harvey-goyave` and
     `harvey-borneo`; assert the title, tagline, paragraphs, highlights,
     repository link, "Current limits" section, and back link. Render an
     unknown slug and assert the not-found content.
   - `LayoutTests`: render `Layout/MainLayout`; assert skip link, header, nav,
     `<main>`, footer, and current-page semantics.
   - `SnapshotTests`: use bUnit `MarkupMatches` against committed expected
     markup in `Snapshots/*.html` for the resume page, projects page, both
     hardware project pages, and the layout. bUnit's semantic comparison
     ignores insignificant whitespace.

2. **Parser tests** (`ParserTests.cs`)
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

3. **Content tests** (`ContentTests.cs`)
   - the real `data/resume.tab` loads and validates;
   - exactly one profile, at least one of each required section;
   - every project slug matches `[a-z0-9-]+` and is unique;
   - exactly two projects have `kind=hardware`: `harvey-goyave` and
     `harvey-borneo`;
   - both hardware projects have at least one `limitation` record;
   - every project has a repository URL and at least one paragraph;
   - the data file contains no phone number pattern and no street address
     pattern;
   - the required public projects from the brief are present, including the
     public `kiljoy001/focaltech-ft8009-isa` link for the FT8009 work.

4. **Prerender tests** (`PrerenderTests.cs`)
   - running the generator into a temp directory produces `index.html`,
     `projects/index.html`, every project page, `api/resume.json`, `404.html`,
     and `site.css`;
   - generated `index.html` contains the same content as the `/` response;
   - no generated page contains a phone number or street address;
   - every internal link in the generated HTML resolves to a generated file.

### TDD sequence

The test project and failing component tests are committed first, together
with only the minimal component shells and model types needed to compile them.
The next commits make the parser, model, and components pass. UI tests come
before the final layouts, and prerender tests come before the generator. Each
commit should leave `dotnet build` clean; test failures are expected only on
the red commit.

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

## 11. Implementation sequence

1. **Plan** — this file, plus `.ref/` and `dist/` in `.gitignore`. Commit.
2. **Tests first** — solution/project upgrade to .NET 10 Blazor, xUnit v3 +
   bUnit test project, component/parser/content/prerender tests, minimal
   component shells to compile. Commit (red where appropriate).
3. **Content and model** — `data/resume.tab`, ndb parser, loader, validation,
   model implementations. Commit (green).
4. **Blazor UI** — `App.razor`, layout, page components, shared components,
   CSS, 404. Commit (green).
5. **Prerender and packaging** — static generator, Dockerfile, nginx config,
   README. Commit (green).
6. **Cleanup and verification** — remove the 2.1 leftovers, run the full test
   suite and prerender, inspect the output, update README. Commit.

Commit subjects are plain and descriptive, with no co-author or tool
attribution lines. Nothing is pushed.

## 12. Out of scope

- File upload, Blob storage, Key Vault, authentication, or any write path.
- Blazor WebAssembly, Interactive Server, or any client-side render mode.
- A CMS or database.
- Sending email or a contact form.
- Analytics, tracking, or third-party scripts.
- Publishing a phone number or street address.
- Naming private repositories.
- Deployment to a live host or any `git push`.
- Any use of the GitHub CLI.

## 13. Open questions for Scott

1. **Email:** leave it out for now, use `scott@rentonsoftworks.com` (from the
   AI resume), or use another address? The data format supports `email=`, and
   the component renders it only when set.
2. **Project wording:** the plan uses README facts. Is there any claim that
   should be softened or emphasized?
3. **Hardware naming:** use the labels "Samsung Galaxy Tab E Lite / Tab 3 Lite
   (SM-T113/SM-T116)" and "Motorola Moto G (borneo, SM6115)" exactly? The
   FT8009 README calls the phone "Moto G Power 2021"; confirm the public label.
4. **Deployment target:** root of a domain, or a subpath? Root is assumed.
5. **JSON endpoint:** keep `/api/resume.json` as a public artifact, or make the
   site HTML-only?

## 14. Acceptance criteria

- `dotnet build -c Release -warnaserror` succeeds on .NET 10.
- `dotnet test -c Release` passes, including the bUnit component tests.
- `dotnet run --project OnlineResume -c Release -- --prerender dist` produces a
  complete static site with no broken internal links.
- The site uses Blazor static SSR only; no WebAssembly payload and no
  interactive circuit.
- The rendered site and `data/resume.tab` contain no phone number and no street
  address.
- All twelve project entries have a page with factual, README-derived content,
  including the two hardware bring-up projects in the projects section and on
  the resume.
- The two hardware pages state what is done and what is not; neither implies a
  complete port.
- The only external content dependencies are links to public repositories and
  profile pages; no CDN assets.
- The old Azure/Autofac/upload code is gone.
- `git status` is clean after each commit, and no commit is pushed.
