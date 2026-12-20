export const SUBJECTS = [
  { slug: "calculus", label: "Calculus" },
  { slug: "algebra", label: "Algebra" },
  { slug: "programming", label: "Programming" },
  { slug: "statistics", label: "Statistics" },
  { slug: "physics", label: "Physics" },
  { slug: "other", label: "Other" },
] as const;

export type SubjectSlug = (typeof SUBJECTS)[number]["slug"];

export function isSubjectSlug(value: unknown): value is SubjectSlug {
  return typeof value === "string" && SUBJECTS.some((s) => s.slug === value);
}

export function subjectLabel(slug: string): string {
  return SUBJECTS.find((s) => s.slug === slug)?.label ?? "Other";
}
