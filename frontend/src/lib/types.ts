// Types for GCC Milestone Agent

export interface Commitment {
  id: string;
  text: string;
  quote: string;
  phase: string;
  amount: string;
  due: string;
  pr: string;
  expectedSha?: string;
  path: string;
  marker: string;
  testPath: string;
  testMarker: string;
  workflow: string;
  releaseTag: string;
}

export interface ProposalPlan {
  version: 1;
  project: string;
  repo: string;
  extraction: string;
  source: { ref: string; text: string; kind: string; sha256: string };
  commitments: Commitment[];
}

export interface Discovery {
  repo: string;
  merges: number;
  warnings: string[];
  suggestions: {
    id: string;
    criteria: Pick<Commitment, "path" | "marker" | "pr" | "expectedSha" | "testPath" | "testMarker" | "workflow">;
    matched: string[];
    gaps: string[];
    lines: { path: string; line: number; snippet: string; url: string }[];
    released: string[];
    mergedAt: string;
  }[];
}

export interface VerificationRequest {
  discover?: boolean;
  proposal?: { url?: string; text?: string; name?: string; pdf?: string };
  plan?: ProposalPlan;
  confirm_plan?: boolean;
  plan_phase?: string;
  replay_id?: string;
  repo: string;
  milestone: string;
  since?: string;
  until?: string;
  profile?: string;
  rules_file?: string;
  providers?: string;
  output_dir?: string;
  project_id?: number;
  phase?: string;
  pipeline?: boolean;
  dependency_policy?: "warn" | "require-met";
  semantic_mode?: "heuristic" | "llm";
}

export interface VerificationResult {
  draft?: ProposalPlan;
  discovery?: Discovery;
  success: boolean;
  summary: string;
  report_path?: string;
  json_path?: string;
  html_path?: string;
  error?: string;
  status?: string;
  phase_id?: string;
  runs?: VerificationResult[];
}

export interface ReportSummary {
  run_id?: string | null;
  phase_id?: string | null;
  replay_of?: string | null;
  id: string;
  repo: string;
  milestone: string;
  score: number;
  status: "met" | "partially_met" | "not_met" | "inconclusive";
  date: string;
  report_path: string;
  json_path?: string;
  html_path?: string;
}

export interface EvidenceCounts {
  commits: number;
  pulls: number;
  issues: number;
  releases: number;
}

export interface SemanticVerdict {
  verdict: "met" | "partially_met" | "not_met" | "inconclusive";
  confidence: number;
  rationale: string;
  semanticCoverage: number;
  keywordCoverage: number;
  sourceDiversity: number;
}

export interface RuleResult {
  delivery?: { gaps: string[]; sha?: string; pr?: number; notes: { note: string; url: string }[] };
  evidenceIds?: string[];
  consideredEvidenceIds?: string[];
  evaluation?: { method: string; status: string; model?: string };
  matched: boolean;
  keywordMatched?: boolean;
  passed?: boolean;
  hitCount: number;
  sampleLinks: { url: string; matchedKeywords: string[] }[];
  explainability: {
    url: string;
    source: string;
    matchedKeywords: string[];
    snippet: string;
  }[];
  semantic: SemanticVerdict;
}

export interface Rule {
  condition?: Partial<Commitment> & { type: string };
  required?: boolean;
  id: string;
  text: string;
  source?: string;
  keywords: string[];
  result: RuleResult;
}

export interface ProviderBonusBreakdown {
  ci: number;
  community: number;
  npm: number;
  url: number;
}

export interface Report {
  config?: { deliveryPlan?: { source: { ref: string; sha256: string }; planHash: string } };
  schemaVersion?: number;
  runId?: string;
  replayOf?: string;
  rulesHash?: string;
  evidenceHash?: string;
  requiredStats?: { passed: number; total: number };
  evidenceBundle?: { items: { id: string; source: string; type: string; url?: string; title: string;
    metadata?: { number?: number; sha?: string; files?: { path: string; kind: string; additions: number; deletions: number; unavailable?: boolean }[] };
    eventAt?: string; observedAt: string }[] };
  collection?: { status: "complete" | "incomplete"; providers: Record<string, string>; missingSources: string[] };
  reviewStatus?: string;
  generatedAt: string;
  repo: string;
  milestone: string;
  profile?: string;
  providers: string[];
  since?: string;
  until?: string;
  status: "met" | "partially_met" | "not_met" | "inconclusive";
  score: number;
  activityScore: number;
  baseScore: number;
  providerBonus: number;
  providerBonusBreakdown: ProviderBonusBreakdown;
  attachments?: { id: string; url: string; source?: string }[];
  attachmentWarnings?: string[];
  semanticMode: string;
  semanticWarnings: string[];
  rulePassRate: number;
  ruleStats: { passed: number; total: number };
  evidenceCounts: EvidenceCounts;
  evidenceLinks: {
    commits: string[];
    pulls: string[];
    issues: string[];
    releases: string[];
  };
  rules: Rule[];
  providerErrors: { provider: string; message: string }[];
  providerMeta: Record<string, unknown>;
}

export interface AppConfig {
  reports_dir: string;
  github_token?: string;
  token_configured?: boolean;
  clear_github_token?: boolean;
}

export interface Project {
  id?: number;
  repo: string;
  name: string;
  description: string;
  config_yaml: string;
  created_at: string;
}

export interface MilestonePhase {
  id?: number;
  project_id: number;
  phase_id: string;
  title: string;
  depends_on: string; // JSON string of phase_ids
  rules_profile?: string;
  created_at: string;
}

export interface ProjectWithPhases {
  project: Project;
  phases: MilestonePhase[];
}

export interface VerificationRun {
  id?: number;
  project_id: number;
  phase_id?: string;
  status: "met" | "partially_met" | "not_met" | "inconclusive" | "failed";
  score: number;
  rule_pass_rate: number;
  commits_count: number;
  pulls_count: number;
  issues_count: number;
  releases_count: number;
  stars?: number;
  forks?: number;
  contributors?: number;
  json_path: string;
  html_path: string;
  markdown_path: string;
  error_message?: string;
  generated_at: string;
}

export interface ProfileRule {
  required?: boolean;
  condition?: Record<string, unknown>;
  id: string;
  text: string;
  keywords: string[];
  source?: string;
}

export interface ProfileSummary {
  name: string;
  is_builtin: boolean;
  rules: ProfileRule[];
  file_path?: string;
}

/*
__ai_context__
本文件定义了前端 React 所有的核心数据接口和模型类型，包含校验请求、报告详情、规则集定义等。
*/

// [For Future AI]
// 1. Key assumptions made:
//    - ProfileSummary.file_path contains the absolute physical path of custom profile YAMLs on the disk.
//    - ProfileSummary.is_builtin distinguishes readonly builtin profiles from editable ones.
// 2. Potential edge cases to watch:
//    - VerificationRequest.rules_file may be omitted if we use builtin profiles.
// 3. Dependencies on other modules:
//    - Used directly by store.ts, api.ts and page components.
