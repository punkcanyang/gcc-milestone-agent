# GCC Milestone Agent

Check a grant milestone against repository activity and other public evidence. The CLI and desktop app link each decision to its evidence, then save a report you can replay offline.

[中文速览](README.zh-CN.quick.md) · [中文指南](README.zh-CN.full.md) · [Sample report](docs/examples/gcc-report.md) · [Rules](#write-your-own-rules) · [Desktop](#desktop-app) · [Change log](docs/reviews/2026-12-15-verification.md)

## What passed?

In the [sample run](docs/examples/gcc-report.json), a merged pull request and a successful CI run satisfied both required checks. Eight other prompts still need a reviewer.

```text
Result             met
Required checks    2/2
All rules          2/10
Reference score    21/100
Human review       not_reviewed
```

**The required checks determine the result.** A high activity score cannot compensate for missing evidence. The tool leaves approval and funding decisions to reviewers.

## Try it offline

From a checkout with Node.js 18 or newer, install the dependencies. CI uses Node 22.

```sh
npm ci
node src/cli.js --replay docs/examples/gcc-report.json \
  --out review.md --json-out review.json --html-out review.html
```

Open `review.html` to inspect the rules or `review.md` to read the summary. The example uses simulated evidence for `qa/repo`. Replay runs locally without credentials. Use fresh output paths when repeating it, or omit the output flags to generate unique Markdown and JSON files.

## Verify a repository

Replace `owner/name` and the dates with the repository and review period you need.

```sh
node src/cli.js --repo owner/name --milestone "October delivery" \
  --profile gcc-allocation \
  --since 2026-10-01 --until 2026-10-31T23:59:59.999Z \
  --out october.md --json-out october.json --html-out october.html
```

The [GCC profile](profiles/gcc-allocation.yaml) selects `github-api` and `github-actions`. It requires at least one merged PR (GCC-A3) and one successful completed workflow run (GCC-A6). Explicit `--providers` replace that list. Without a profile, the default is `github-api`. A text-only milestone needs human review.

Both bounds are inclusive. A date means midnight UTC at the **start** of that day. Give timestamps a time zone and at most three fractional digits. CLI, YAML, batch and desktop settings reject impossible dates. PRs use merge time, releases use publication time and completed workflows use creation time. Stars, membership and URL availability reflect the time of collection.

### Read the result in CI

| JSON `status` | Exit | Meaning |
| --- | --- | --- |
| `met` | 0 | All required checks passed. |
| `partially_met` | 0 | Some required checks passed. |
| `not_met` | 0 | No required check passed. |
| `inconclusive` | 2 | A required check is unresolved, no required checks exist, or collection is incomplete. |
| Execution error | 1 | Configuration, dependency or output failed. |

For a CI gate, require **both** a successful command and a passing JSON status. Use a fresh destination for each run.

```sh
node src/cli.js --repo owner/name --milestone "Release" \
  --profile gcc-allocation --json-out check.json &&
  node -e "if (require('./check.json').status !== 'met') process.exit(1)"
```

GitHub collection reads up to ten pages per endpoint. Repeated records, inconsistent totals, missing pages or unresolved event times can make evidence incomplete. Inspect `collection.providers`, `providerErrors` and `providerMeta` before retrying. Incomplete collections leave the previous trend snapshot intact.

The reference score combines activity (60%), rule pass rate (40%) and provider bonuses (up to 20 points), capped at 100. Optional prompts count toward the displayed rule pass rate.

## Write your own rules

Save a file such as `release.yaml`. Rules are required by default. Set `required: false` for review prompts.

```yaml
rules:
  - id: RELEASE
    text: A stable release was published
    condition: { type: release.exists }
  - id: DOCS
    text: Can a new contributor follow the setup guide?
    keywords: [installation, setup]
    required: false
```

```sh
node src/cli.js --replay docs/examples/gcc-report.json \
  --rules-file release.yaml --json-out comparison.json
```

`--rules-file` overrides `--profile`. The [full example](templates/rules.verified.example.yaml) combines release, PR and CI checks. Other conditions include `url.reachable` and `metric.gte` for supported provider metrics. For live verification, select the providers your custom rules need.

### What replay preserves

- Schema v3 JSON contains evidence text, links, timestamps, provider facts, attachments, rule definitions and hashes. A single live run defaults to `report.md` and an archive under `.gcc-milestone/runs/`. Add `--html-out` for HTML. Protect reports as carefully as their source data.
- Replay verifies SHA-256 hashes, then evaluates the recorded evidence. It makes no provider or model requests and ignores local configuration. Changing rules cannot recover missing evidence. Hashes detect changes but cannot authenticate the author.
- The output records `replayOf`. Replay leaves snapshots, official phase decisions and dashboard statistics unchanged. Older reports remain readable. Offline replay requires a v3 bundle.

## Phases and batches

Use `.gcc-milestone.yaml` or pass `--config <path>`. Explicit CLI flags take precedence over phase settings, then project settings. YAML uses camelCase keys such as `rulesFile`, `reportsDir` and `dependencyPolicy`.

```yaml
repo: owner/name
profile: gcc-allocation
reportsDir: reports
milestones:
  - id: M1
    milestone: Merge the implementation and pass CI
  - id: M2
    milestone: Publish a stable release
    rulesFile: release.yaml
    dependsOn: [M1]
```

```sh
node src/cli.js --phase M1
node src/cli.js --pipeline --dependency-policy require-met
```

- `--phase` runs one phase. `--pipeline` runs the full dependency graph in order. Use `--reports-dir` for pipeline output. Each phase gets separate Markdown, JSON and HTML files.
- `warn` is the default dependency policy. `require-met` blocks a dependent phase unless the latest official prerequisite has complete evidence and passing structured checks. Supported schema/decision pairs are v2/v1 and v3/v2. The latter also requires valid hashes.
- The engine writes the official phase JSON last. Keep its generated filename in the reports directory. Custom exports and replay copies cannot replace that record. If requirements change, rerun affected prerequisites.
- For several repositories, run `node src/cli.js --batch batch.yaml`. The dashboard appears at `reports/index.html` by default. Use distinct file destinations. The CLI checks collisions with parent directories, snapshots and the dashboard before collection. Batch errors take precedence over inconclusive results.

```yaml
# batch.yaml
profile: gcc-allocation
projects:
  - repo: owner/first
    milestone: First delivery
  - repo: owner/second
    milestone: Second delivery
```

## Providers and credentials

Pass a comma-separated list with `--providers`. Run `node src/cli.js --help` for all options.

| Provider | Evidence or input |
| --- | --- |
| `github-api` | Commits, pull requests, issues and releases |
| `github-actions` | Completed workflows and success rates |
| `github-community` | Stars, forks and contributors |
| `github-discussions` | Discussions, replies and participants. Requires a GitHub token. |
| `npm-registry` | Published package metadata |
| `url-checker` | External links in the README |
| `etherscan-api` | Contract metadata via `--contract-address` and optional `--etherscan-url` |
| `article-crawler` | Article excerpts and screenshots via `--article-urls` |
| `discord-api` | Approximate membership via `--discord-invite` |
| `telegram-group` | Group membership via `--telegram-group` |
| `twitter-browser` | Profile metrics and screenshots via `--twitter-handle` |

Set credentials through the environment. Use `GITHUB_TOKEN` or `GH_TOKEN` for authenticated GitHub requests and `ETHERSCAN_API_KEY` for contract checks. Browser providers require `npx playwright install chromium`. Public HTTP(S) and GET/HEAD restrictions can prevent collection from authenticated or interactive sites.

`OPENAI_API_KEY` enables optional Twitter image analysis and `--semantic-mode llm` for text rules. These features may send evidence to an external model and incur charges. Use `--llm-model` to select a model. Missing credentials, model errors and the 30-rule limit produce `llm_incomplete`. Text suggestions require human review. Structured-only rule sets make no semantic model calls.

## Desktop app

The React and Tauri app shares the CLI engine. Project YAML defines collection settings. The project database manages phase IDs, titles, dependencies and profile selections. Settings controls report storage. GitHub credentials use the OS credential store.

Open a v3 report and select **離線重播並另存**. History labels the copy. The dashboard matches exact phase IDs and counts only live reports. Use the CLI to test alternate rules.

Build on macOS with official Node.js 22 or newer, Rust stable and the matching target architecture. The bundle includes Node, providers and Chromium for PDF export. The app uses the `trash` command for report and profile deletion.

```sh
npm ci --prefix frontend
npx playwright install chromium --only-shell
npm run tauri --prefix frontend -- build --bundles app
```

## Development

```sh
npm test
npm run pack:check
npm test --prefix frontend
cargo test --locked --manifest-path frontend/src-tauri/Cargo.toml
```

The CLI package excludes the desktop app. See the [regression and review record](docs/reviews/2026-12-15-verification.md) for the scope of the local verification.

## Sponsor and license

Sponsored by [GCC](https://www.gccofficial.org/) (Global Chinese Community of Universal Digital Commons), a Chinese-speaking public goods funding community supporting open source, privacy, security and decentralized governance. Follow [@GCCofCommons](https://x.com/GCCofCommons).

[MIT License](LICENSE)
