export const courseFixtures = [
  { id: "astronomy", title: "Astronomy and the changing night sky" },
  { id: "biology", title: "Biology" },
  {
    id: "urban",
    title:
      "Urban design, climate resilience, and community participation in rapidly growing cities",
  },
  { id: "math", title: "Mathematics" },
  { id: "ethics", title: "Ethics and technology" },
  { id: "history", title: "History" },
  { id: "writing", title: "Academic writing" },
];

export const sessionFixture = {
  session: {
    id: "test-session",
    topic: "How can cities reduce summer heat?",
    intention: "dive-deep",
    subject: "any",
    status: "active",
    totalSteps: 5,
    pasted: false,
    summary: null,
    startedAt: "2026-09-26T00:00:00.000Z",
    elapsedSeconds: 120,
  },
  moves: [
    {
      stepNum: 0,
      kind: "prompt-prior-knowledge",
      question: "What do you already know about cooling a city?",
      answer: null,
    },
  ],
};

export const readingFixture = {
  courseId: "test-course",
  materialId: "test-material",
  sessionId: "test-reading",
  fileName: "Evidence and the urban environment.pdf",
  status: "active" as const,
  report: null,
  elapsedSeconds: 120,
  totalQuestions: 6,
  answered: 0,
  started: 1,
  turns: [
    {
      turnNum: 0,
      move: "open",
      prompt: "Which evidence supports the author’s central claim?",
      answer: null,
      interpretation: null,
      citedPages: [],
      facetLabel: "The evidence",
      mode: "comprehension" as const,
    },
  ],
};

export const proofChatMessages = [
  {
    id: "proof-user-1",
    role: "user" as const,
    content:
      "Trees reduce summer heat by providing shade and cooling the air through evaporation.",
    createdAt: "2026-09-26T00:00:00.000Z",
  },
  {
    id: "proof-assistant-1",
    role: "assistant" as const,
    content: "What evidence would help you distinguish those two effects?",
    createdAt: "2026-09-26T00:01:00.000Z",
  },
  {
    id: "proof-user-2",
    role: "user" as const,
    content:
      "I would compare shaded sites with and without trees to separate shade from evaporation.",
    createdAt: "2026-09-26T00:02:00.000Z",
  },
  {
    id: "proof-assistant-2",
    role: "assistant" as const,
    content:
      "That comparison could help isolate the effect. What else would you hold constant?",
    createdAt: "2026-09-26T00:03:00.000Z",
  },
];

export const emptyProofStatus = {
  proof: null,
  generation: null,
  stale: false,
  hasUserMessages: true,
  sourceHash: "fixture-source",
  outcome: null,
  reason: null,
};

export const readyProofStatus = {
  ...emptyProofStatus,
  outcome: "ready" as const,
  proof: {
    id: "proof-revision-1",
    proofId: "proof-record-1",
    chatId: "proof-chat",
    version: 1,
    sourceHash: "fixture-source",
    sourceLastMessageId: "proof-assistant-2",
    createdAt: "2026-09-26T00:04:00.000Z",
    coverage: {
      messageCount: 4,
      userMessageCount: 2,
      firstMessageAt: "2026-09-26T00:00:00.000Z",
      lastMessageAt: "2026-09-26T00:03:00.000Z",
      attachmentCount: 0,
      unavailableAttachments: [],
    },
    content: {
      schemaVersion: 1 as const,
      title: "Separating shade from evaporation",
      position: null,
      contributions: [
        {
          text: "Proposed a comparison that separates two possible cooling mechanisms.",
          evidence: [
            {
              messageId: "proof-user-2",
              quote: "I would compare shaded sites with and without trees",
              supports:
                "Names a comparison that isolates shade from tree effects.",
            },
          ],
        },
      ],
      development: null,
      limitations: ["The proposed comparison has not been tested."],
      assistance: "Yen GPT asked for evidence and controls.",
    },
  },
};

export const proofLibraryFixtures = [
  {
    title: "Urban cooling and experimental comparisons",
    createdAt: "2026-09-26T00:04:00.000Z",
  },
  {
    title: "Astronomy: evidence for changing seasons",
    createdAt: "2026-09-25T00:04:00.000Z",
  },
  {
    title: "Biology: evaluating an explanation",
    createdAt: "2026-09-24T00:04:00.000Z",
  },
  {
    title:
      "Ethics of automated decisions in complex public services with competing community needs",
    createdAt: "2026-09-23T00:04:00.000Z",
  },
].map((item, index) => ({
  ...readyProofStatus.proof,
  ...item,
  id: `library-revision-${index}`,
  proofId: `library-proof-${index}`,
  content: { ...readyProofStatus.proof.content, title: item.title },
}));

export const managedCourseFixture = {
  course: {
    id: "fixture-course",
    ownerId: "fixture-owner",
    title: "Fixture course",
    description: "A course used only for isolated browser tests.",
    subjectSlug: "science",
    joinCode: "TEST1234",
    restricted: false,
    status: "active",
    guidance: {
      allowReference: true,
      allowWorkedExamples: false,
      hintDepth: "socratic" as const,
      tone: "",
      instructions: "",
    },
    reading: {
      enabled: false,
      probeBudget: 2,
      judgmentTurnBudget: 3,
      requireBasicBeforeAdvanced: true,
      targetCoverage: 0.7,
      questionCount: 10,
    },
  },
  viewerId: "fixture-owner",
  roster: { members: [], invites: [] },
  stats: {
    students: 0,
    chats: 0,
    activeStudentsThisWeek: 0,
    messagesThisWeek: 0,
    readingsFinished: 0,
    readingStudents: 0,
  },
  materials: [],
  readingMaterials: [],
};
