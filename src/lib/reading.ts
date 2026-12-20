export const GENRES = ["article", "policy-case"] as const;
export type Genre = (typeof GENRES)[number];

export const ARTICLE_FACET_KEYS = [
  "debate",
  "gap",
  "known",
  "unknown",
  "question",
  "pertinence",
  "tradition",
  "argument",
  "evidence",
  "evidence-type",
  "soundness",
  "relevance-now",
  "gap-since",
  "criticisms-actual",
  "criticisms-possible",
  "assumptions",
  "assumptions-sound",
  "assumptions-questionable",
  "allies",
  "theory-value",
  "practice-value",
] as const;

export const CASE_FACET_KEYS = [
  "situation",
  "actors",
  "decision",
  "drivers",
  "constraints",
  "outcome",
  "tradeoffs",
  "outcome-evaluation",
  "alternatives",
  "counterfactual",
  "transferability",
] as const;

export type FacetKey =
  | (typeof ARTICLE_FACET_KEYS)[number]
  | (typeof CASE_FACET_KEYS)[number];

export type FacetTier = "basic" | "advanced";

// Decides how an answer is handled. "comprehension" means the document says
// what it says and a misreading is simply wrong. "judgment" means there is no
// correct answer and the point is to surface the reasoning, so a well defended
// disagreement outperforms vacuous agreement.
export type FacetMode = "comprehension" | "judgment";

// "beyond-text" answers are not in the document and not reliably in the model.
// Those facets ask what the student would expect and how they would check,
// never what the literature says.
export type FacetEvidence = "in-text" | "beyond-text";

export type Facet = {
  key: FacetKey;
  genre: Genre;
  tier: FacetTier;
  mode: FacetMode;
  evidence: FacetEvidence;
  label: string;
  intent: string;
  dependsOn: FacetKey[];
};

export const FACETS: Record<FacetKey, Facet> = {
  debate: {
    key: "debate",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The debate",
    intent:
      "The student can name the scholarly conversation this piece enters, and say who it is arguing with.",
    dependsOn: [],
  },
  gap: {
    key: "gap",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The gap",
    intent:
      "The student can state the specific gap in existing knowledge the piece sets out to fill.",
    dependsOn: [],
  },
  known: {
    key: "known",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "What we know",
    intent:
      "The student can summarise what the piece treats as established, as distinct from what it claims itself.",
    dependsOn: [],
  },
  unknown: {
    key: "unknown",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "What stays unclear",
    intent:
      "The student can state what the piece says remains poorly understood, in its own terms.",
    dependsOn: ["known"],
  },
  question: {
    key: "question",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The central question",
    intent:
      "The student can state the question actually being addressed, not the broad topic area.",
    dependsOn: [],
  },
  pertinence: {
    key: "pertinence",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "Why it matters",
    intent:
      "The student can give the reason the piece itself offers for why this question is worth asking.",
    dependsOn: ["question"],
  },
  tradition: {
    key: "tradition",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The tradition",
    intent:
      "The student can place the piece in a theoretical school (for example rational choice, historical institutionalism, constructivism) and say what that commits it to.",
    dependsOn: [],
  },
  argument: {
    key: "argument",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The central argument",
    intent:
      "The student can state the thesis the piece defends, in one sentence, distinguishing it from the question it answers.",
    dependsOn: ["question"],
  },
  evidence: {
    key: "evidence",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The evidence",
    intent:
      "The student can name the specific evidence marshalled for the central argument, not evidence in general.",
    dependsOn: ["argument"],
  },
  "evidence-type": {
    key: "evidence-type",
    genre: "article",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "Empirical or logical",
    intent:
      "The student can tell empirical demonstration apart from logical reasoning, and say which this piece leans on where.",
    dependsOn: ["evidence"],
  },
  soundness: {
    key: "soundness",
    genre: "article",
    tier: "basic",
    mode: "judgment",
    evidence: "in-text",
    label: "Is it sound",
    intent:
      "The student takes a position on whether the argument holds and whether the evidence actually supports it, and defends that position from the text.",
    dependsOn: ["argument", "evidence"],
  },
  "relevance-now": {
    key: "relevance-now",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "beyond-text",
    label: "Still relevant",
    intent:
      "The student reasons about whether this debate still matters, and says what would settle the question.",
    dependsOn: ["debate"],
  },
  "gap-since": {
    key: "gap-since",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "beyond-text",
    label: "Filled since",
    intent:
      "The student reasons about whether the gap has since been filled, and describes how they would find out.",
    dependsOn: ["gap"],
  },
  "criticisms-actual": {
    key: "criticisms-actual",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "beyond-text",
    label: "Criticisms attracted",
    intent:
      "The student reasons about what kind of criticism this would have drawn and from which quarters, and how they would check.",
    dependsOn: ["argument"],
  },
  "criticisms-possible": {
    key: "criticisms-possible",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Criticisms available",
    intent:
      "The student constructs a specific criticism from the text itself, aimed at the argument rather than at its phrasing.",
    dependsOn: ["argument", "evidence"],
  },
  assumptions: {
    key: "assumptions",
    genre: "article",
    tier: "advanced",
    mode: "comprehension",
    evidence: "in-text",
    label: "The assumptions",
    intent:
      "The student can name something the piece takes for granted without arguing for it. Assumptions are unstated by definition, so this is inference from what goes unjustified.",
    dependsOn: ["argument"],
  },
  "assumptions-sound": {
    key: "assumptions-sound",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Assumptions that hold",
    intent:
      "The student takes a position on which assumptions are safe to make here, and says why.",
    dependsOn: ["assumptions"],
  },
  "assumptions-questionable": {
    key: "assumptions-questionable",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Assumptions that wobble",
    intent:
      "The student identifies an assumption they find doubtful and says what follows for the argument if it fails.",
    dependsOn: ["assumptions"],
  },
  allies: {
    key: "allies",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "beyond-text",
    label: "Who would agree",
    intent:
      "The student reasons about which theoretical positions would find this congenial, working from the tradition rather than from recalled names.",
    dependsOn: ["tradition"],
  },
  "theory-value": {
    key: "theory-value",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Value to theory",
    intent:
      "The student takes a position on what this contributes to public policy theorising, and defends it.",
    dependsOn: ["argument"],
  },
  "practice-value": {
    key: "practice-value",
    genre: "article",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Value to practice",
    intent:
      "The student takes a position on what this offers someone doing policy work, and defends it.",
    dependsOn: ["argument"],
  },

  situation: {
    key: "situation",
    genre: "policy-case",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The situation",
    intent:
      "The student can state the problem facing the actors, as it stood before the decision.",
    dependsOn: [],
  },
  actors: {
    key: "actors",
    genre: "policy-case",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The actors",
    intent:
      "The student can name who was involved and what each of them wanted.",
    dependsOn: ["situation"],
  },
  decision: {
    key: "decision",
    genre: "policy-case",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The decision",
    intent:
      "The student can state what was actually decided or done, precisely enough to distinguish it from what was merely proposed.",
    dependsOn: ["situation"],
  },
  drivers: {
    key: "drivers",
    genre: "policy-case",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "What drove it",
    intent:
      "The student can name the pressures and interests that produced this decision rather than another.",
    dependsOn: ["decision"],
  },
  constraints: {
    key: "constraints",
    genre: "policy-case",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The constraints",
    intent:
      "The student can name the institutional, legal, or political limits on what was available to the actors.",
    dependsOn: ["decision"],
  },
  outcome: {
    key: "outcome",
    genre: "policy-case",
    tier: "basic",
    mode: "comprehension",
    evidence: "in-text",
    label: "The outcome",
    intent:
      "The student can state what followed, separating the reported outcome from the case author assessment of it.",
    dependsOn: ["decision"],
  },
  tradeoffs: {
    key: "tradeoffs",
    genre: "policy-case",
    tier: "advanced",
    mode: "comprehension",
    evidence: "in-text",
    label: "The tradeoffs",
    intent:
      "The student can name what was given up to get what was gained, in the terms the actors faced.",
    dependsOn: ["decision", "constraints"],
  },
  "outcome-evaluation": {
    key: "outcome-evaluation",
    genre: "policy-case",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Was it the right call",
    intent:
      "The student takes a position on the decision, states the criterion they are judging it by, and defends it against the strongest case for the other side.",
    dependsOn: ["decision", "outcome"],
  },
  alternatives: {
    key: "alternatives",
    genre: "policy-case",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "What else was available",
    intent:
      "The student proposes an alternative that respects the constraints the actors actually faced, not one available only in hindsight.",
    dependsOn: ["constraints", "tradeoffs"],
  },
  counterfactual: {
    key: "counterfactual",
    genre: "policy-case",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "What would have happened",
    intent:
      "The student reasons about what their alternative would have produced, and what would have had to be true for it to work.",
    dependsOn: ["alternatives"],
  },
  transferability: {
    key: "transferability",
    genre: "policy-case",
    tier: "advanced",
    mode: "judgment",
    evidence: "in-text",
    label: "Does it generalise",
    intent:
      "The student takes a position on what this case teaches beyond itself, and names the conditions that would have to hold elsewhere.",
    dependsOn: ["outcome-evaluation"],
  },
};

export const ARTICLE_FACETS: Facet[] = ARTICLE_FACET_KEYS.map((k) => FACETS[k]);
export const CASE_FACETS: Facet[] = CASE_FACET_KEYS.map((k) => FACETS[k]);

export function facetsFor(genre: Genre): Facet[] {
  return genre === "article" ? ARTICLE_FACETS : CASE_FACETS;
}

export function isGenre(value: unknown): value is Genre {
  return (
    typeof value === "string" && (GENRES as readonly string[]).includes(value)
  );
}

export function isFacetKey(value: unknown): value is FacetKey {
  return typeof value === "string" && value in FACETS;
}

export function facetLabel(key: string | null): string {
  return key !== null && isFacetKey(key) ? FACETS[key].label : "This question";
}

// Moves the tutor can make. The first four are the dialectical ladder used on
// judgment facets; probe, scaffold, and hint belong to comprehension, where
// accuracy applies and the tutor works toward a correct reading.
export const READING_MOVES = [
  "open",
  "elicit",
  "ground",
  "challenge",
  "extend",
  "probe",
  "scaffold",
  "hint",
] as const;
export type ReadingMove = (typeof READING_MOVES)[number];

export const MOVE_LABEL: Record<ReadingMove, string> = {
  open: "The question",
  elicit: "Say what you think",
  ground: "What it rests on",
  challenge: "The other side",
  extend: "Push further",
  probe: "Show me where",
  scaffold: "A smaller step",
  hint: "A nudge",
};

// The tutor is asked to write "none" and writes "not yet stated." instead. The
// old test was anchored, so a trailing period stored the sentinel as a real
// position. Shared with readers of sessions that already hold those values.
export function isBlankAnswer(value: string | null | undefined): boolean {
  const bare = (value ?? "")
    .trim()
    .replace(/[.!\s]+$/, "")
    .toLowerCase();
  if (bare.length === 0) return true;
  return /^(none|n\/a|na|not yet stated|not stated|no position( stated)?|unstated|unclear|not applicable)$/.test(
    bare,
  );
}

// "help" was a sixth verdict, retired: nothing downstream told it apart from
// no-attempt. Older sessions still hold it. See normalizeVerdict.
export const COMPREHENSION_VERDICTS = [
  "accurate",
  "partial",
  "misread",
  "no-attempt",
] as const;
export type ComprehensionVerdict = (typeof COMPREHENSION_VERDICTS)[number];

export const POSITION_CLARITY = ["clear", "vague", "none"] as const;
export type PositionClarity = (typeof POSITION_CLARITY)[number];

export const BASIS_KINDS = [
  "textual",
  "prior-belief",
  "value",
  "unclear",
] as const;
export type BasisKind = (typeof BASIS_KINDS)[number];

// What happened when the position was pressed. The instructor view is built on
// this: revising with a reason and defending against the objection are both
// good, repeating unchanged is the only one that signals a problem.
export const PRESSURE_RESPONSES = [
  "first-pass",
  "revised",
  "defended",
  "repeated",
] as const;
export type PressureResponse = (typeof PRESSURE_RESPONSES)[number];

// How much a facet earns its place when the set is trimmed. 1 is the spine you
// cannot sensibly drop, 4 is the first to go. Kept beside the facets rather
// than inside them so the shape of a Facet stays about pedagogy.
//
// Trimming by spine order would be wrong: the article spine runs comprehension
// first, so "the first ten" would be all comprehension and no judgment, which
// removes exactly the questions this tool exists to ask.
const PRIORITY: Record<FacetKey, 1 | 2 | 3 | 4> = {
  question: 1,
  argument: 1,
  evidence: 1,
  soundness: 1,
  debate: 2,
  gap: 2,
  assumptions: 2,
  "criticisms-possible": 2,
  "practice-value": 2,
  known: 3,
  unknown: 3,
  pertinence: 3,
  tradition: 3,
  "evidence-type": 3,
  "assumptions-sound": 3,
  "assumptions-questionable": 3,
  "theory-value": 3,
  "relevance-now": 4,
  "gap-since": 4,
  "criticisms-actual": 4,
  allies: 4,

  situation: 1,
  decision: 1,
  outcome: 1,
  "outcome-evaluation": 1,
  drivers: 2,
  constraints: 2,
  tradeoffs: 2,
  alternatives: 2,
  actors: 3,
  counterfactual: 3,
  transferability: 3,
};

export const QUESTION_COUNT_OPTIONS = [6, 10, 14, 0] as const;

export function questionCountLabel(count: number, genre: Genre): string {
  return count === 0
    ? `Every question (${facetsFor(genre).length})`
    : `${count} questions`;
}

// Roughly what share of a trimmed set should be judgment questions. Left high
// on purpose: comprehension is the cheaper half to write and the less useful
// half to answer, so a smaller set should lose recall questions first.
const JUDGMENT_SHARE = 0.4;

// Picks which facets to generate for. Takes the strongest of each mode
// separately so trimming never strips out the judgment questions, then pulls in
// any prerequisite a chosen facet depends on, so a short set never asks whether
// an argument is sound before establishing what the argument is.
export function selectFacetsForCount(genre: Genre, count: number): Facet[] {
  const all = facetsFor(genre);
  if (count <= 0 || count >= all.length) return all;

  const order = new Map(all.map((f, i) => [f.key, i] as const));
  const byPriority = (a: Facet, b: Facet) =>
    PRIORITY[a.key] - PRIORITY[b.key] ||
    (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0);

  const judgment = all.filter((f) => f.mode === "judgment").sort(byPriority);
  const comprehension = all
    .filter((f) => f.mode === "comprehension")
    .sort(byPriority);

  const wantJudgment = Math.min(
    judgment.length,
    Math.max(1, Math.round(count * JUDGMENT_SHARE)),
  );
  const wantComprehension = Math.max(0, count - wantJudgment);

  const chosen = new Set<FacetKey>();
  const add = (key: FacetKey) => {
    if (chosen.has(key)) return;
    chosen.add(key);
    for (const dep of FACETS[key].dependsOn) {
      if (order.has(dep)) add(dep);
    }
  };

  // Judgment first: its dependencies drag in the comprehension questions that
  // have to be established anyway, which is the right order to spend the budget.
  for (const f of judgment.slice(0, wantJudgment)) add(f.key);
  for (const f of comprehension) {
    if (
      [...chosen].filter((k) => FACETS[k].mode === "comprehension").length >=
      wantComprehension
    ) {
      break;
    }
    add(f.key);
  }

  return all.filter((f) => chosen.has(f.key));
}

export type ReadingScores = {
  // Comprehension only. This is the one thing that can honestly be scored:
  // the document says what it says, so a reading is accurate or it is not.
  accuracy: number | null;
  accurate: number;
  partial: number;
  misread: number;
  // Closed without ever getting an answer. Kept apart from the rest: a
  // question the budget gave up on is not one the student covered.
  unanswered: number;
  comprehensionTotal: number;
  // Judgment questions are NOT scored. Marking a student on a position they
  // took would be marking their politics. What is reported instead is how they
  // argued: did they commit to a view, ground it in the text, and engage the
  // objection rather than repeat themselves.
  positionsTaken: number;
  grounded: number;
  engaged: number;
  unmoved: number;
  judgmentTotal: number;
};

export function scoreCoverage(
  entries: {
    mode: FacetMode;
    done: boolean;
    verdict?: string | null;
    position?: string | null;
    basis?: string | null;
    pressure?: string | null;
  }[],
): ReadingScores {
  const comp = entries.filter((e) => e.mode === "comprehension" && e.done);
  const jud = entries.filter((e) => e.mode === "judgment" && e.done);

  const accurate = comp.filter((e) => e.verdict === "accurate").length;
  const partial = comp.filter((e) => e.verdict === "partial").length;
  const misread = comp.filter((e) => e.verdict === "misread").length;
  // Neither is an answer, so neither can be scored, but both closed a question.
  const unanswered = comp.filter(
    (e) => e.verdict === "no-attempt" || e.verdict === "help",
  ).length;

  // A partial reading is genuinely half right, so it counts half.
  const scored = accurate + partial + misread;
  const accuracy =
    scored === 0
      ? null
      : Math.round(((accurate + partial * 0.5) / scored) * 100);

  return {
    accuracy,
    accurate,
    partial,
    misread,
    unanswered,
    comprehensionTotal: comp.length,
    positionsTaken: jud.filter((e) => !isBlankAnswer(e.position)).length,
    grounded: jud.filter((e) => e.basis === "textual").length,
    engaged: jud.filter(
      (e) => e.pressure === "defended" || e.pressure === "revised",
    ).length,
    unmoved: jud.filter((e) => e.pressure === "repeated").length,
    judgmentTotal: jud.length,
  };
}

export function accuracyBand(accuracy: number | null): string {
  if (accuracy === null) return "not enough answered";
  if (accuracy >= 85) return "read it closely";
  if (accuracy >= 65) return "mostly accurate";
  if (accuracy >= 40) return "several misreadings";
  return "struggled with the text";
}
