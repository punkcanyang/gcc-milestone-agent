# Milestone Verification Report

- Repo: qa/demo
- Milestone: Demo · Simulated grant · M1
- Profile: none
- Providers: github-api, github-actions
- Since: 2026-10-01T00:00:00.000Z
- Until: N/A
- Run ID: ac08f311-f8a6-4e6c-b567-ee181b5a0294
- Result: **partially_met**
- Collection: complete
- Human review: not_reviewed
- Reference Score: **33/100** (does not determine completion)
- Activity Score: 9/100
- Base Score (activity + rules): 25/100
- Provider Bonus: +8 (ci:8, community:0, npm:0, url:0)
- Semantic Mode: structured
- Required checks passed: 1/2
- Rule Pass Rate: 50% (1/2, including optional)

## Evidence Summary
- Commits counted: 0
- Pull requests counted: 1
- Issues counted: 0
- Releases counted: 1

## Evidence Links (sample)
### Commits
- (none)
### Pull Requests
- https://github.com/qa/demo/pull/7
### Issues
- (none)
### Releases
- https://github.com/qa/demo/releases/tag/v1.0.0

## Proposal review

    proposal.md
    SHA-256 9b4d89d4c1ce613159c7d5f398da13aa9e8bd870bd3845a544d805d4a4c7df8e
    Confirmed plan 933f02d66c5aa2686b1bbf34960b53d382d646b13a7f0226c2bf016702279de5

- PR #7 · https://github.com/qa/demo/commit/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

        [code] src/export.ts +1 -0 · 1 new lines
        [test] test/export.test.ts +1 -0 · 1 new lines
        [docs] README.md +1 -0 · 1 new lines

### D1 · met

    Export a report as PDF
    Quote · - Export a report as PDF
    M1 · 100 USDC · 2026-10-31

    PR #7 · PDF export

<https://github.com/qa/demo/pull/7>

    aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

<https://github.com/qa/demo/commit/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa>

    src/export.ts:15 · export function exportPdf() { return render(); }

<https://github.com/qa/demo/blob/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/src/export.ts#L15>

    test/export.test.ts:15 · test('exports a PDF', checkPdf);

<https://github.com/qa/demo/blob/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/test/export.test.ts#L15>

    CI: success

<https://github.com/qa/demo/actions/runs/15>

    Published

<https://github.com/qa/demo/releases/tag/v1.0.0>

    版本包含此合併提交

<https://github.com/qa/demo/compare/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa...cccccccccccccccccccccccccccccccccccccccc>


### D2 · not_met

    Search the full text of reports
    Quote · - Search the full text of reports
    M1 · 100 USDC · 2026-10-31
    合併紀錄中找不到指定路徑：src/search.ts


## Risk Notes
- Semantic evaluation defaults to heuristic mode; optional LLM mode should still be human-reviewed.
- Keep human final approval (human-in-the-loop) before any fund allocation decision.
