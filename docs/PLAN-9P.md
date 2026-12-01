# PLAN: the resume as a 9P file tree

Status: proposed; documentation only. No site code in this step.

## 1. Direction

The resume site becomes a read-only 9P file tree, and the site becomes a 9P
client of that tree. The same tree feeds:

- the build-time static prerender (plain HTML, no JavaScript required),
- the first interactive Blazor WebAssembly island: a visible 9P inspector and
  optional `ls`/`cat`/`cd` shell,
- a later optional real 9P export from one of Scott's machines.

The `.tab` files remain the only source of truth:

```text
data/resume.tab   18.2 KB
data/github.tab   52.4 KB
data/nuget.tab     2.8 KB
                  --------
                  73.4 KB raw
```

No content is copied into the 9P tree source. The tree is built in memory from
the parsed `.tab` records.

## 2. The tree

### 2.1 Layout

Root: `/resume`.

```text
/resume/name
/resume/contact
/resume/summary

/resume/skills/<n>/name
/resume/skills/<n>/items

/resume/experience/<n>/title
/resume/experience/<n>/org
/resume/experience/<n>/dates
/resume/experience/<n>/text

/resume/education/<n>/institution
/resume/education/<n>/credential
/resume/education/<n>/dates
/resume/education/<n>/text

/resume/certifications/<n>/name
/resume/certifications/<n>/issuer
/resume/certifications/<n>/id
/resume/certifications/<n>/date

/resume/projects/<slug>/name
/resume/projects/<slug>/tagline
/resume/projects/<slug>/paragraph
/resume/projects/<slug>/highlight
/resume/projects/<slug>/repo
/resume/projects/<slug>/link/<n>
/resume/projects/<slug>/callout
/resume/projects/<slug>/limitation

/resume/packages/headline
/resume/packages/as_of
/resume/packages/<group>/name
/resume/packages/<group>/version
/resume/packages/<group>/description
/resume/packages/<id>/package
/resume/packages/<id>/version
/resume/packages/<id>/downloads
/resume/packages/<id>/url

/resume/github/as_of
/resume/github/<repo>/name
/resume/github/<repo>/summary
/resume/github/<repo>/stars
/resume/github/<repo>/updated
/resume/github/<repo>/language
/resume/github/<repo>/description
/resume/github/<repo>/readme
/resume/github/<repo>/commit/<n>
```

Notes:

- Repeated values are newline-separated text files:
  `paragraph`, `highlight`, `limitation`, `callout`, `items`, `text`,
  `readme`, and `commit/<n>`.
- `contact` contains only region, GitHub, and LinkedIn. It contains no email,
  street address, or phone number; the existing sensitive-content guard still
  runs before the tree is built.
- Project links are `label|https://url`, one per `link/<n>` file.
- Package IDs, project slugs, and repo names are validated before being used as
  path segments. No `/`, `..`, or control characters can enter a path.
- `packages/headline` is the rendered `27 NuGet packages, 17,000+ downloads`
  text; the underlying numbers remain files under the profile.
- The tree is read-only: directories `0555`, files `0444`.

### 2.2 Metadata and identity

- Each node has a stable qid path derived from SHA-256 of the canonical
  `/resume/...` path (first 8 bytes), qid type `QTDIR` or `QTFILE`, and qid
  version `0` for immutable content.
- File length is the UTF-8 byte length of the value.
- mtime is fixed and deterministic: the data snapshot date (`as_of`) or the
  repository `last_push` date. No build clock enters the tree, so qids, mtimes,
  and prerendered HTML are reproducible.
- `msize` starts at 8192 and may be raised to 65536. Clients must loop reads
  until the returned count is zero or the expected length is consumed.
- Directory reads return canonical 9P stat entries in sorted name order.

### 2.3 Builder

New shared project:

```text
OnlineResume.NineP/OnlineResume.NineP.csproj   net10.0
  TabSnapshot.cs          parsed .tab records, no site dependency
  NinePTreeBuilder.cs     .tab -> immutable tree
  NinePTree.cs            node table, path -> node
  NinePNode.cs            file/dir metadata + payload
  NinePResumeReader.cs    tree -> existing IResume / GitHubData / NuGetData
  InMemoryNinePServer.cs  read-only 9P2000 dispatcher
  DuplexPipeStream.cs     client/server transport pair
  NinePMessageTap.cs      decoded T/R frames
  NinePCommandShell.cs    ls/cat/cd/pwd parser
```

The existing `ResumeDataLoader`, `GitHubDataLoader`, and `NuGetDataLoader`
remain; their validated models feed the tree builder. They do not read the
9P tree. This avoids a circular dependency and keeps the `.tab` parser as the
authority.

## 3. The server

### 3.1 Package compatibility under Blazor WebAssembly

Checked against the local `kiljoy001/NinePSharp` 0.2.5 reference clone:

| Package | WASM use | Finding |
| --- | --- | --- |
| `NinePSharp` | Yes | Message types, constants, serialization; only `Plan9.Utf` and `System.IO.Hashing` dependencies. |
| `NinePSharp.Parser` | Yes, test | F# parser; pulls FSharp.Core. Verify trimming and startup size. |
| `NinePSharp.Client` | Yes, with a constraint | `NinePSequentialClient(Stream)` uses `Stream`, `SemaphoreSlim`, `System.IO.Pipelines`; no sockets. `NinePClient` also has a `Stream` constructor but references `TcpClient`/`System.Net.Sockets` and uses `Task.Run`. Use the sequential client in the browser. |
| `NinePSharp.Server.Abstractions` | Yes, partial | In-memory `NinePFile`/`NinePDir` are usable. Avoid `LocalFile`/`LocalDir` (FileStream/File APIs). The package references `Microsoft.Extensions.Configuration.Abstractions`. |
| `NinePSharp.Server` | No | Hosting, `TcpListener`, `SslStream`, X509, `Microsoft.Extensions.Hosting`; keep for the optional real TCP server only. |
| `NinePSharp.Namespaces*`, `*.Orleans*`, `*.Authorization`, `PowerShell` | No | Server/host dependencies; not needed by the browser tree. |

The plan should not claim that `NinePSharp.Server` runs in the browser. The
in-memory server is a small read-only implementation using the core message
types and, where practical, `NinePSharp.Server.Abstractions` nodes.

### 3.2 In-memory transport

A real 9P2000 byte stream, not a shortcut API:

```text
client NinePSequentialClient
        |
   DuplexPipeStream
        |
  client->server Pipe   server->client Pipe
        |
  InMemoryNinePServer frame loop
```

- `DuplexPipeStream` implements `Stream` over two `System.IO.Pipelines.Pipe`
  instances: client writes to `c2s.Writer`, server reads `c2s.Reader`; server
  writes `s2c.Writer`, client reads `s2c.Reader`.
- The server loop reads the 4-byte little-endian frame size, then type/tag, and
  dispatches the real `NinePSharp` message objects.
- A tap sits at frame boundaries and records direction, type, tag, fid, path,
  offset, count, and a bounded payload preview for the inspector.
- No `TcpClient`, `Socket`, `SslStream`, or network loopback is involved in
  WASM or in the static prerender.
- `Task.Run` is not used in the browser path. The sequential client and frame
  loop are async and single-threaded.

Supported read-only subset:

```text
Tversion / Rversion
Tattach  / Rattach
Twalk    / Rwalk
Topen    / Ropen
Tread    / Rread
Tclunk   / Rclunk
Tstat    / Rstat
Tflush   / Rflush
```

Writes, creates, removes, and auth are rejected with `Rerror` (or omitted with a
clear error). The tree has no write path.

### 3.3 Static prerender

The same `InMemoryNinePServer` and tree are instantiated in the server process
before static prerender. `NinePResumeReader` walks and reads the tree and
returns the existing `IResume`, `GitHubData`, and `NuGetData` shapes. The
current Razor pages stay largely unchanged; their data now comes through 9P
reads instead of direct `.tab` loading.

`StaticSiteGenerator` continues to start the real static-SSR pipeline on
loopback and crawl routes. The 9P server is in-process; the loopback HTTP hop
is only the existing prerender mechanism. No real 9P socket is opened.

The generator additionally copies:

- `data/resume.tab`, `data/github.tab`, `data/nuget.tab` to `dist/data/` for
  the WASM island,
- the Blazor WebAssembly `_framework` assets and client assemblies only when
  the `/9p` page is built.

## 4. The client side

### 4.1 Components

New `OnlineResume.Client` Blazor WebAssembly project:

```text
OnlineResume.Client/OnlineResume.Client.csproj
  Program.cs
  Pages/NinePPlayground.razor       @page "/9p"
  Components/NinePInspector.razor   visible T/R message panel
  Components/NinePMessageRow.razor  decoded message row
  Components/NinePTreeView.razor    clickable tree
  Components/NinePShell.razor       ls/cat/cd/pwd
  Services/ClientNinePSession.cs    fetch .tab, build tree, start server
  Services/NinePTreeReader.cs       walk/open/read through NinePSharp.Client
```

The main app becomes a Blazor Web App with one interactive WebAssembly island:

```text
OnlineResume/Components/App.razor       script only on /9p
OnlineResume.Client/Pages/NinePPlayground.razor
  @rendermode InteractiveWebAssembly
```

The island loads on `/9p` only. A small "Open 9P inspector" link on static pages
navigates there; content pages do not load `blazor.web.js` or WASM. If Scott
wants an inspector drawer on every page, plan for a lazy `IntersectionObserver`
placeholder so initial page weight stays zero until opened.

### 4.2 Data flow

1. The browser fetches `data/resume.tab`, `data/github.tab`, and
   `data/nuget.tab` from the same static origin (about 73 KB raw, roughly
   20 KB Brotli).
2. `TabSnapshot` parses the records; `NinePTreeBuilder` builds the same tree as
   the server.
3. `InMemoryNinePServer` starts over `DuplexPipeStream`.
4. `NinePSharp.Client.NinePSequentialClient` negotiates `9P2000`, attaches, and
   walks/reads paths.
5. The tree view, inspector, and shell all use the same client and tree.

The WASM island never calls GitHub, NuGet, or the local model. It reads only the
checked-in snapshot files and the in-memory 9P server.

### 4.3 Inspector

The inspector shows, live and decoded:

- direction (`T`/`R`), type name, tag, fid, newfid, path, offset, count, size,
  and error string;
- a short payload preview (for example a `Twalk` name list or a `Rread` text
  prefix);
- the client operation that caused it (`walk`, `open`, `read`, `clunk`,
  `stat`);
- T/R tag matching and latency.

It is a real panel, not a console log. The panel should be visible on `/9p`
and testable without a browser.

### 4.4 Shell

`ls`, `cat`, `cd`, `pwd` over the same client. No writes, no `exec`, no host
file access. `cd ..` is clamped at `/resume`; `cat` reads a file by repeated
`Tread`; `ls` reads directory entries. Unknown commands explain the supported
set.

## 5. Prerender and static hosting

### 5.1 What stays static

- `/`, `/projects/`, `/projects/<slug>/`, `/github/`, `/api/resume.json`:
  plain prerendered HTML/JSON, no JavaScript required.
- `/9p`: static HTML shell plus the WASM island.
- No runtime 9P server is required for the public site.

### 5.2 No-JS behavior

All resume content remains readable without JavaScript. `/9p` renders a static
tree index and a note that the live inspector and shell require WebAssembly.
Crawlers see the same resume/project text as today.

### 5.3 WASM weight per page

Estimates before implementation; confirm with a Release publish and Brotli:

| Route | WASM initial | Notes |
| --- | ---: | --- |
| `/` | 0 KB | static HTML only |
| `/projects/` | 0 KB | static HTML only |
| `/projects/<slug>/` | 0 KB | static HTML only |
| `/github/` | 0 KB | static HTML only |
| `/api/resume.json` | 0 KB | static JSON |
| `/9p` | ~3.0–4.5 MB compressed | .NET WASM runtime + FSharp.Core + NinePSharp client/parser + tree/inspector; budget 5 MB |

The `.tab` payload for `/9p` is ~20 KB Brotli. If the inspector is added as a
lazy drawer on other pages, initial weight remains 0 and the same ~3–4.5 MB is
paid only when opened.

### 5.4 Hosting

Target is still GitHub Pages or Cloudflare Pages at the domain root:

- `dist/` contains HTML, CSS, JSON, `data/*.tab`, and the WASM `_framework`
  files needed by `/9p`.
- Ensure correct MIME types for `.wasm`, `.dll`, `.dat`, `.json`, `.tab`.
- Prefer a host that serves Brotli/gzip; otherwise budget the uncompressed
  size.
- No COOP/COEP requirement for single-threaded WASM.
- The current audit must be updated: content pages must have no
  `blazor.web.js`; `/9p` may reference it and `_framework`.
- If Blazor Web App + static-host islands proves unreliable, fallback is a
  standalone Blazor WebAssembly app mounted at `/9p/` (iframe or direct route)
  that uses the same shared `OnlineResume.NineP` library.

## 6. Optional later: real 9P export

A small `OnlineResume.NinePServer` host can serve the same tree over TCP for
mounting from 9front:

```rc
mount -c tcp!host!5640 /n/resume
ls /n/resume
cat /n/resume/projects/fog/paragraph
```

Open question for Scott:

- no auth on a read-only LAN service, or Dp9ik from the start?
- which machine hosts it, which port, firewall/VPN exposure?
- keep it off until the static tree and inspector are stable.

## 7. Test plan

### 7.1 Tree mapping round trip

- Build the tree from the checked-in `.tab` files.
- For every mapped path, read through the real in-memory 9P client and compare
  the UTF-8 text to the source record value.
- Cover repeated fields, missing optional fields, slugs with dots/dashes,
  package IDs, project links, empty lists, and embedded newlines.
- Assert no phone number, street address, or `mailto:` appears in any tree file.
- Assert qid path, length, mode, and mtime are stable across two builds.

### 7.2 9P conformance

- Use `NinePSharp.Parser` to parse every emitted T/R frame.
- Assert type, tag, fid, newfid, msize, and payload round-trip.
- Test `Tversion` negotiation (`9P2000`), `Tattach`, `Twalk` with zero and many
  names, `Topen`, `Tread` at offsets and split boundaries, `Tclunk`, `Tstat`,
  `Tflush`, and `Rerror` for writes/unknown paths.
- Reject malformed frame lengths and duplicate tags.
- Test the inspector tap sees exactly the frames the client sent, no synthetic
  rows.

### 7.3 Prerender identity

- Build/prender with the WASM island enabled and disabled.
- Compare the main-content HTML/text for every route; the resume and project
  pages must be identical.
- Assert content pages contain no `_framework`, no `blazor.web.js`, and no WASM
  boot markers.
- Assert `/9p` has a no-JS fallback and the island marker.
- Optional browser smoke test with JavaScript disabled: every static page still
  renders its text.

### 7.4 Size budgets

- `/9p` compressed WASM + app + data ≤ 5 MB.
- Every non-`/9p` page: 0 WASM, 0 `blazor.web.js`, no `_framework` request.
- Static `dist/` remains under an agreed cap (current `dist` is 284 KB; the WASM
  subtree is the expected growth).
- The build fails if a budget is exceeded.

### 7.5 Existing suite

- All current 103 tests must keep passing.
- New bUnit tests render the inspector, tree view, and shell against a fake
  tap/client that feeds real 9P frames.
- The existing contact/accessibility audit extends to the 9P tree and `/9p`.

## 8. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| `NinePSharp.Server` is not WASM-safe | Blocks browser server | Use the small read-only in-memory server over `NinePSharp` core; keep `NinePSharp.Server` for the optional TCP host. |
| `NinePSharp.Client` includes socket code (`TcpClient`) | Trim/link warnings, size | Use `NinePSequentialClient(Stream)`; measure trimming; if needed, propose a stream-only client package. |
| F# parser + FSharp.Core in WASM | Startup and download size | Include in the 5 MB budget; test trimming/AOT; keep the parser out of the static pages. |
| Blazor Web App static + WASM island on a static host | `/9p` fails to boot | Prove with a Release publish early; fallback standalone `/9p` app or iframe. |
| 9P2000 vs 9P2000.L mismatch | Client mount/read failures | Standardize on 9P2000 for the in-memory tree; test with `NinePSequentialClient`; document the dialect. |
| Long values exceed `msize` | Truncated/incorrect reads | Loop `Tread`; test boundaries at 8192/65536; assert full payload. |
| Tree and `IResume` models diverge | Wrong page text | Round-trip tests from `.tab` through 9P to `IResume` and HTML. |
| Qid/mtime instability | Broken caches, noisy diffs | Hash canonical paths; use data dates, never build time. |
| WASM size creep | Poor `/9p` experience | Budget 5 MB; measure Brotli; no inspector on content pages. |
| Static-host MIME/compression | WASM fails or is large | Document required MIME; test GitHub Pages/Cloudflare Pages; serve `.br` where supported. |
| Remote 9P exposure | Unauthorized reads | Keep off by default; decide no-auth read-only on LAN vs Dp9ik. |

## 9. Implementation slices (after approval)

1. Add `OnlineResume.NineP` tree model/builder and round-trip tests; no UI.
2. Add the in-memory 9P server, duplex pipe transport, tap, and conformance
   tests.
3. Replace direct `IResume` loading with `NinePResumeReader` in prerender;
   prove HTML identity and keep all existing tests green.
4. Add the Blazor WebAssembly client project, `/9p` inspector, tree view, and
   shell; test with bUnit and a real frame tap.
5. Add WASM asset copying, static-host checks, size budgets, no-JS fallback,
   and update the local audit.
6. Only then consider the optional real 9P TCP host and its auth decision.

## 10. Open decisions for Scott

1. **Inspector placement:** dedicated `/9p` page only (recommended) or a lazy
   drawer on every page?
2. **WASM budget:** accept ~3–4.5 MB compressed on `/9p` with a 5 MB cap, or
   trim features/packages to go smaller?
3. **9P dialect:** 9P2000 only (recommended for the in-memory tree), or add
   9P2000.L support later?
4. **Hosting shape:** Blazor Web App WebAssembly island in the static site, or
   a standalone `/9p/` WASM app if the island cannot be prerendered/static-hosted
   reliably?
5. **Tree names:** is the proposed `/resume/...` layout final, including
   `skills`, `education`, `certifications`, `link/<n>`, and `callout`?
6. **Remote 9P later:** no auth on a read-only LAN service, or Dp9ik from the
   start? Which machine and port? Keep it disabled until decided.
7. **`/api/resume.json`:** keep it (already approved) and derive it from the
   tree, or replace it with `/resume` 9P reads only?
8. **No-JS `/9p`:** is a static tree index plus “inspector requires
   WebAssembly” acceptable?
