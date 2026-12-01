# Online Resume

A Blazor Web App (.NET 10) that renders Scott J. Guyton's resume, project pages,
and a build-time snapshot of his public GitHub work with local-model impact
summaries.

The site is static server-side rendered (static SSR) and prerendered to plain
files. It has no database, authentication, uploads, or runtime writes.

## Data

- `data/resume.tab` — hand-written, authoritative resume and project content.
- `data/github.tab` — generated public GitHub snapshot; reviewed before deploy.
- `data/nuget.tab` — checked-in NuGet profile fallback; refreshed with `--refresh-nuget`.

These files use a Plan 9 `ndb`-style `type=` / indented `key=value` format.
`resume.tab` is the only file the LaTeX resume repository needs to share.

The site never contains a street address or phone number. Email is supported by
the format but is intentionally unset.

## Build and test

```sh
dotnet restore
dotnet build OnlineResume.sln -c Release
dotnet test --solution OnlineResume.sln -c Release
```

The test project uses xUnit v3, bUnit 2, recorded GitHub fixtures, and fake HTTP
handlers. No test needs network access or a running model server.

## Run locally

```sh
dotnet run --project OnlineResume
```

## Prerender

```sh
dotnet run --project OnlineResume -c Release -- --prerender dist
```

Output goes to `dist/`. The generator starts the real Blazor static-SSR
pipeline on loopback, fetches every route, copies `wwwroot`, and writes
`404.html`, `robots.txt`, and the JSON endpoint. Set `SITE_BASE_URL` to emit
`sitemap.xml`.

## Refresh public GitHub data

```sh
dotnet run --project OnlineResume -c Release -- --refresh-github
git diff -- data/github.tab
```

The refresh:

- reads only public repositories for `kiljoy001` through the GitHub REST API;
- uses plain `HttpClient`, not the GitHub CLI;
- optionally reads `GITHUB_TOKEN` to raise rate limits — the token is never
  written to data or logs;
- discovers the served model from `GET /v1/models` at
  `http://localhost:8080` unless `--model` is given;
- sends only fetched facts to the local llama.cpp server and asks for a short
  factual impact summary;
- caches summaries by SHA-256 input hash and model name;
- writes `data/github.tab` atomically, only when something changed.

Options (command line overrides `appsettings.json` `GitHub:*`):

```text
--github-user <user>       default: kiljoy001
--llm-base <url>           default: http://localhost:8080
--model <name>             default: first model from /v1/models
--context-window <tokens>  default: 32768 (use 200000 for Ternary Bonsai)
--max-repos <count>        default: 0 (all public repos; use a bound without a token)
--api-base <url>           default: https://api.github.com
```

The refresh never commits, pushes, publishes, or deploys. Review the generated
diff before running the prerender. If `data/github.tab` is absent, the site
still builds; `/github` shows the refresh instruction.

### Full public refresh with a token

The checked-in `data/github.tab` is a reviewed 12-repository seed covering the
featured projects. To refresh the full public set, supply a token and run:

```sh
GITHUB_TOKEN=<token> dotnet run --project OnlineResume -c Release -- --refresh-github --max-repos 0 --context-window 200000
git diff -- data/github.tab
```

The model is discovered from `GET /v1/models` at `http://localhost:8080`; pass
`--model <name>` to pin it, or `--context-window 32768` for a smaller model.
Review every generated summary in the diff before deploying. The token is used
only for the GitHub request and is never written to the data file.

## Local CI-less build

```sh
bash scripts/build-local.sh
```

This runs the Release build, the full test suite, the prerender, and
`scripts/audit-dist.sh`. The audit scans `dist/` for phone numbers, street
addresses, `mailto:` links, and the interactive Blazor script, then checks each
page for `lang="en"`, a title, exactly one `h1`, the skip link, `main#main`, the
viewport meta tag, and the primary nav label.

## Before publishing

1. Refresh the full public GitHub snapshot with a token and review every summary:

   ```sh
   GITHUB_TOKEN=<token> dotnet run --project OnlineResume -c Release -- --refresh-github --max-repos 0 --context-window 200000
   git diff -- data/github.tab
   ```

2. Refresh the checked-in NuGet snapshot and review its diff:

   ```sh
   dotnet run --project OnlineResume -c Release -- --refresh-nuget
   git diff -- data/nuget.tab
   ```

3. Run the local gate:

   ```sh
   bash scripts/build-local.sh
   ```

4. Deploy the resulting `dist/` at the domain root.

The checked-in `data/github.tab` currently covers the 12 featured repositories;
the token refresh expands it to the full public set. The refresh never commits,
pushes, or deploys by itself.

## Refresh published-package data

The page section reads the checked-in `data/nuget.tab`, so the build works
offline. Refresh the search-API numbers explicitly:

```sh
dotnet run --project OnlineResume -c Release -- --refresh-nuget
git diff -- data/nuget.tab
```

This uses `https://azuresearch-usnc.nuget.org/query?q=owner:kiljoy001&take=100&prerelease=true`
with plain `HttpClient`. The profile headline stays `27 NuGet packages,
17,000+ downloads`; the page also shows the current search-listed count and
download total with the `as of` date.

## Deploy

Upload `dist/` to any static host at the domain root. The optional container is
a multi-stage build that prerenders and serves the result with nginx:

```sh
docker build -t online-resume .
docker run --rm -p 8080:80 online-resume
```

The image build reads the committed `data/github.tab` and never calls GitHub or
the local model.

## Layout

```text
OnlineResume/            Blazor Web App
  Components/            pages, layout, shared components
  Content/               tab parser, resume/GitHub loaders, guards
  GitHub/                REST client, summarizer, cache, refresh service
  Prerender/             static site generator
OnlineResume.Tests/      xUnit + bUnit tests and recorded fixtures
data/                    resume.tab and generated github.tab
scripts/                 CI-less build and dist audit
```
