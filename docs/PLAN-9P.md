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
  interactive namespace graph, and data-flow transitions; the terminal shell is
  phase 2,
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

Defer to phase 2:

- **(c) Terminal shell** (`ls`, `cat`, `cd`, `walk`, `stat`, rc-style prompt).
  It is valuable, but it is a second input model with its own keyboard,
  history, and error behavior. The inspector and graph already exercise the
  same walk/open/read path; add the terminal after those are solid.

All four are in the long-term direction; a/b/d are the first interactive
release.

### 4.3 Projects and components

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
  Components/NinePTerminal.razor    phase 2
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
  ts/terminal.ts                     phase 2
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

All resume content remains readable without JavaScript. `/9p` renders a static
tree index, a short protocol explanation, and a note that the live inspector,
graph, and transitions require WebAssembly. Crawlers see the same resume and
project text as today. No content is hidden behind a loading spinner.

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

Budget: `/9p` total compressed payload including WASM, TypeScript, and data
≤ 5 MB. Every non-`/9p` page loads 0 KB JavaScript. CSS is shared but budgeted
at ≤ 10 KB gzip.

If the inspector is later added as a lazy drawer on content pages, initial
weight stays 0 and the same WASM/TS payload is paid only when opened.

### 5.4 Hosting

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
  command parsing (phase 2), and message formatting. No Jest/Vitest framework.

### 6.2 Budgets

- TypeScript source may be larger; shipped JS ≤ 30 KB raw / ≤ 10 KB gzip.
- No third-party JS runtime; no icon font; no CSS framework.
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
- `/9p` no-JS fallback lists the tree and explains the interactive limitation.
- Keyboard-only operation for inspector, graph, and future terminal.
- Visible focus rings, skip links, logical tab order, no focus stealing during
  updates.
- `aria-live="polite"` for new message summaries; throttled to avoid noise.
- Contrast target WCAG AA in light and dark palettes.
- No color-only state; icons/text accompany status.
- `prefers-reduced-motion` respected by CSS and TypeScript.
- WASM loading and failure states are announced and offer the static fallback.

## 7. Visual identity

The identity is **Plan 9 / 9P / rio**, done tastefully and originally. No
company logos, no copied product branding, no neon cyberpunk, no fake terminal
chrome.

### 7.1 Two palettes

| Token | Rio paper (default) | 9front night |
| --- | --- | --- |
| Background | `#f7f6f1` warm paper | `#111514` near-black |
| Panel | `#fffdf7` | `#181d1b` |
| Ink | `#1c1f1d` | `#e6e8e4` |
| Muted ink | `#666b66` | `#9ea6a1` |
| Rule | `#d4d1c7` | `#303734` |
| Rio blue | `#3f6f8a` | `#7fc4d4` |
| Amber accent | `#a45a2a` | `#d59a63` |

All pairings must pass AA contrast. Color never carries state alone.

### 7.2 Typography and form

- Prose: system sans stack; no external fonts.
- Paths, fids, qids, hex, and protocol fields: system monospace stack
  (`ui-monospace`, `SFMono-Regular`, Menlo, Consolas, Liberation Mono).
- Thin 1px rules, square corners, window-like panels, tab labels, breadcrumb
  paths, and small `qid`/`fid` chips.
- A simple original wordmark: `9P` over a slash, or `resume/9P`; no imitation of
  Bell Labs, 9front, or any company mark.
- The visual hierarchy follows rio: quiet paper, one blue accent, one warm
  highlight, content first.

### 7.3 Motion

- Inspector rows: 120–180 ms fade/slide.
- Graph: a single-node pulse on walk; no constant animation.
- Flow: one short line/dot from `Rread` to rendered text.
- All motion is optional; `prefers-reduced-motion` removes transforms and
  transitions.

### 7.4 Density

- The resume pages stay editorial: 72ch measure, generous line height, print
  stylesheet.
- `/9p` is denser: monospace paths, compact rows, filter bar, and a graph panel.
- On phone widths, the inspector becomes a single-column timeline; the graph
  becomes a collapsible tree with the same keyboard model.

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

### 9.4 Size budgets

- `/9p` compressed WASM + app + data + TypeScript ≤ 5 MB.
- Shipped TypeScript ≤ 30 KB raw / ≤ 10 KB gzip.
- Every non-`/9p` page: 0 WASM, 0 TypeScript, 0 `blazor.web.js`, no `_framework`
  request.
- Static `dist/` remains under an agreed cap (current `dist` is 284 KB; the WASM
  subtree is the expected growth).
- The build fails if a budget is exceeded.

### 9.5 Existing suite

- All current 103 tests must keep passing.
- New bUnit tests render the inspector, graph container, flow surface, and
  (phase 2) shell against a fake tap/client that feeds real 9P frames.
- The existing contact/accessibility audit extends to the 9P tree and `/9p`.

### 9.6 TypeScript and interop

- `tsc --noEmit` passes; `npm run build:ts` emits the expected modules.
- `node --test` covers pure graph layout, hex formatting, and (phase 2) command
  parsing. No browser framework is added.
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

## 10. Risks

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
| TypeScript build/toolchain | Build fails without Node/npm | Pin `typescript` in `web/package-lock.json`; `tsc --noEmit` in the gate; clear install error; no runtime npm dependencies. |
| TypeScript/.NET contract drift | Inspector or graph gets malformed data | Checked-in `contracts.ts`, C# source-generated JSON, representative shape tests. |
| SVG graph scale | Slow or unusable on large trees | Collapse subtrees, cap visible nodes/edges, deterministic layout, no physics library. |
| Motion/accessibility regressions | Distracting or inaccessible interaction | `prefers-reduced-motion`, keyboard model, ARIA live summaries, no color-only state, focus restoration. |
| Visual identity becomes pastiche | Looks like copied branding | Original tokens and wordmark; Plan 9/rio inspiration only; no company logos or copied chrome. |
| Remote 9P exposure | Unauthorized reads | Keep off by default; decide no-auth read-only on LAN vs Dp9ik. |

## 11. Implementation slices (after approval)

1. Add `OnlineResume.NineP` tree model/builder and round-trip tests; no UI.
2. Add the in-memory 9P server, duplex pipe transport, tap, and conformance
   tests.
3. Add the `web/` TypeScript toolchain, `contracts.ts`, inspector timeline, and
   pure-function `node:test` coverage; wire `tsc --noEmit` into the local gate.
4. Add the Blazor WebAssembly client project and `/9p` island: inspector, SVG
   namespace graph, typed interop, and reduced-motion data-flow transition;
   cover with bUnit and a real frame tap.
5. Replace direct `IResume` loading with `NinePResumeReader` in prerender; add
   WASM/TypeScript asset copying, static-host checks, size budgets, no-JS
   fallback, and update the local audit.
6. Add the phase-2 terminal shell (`ls`, `cat`, `cd`, `walk`, `stat`) over the
   same client, with rc-style prompts and keyboard/history tests.
7. Only then consider the optional real 9P TCP host and its auth decision.

## 12. Open decisions for Scott

1. **First release scope:** ship the inspector (a), namespace graph (b), and
   data-flow transitions (d), with the terminal (c) as phase 2? Or include a
   minimal terminal in the first release?
2. **Inspector placement:** dedicated `/9p` page only (recommended) or a lazy
   drawer on every page?
3. **WASM budget:** accept ~3–4.5 MB compressed on `/9p` with a 5 MB cap, or
   trim features/packages to go smaller?
4. **TypeScript toolchain:** commit a `typescript` devDependency and require
   Node/npm for the build, or vendor a compiler? No runtime JS framework either
   way.
5. **Visual identity:** default to the light “Rio paper” palette, dark
   “9front night”, or system preference? Is the proposed `/` and `9P` wordmark
   direction acceptable?
6. **Motion:** are the short inspector/flow transitions welcome by default, or
   should motion be opt-in even when `prefers-reduced-motion` is not set?
7. **Graph layout:** deterministic radial, layered, or collapsible tree view?
   The plan recommends a layered/indented SVG that degrades to a tree on phones.
8. **9P dialect:** 9P2000 only (recommended for the in-memory tree), or add
   9P2000.L support later?
9. **Hosting shape:** Blazor Web App WebAssembly island in the static site, or
   a standalone `/9p/` WASM app if the island cannot be prerendered/static-hosted
   reliably?
10. **Tree names:** is the proposed `/resume/...` layout final, including
    `skills`, `education`, `certifications`, `link/<n>`, and `callout`?
11. **Remote 9P later:** no auth on a read-only LAN service, or Dp9ik from the
    start? Which machine and port? Keep it disabled until decided.
12. **`/api/resume.json`:** keep it (already approved) and derive it from the
    tree, or replace it with `/resume` 9P reads only?
13. **No-JS `/9p`:** is a static tree index plus “inspector requires
    WebAssembly” acceptable?
