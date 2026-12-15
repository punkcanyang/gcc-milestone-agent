import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import type {
  ReportSummary,
  Report,
  VerificationRequest,
  VerificationResult,
  AppConfig,
  Project,
  MilestonePhase,
  ProjectWithPhases,
  VerificationRun,
  ProfileSummary,
  ProfileRule,
} from "./types";
import * as api from "./api";


interface AppState {
  // Reports
  reports: ReportSummary[];
  currentReportId: string | null;
  currentReport: Report | null;
  currentReportMarkdown: string | null;
  isLoadingReports: boolean;
  isLoadingReport: boolean;

  // Projects & DB Runs
  projects: ProjectWithPhases[];
  currentProject: ProjectWithPhases | null;
  projectRuns: VerificationRun[];
  isLoadingProjects: boolean;
  isLoadingRuns: boolean;

  // Verification
  isRunning: boolean;
  lastResult: VerificationResult | null;
  verificationLogs: { stream: "stdout" | "stderr"; line: string }[];
  activeProjectId: number | null;
  activePhaseId: string | null;
  activePipelineProjectId: number | null;

  // Config
  config: AppConfig | null;

  // Profiles
  profiles: ProfileSummary[];
  isLoadingProfiles: boolean;
  profilesError: string | null;

  // Actions
  loadReports: () => Promise<void>;
  loadReport: (id: string) => Promise<void>;
  runVerification: (
    request: VerificationRequest,
    projectId?: number,
    phaseId?: string
  ) => Promise<VerificationResult>;
  deleteReport: (id: string) => Promise<void>;
  loadConfig: () => Promise<void>;
  saveConfig: (config: AppConfig) => Promise<void>;
  clearLogs: () => void;
  runProjectPipeline: (projectId: number) => Promise<boolean>;

  // Project Actions
  loadProjects: () => Promise<void>;
  createProject: (
    project: Omit<Project, "id" | "created_at">,
    phases: Omit<MilestonePhase, "id" | "project_id" | "created_at">[]
  ) => Promise<number>;
  deleteProject: (id: number) => Promise<void>;
  setCurrentProject: (project: ProjectWithPhases | null) => void;
  loadProjectRuns: (projectId: number) => Promise<void>;

  // Profile Actions
  loadProfiles: () => Promise<void>;
  saveProfile: (name: string, rules: ProfileRule[]) => Promise<string>;
  deleteProfile: (name: string) => Promise<void>;
}


let reportRequest = 0;
export const useStore = create<AppState>((set, get) => ({
  // Initial state
  reports: [],
  currentReportId: null,
  currentReport: null,
  currentReportMarkdown: null,
  isLoadingReports: false,
  isLoadingReport: false,
  isRunning: false,
  lastResult: null,
  verificationLogs: [],
  activeProjectId: null,
  activePhaseId: null,
  activePipelineProjectId: null,
  config: null,

  projects: [],
  currentProject: null,
  projectRuns: [],
  isLoadingProjects: false,
  isLoadingRuns: false,

  profiles: [],
  isLoadingProfiles: false,
  profilesError: null,

  // Load all reports
  loadReports: async () => {
    set({ isLoadingReports: true });
    try {
      const reports = await api.listReports();
      set({ reports, isLoadingReports: false });
    } catch (error) {
      console.error("Failed to load reports:", error);
      set({ isLoadingReports: false });
    }
  },

  // Load a specific report
  loadReport: async (id: string) => {
    const request = ++reportRequest;
    set({ isLoadingReport: true, currentReportId: id, currentReport: null, currentReportMarkdown: null });
    try {
      // 直接重開報告頁時，歷史清單可能尚未載入。切頁後勿顯示先前報告的補件內容。
      if (!get().reports.some(row => row.id === id)) await get().loadReports();
      if (request !== reportRequest) return;
      const reportSummary = get().reports.find(row => row.id === id);
      if (!reportSummary) {
        set({ isLoadingReport: false });
        return;
      }
      // Load JSON report if available
      if (reportSummary.json_path) {
        const report = await api.readReportJson(reportSummary.json_path);
        if (request !== reportRequest) return;
        set({ currentReport: report });
      }

      // Load markdown report
      const markdown = await api.readReport(reportSummary.report_path);
      if (request === reportRequest) set({ currentReportMarkdown: markdown, isLoadingReport: false });
    } catch (error) {
      if (request !== reportRequest) return;
      console.error("Failed to load report:", error);
      set({ isLoadingReport: false });
    }
  },

  // Run verification
  runVerification: async (
    request: VerificationRequest,
    projectId?: number,
    phaseId?: string
  ) => {
    set({
      isRunning: true,
      lastResult: null,
      activeProjectId: projectId || null,
      activePhaseId: phaseId || null,
    });
    try {
      const result = await api.runVerification({ ...request, project_id: projectId, phase: phaseId });
      set({ lastResult: result });
      if (result.error) set(state => ({ verificationLogs: [...state.verificationLogs, { stream: "stderr", line: result.error! }] }));

      await get().loadReports();
      if (projectId) await get().loadProjectRuns(projectId);

      return result;
    } catch (error) {
      const result: VerificationResult = {
        success: false,
        summary: "",
        error: String(error),
      };
      set({ lastResult: result });
      if (result.error) set(state => ({ verificationLogs: [...state.verificationLogs, { stream: "stderr", line: result.error! }] }));
      return result;
    } finally {
      set({ isRunning: false, activeProjectId: null, activePhaseId: null });
    }
  },

  // Delete a report
  deleteReport: async (id: string) => {
    const { reports } = get();
    const report = reports.find((r) => r.id === id);

    if (!report) {
      console.error("Report not found:", id);
      return;
    }

    try {
      await api.deleteReport(
        report.report_path,
        report.json_path,
        report.html_path
      );

      // Reload reports list
      get().loadReports();
    } catch (error) {
      console.error("Failed to delete report:", error);
    }
  },

  // Load config
  loadConfig: async () => {
    try {
      const config = await api.getAppConfig();
      set({ config });
    } catch (error) {
      console.error("Failed to load config:", error);
    }
  },

  // 儲存錯誤必須顯示給表單；不要將輸入中的 Token 留在 store。
  saveConfig: async (config: AppConfig) => {
    await api.saveAppConfig(config);
    set({ config: await api.getAppConfig() });
  },

  // Load projects from database
  loadProjects: async () => {
    set({ isLoadingProjects: true });
    try {
      const projects = await api.listProjects();
      set({ projects, isLoadingProjects: false });
    } catch (error) {
      console.error("Failed to load projects:", error);
      set({ isLoadingProjects: false });
    }
  },

  // Create project with phases
  createProject: async (project, phases) => {
    try {
      const id = await api.createProject(project, phases);
      get().loadProjects();
      return id;
    } catch (error) {
      console.error("Failed to create project:", error);
      throw error;
    }
  },

  // Delete project
  deleteProject: async (id) => {
    try {
      await api.deleteProject(id);
      
      // 如果当前项目是被删除的项目，清空当前项目状态
      const { currentProject } = get();
      if (currentProject && currentProject.project.id === id) {
        set({ currentProject: null, projectRuns: [] });
      }

      get().loadProjects();
    } catch (error) {
      console.error("Failed to delete project:", error);
    }
  },

  // Set current active project
  setCurrentProject: (project) => {
    set({ currentProject: project });
    if (project && project.project.id) {
      get().loadProjectRuns(project.project.id);
    } else {
      set({ projectRuns: [] });
    }
  },

  // Load runs history for a project
  loadProjectRuns: async (projectId) => {
    set({ isLoadingRuns: true });
    try {
      const projectRuns = await api.getProjectRuns(projectId);
      set({ projectRuns, isLoadingRuns: false });
    } catch (error) {
      console.error("Failed to load project runs:", error);
      set({ isLoadingRuns: false });
    }
  },

  // Load profiles
  loadProfiles: async () => {
    set({ isLoadingProfiles: true, profilesError: null });
    try {
      const profiles = await api.listProfiles();
      set({ profiles, isLoadingProfiles: false });
    } catch (error) {
      console.error("Failed to load profiles:", error);
      set({ isLoadingProfiles: false, profilesError: String(error) });
    }
  },

  // Save profile
  saveProfile: async (name, rules) => {
    try {
      const path = await api.saveProfile(name, rules);
      await get().loadProfiles();
      return path;
    } catch (error) {
      console.error("Failed to save profile:", error);
      throw error;
    }
  },

  // Delete profile
  deleteProfile: async (name) => {
    try {
      await api.deleteProfile(name);
      await get().loadProfiles();
    } catch (error) {
      console.error("Failed to delete profile:", error);
      throw error;
    }
  },

  // Clear verification logs
  clearLogs: () => {
    set({ verificationLogs: [] });
  },

  // 與 CLI 共用後端分期流程；相依政策讀取專案 YAML，預設 warn。
  runProjectPipeline: async (projectId) => {
    if (get().isRunning) return false;
    get().clearLogs();
    set({ activePipelineProjectId: projectId });
    try {
      const result = await get().runVerification({ repo: "", milestone: "", pipeline: true }, projectId);
      return result.success;
    } finally { set({ activePipelineProjectId: null }); }
  },
}));

// Listen to verification logs globally via Tauri Event
listen<{ stream: "stdout" | "stderr"; line: string }>("verification-log", (event) => {
  const { payload } = event;
  useStore.setState((state) => ({
    verificationLogs: [...state.verificationLogs, payload],
  }));
});

/*
__ai_context__
本模块使用 Zustand 进行全局状态管理，提供对报告历史、项目及阶段（Milestone Phase）、
验证日志流、应用程序配置以及规则集（Rules Profile）的状态持有与 CRUD Actions 封装。
*/

// [For Future AI]
// 1. Key assumptions made:
//    - listProfiles returns builtin and custom rulesets. custom ones have is_builtin = false and file_path set to their path on disk.
//    - runProjectPipeline resolves custom profiles by comparing phase.rules_profile with loaded profile names.
// 2. Potential edge cases to watch:
//    - If saveProfile or deleteProfile fails, an error is thrown, which must be caught by components.
// 3. Dependencies on other modules:
//    - Depends on api.ts for Tauri IPC wrapper invocations.
//    - Listened events: verification-log.
