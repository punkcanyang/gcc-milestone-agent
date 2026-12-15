export function quickOptions(input: string, now?: Date): { repo: string; milestone: string; profile: string; since: string; until: string };
export function plainReview(report: object): null | {
  title: string; result: string; counts: string; note: string;
  rows: { id: string; title: string; verdict: string; label: string; next: string }[];
};
