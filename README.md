# ![GCC Milestone Agent](assets/readme/hero.svg)

**Check grant milestones against GitHub.** Find the code, tests and releases behind each promise. Ask for missing evidence.

**[Mac DMG (Apple Silicon)][mac]** · **[Offline demo][demo]**<br>
[中文速览](README.zh-CN.quick.md) · [中文指南](README.zh-CN.full.md) · [Install](#desktop-app) · [CLI](#try-it-offline) · [Reference](#cli-reference)

## Did the team deliver both features?

Pull request #7 passed CI. Only one of the two features in the [sample proposal](docs/examples/proposal.md) meets the [review criteria](docs/examples/proposal-plan.json).

| Promise | Sample evidence |
| --- | --- |
| **PDF export** | **Met.** PR #7 adds `exportPdf` and a test. CI passed on the merge commit included in `v1.0.0`. |
| **Full-text search** | **Missing evidence.** No change to `src/search.ts`. Ask for the PR and file path. |

[Example report](docs/examples/proposal-report.md) · [Archived evidence](docs/examples/proposal-report.json)

## Try a review without installing anything

1. [Download index.html][demo] and open it in a browser with JavaScript enabled. No account, server or API key is needed.
2. Select **試用範例** (try the sample). Expand **查看證據與判定依據** to inspect the evidence behind each result.
3. Edit the request for the missing search feature. Choose **複製補件清單** to copy it or **下載文字檔** to save it. You decide what to send.

![Offline viewer with one verified feature and a draft asking for the missing search PR](assets/readme/offline.png)

**Already have a report?** Select **開啟自己的報告** to load a local v3 proposal or GCC activity report up to 8 MiB. The viewer checks SHA-256 hashes on your device. They detect inconsistent data but cannot authenticate the author. Save your edits before switching files.

## Desktop app

**[Download v0.1.0 for Apple Silicon][mac]** · macOS 12 or later · [Release notes][release] · [SHA-256][sums]

The app is signed with Developer ID and notarized by Apple. No GitHub sign-in is required to download it. Open the DMG, drag **GCC Milestone Agent** to **Applications**, then launch it from there.

### Start with what you have

- **Just exploring** — Choose **試用範例** → **查看這兩項的證據**. The sample runs offline and stays out of your history.
- **A GitHub repository** — Paste its URL and select **開始檢查** for a 30-day activity summary.
- **A grant application** — Select **匯入申請書**, confirm the repository and dates, then choose **自動尋找證據**. Review each suggested match before accepting it.

<details>
<summary><strong>See the desktop start screen</strong></summary>

![Desktop start screen with an offline walkthrough, proposal import and a GitHub URL field](assets/readme/quick-start.png)

</details>

<details>
<summary><strong>Verify the download, manage reports and replay a review</strong></summary>

In your download folder, run `shasum -a 256 GCC-Milestone-Agent-macOS-arm64.dmg`. Compare the result with the DMG entry in [SHA256SUMS][sums].

The React and Tauri app shares the CLI engine. Project YAML defines collection settings. The project database manages phase IDs, titles, dependencies and profile selections. Settings controls report storage. GitHub credentials use the OS credential store.

Open a v3 report and select **離線重播並另存**. History labels the copy. The dashboard matches exact phase IDs and counts only live reports. Use the CLI to test alternate rules.

</details>

## Try it offline

From a checkout with Node.js 18 or newer, install dependencies once. CI uses Node 22. You can then replay the sample without a network connection or credentials.

```sh
npm ci
node src/cli.js --replay docs/examples/proposal-report.json \
  --out review.md --json-out review.json --html-out review.html
```

Open `review.html`. The [sample report](docs/examples/proposal-report.md) shows `partially_met` because one of two commitments matched. The links use simulated data. Give each replay fresh output paths or omit the flags for automatic Markdown and JSON names.

### Ask the team for evidence

```sh
node src/cli.js --follow-up docs/examples/proposal-report.json
```

The command checks the archive and prints a request for the search PR and file path. It leaves out PDF export because the evidence is already there.

<details>
<summary><strong>What goes into the request?</strong></summary>

Only required proposal items with a known evidence gap enter the draft. The command writes the team message to stdout and reviewer reminders to stderr. On success, empty stdout means there is nothing ready to share. Incomplete collection, ambiguous results and missing criteria go to the reviewer.

Check the repository, phase, title and dates before sharing. Nothing is sent automatically. Desktop and web edits stay on screen. New proposal reports include the draft in Markdown, HTML and JSON (`followUp`). Activity checks cannot produce a proposal request.

</details>

## Check recent activity

```sh
node src/cli.js --quick https://github.com/owner/name
```

Replace `owner/name` with a real repository. The GCC profile checks the last 30 days and writes three reports under `reports/`. A merge and successful workflow can come from **different commits**. Workflow creation time determines inclusion.

## Review a proposal

Use the proposal workflow to check specific promises. Confirm the plan before collecting evidence, then inspect the cited lines and tests yourself. Reviewers make the final decision.

<details>
<summary><strong>Import a proposal, find evidence and confirm a plan</strong></summary>

**1. Import.** In the desktop app, choose **提案驗收**. For the CLI, start with a text file, Markdown, a PDF with selectable text, a GitHub Issue or Discussion URL, or `-` for stdin. Discussions require a GitHub token.

```sh
node src/cli.js --proposal docs/examples/proposal.md --plan-out draft.json
```

**2. Find evidence.** Verify the repository, source excerpts, phases, amounts and deadlines. Replace the fictional `qa/demo` with a real repository before contacting GitHub. Keep `source` intact.

In the desktop app, choose **自動尋找證據**. Compare each proposed line with the promise. Select **採用** only for relevant matches. Optionally require a verified release. Edits to the draft or scope clear the selections. Expand **進階設定** to enter your own criteria.

```sh
node src/cli.js --discover draft.json --plan-phase M1 --since 2026-10-01
```

The CLI prints candidates as JSON. Copy accepted `criteria` into the matching commitment by ID. Keep `expectedSha` with its PR number. Set `releaseTag` separately if the proposal requires a specific release. See the [worked example](docs/examples/proposal-plan.json). Discovery leaves the draft, reports and history untouched. It sends no data to AI. Exit code 2 signals collection warnings.

<details>
<summary>How discovery works and when to enter criteria manually</summary>

Discovery checks added identifiers and test names for matching terms, including a small Chinese and English vocabulary. It suggests at most one merge per promise. For suggested checks, only the latest created completed push run for each workflow name on that SHA can qualify. Conflicting results at the same time require review. Discovery compares up to three eligible release tags per candidate, with at most 12 additional comparisons per search. Existing implementation, test and workflow conditions are kept. A missing suggestion can mean the team used different terminology. Ask for a PR or specify the files manually.

| Fields | What to enter |
| --- | --- |
| `path`, `marker` | Exact repository path and case-sensitive text on a newly added line. Text documentation can use these two fields alone. |
| `testPath`, `testMarker`, `workflow` | For code, identify a test added in the same merge and the name of a successful push workflow on that SHA. |
| `pr`, `releaseTag` | Optionally restrict to a PR number or require a published stable release containing the merge. |
| `phase`, `due`, `amount` | Phase ID, inclusive UTC deadline in `YYYY-MM-DD` and the original amount. Amounts are for review only. |

</details>

**3. Confirm and collect.** Use a reviewed plan pointing to a real repository. The sample repository `qa/demo` is fictional. Omit `--plan-phase` to check all commitments.

```sh
node src/cli.js --plan draft.json --confirm-plan --plan-phase M1 \
  --since 2026-10-01 --reports-dir reports
```

The command checks GitHub again. A changed or missing selected SHA requires a new review. The desktop view, Markdown, JSON (`plainReview`) and HTML present the same plain-language summary in Traditional Chinese. Expand each item in the app to inspect evidence and gaps. Review the lines and test assertions yourself. A match establishes the presence of the requested evidence. The tool never runs submitted code or proves that CI exercised a particular test. A rebase with several commits may leave earlier changes outside the final commit diff.

<details>
<summary>Limits, privacy and optional AI</summary>

- Local parsing recognizes headings, lists and simple tables. Check the draft for omissions. Limits are 8 MiB per input file, 100 text PDF pages, 120,000 characters and 50 commitments. Scans require a transcript.
- Use markers of at least three characters. Missing criteria or incomplete collection can produce `inconclusive`. Narrow the window or pin PRs if a review exceeds 20 merges, 100 files per merge, 2 MiB of normalized changes or 40 release comparisons.
- The earlier of `due` (end of day UTC) and `--until` applies. CI uses the completed run’s last update as a conservative bound. The release comparison records the tag target observed during collection. A moved tag can obscure its original target.
- Drafts contain the full source. JSON evidence can contain private code. Protect both. Each use of `--semantic-mode llm` opts into sending the proposal during import or commitments and up to 160 sampled lines during review to OpenAI. This requires `OPENAI_API_KEY` and may incur charges. Suggestions cannot change a verdict. Replay reuses saved notes.
- Proposal mode has its own confirmation step. It does not load YAML, combine with profiles or issue phase approvals for a pipeline.

</details>

</details>

## CLI reference

<details>
<summary><strong>Check a date range and interpret CI exit codes</strong></summary>

### Verify a repository

For a repository-wide activity check, use the GCC profile. In the [profile example](docs/examples/gcc-report.md), both required checks pass, eight prompts remain for review and the reference score is 21/100. Replace `owner/name` and the dates for a live check.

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
| `partially_met` | 0 | Some checks passed or a delivery has partial evidence. |
| `not_met` | 0 | No required check passed or showed partial delivery. |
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

</details>

<details>
<summary><strong>Write custom rules and replay archived evidence</strong></summary>

### Write your own rules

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

</details>

<details>
<summary><strong>Configure phases, dependencies and batch reports</strong></summary>

### Phases and batches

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

</details>

<details>
<summary><strong>Choose providers, credentials and optional AI settings</strong></summary>

### Providers and credentials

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

`OPENAI_API_KEY` enables optional Twitter image analysis and `--semantic-mode llm` for text rules. These features may send evidence to an external model and incur charges. Use `--llm-model` to select a model. Missing credentials, model errors and the 30-rule limit produce `llm_incomplete`. Text suggestions require human review. For YAML rules, structured-only sets make no semantic model calls.

</details>

## Development

<details>
<summary><strong>Build, sign and notarize the Mac app</strong></summary>

### Build from source

Use an Apple Silicon Mac with official Node.js 22 or newer and Rust stable. The bundle includes Node, providers and Chromium for PDF export. The app uses the `trash` command for report and profile deletion.

```sh
npm ci
npm ci --prefix frontend
npx playwright install chromium --only-shell
npm run package:mac
```

This builds a local preview, mounts the image and tests the bundled engine. Local and CI previews skip notarization.

<details>
<summary>Maintainers · Sign and notarize a release</summary>

Set `GCC_SIGN_IDENTITY` to the SHA-1 fingerprint of a valid Developer ID Application identity in Keychain. Set `GCC_NOTARY_PROFILE` to the name of your saved notarytool profile. After building the app, run these commands, replacing `signed-XXXXXX` with the directory name printed by the first command.

```sh
node scripts/package-macos.mjs --developer-id
node scripts/notarize-macos.mjs submit signed-XXXXXX
node scripts/notarize-macos.mjs finish signed-XXXXXX
```

If Apple is still processing the submission, repeat only `finish` later. Publish the DMG, `index.html` and `SHA256SUMS` from `artifacts/signed-XXXXXX/notarized/` after verification succeeds.

</details>

</details>

<details>
<summary><strong>Run the test suite and check the CLI package</strong></summary>

```sh
npm run web:build
npm test
npm run test:web
npm run pack:check
npm test --prefix frontend
cargo test --locked --manifest-path frontend/src-tauri/Cargo.toml
```

</details>

The CLI package excludes the desktop app.

[Offline viewer and packaging tests](docs/reviews/2026-12-15-kj.md) · [Guided review tests](docs/reviews/2026-12-15-fghi.md) · [Proposal tests](docs/reviews/2026-12-15-de.md) · [Verification fixes](docs/reviews/2026-12-15-verification.md)

## Sponsor and license

Sponsored by [GCC](https://www.gccofficial.org/) (Global Chinese Community of Universal Digital Commons), a Chinese-speaking public goods funding community supporting open source, privacy, security and decentralized governance. Follow [@GCCofCommons](https://x.com/GCCofCommons).

[MIT License](LICENSE)

[mac]: https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/GCC-Milestone-Agent-macOS-arm64.dmg
[demo]: https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/index.html
[release]: https://github.com/punkcanyang/gcc-milestone-agent/releases/tag/desktop-v0.1.0
[sums]: https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/SHA256SUMS
