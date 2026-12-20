// Guided mode is a five-step reasoning flow. Every session walks the same
// five steps; the student's subject only changes how each question is framed.

export const FIVE_STEPS = [
  "prior-knowledge",
  "locate-difficulty",
  "explore-approaches",
  "find-principle",
  "teach-back",
] as const;

export type StepKind = (typeof FIVE_STEPS)[number];

// Sessions recorded before the five-step flow used a different move set.
// Their rows stay readable, so the old kinds remain valid labels.
export type LegacyMoveKind =
  | "alternate-perspective"
  | "point-flaws"
  | "prompt-prior-knowledge"
  | "offer-context"
  | "offer-resources"
  | "topic-overview"
  | "identify-gap"
  | "draft-scaffold"
  | "suggest-improvement";

export type MoveKind = StepKind | LegacyMoveKind;

export const TOTAL_STEPS = FIVE_STEPS.length;

export const MAX_HINTS_PER_STEP = 3;

export type StepMeta = {
  kind: StepKind;
  number: number;
  /** The student-facing name of the step. */
  label: string;
  /** One line on what the step is for, shown in the step guide. */
  purpose: string;
};

export const STEP_META: Record<StepKind, StepMeta> = {
  "prior-knowledge": {
    kind: "prior-knowledge",
    number: 1,
    label: "What do you know?",
    purpose: "Pull out what you already know, have noticed, or have tried.",
  },
  "locate-difficulty": {
    kind: "locate-difficulty",
    number: 2,
    label: "Where is it hard?",
    purpose: "Pin down exactly where you get stuck or feel unsure.",
  },
  "explore-approaches": {
    kind: "explore-approaches",
    number: 3,
    label: "What could you try?",
    purpose: "Try something concrete and see what happens.",
  },
  "find-principle": {
    kind: "find-principle",
    number: 4,
    label: "Find the principle",
    purpose: "Connect what you saw to a general idea you can name.",
  },
  "teach-back": {
    kind: "teach-back",
    number: 5,
    label: "Teach it back",
    purpose: "Explain the whole line of reasoning as if teaching a classmate.",
  },
};

export const STEP_LIST: StepMeta[] = FIVE_STEPS.map((k) => STEP_META[k]);

export const MOVE_LABEL: Record<MoveKind, string> = {
  "prior-knowledge": STEP_META["prior-knowledge"].label,
  "locate-difficulty": STEP_META["locate-difficulty"].label,
  "explore-approaches": STEP_META["explore-approaches"].label,
  "find-principle": STEP_META["find-principle"].label,
  "teach-back": STEP_META["teach-back"].label,
  "alternate-perspective": "Alternate perspective",
  "point-flaws": "Where it's weak",
  "prompt-prior-knowledge": "What you know",
  "offer-context": "A piece of context",
  "offer-resources": "Where to look next",
  "topic-overview": "The landscape",
  "identify-gap": "The gap",
  "draft-scaffold": "Draft the question",
  "suggest-improvement": "Sharpen it",
};

export function isStepKind(value: unknown): value is StepKind {
  return (
    typeof value === "string" &&
    (FIVE_STEPS as readonly string[]).includes(value)
  );
}

export function stepKindFor(index: number): StepKind | null {
  return FIVE_STEPS[index] ?? null;
}

// What kind of problem the student brought. It shapes how the tutor frames
// each step (a small case for maths, a test input for code, a counter-claim
// for an essay) and never what the tutor is willing to reveal.
export const PROBLEM_SUBJECTS = [
  {
    slug: "math",
    label: "Math",
    hint: "Equations, proofs, calculus, statistics",
  },
  {
    slug: "physics",
    label: "Physics",
    hint: "Forces, energy, circuits, motion",
  },
  { slug: "code", label: "Code", hint: "Bugs, algorithms, design questions" },
  {
    slug: "essay",
    label: "Essays",
    hint: "Arguments, theses, research questions",
  },
  {
    slug: "any",
    label: "Any subject",
    hint: "History, biology, economics, anything",
  },
] as const;

export type ProblemSubject = (typeof PROBLEM_SUBJECTS)[number]["slug"];

export const DEFAULT_PROBLEM_SUBJECT: ProblemSubject = "any";

export function isProblemSubject(value: unknown): value is ProblemSubject {
  return (
    typeof value === "string" && PROBLEM_SUBJECTS.some((s) => s.slug === value)
  );
}

export function problemSubjectLabel(slug: string): string {
  return PROBLEM_SUBJECTS.find((s) => s.slug === slug)?.label ?? "Any subject";
}

// The three sample problems keep their original framing label. It is shown
// on the sample card only; every session runs the same five steps.
export const INTENTION_KEYS = [
  "strengthen-argument",
  "dive-deep",
  "research-question",
] as const;

export type IntentionKey = (typeof INTENTION_KEYS)[number];

export type Intention = {
  key: IntentionKey;
  label: string;
  blurb: string;
  moves: MoveKind[];
};

export const INTENTIONS: Record<IntentionKey, Intention> = {
  "strengthen-argument": {
    key: "strengthen-argument",
    label: "Strengthen an argument",
    blurb:
      "Pressure-test a claim against counter-views and its own weak points.",
    moves: [...FIVE_STEPS],
  },
  "dive-deep": {
    key: "dive-deep",
    label: "Dive deep into a topic",
    blurb: "Surface what you know, add context, and apply it.",
    moves: [...FIVE_STEPS],
  },
  "research-question": {
    key: "research-question",
    label: "Formulate a research question",
    blurb: "Narrow a topic into a sharp, answerable research question.",
    moves: [...FIVE_STEPS],
  },
};

export const INTENTION_LIST: Intention[] = INTENTION_KEYS.map(
  (k) => INTENTIONS[k],
);

export const DEFAULT_INTENTION: IntentionKey = "dive-deep";

// A reasoning record needs real engagement, not a click-through.
export const MIN_MOVES_BEFORE_END = 3;

export function isIntentionKey(value: unknown): value is IntentionKey {
  return (
    typeof value === "string" &&
    (INTENTION_KEYS as readonly string[]).includes(value)
  );
}

export function totalStepsFor(_key?: IntentionKey): number {
  return TOTAL_STEPS;
}
