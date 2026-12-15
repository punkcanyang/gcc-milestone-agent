export function buildFollowUp(report: object): null | {
  requests: { id: string; title: string; phase: string; due: string; items: string[] }[];
  reviewer: string[];
  text: string;
};
