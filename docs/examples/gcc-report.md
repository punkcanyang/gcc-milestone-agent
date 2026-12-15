# Milestone Verification Report

- Repo: qa/repo
- Milestone: Deliver QA
- Profile: gcc-allocation
- Providers: github-api, github-actions
- Since: 2026-10-01T00:00:00.000Z
- Until: N/A
- Run ID: e6168f32-0ab0-4dae-bcec-7281990e891f
- Technical checks only: merged PR and successful CI. Eight prompts require human review before allocation.
- Result: **met**
- Collection: complete
- Human review: not_reviewed
- Reference Score: **21/100** (does not determine completion)
- Activity Score: 9/100
- Base Score (activity + rules): 13/100
- Provider Bonus: +8 (ci:8, community:0, npm:0, url:0)
- Semantic Mode: heuristic
- Required checks passed: 2/2
- Rule Pass Rate: 20% (2/10, including optional)

## Evidence Summary
- Commits counted: 0
- Pull requests counted: 1
- Issues counted: 0
- Releases counted: 1

## Evidence Links (sample)
### Commits
- (none)
### Pull Requests
- https://github.com/qa/repo/pull/1
### Issues
- (none)
### Releases
- https://github.com/qa/repo/releases/v1

## Rule Evaluation
- ❔ GCC-A1: Milestone scope is clearly documented (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. No sufficient evidence matched this rule.
- ❔ GCC-A2: Submission issue or discussion thread exists (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. No sufficient evidence matched this rule.
- ✅ GCC-A3: At least one pull request was merged [source: github-api] (required)
  - Evidence IDs: acc1d6803e5eec0b46de61f3c34442bd784dd53dea47e1d2e902043f0d167d3d
  - https://github.com/qa/repo/pull/1 (matched: )
  - [github-api] "Ship QA QA PR body" (https://github.com/qa/repo/pull/1)
  - semantic: met, confidence=100, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=1
  - rationale: Verified structured evidence satisfies the condition.
- ❔ GCC-A4: Workflow and process transparency are described (optional)
  - Evidence IDs: fec4bb52f8ae6d410e42aab8749dffe863eac134a22fc548f4d46867a031cfa8, 6b38032558f5c36a18c0582ee6550bc0b0c415613d0069637024caab6086cb10
  - https://github.com/qa/repo/releases/v1 (matched: public)
  - https://github.com/qa/repo/actions/runs/1 (matched: workflow)
  - [github-api] "Release v1 public release QA v1" (https://github.com/qa/repo/releases/v1)
  - [github-actions] "CI: success Workflow "CI" run #1 — success (main)" (https://github.com/qa/repo/actions/runs/1)
  - semantic: inconclusive, confidence=46, semanticCoverage=44%, keywordCoverage=50%, sourceDiversity=2
  - rationale: Text evidence requires human review. Some semantic evidence matched with 44% semantic coverage.
- ❔ GCC-A5: Verification output includes evidence links (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. No sufficient evidence matched this rule.
- ✅ GCC-A6: At least one completed workflow succeeded [source: github-actions] (required)
  - Evidence IDs: 6b38032558f5c36a18c0582ee6550bc0b0c415613d0069637024caab6086cb10
  - https://github.com/qa/repo/actions/runs/1 (matched: )
  - [github-actions] "CI: success Workflow "CI" run #1 — success (main)" (https://github.com/qa/repo/actions/runs/1)
  - semantic: met, confidence=100, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=1
  - rationale: Verified structured evidence satisfies the condition.
- ❔ GCC-A7: Project has community engagement [source: github-community] (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. The evidence source was unavailable or incomplete.
- ❔ GCC-A8: Package is published to registry [source: npm-registry] (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. The evidence source was unavailable or incomplete.
- ❔ GCC-A9: External links in docs are reachable [source: url-checker] (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. The evidence source was unavailable or incomplete.
- ❔ GCC-A10: Project has active community discussions [source: github-discussions] (optional)
  - Evidence IDs: none
  - (no matching evidence)
  - (no explainability snippets)
  - semantic: inconclusive, confidence=0, semanticCoverage=0%, keywordCoverage=0%, sourceDiversity=0
  - rationale: Text evidence requires human review. The evidence source was unavailable or incomplete.


## Risk Notes
- Semantic evaluation defaults to heuristic mode; optional LLM mode should still be human-reviewed.
- Keep human final approval (human-in-the-loop) before any fund allocation decision.
