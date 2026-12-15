<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="gcc-milestone-agent: verify grant milestones from public evidence and ship scored reports">
</p>

# gcc-milestone-agent

**CLI agent for GCC milestone verification.** Collect multi-source public evidence, evaluate rules, score progress, and write markdown / JSON / HTML reports reviewers can audit.

中文说明：[简明版](./README.zh-CN.quick.md) · [详细版](./README.zh-CN.full.md)

## Sponsor

Sponsored by [GCC](https://www.gccofficial.org/) (Global Chinese Community of Universal Digital Commons) — a Chinese-speaking public goods funding community for digital commons, open-source, privacy, security, and decentralized governance.

- Website: [gccofficial.org](https://www.gccofficial.org/)
- X/Twitter: [@GCCofCommons](https://x.com/GCCofCommons)

## What you get

<p align="center">
  <img src="./assets/readme/workflow.svg" width="100%" alt="Pipeline: providers collect evidence, rule engine matches and explains, scorer weighs activity and rules, output ships md json html reports">
</p>

| Result | Meaning |
|--------|---------|
| **Evidence** | Commits, PRs, issues, CI, npm, contracts, articles, Discord, Twitter, and more — concurrent providers, one failure does not block the rest |
| **Rules** | Milestone text or YAML profiles (`gcc-allocation` / custom `--rules-file`) with source filters and evidence snippets |
| **Score** | Reference score: activity 60% + rule pass rate 40% + provider bonus (up to +20). Completion requires all required structured rules to pass; score thresholds do not determine status. |
| **Reports** | Markdown, JSON, interactive HTML (filters + reviewer dashboard + phase timeline) |

## Verification behavior (stage A)

### Audit and replay (B.1 and C)

The built-in `gcc-allocation` profile checks two technical conditions automatically. GCC-A3 requires at least one merged PR and GCC-A6 requires a successful completed workflow. The other eight prompts stay visible for human review. This project default does not confer approval or authorize allocation. A passing run can show 2/2 required checks and 2/10 across all rules. Customize the conditions for each grant.

With this profile the default sources are `github-api,github-actions`. Explicit providers take precedence. A missing required source makes the decision inconclusive. GitHub endpoints collect up to ten pages each. Further pages, incomplete pagination or unavailable event dates for bounded queries are recorded in the provider metadata. Truncated data cannot establish completion.

```bash
node src/cli.js --repo owner/name --milestone "October delivery" \
  --profile gcc-allocation --since 2026-10-01 --until 2026-10-31T23:59:59.999Z \
  --out october.md --json-out october.json --html-out october.html

node src/cli.js --replay october.json --out replay.md --json-out replay.json
node src/cli.js --replay october.json --rules-file templates/rules.verified.example.yaml \
  --json-out comparison.json
```

- Event bounds are inclusive. Dates without a time mean midnight UTC. Give timestamps an explicit offset or Z. PR acceptance uses merge time, releases use publication time and CI uses creation time of completed runs. Current observations such as stars and link reachability cannot reconstruct past values.
- Schema v3 JSON includes normalized evidence text, links, facts, embedded images, collection timings, IDs, versions and SHA-256 hashes. Protect it like the underlying repository, especially when using private sources. A single run without a JSON destination archives to `.gcc-milestone/runs/<runId>.json`. Use unique live output paths to preserve earlier exports. Batch rejects conflicting paths before collection.
- Offline replay validates the archived hashes and recomputes the decision without reading local YAML defaults, collecting evidence, calling models or updating snapshots. Same-rule replay preserves the original model annotations. Replacing rules for an LLM run requires structured conditions. Changed rules cannot fetch missing evidence. Hashes detect accidental changes and do not authenticate the author.
- Replay accepts only new output paths. By default it creates a new Markdown and JSON pair. In the desktop report viewer select **離線重播並另存** for a new Markdown, JSON and HTML set. Replay copies have no live phase and never satisfy a dependency. Use CLI for alternate rules.
- Strict dependencies require a complete, passing report with verified mandatory rules and a supported schema/decision pair (v2/v1 or v3/v2). V3 hashes are checked. Older reports remain readable but lack the bundle needed for replay. A legacy result never replaces a failed latest check.

### General decision rules

- Keyword-only rules and LLM suggestions produce `inconclusive` until human review; they cannot automatically prove delivery. Existing keyword profiles remain readable but no longer auto-pass.
- Structured conditions support `release.exists` (stable, published), `pull.merged`, `ci.success` (at least one successful run), `url.reachable`, and `metric.gte`. See [verified rules example](./templates/rules.verified.example.yaml). Rules default to `required: true`; optional rules use `required: false`.
- All selected providers must complete. Failed, partial or missing required sources produce `collection.status: incomplete`; incomplete collection does not replace the previous metric snapshot.
- Exit code `0`: evaluation completed (including `not_met`); `1`: invalid configuration or execution error; `2`: inconclusive. Batch preserves its dashboard, with code `1` taking precedence over `2`.
- JSON includes `schemaVersion: 3`, `decisionVersion`, `collection`, and `reviewStatus: not_reviewed`. Prior reports are not rewritten. Completion is separate from human approval.
- README links and browser requests are restricted to public HTTP(S) addresses. Redirects and DNS results are checked, and connections pin the validated address. Browser evidence requests allow only GET/HEAD; authenticated or POST-dependent sites may be unavailable, reported as incomplete rather than bypassing the policy.

## Quick start

```bash
npm install

# Basic: markdown report from GitHub evidence
node src/cli.js \
  --repo gcc-foundation/gcc-openclaw-grants \
  --milestone "submission template, issue discussion, open source workflow" \
  --since 2026-03-01 \
  --out ./demo-report.md
```

Optional binary name after install / link: `milestone-agent`.

### GCC profile (markdown + JSON)

```bash
node src/cli.js \
  --repo gcc-foundation/gcc-openclaw-grants \
  --milestone "GCC allocation verification" \
  --profile gcc-allocation \
  --since 2026-03-01 \
  --out ./demo-gcc-report.md \
  --json-out ./demo-gcc-report.json
```

### Multi-source + HTML

```bash
node src/cli.js \
  --repo gcc-foundation/gcc-openclaw-grants \
  --milestone "GCC allocation verification" \
  --profile gcc-allocation \
  --providers github-api,github-actions,github-community,npm-registry,url-checker \
  --since 2026-03-01 \
  --out ./demo-full-report.md \
  --json-out ./demo-full-report.json \
  --html-out ./demo-full-report.html
```

### Web3 / community signals

```bash
node src/cli.js \
  --repo SomeOrg/SomeWeb3Repo \
  --milestone "Deploy smart contract, write documentation, reach 1000 members" \
  --contract-address "0x1234567890abcdef" \
  --article-urls "https://mirror.xyz/my-post" \
  --discord-invite "discord-developers" \
  --twitter-handle "vitalikbuterin" \
  --providers github-api,etherscan-api,article-crawler,discord-api,twitter-browser \
  --out ./demo-web3-report.md
```

### Optional LLM semantic mode

```bash
OPENAI_API_KEY=your_openai_key node src/cli.js \
  --repo gcc-foundation/gcc-openclaw-grants \
  --milestone "GCC allocation verification" \
  --profile gcc-allocation \
  --semantic-mode llm \
  --llm-model gpt-5-mini \
  --since 2026-03-01 \
  --out ./demo-llm-report.md
```

LLM mode is assistive — keep human review for final decisions. Each text rule records its evaluation status and model. Missing credentials, API failures and the 30-rule limit produce `llm_incomplete`; they never silently switch methods. Runs containing only structured rules report `structured` and make no LLM requests.

## Shared desktop and CLI execution

`node src/cli.js --pipeline --dependency-policy require-met` runs configured phases in dependency order. The default policy is `warn`; `require-met` stops before collecting a phase whose latest prerequisite report is not `met`. Completed reports remain available. Pipeline output paths are generated per phase; use `--reports-dir`, not a shared `--out`/`--json-out`/`--html-out`.

The desktop uses the same resolver. Managed project YAML supplies execution settings; database phase IDs, titles, dependencies and explicit profile choices define the managed graph. Explicit form fields override phase settings, which override top-level settings. Blank fields inherit settings. Report routing is controlled by desktop Settings, and relative paths are based on the app data directory. GitHub tokens are stored in the OS credential store and supplied only to the child process environment.

Desktop development/build prerequisites: official Node >=22, Rust stable, root and frontend npm dependencies, and `npx playwright install chromium --only-shell`. Run `npm run tauri --prefix frontend -- build --bundles app` on macOS. The build includes Node, JavaScript dependencies, profiles and Chromium; it does not search the installed user's PATH for Node. Source and target architecture must match. The build preserves previous generated engine directories as `resources/engine.previous-*`; remove those with `trash` when no longer needed. Report/profile deletion still requires the existing `trash` command.

Reports embed bounded PNG/JPEG attachments in Markdown, JSON and HTML. Move the report file without its original screenshot directory; PDF export uses the bundled browser. See [Stage B implementation and verification](docs/reviews/2026-10-25-stage-b-implementation.md) for the desktop contract, tests and platform limits.

## Providers

| Provider | What it collects |
|----------|------------------|
| `github-api` | Commits, PRs, issues, releases |
| `github-actions` | CI/CD workflow runs, success rate |
| `github-community` | Stars, forks, contributors |
| `github-discussions` | Discussion threads and top participants |
| `npm-registry` | Package publish status |
| `url-checker` | README external URL reachability |
| `etherscan-api` | Contract creation date and open-source status |
| `article-crawler` | Full-text extraction (Mirror, Notion, …) via Playwright |
| `discord-api` | Approximate members & online count (no bot token) |
| `twitter-browser` | Profile metrics via Playwright + optional Vision AI |

The default source is `github-api` except for the built-in GCC profile. Pass a comma-separated `--providers` list to expand.

## Phase-based milestones

Define phases in `.gcc-milestone.yaml` (or pass `--config <path>`):

```yaml
repo: owner/name
profile: gcc-allocation
reportsDir: reports
milestones:
  - id: M1
    title: Foundation
    milestone: "Set up repo and publish submission template"
  - id: M2
    title: Community proof
    milestone: "Reach active community discussions"
    dependsOn: M1
```

```bash
node src/cli.js --phase M2
```

- Phase mode is **opt-in**. Without `--phase`, use single-run `--milestone` as usual.
- Dependency lookup reads prior phase JSON under `reportsDir`. Missing or `not_met` dependencies **warn** but do not block.
- Phase runs compile a **Phase Progress Timeline** in markdown and HTML.
- Default outputs become timestamped files under `reportsDir` (explicit `--out` / `--json-out` / `--html-out` still win). A phase-aware JSON copy is always written for the next dependency check.

## CLI options

| Option | Description |
|--------|-------------|
| `--repo <owner/name>` | Required target repository for live runs |
| `--milestone <text>` | Required milestone text (single-run mode) |
| `--config <path>` | YAML config (default `.gcc-milestone.yaml`) |
| `--phase <id>` | Phase id from config |
| `--since <ISO date>` | Inclusive event window start |
| `--until <ISO date>` | Inclusive event window end |
| `--replay <report.json>` | Re-evaluate a v3 run offline with optional new rules and fresh output paths |
| `--out <path>` | Markdown report (default `./report.md`) |
| `--json-out <path>` | JSON report |
| `--html-out <path>` | HTML report |
| `--reports-dir <path>` | Phase reports / dependency dir (default `reports`) |
| `--rules-file <path>` | External YAML rules (overrides `--profile`) |
| `--profile <name>` | Built-in profile (`gcc-allocation`) |
| `--providers <list>` | Comma-separated providers |
| `--contract-address <address>` | Smart contract for `etherscan-api` |
| `--etherscan-url <url>` | Etherscan-compatible API URL |
| `--article-urls <urls>` | Comma-separated article URLs |
| `--discord-invite <code_or_url>` | Discord invite for community metrics |
| `--twitter-handle <handle>` | Twitter handle for `twitter-browser` |
| `--telegram-group <username_or_url>` | Telegram group for community metrics |
| `--batch <path>` | Batch config file path |
| `--semantic-mode <mode>` | `heuristic` (default) or `llm` |
| `--llm-model <name>` | OpenAI model when semantic mode is `llm` |

CLI flags override config. Config keys use camelCase (`rulesFile`, `jsonOut`, `htmlOut`, `reportsDir`).

### Rules YAML shape

```yaml
rules:
  - id: R1
    text: Description of the rule
    keywords: [keyword1, keyword2]
    source: github-api   # optional; must match PROVIDER_SOURCES exactly
```

## Environment

```bash
export GITHUB_TOKEN=your_github_pat   # or GH_TOKEN — higher GitHub rate limits
export ETHERSCAN_API_KEY=your_key     # contract verification
export OPENAI_API_KEY=your_key        # --semantic-mode llm + Twitter Vision AI
```

Browser providers (article crawler, Twitter) need Chromium once:

```bash
npx playwright install chromium
```

## Quality checks

```bash
npm test
npm run pack:check
npm run demo
npm run demo:gcc
npm run demo:html
```

## Status

**v0.4.0** — multi-provider evidence, YAML / profile rules, scoring with explainability, markdown + JSON + HTML reports, phase milestones with dependency warnings and timeline, optional LLM semantic assist.

Frontend under `frontend/` is a separate Vite + React + Tauri app (not part of the CLI package).

## License

MIT. See [LICENSE](./LICENSE).
