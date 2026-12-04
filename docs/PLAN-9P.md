# PLAN: the resume as a 9P file tree

Status: proposed; documentation only. No site code in this step.

## 1. Direction

The resume site becomes a read-only 9P file tree, and the site becomes a 9P
client of that tree. The implementation stack is **Blazor (.NET 10) plus
TypeScript compiled with `tsc` into the static output**. There is **no werc**
and **no heavy JavaScript framework** (no React, Vue, Svelte, Angular, etc.).

The same tree feeds:

- the build-time static prerender (plain HTML, no JavaScript required),
- the first interactive Blazor WebAssembly island: a visible 9P inspector, an
  interactive namespace graph, a terminal shell, and data-flow transitions,
- a later optional real 9P export from one of Scott's machines.

Blazor owns the 9P client, tree state, routing, and accessible content.
TypeScript owns the DOM/SVG visualizations and motion that make the protocol
legible. TypeScript is progressive enhancement only: it never holds content
that plain HTML does not already have.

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
- `contact` contains region, the public email
  `scott@rentonsoftworks.com`, GitHub, LinkedIn, and the website when present.
  Street addresses and phone numbers remain forbidden; the sensitive-content
  guard still runs before the tree is built.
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

## 4. The client side: Blazor + TypeScript

### 4.1 Responsibility split

- **Blazor** owns the 9P client, tree state, routing, content rendering, and
  accessible fallbacks.
- **TypeScript** owns DOM/SVG visualizations, animation, and keyboard handling
  for those visualizations. It contains no 9P protocol logic and no content.
- Static SSR pages are prerendered from the same tree. Only `/9p` loads the
  Blazor WebAssembly island; content pages remain plain HTML.
- No werc. No React/Vue/Svelte/Angular or other runtime UI framework.

### 4.2 TypeScript proposals: pick and justify

Ship in the first island:

- **(a) Live 9P inspector — selected.** The protocol is the subject, so the
  Tversion/Tattach/Twalk/Topen/Tread timeline with byte-level hex and decoded
  fields is the strongest first interaction. TypeScript owns the virtualized
  timeline, hex rendering, filtering, and animation; Blazor owns the frames.
- **(b) Namespace graph — selected.** The tree is spatial, and clicking a node
  that causes a real 9P walk makes the abstraction tangible. TypeScript draws
  an accessible SVG graph with deterministic layout; a node selection calls
  back into Blazor, which performs the walk/read and re-renders the page.
- **(d) Data-flow transitions — selected.** A short, subtle animation from the
  completed `Rread` row to the rendered text block shows the data path. It is
  CSS/TypeScript only and is disabled by `prefers-reduced-motion`.

- **(c) Terminal shell — selected.** `ls`, `cat`, `cd`, `walk`, and `stat`
  over the same tree, with rc-style prompts, history, and keyboard-first input.
  It is a second input model, so it ships with focused accessibility tests and
  a visible command help panel.

All four ship in the first interactive release.

### 4.3 Playground presentation

- The page has one `h1` and one explanation line. The tree is the hero, the
  terminal sits beside it on desktop, and the inspector is a closed
  `<details>` strip beneath both.
- Directories display a human label from the record (`project name`, company,
  school, certification, or skill) while the breadcrumb keeps the numeric path.
- `/resume` and `/resume/projects` start expanded; the first project (data
  order) is selected. Numeric collections start collapsed.
- On load the client performs a real 9P read of the selected project's tagline,
  so the output and inspector show Tversion/Tattach/Twalk/Topen/Tread before
  any click.
- The read output is inside the rc window; the tree and terminal share one
  current path and breadcrumb.

### 4.4 Projects and components

```text
OnlineResume.NineP/OnlineResume.NineP.csproj      shared net10.0
  NinePTreeBuilder.cs
  InMemoryNinePServer.cs
  DuplexPipeStream.cs
  NinePMessageTap.cs
  NinePResumeReader.cs

OnlineResume.Client/OnlineResume.Client.csproj    Blazor WebAssembly
  Program.cs
  Pages/NinePPlayground.razor       @page "/9p"
  Components/NinePInspector.razor
  Components/NinePMessageRow.razor
  Components/NinePNamespaceGraph.razor
  Components/NinePFlowSurface.razor
  Components/NinePTreeView.razor
  Components/NinePTerminal.razor
  Services/ClientNinePSession.cs    fetch .tab, build tree, start server
  Services/NinePTreeReader.cs       walk/open/read through NinePSharp.Client
  Interop/NinePInterop.cs           typed IJSObjectReference wrapper
  Interop/InteropContracts.cs       [JsonSerializable] DTOs

web/                                 TypeScript source
  package.json                       devDependency: typescript only
  package-lock.json
  tsconfig.json
  ts/contracts.ts
  ts/inspector.ts
  ts/graph.ts
  ts/flow.ts
  ts/interop.ts
  ts/terminal.ts
```

`tsc` emits `OnlineResume/wwwroot/js/ninep-interop.js`; the static generator
copies `js/` to `dist/js/`. The compiled JavaScript is generated, not
hand-edited.

### 4.4 Typed JavaScript interop

TypeScript exposes one module with typed entry points:

```ts
export interface NinePInterop {
  createInspector(el: HTMLElement, options: InspectorOptions): Promise<InspectorHandle>;
  createNamespaceGraph(el: HTMLElement, tree: TreeSnapshot, options: GraphOptions): Promise<GraphHandle>;
  animateRead(el: HTMLElement, flow: FlowEvent): Promise<void>;
  dispose(): Promise<void>;
}

export interface InspectorHandle {
  push(message: WireMessage): void;
  focusTag(tag: number): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}
```

C# side:

```text
OnlineResume.Client/Interop/NinePInterop.cs
  IJSObjectReference module
  InvokeAsync<InspectorHandle>("createInspector", element, options)
  DotNetObjectReference<NinePNodeCallback> for onNodeSelected(path)
  JsonSerializerContext for WireMessage, TreeSnapshot, FlowEvent
```

Contract rules:

- camelCase JSON on both sides; no reflection-based serialization in trimmed
  WASM.
- TypeScript `contracts.ts` is the checked-in description of the same DTOs;
  a test serializes representative C# DTOs and compares the JSON shape.
- `tsc --noEmit` is part of the build gate.
- TypeScript never parses or constructs 9P frames; it receives decoded records
  from the .NET tap.
- All events are explicit callbacks; no global mutable bridge.

### 4.5 Data flow

1. The browser fetches `data/resume.tab`, `data/github.tab`, and
   `data/nuget.tab` from the same static origin (about 73 KB raw, roughly
   20 KB Brotli).
2. `TabSnapshot` parses the records; `NinePTreeBuilder` builds the same tree as
   the server.
3. `InMemoryNinePServer` starts over `DuplexPipeStream`.
4. `NinePSharp.Client.NinePSequentialClient` negotiates `9P2000`, attaches, and
   walks/reads paths.
5. Blazor updates the rendered text; the tap emits a typed `WireMessage` to the
   TypeScript inspector and graph.
6. A completed read optionally triggers the TypeScript data-flow transition.

The WASM island never calls GitHub, NuGet, or the local model. It reads only the
checked-in snapshot files and the in-memory 9P server.

## 5. Prerender and static hosting

### 5.1 What stays static

- `/`, `/projects/`, `/projects/<slug>/`, `/github/`, `/api/resume.json`:
  plain prerendered HTML/JSON, no JavaScript required.
- `/9p`: static HTML shell plus the Blazor WebAssembly island and TypeScript
  enhancement.
- No runtime 9P server is required for the public site.

### 5.2 No-JS behavior

All resume content remains readable without JavaScript. `/9p` renders a short
protocol explanation and a note that the interactive file tree, terminal, and
inspector require WebAssembly. It does not ship a static file index. Crawlers
see the same resume and project text as today. No content is hidden behind a
loading spinner.

### 5.3 WASM and TypeScript weight per page

Estimates before implementation; confirm with a Release publish and Brotli:

| Route | WASM initial | TypeScript | Notes |
| --- | ---: | ---: | --- |
| `/` | 0 KB | 0 KB | static HTML only |
| `/projects/` | 0 KB | 0 KB | static HTML only |
| `/projects/<slug>/` | 0 KB | 0 KB | static HTML only |
| `/github/` | 0 KB | 0 KB | static HTML only |
| `/api/resume.json` | 0 KB | 0 KB | static JSON |
| `/9p` | ~3.0–4.5 MB compressed | ~10–20 KB gzip | .NET WASM runtime + FSharp.Core + NinePSharp client/parser + tree; TS modules; ~20 KB Brotli `.tab` data |

There is **no hard WASM cap**. Measure and report the compressed per-page
payload after each build; the island stays lazy-loaded on `/9p` only. Every
non-`/9p` page still loads 0 KB JavaScript. CSS is shared but tracked in the
size report.

If the inspector is later added as a lazy drawer on content pages, initial
weight stays 0 and the same WASM/TS payload is paid only when opened.

### 5.4 Responsive layout

- `/9p` uses `width: min(1400px, 100vw - 3rem)` with a 55/45 tree/terminal grid
  from 768px up; below that it stacks tree first, then terminal.
- `/` uses named CSS grid areas: identity/skills/certs in the rail,
  summary/experience/education in the reading column, projects and packages
  full width. The rail collapses at 767px into the order identity, summary,
  experience, projects, skills, education, certifications, hardware, packages,
  GitHub.
- Project and package cards use 2-3 columns on desktop; reading columns keep a
  65-75ch measure. Print collapses both pages to one clean column.

### 5.5 Hosting

Target is still GitHub Pages or Cloudflare Pages at the domain root:

- `dist/` contains HTML, CSS, JSON, `data/*.tab`, `js/`, and the WASM
  `_framework` files needed by `/9p`.
- Ensure MIME types for `.wasm`, `.dll`, `.dat`, `.json`, `.tab`, `.js`.
- Prefer a host that serves Brotli/gzip; otherwise budget uncompressed sizes.
- No COOP/COEP requirement for single-threaded WASM.
- Content pages must not reference `blazor.web.js` or `_framework`; only `/9p`
  may.
- If Blazor Web App + static-host islands proves unreliable, fallback is a
  standalone Blazor WebAssembly app mounted at `/9p/`, using the same
  `OnlineResume.NineP` library and TypeScript modules.

## 6. TypeScript build, runtime and accessibility

### 6.1 Toolchain

- `web/package.json` has **one devDependency: `typescript`**. No runtime npm
  dependencies and no bundler.
- `npm ci` once per checkout; `npm run build:ts` runs `tsc -p tsconfig.json`.
- `tsconfig.json`: `strict`, ES2022 modules, DOM libs, no source maps in
  production output.
- `scripts/build-local.sh` runs `tsc --noEmit` before the .NET build, then the
  emit step before prerender. If dependencies are missing, it fails with the
  install command rather than silently skipping the enhancement.
- TypeScript unit tests use Node's built-in `node --test` for pure layout,
  command parsing, and message formatting. No Jest/Vitest framework.

### 6.2 Size reporting

- No hard WASM cap; report compressed/uncompressed sizes for every route and
  the `/9p` island after each build.
- Keep shipped TypeScript lean and measured; no third-party JS runtime, no icon
  font, no CSS framework.
- Inspector virtualizes to ≤ 200 visible frames; the full log stays in a ring
  buffer with a configurable cap.
- Graph targets ≤ 300 nodes and ≤ 600 edges; beyond that, collapse subtrees.
- Flow animation uses `transform`/`opacity` and `requestAnimationFrame`; no
  layout thrash.

### 6.3 Inspector behavior

- Timeline rows show direction, type, tag, fid, path, offset/count, latency,
  and a bounded payload preview.
- Selecting a row opens a byte-level hex view (16 bytes per line) and decoded
  fields.
- Filters for direction, message type, path, and errors; pause/follow.
- New rows animate in over 120–180 ms; reduced motion shows them immediately.
- The timeline is a real list with focusable rows and `aria-live` summaries;
  raw hex is hidden from screen readers unless explicitly opened.
- The inspector is visible on `/9p`, not on content pages.

### 6.4 Namespace graph behavior

- SVG/HTML nodes, not canvas-only, so every node can receive focus and an
  accessible name.
- Deterministic radial/layered layout; no physics library.
- Keyboard: arrows move between siblings/parent, Enter/Space walks to the node,
  Home returns to `/resume`, `/` focuses search.
- Clicking a node calls Blazor `WalkAsync(path)`; the page text updates from the
  resulting 9P read, and the inspector records the walk.
- Nodes show path, type, and child count; no color-only encoding.
- Collapse large subtrees by default and expose expansion counts.

### 6.5 Data-flow transitions

- After a successful `Rread`, TypeScript measures the inspector row and the
  rendered content block and draws a short path/dot between them.
- Motion is 120–180 ms, non-blocking, and skipped entirely under
  `prefers-reduced-motion: reduce`.
- No content depends on the animation; it is decoration over an already
  rendered update.
- The transition can be disabled with a visible setting stored in
  `localStorage`.

### 6.6 Accessibility

- Plain HTML first: all resume/project/GitHub/NuGet text exists before WASM.
- `/9p` no-JS fallback explains the interactive limitation and ships no tree list.
- Keyboard-only operation for inspector, graph, and future terminal.
- Visible focus rings, skip links, logical tab order, no focus stealing during
  updates.
- `aria-live="polite"` for new message summaries; throttled to avoid noise.
- Contrast target WCAG AA in light and dark palettes.
- No color-only state; icons/text accompany status.
- `prefers-reduced-motion` respected by CSS and TypeScript.
- WASM loading and failure states are announced and offer the static fallback.

## 7. Visual identity: Wada colour collections

The identity is **Plan 9 / 9P / rio structure with Wada colour combinations**.
Wada paints the page and surfaces (bg/fg/accent/tile/patch) and resolves text
with `fg_on`; the terminal window is the one exception: a white interior with
black monospace text. Rio rules keep the chrome plain: square corners, no
shadows or gradients, theme-coloured borders (active full strength, inactive a
tint of the same theme), left-hand scrollbars, and an inline `%` prompt.
Selection uses tile-1 at full strength with its `fg_on` text; tiles and patches
also colour the root strip, breadcrumb chip, inspector summary and disclosure
triangles. A theme is ineligible on `/9p` only when the maximum chroma
(`max(r,g,b) - min(r,g,b)`) across its tile, patch and accent colours is below
**40**; all other pages keep the full pool.

done tastefully and originally. No company logos, no copied product branding,
no neon cyberpunk, no fake terminal chrome.

### 7.1 Source and licence note

Scott's own source file:

```text
Source: /home/scott/Repo/hellatablet/theme/wada.conf
Copied to: data/wada.conf
Date: 2026-12-02
```

Its header says it was generated from Sanzo Wada, *A Dictionary of Color
Combinations*. The copy in this repo keeps that note and must not be edited
here; the source remains authoritative. The file has 228 `theme "Wada N"`
blocks, each with:

```text
bg  fg  accent  accent-fg  tile(6)  patch(3)  tile-fg
```

### 7.2 Build-time conversion

`web/tools/wada-build.ts` parses `data/wada.conf` and emits:

```text
OnlineResume/wwwroot/css/wada-themes.css
OnlineResume/wwwroot/data/wada-themes.json
```

CSS shape:

```css
[data-wada="122"] {
  --w-bg: #5c0818;
  --w-fg: #ffffff;
  --w-accent: #fdbf68;
  --w-accent-fg: #111314;
  --w-tile-1: #cc1236;
  --w-tile-2: #fdbf68;
  --w-tile-3: #00978d;
  --w-tile-4: #fed295;
  --w-tile-5: #fdbf68;
  --w-tile-6: #6f2634;
  --w-patch-1: #cc1236;
  --w-patch-2: #fdbf68;
  --w-patch-3: #00978d;
  --w-tile-fg: #ffffff;
  --on-accent: #111314;
  --on-tile: #111314;
  --accent-text: #fdbf68;
  --mark: #fdbf68;
}
```

Text colours are resolved with the **hellatablet text-display rules**, not by
assuming `fg`, `tile-fg`, or `accent-fg` is readable:

- `fg_on(bg)` tries `tile-fg`, `accent-fg`, then `fg`; the first at 4.5:1 wins.
  If none passes, it keeps the best of those three and then compares pure white
  and near-black `111314`, returning the highest-contrast choice.
- `accent_text(bg)` returns the accent when it reaches 3.0:1 against `bg`,
  otherwise `fg_on(bg)`.
- `mark_color()` scores patch colours by luminance distance and chroma, prefers
  the accent, penalises colours within 55 luminance of `bg`, and falls back to
  `fg` when the winner is within 45.
- Text on **any** coloured surface uses `fg_on(surface)`; `accent_text` is used
  for accent-coloured labels on the page background.

The JSON manifest carries every parsed theme plus the wm9-style resolved
contract (`bg fg accent tile[1] fg_on(accent) fg_on(tile[1]) rail`) under
`colors`, the derived `text` tokens, and terminal tokens. Themes are no longer
skipped for text contrast alone; the resolver guarantees a readable or
best-possible foreground. The default is **Wada 122**.

### 7.3 Runtime selection

- The prerendered HTML ships `data-wada="122"` and Wada 122 tokens, so no-JS
  and first paint look right.
- On load, TypeScript picks one theme at random from the manifest (themes must
  carry the resolved `colors` contract), sets `data-wada`, and applies the CSS
  custom properties.
- `prefers-color-scheme` is a **filter only**:
  - light preference: choose from light-background themes,
  - dark preference: choose from dark-background themes.
  It is never a fixed palette.
- Every page, `/9p` included, randomises on load. The prerendered
  `data-wada="122"` is only the no-JS/first-paint fallback; the manifest replaces
  it once loaded. Reroll never repeats the current theme.
- A small status line shows `Wada 188` (example) and a keyboard-accessible
  “reroll” control.
- Reduced motion disables any color/row transitions; the theme still changes.
- The theme label and reroll control are visible on `/9p`; a compact version
  can appear in the footer of static pages without loading WASM.

### 7.4 Typography and form

- Prose: system sans stack; no external fonts.
- Paths, fids, qids, hex, and protocol fields: system monospace stack
  (`ui-monospace`, `SFMono-Regular`, Menlo, Consolas, Liberation Mono).
- Thin 1px rules, square corners, window-like panels, tab labels, breadcrumb
  paths, and small `qid`/`fid` chips.
- Wada colors replace the earlier fixed Rio/9front palette. The structure
  remains rio-like; the colours come from the selected Wada collection.
- A simple original wordmark: `9P` over a slash, or `resume/9P`; no imitation of
  Bell Labs, 9front, or any company mark.

### 7.5 Motion

- Inspector rows: 120–180 ms fade/slide.
- Graph: a single-node pulse on walk; no constant animation.
- Flow: one short line/dot from `Rread` to rendered text.
- Theme changes: no flashy transition; a short cross-fade only if motion is
  allowed.
- All motion honours `prefers-reduced-motion`; the content and theme update
  regardless.

### 7.6 Density and phone width

- Resume pages stay editorial: 72ch measure, generous line height, print
  stylesheet.
- `/9p` is denser: monospace paths, compact rows, filter bar, graph panel,
  terminal.
- On phone widths, the inspector becomes a single-column timeline, the graph
  becomes a collapsible indented tree with the same keyboard model, and the
  terminal gets a full-width prompt row.
- Long Wada theme names and package paths wrap; no horizontal scroll.

## 8. Optional later: real 9P export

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

## 9. Test plan

### 9.1 Tree mapping round trip

- Build the tree from the checked-in `.tab` files.
- For every mapped path, read through the real in-memory 9P client and compare
  the UTF-8 text to the source record value.
- Cover repeated fields, missing optional fields, slugs with dots/dashes,
  package IDs, project links, empty lists, and embedded newlines.
- Assert no phone number, street address, or `mailto:` appears in any tree file.
- Assert qid path, length, mode, and mtime are stable across two builds.

### 9.2 9P conformance

- Use `NinePSharp.Parser` to parse every emitted T/R frame.
- Assert type, tag, fid, newfid, msize, and payload round-trip.
- Test `Tversion` negotiation (`9P2000`), `Tattach`, `Twalk` with zero and many
  names, `Topen`, `Tread` at offsets and split boundaries, `Tclunk`, `Tstat`,
  `Tflush`, and `Rerror` for writes/unknown paths.
- Reject malformed frame lengths and duplicate tags.
- Test the inspector tap sees exactly the frames the client sent, no synthetic
  rows.

### 9.3 Prerender identity

- Build/prender with the WASM island enabled and disabled.
- Compare the main-content HTML/text for every route; the resume and project
  pages must be identical.
- Assert content pages contain no `_framework`, no `blazor.web.js`, and no WASM
  boot markers.
- Assert `/9p` has a no-JS fallback and the island marker.
- Optional browser smoke test with JavaScript disabled: every static page still
  renders its text.

### 9.4 Size reporting

- No hard WASM cap. Report compressed and uncompressed bytes per route and for
  the `/9p` island after every build.
- Report shipped TypeScript and CSS bytes; no runtime JS framework, icon font, or
  CSS framework may appear in `dist/`.
- Every non-`/9p` page must load 0 WASM, 0 TypeScript, 0 `blazor.web.js`, and
  request no `_framework` asset.
- Track static `dist/` growth against the current 284 KB baseline.

### 9.5 Existing suite

- All current 103 tests must keep passing.
- New bUnit tests render the inspector, graph container, flow surface, and
  terminal against a fake tap/client that feeds real 9P frames.
- The terminal tests cover `ls`, `cat`, `cd`, `walk`, `stat`, `pwd`, history,
  unknown commands, and `cd ..` clamping.
- The existing contact/accessibility audit extends to the 9P tree and `/9p`.

### 9.6 TypeScript and interop

- `tsc --noEmit` passes; `npm run build:ts` emits the expected modules.
- `node --test` covers pure graph layout, hex formatting, and command parsing.
  No browser framework is added.
- Serialize representative C# `WireMessage`, `TreeSnapshot`, and `FlowEvent`
  DTOs and compare the JSON shape to `contracts.ts`.
- Test that TypeScript receives no 9P frames directly and that all walk/read
  operations originate in Blazor.
- Test keyboard navigation: graph sibling/parent movement, Enter walk, Home,
  search focus, inspector row focus, and focus restoration after a walk.
- Test `aria-live` throttling and that raw hex is not announced unless opened.
- Test `prefers-reduced-motion`: no row/flow transforms; the same content still
  updates.
- Optional Playwright smoke test for the `/9p` island at phone and desktop
  widths, with reduced motion and keyboard-only profiles.

### 9.7 Wada themes

- Parse all 228 `theme` blocks in `data/wada.conf`; the default Wada 122 exists
  and maps all six tile, three patch, and foreground tokens.
- Contrast test: for every theme, compute WCAG AA for `fg` against `bg`; check
  `accent-fg` against `accent`; skip failing themes and assert they are absent
  from the manifest.
- Build test: emitted CSS and JSON are deterministic; no duplicate theme ids;
  only passing themes are selectable.
- Runtime test: random selection is seeded in tests; `prefers-color-scheme`
  filters to light-bg or dark-bg themes only; no fixed palette.
- No-JS test: prerendered HTML contains `data-wada="122"` and Wada 122 values.
- UI test: the theme name and reroll control are visible, keyboard-operable, and
  the reroll changes the selected theme without a page reload.

## 10. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| `NinePSharp.Server` is not WASM-safe | Blocks browser server | Use the small read-only in-memory server over `NinePSharp` core; keep `NinePSharp.Server` for the optional TCP host. |
| `NinePSharp.Client` includes socket code (`TcpClient`) | Trim/link warnings, size | Use `NinePSequentialClient(Stream)`; measure trimming; if needed, propose a stream-only client package. |
| F# parser + FSharp.Core in WASM | Startup and download size | Measure and report; no hard cap; test trimming/AOT; keep the parser out of the static pages. |
| Blazor Web App static + WASM island on a static host | `/9p` fails to boot | Prove with a Release publish early; fallback standalone `/9p` app or iframe. |
| 9P2000 vs 9P2000.L mismatch | Client mount/read failures | Standardize on 9P2000 for the in-memory tree; test with `NinePSequentialClient`; document the dialect. |
| Long values exceed `msize` | Truncated/incorrect reads | Loop `Tread`; test boundaries at 8192/65536; assert full payload. |
| Tree and `IResume` models diverge | Wrong page text | Round-trip tests from `.tab` through 9P to `IResume` and HTML. |
| Qid/mtime instability | Broken caches, noisy diffs | Hash canonical paths; use data dates, never build time. |
| WASM size creep | Poor `/9p` experience | Report compressed sizes; no hard cap; keep the island lazy on `/9p`; content pages load no JS. |
| Static-host MIME/compression | WASM fails or is large | Document required MIME; test GitHub Pages/Cloudflare Pages; serve `.br` where supported. |
| TypeScript build/toolchain | Build fails without Node/npm | Pin `typescript` in `web/package-lock.json`; `tsc --noEmit` in the gate; clear install error; no runtime npm dependencies. |
| TypeScript/.NET contract drift | Inspector or graph gets malformed data | Checked-in `contracts.ts`, C# source-generated JSON, representative shape tests. |
| SVG graph scale | Slow or unusable on large trees | Collapse subtrees, cap visible nodes/edges, deterministic layout, no physics library. |
| Motion/accessibility regressions | Distracting or inaccessible interaction | `prefers-reduced-motion`, keyboard model, ARIA live summaries, no color-only state, focus restoration. |
| Wada theme contrast/filtering | Some themes unusable or too few pass | Build-time AA check, skip failures, default Wada 122, fallback list, report skipped count. |
| Random theme flash/instability | First paint jumps after WASM | Default Wada 122 in prerender; apply random theme after hydration; no motion when reduced. |
| Visual identity becomes pastiche | Looks like copied branding | Original structure and wordmark; Wada colours only; no company logos or copied chrome. |
| Remote 9P exposure | Unauthorized reads | Keep off by default; decide no-auth read-only on LAN vs Dp9ik. |

## 11. Implementation slices (after approval)

1. **(a) Tree builder** — add `OnlineResume.NineP` tree model/builder from the
   three `.tab` files; round-trip and sensitive-content tests. No UI.
2. **(b) 9P server and transport** — add the read-only in-memory server, duplex
   pipe transport, tap, and 9P2000 conformance tests; verify the WASM-safe
   package subset.
3. **(c) Blazor from 9P reads** — add the client-side 9P reader, make the
   static pages render from the tree, and prove prerender identity with and
   without the WASM island.
4. **(d) TypeScript interaction** — add the Blazor WebAssembly `/9p` island:
   inspector, layered SVG namespace graph, terminal (`ls`, `cat`, `cd`,
   `walk`, `stat`), and data-flow transitions; typed interop; keyboard and
   reduced-motion tests.
5. **(e) Wada theming** — copy `data/wada.conf`, build CSS/JSON at build time,
   add the AA contrast filter, random theme selection, default Wada 122,
   theme label and reroll; tests for parsing, contrast, no-JS default, and
   prefers-color-scheme filtering.
6. **Optional remote 9P host** — only after the static tree and `/9p` are
   stable; auth decision remains open.

Tests first in each slice; run only the targeted test project/filter for the
slice, then the full suite at the end.

## 12. Recorded decisions (2026-12-02)

1. **First release scope: everything.** Ship the terminal (`ls`, `cat`, `cd`,
   `stat` over the tree), the live inspector, the namespace graph, and the
   data-flow transitions together.
2. **WASM size: no cap.** Measure and report the compressed per-page payload
   anyway. Keep the island lazy-loaded on `/9p` only; content pages stay at
   0 KB JavaScript.
3. **Palette: Wada colours, randomized per visit.** Use
   `/home/scott/Repo/hellatablet/theme/wada.conf` as the source (read-only; do
   not modify it), copy it to `data/wada.conf` with a source note, and convert
   it at build time into CSS custom-property sets.
   - Each visit picks one theme at random from the parsed manifest.
   - The prerendered HTML ships default **Wada 122** for no-JS and first paint.
   - Resolve text with hellatablet's `fg_on`, `accent_text`, and `mark_color`;
     do not skip a theme merely because its raw `fg` pair is weak.
   - Show the theme name (“Wada 188” etc.) and a reroll control.
   - `prefers-color-scheme` filters to light-bg or dark-bg themes only; it is not
     a fixed palette.
4. **Toolchain:** Node/npm with a `typescript` devDependency; `tsc` runs in the
   build. No runtime JavaScript framework.
5. **Inspector placement:** dedicated `/9p` page, together with the terminal.
6. **9P dialect:** 9P2000 only for the in-memory tree; 9P2000.L is later.
7. **Graph:** a normal expandable file tree with disclosure triangles,
   indentation guides, folder/file distinction, and keyboard navigation; it
   stays a tree on phones rather than becoming a diagram.
8. **`/api/resume.json`:** keep it, derived from the 9P tree.
9. **No-JS `/9p`:** show a short explanation that the interactive file tree,
   terminal, and inspector require WebAssembly. Do not render a static file
   index; the live tree is the page.
10. **Remote 9P export:** stays disabled until explicitly revisited; auth
    (none vs Dp9ik) remains an open question for later.
11. **Motion:** inspector and flow motion are on by default, honouring
    `prefers-reduced-motion`; the theme control and all content work without
    motion.

No open decisions block the implementation slices.

## 13. Fog rc (unparked 2026-12-02)

Scott explicitly unparked the Fog spike and directed that the fake terminal
command switch be replaced by the real Fog rc.

### Phase 1 gate: passed

- Cross-repo references: `NinePSharp.Fog.Kernel`, `NinePSharp.Fog.Rc`, and
  `NinePSharp.Fog.Commands` as project references. This keeps Fog as the live
  source of truth rather than copying it into this repository.
- `Commands.All` supplies native `echo`, `cat`, and `ls`; `RcProgram.MainAsync`
  supplies `rc`. No Fog.Wasm/WASI guest is needed.
- Browser profile: an in-repo `HostConsole` buffer and a `HostNetwork` stub
  with no interfaces. `HostNetwork.System`/`HostConsole.System` are never used.
- No runtime blocker found on the tested path. `FogKernel.InMemory` +
  `BootAsync` + `/bin/rc -c` runs in a published Blazor WASM app.
- Gate script and headless scrollback:

```text
echo hello; x=world; echo $x; echo one | cat; echo /bin/*

hello
world
one
/bin/cat /bin/echo /bin/ls /bin/rc
```

- No console errors or exceptions. The 20s kernel/rc bounds were not hit.

### Phase 2 status: resolved — literal `/resume`

Fog commit `32e9ecc` (branch `wasm-exec`) mounts the writable store on the
root with `After | Create`, so a directory or file created at `/` lands in the
store and can be a bind target. `/dis` and `/9p` now reference
`Fog-wt/wasm-exec` for Kernel, Rc, and Commands.

The terminal session now creates `/resume` at the root and mounts the 9P
server there directly:

```text
await child.CreateAsync("/resume", DMDIR|0755);
await child.MountAsync(mountFd, -1, "/resume", Replace, "");
```

rc starts with `cd /resume`; the kernel path, breadcrumb, and tree all name the
same `/resume`.

#### Historical pre-fix mount attempts

Before `32e9ecc`, these failed and are kept as record only:

- `init.CreateAsync("/resume", ...)` → `mounted directory forbids creation:
  '/resume'`.
- `init.BindAsync("/tmp/resume", "/resume", Replace | Create)` → `file does not
  exist: '/resume'`.
- `/mnt/resume` → `permission denied: '/mnt/resume'`.
- The temporary workaround mounted at `/tmp/resume` and mapped paths in the
  terminal; that workaround is removed.

#### Headless verification after the fix

```text
attached /resume (read-only)
type help, or cat a file

Plan 9 on a resilient cluster

% echo hello
hello
% x=world; echo $x
world
% echo one | cat
one
% ls /resume/projects
/resume/projects/9mint
/resume/projects/bonsai-sycl
/resume/projects/dp9ik-net
/resume/projects/factotum-dp9ik
/resume/projects/fog
/resume/projects/go-dp9ik
/resume/projects/harvey-borneo
/resume/projects/harvey-goyave
/resume/projects/harvey-opi3b
/resume/projects/libtab
/resume/projects/ninepsharp
/resume/projects/objective-9c
/resume/projects/rcpud
/resume/projects/vtfs
% cat /resume/name
Scott J. Guyton
% cd /resume/projects; pwd
/resume/projects
% echo x > /resume/name
echo: write error: read-only tree
% cat /resume/name
Scott J. Guyton
% frobnicate
/fd/0:9: frobnicate: file does not exist: './frobnicate'
```

The write failed and the subsequent read was unchanged. No console errors or
exceptions; the fake verb switch remains deleted.

Boot is lazy: the kernel starts on the first typed command; observed first
`echo` response was about 200 ms including the harness poll.

### Earlier parked audit

- `NinePSharp.Fog.Kernel` and `NinePSharp.Fog.Rc` target `net10.0`; Rc depends
  only on the kernel.
- `NinePSharp.Fog.Wasm` is a WASI guest runtime, not a browser host.
- Hostile defaults to replace: `HostConsole.System` (Console/Task.Run),
  `HostNetwork.System` and `IpDevice` (sockets), boot network mounts.



## 14. GitHub live data and direction summaries (2026-12-03)

- `/github` keeps the prerendered `github.tab` snapshot as the no-JS and
  fallback content. TypeScript fetches public repos + events from
  `api.github.com` at view time, caches the payload in `localStorage` for one
  hour, and re-renders the cards.
- No token is present in the page. On 403/rate-limit/offline, the snapshot
  stays and the page shows
  `live data unavailable — showing snapshot of <date>`.
- `data/github-summary.json` carries per-project direction summaries,
  latest-commit direction, generation time and model. The browser merges it
  into the live cards; a missing/stale file is shown honestly with its date.
- Refresh remains operator-run; no hosted scheduler is added. The cron line is:

```cron
17 * * * * cd /home/scott/Repo/Online_Resume && scripts/refresh-github-summary >> /tmp/github-summary.log 2>&1
```

  The script uses `GitHub:LlmBase`/`GitHub:Model` configuration and
  `GITHUB_TOKEN` only as an optional server-side environment variable.


## 15. DisVM page

- `/dis` references `disvm-sharp/DisVM` and `DisVM.Blazor` by project
  reference. Core DisVM stays UI-free; the site only uses the Blazor display
  host and the Draw/Sys native modules.
- Assets: `disvm-sharp/DisVM.Tests/fixtures/draw/drawtest.dis` (64-bit),
  `purgatorio32/echo.dis` (32-bit), and the `ascii.6x10` Inferno font, with
  provenance in `OnlineResume/wwwroot/dis/README.md`.
- `.dis` word size is fixed at compile time. `drawtest.b` is compiled twice:
  - 64-bit: `drawtest.dis` renders the red/blue Draw canvas.
  - 32-bit: `drawtest32.dis`, built with purgatorio Linux/386 `limbo`, renders
    the same picture.
  - A third, simpler 32-bit `echo.dis` console mode remains available.
- The canvas is a DisVM.Blazor `DisDisplay`; 64-bit presentation is also
  pushed explicitly after the run because byte[] interop in the browser
  serializes as base64. DisVM.Blazor now sends an int[] and exposes its canvas
  reference.
- Tk is not included. Web Tk remains the recorded future direction.
- Measured payload: DisVM + DisVM.Blazor ≈ 135 KB uncompressed, ≈ 58 KB
  gzipped. The 32-bit fixture adds 628 bytes.


## 16. 9P-DOM trial on /dis

The DOM panel is a real Blazor-rendered `span[1]` plus `button[1]`, backed by
an in-process mutable 9P2000 tree. Walk resolves only `tag` and `tag[n]`
segments and stores the walked element object on the fid, so the fid stays
pinned even if siblings change.

Paths for the DisVM agent:

```text
/dom/html/body/div[1]/span[1]/text
/dom/html/body/div[1]/button[1]/text
/dom/html/body/div[1]/button[1]/event
```

`text` reads/writes the rendered element's text. `event` reads block until a
real click, then return `click\n`. `DomNinePSession.ClientStream` is exposed at
the VM boundary.

Resolved by DisVM `eae940f`: `Mount9PAsync` and `RunAsync` await the 9P
opening and event Tread instead of blocking on monitors. `/dis` mode
`32-bit: domcount (9P DOM)` mounts this server's client at `/dom`, runs the real
`domcount32.dis`, and the rendered button click completes the pending event.
Headless check: label 0 → 1 → 2 after two real clicks, status remains
`running — waiting for clicks`, no console errors.

## 17. Fog-hosted Dis experiment (2026-12-03)

`/dis` mode `32-bit: domcount (Fog-hosted Dis)` starts a separate Fog kernel,
mounts the DOM 9P server at `/dom`, registers a `dis` ProgramMain, and forks
`/bin/dis`. The Dis VM runs inside that Fog process; it does not use
`DisVm.Mount9P`/P9Mount.

### Sys bridge

domcount calls only `load Sys`, `open`, `read`, `write`, and `sprint`.

| Limbo Sys call | Fog mapping |
| --- | --- |
| `open` | `Process.OpenAsync` through `DisVm.BlockCurrentOn` |
| `read` | `Process.ReadAsync` through `DisVm.BlockCurrentOn` (event read awaits the DOM click) |
| `write` | `Process.WriteAsync` through `DisVm.BlockCurrentOn` |
| `close` | `Process.CloseAsync` through `DisVm.BlockCurrentOn` |
| `sprint` | local formatter for `%d`; other formats pass through |
| `print` | `TextWriter` output (not used by domcount) |
| `millisec` | returns 0 (not used by domcount) |
| `sleep` | not exported; domcount never calls it |

The Dis fd handle carries the Fog process fd; the Fog process owns the fd
table and namespace.

### Namespace seen by the Dis process

- Fog boot namespace and cwd, inherited by the `/bin/dis` child.
- `/dom` is the DOM 9P server mounted in the Fog namespace.
- `/resume` is **not** mounted in this isolated experiment; the Fog terminal
  host has it, but the Fog-Dis host currently mounts only `/dom`.
- No Draw binding is used in this mode; Draw stays in the direct `/dis` modes.

### Process-model notes

- The Dis scheduler lives inside one Fog process. Fog file operations are
  awaited with `BlockCurrentOn`, so the Fog process task and Blazor event loop
  stay live; no monitor blocking.
- The direct `Mount9PAsync` domcount mode remains unchanged and uses the Dis
  VM mount.

Headless verification:

```text
label 0 → 1 → 2 after two real button clicks
status: DomCount · Bits32 · running — waiting for clicks
console errors: none
```

## 18. libtab-file persistence experiment

The site experiment uses the libtab-file shape: an application reads and writes
ordinary Plan 9 files; it never calls a browser storage API. The chosen host is
the **Fog terminal rc**, because it exercises the same Fog create/write/read
path without adding a second Dis Sys bridge or a per-browser-API server.

Demonstrated in the Fog terminal:

```text
echo 'name=resume' > /tmp/notes.tab
echo 'count=1' >> /tmp/notes.tab
cat /tmp/notes.tab
```

```text
name=resume
count=1
```

The tab file is created, written, and read back through the Fog namespace. rc's
redirection performs create/write; `cat` performs open/read.

### Host shim decision

No cross-reload host-blob backend is implemented in this step. The Fog kernel
store is a fresh RamFs per page boot, so the file survives the boot but not a
reload. If a shim is added later, it should persist one file blob keyed by path
through the minimal Blazor host storage available, capability-detected, with
same-boot behavior as the fallback. It must not introduce a 9P server per
browser storage API.

### Rejected alternative

Hiding each browser API (`localStorage`, IndexedDB, CacheStorage, …) behind its
own 9P server was rejected: it multiplies protocol surfaces and makes the
application depend on host-specific files instead of a plain libtab file.

### Fog backport

The application creates a `.tab` file and writes records through the ordinary
file interface. On Fog, durability is the store/`IBlockDevice` sync underneath;
the browser host only has to persist the final file contents, not interpret
libtab.

### Verification gap

The headless sequence above is a same-boot write → sync/close → readback.
Cross-reload persistence is **not yet demonstrated** and is not claimed.
