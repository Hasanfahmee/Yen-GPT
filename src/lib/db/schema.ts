import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  smallint,
  integer,
  boolean,
  jsonb,
  index,
  uniqueIndex,
  vector,
  customType,
  foreignKey,
  type ForeignKeyBuilder,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// Postgres tsvector, generated from chunk content at write time so the GIN
// index in 0010_chunk_fts_index can serve keyword retrieval.
const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

export const scaffoldMode = pgEnum("scaffold_mode", [
  "guided",
  "questions_only",
  "with_examples",
]);

export const sessionStatus = pgEnum("session_status", [
  "active",
  "completed",
  "abandoned",
]);

export const confidencePoint = pgEnum("confidence_point", [
  "start",
  "mid",
  "end",
]);

export const scheduledTaskKind = pgEnum("scheduled_task_kind", [
  "retrospective_day_2",
  "retrospective_day_14",
]);

export const scheduledTaskStatus = pgEnum("scheduled_task_status", [
  "pending",
  "fired",
  "failed",
  "cancelled",
]);

export const chatRole = pgEnum("chat_role", ["user", "assistant"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const subjects = pgTable(
  "subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    label: text("label").notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("subjects_slug_idx").on(t.slug)],
);

// Guided-mode records are server-only. Migration 0022 removes the legacy
// browser-role policies and privileges that once allowed direct Data API CRUD.
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    problemText: text("problem_text").notNull(),
    subjectSlug: text("subject_slug").notNull(),
    scaffoldMode: scaffoldMode("scaffold_mode").notNull().default("guided"),

    intention: text("intention").notNull().default("dive-deep"),

    pasted: boolean("pasted").notNull().default(false),

    summary: jsonb("summary"),
    status: sessionStatus("status").notNull().default("active"),
    totalSteps: smallint("total_steps").notNull().default(5),
    currentStep: smallint("current_step").notNull().default(0),
    hintsUsed: smallint("hints_used").notNull().default(0),
    rewrites: smallint("rewrites").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    elapsedSeconds: integer("elapsed_seconds").notNull().default(0),
  },
  (t) => [
    index("sessions_user_idx").on(t.userId, t.startedAt),
    index("sessions_status_idx").on(t.status),
  ],
);

export const steps = pgTable(
  "steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .references(() => sessions.id, { onDelete: "cascade" })
      .notNull(),
    stepNum: smallint("step_num").notNull(),

    kind: text("kind"),
    question: text("question").notNull(),
    userResponse: text("user_response"),
    aiFeedback: text("ai_feedback"),
    revisionCount: smallint("revision_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("steps_session_num_idx").on(t.sessionId, t.stepNum)],
);

export const hints = pgTable("hints", {
  id: uuid("id").primaryKey().defaultRandom(),
  stepId: uuid("step_id")
    .references(() => steps.id, { onDelete: "cascade" })
    .notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const confidenceRatings = pgTable(
  "confidence_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .references(() => sessions.id, { onDelete: "cascade" })
      .notNull(),
    point: confidencePoint("point").notNull(),
    rating: smallint("rating").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("conf_session_point_idx").on(t.sessionId, t.point)],
);

export const retrospectives = pgTable("retrospectives", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id")
    .references(() => sessions.id, { onDelete: "cascade" })
    .notNull(),
  body: text("body").notNull(),
  writtenAfterDays: smallint("written_after_days").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const portfolioPins = pgTable(
  "portfolio_pins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .references(() => sessions.id, { onDelete: "cascade" })
      .notNull()
      .unique(),
    publicSlug: text("public_slug"),
    isPublic: boolean("is_public").notNull().default(false),
    pinnedAt: timestamp("pinned_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("portfolio_slug_idx").on(t.publicSlug)],
);

export const scheduledTasks = pgTable(
  "scheduled_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    sessionId: uuid("session_id").references(() => sessions.id, {
      onDelete: "cascade",
    }),
    kind: scheduledTaskKind("kind").notNull(),
    fireAt: timestamp("fire_at", { withTimezone: true }).notNull(),
    firedAt: timestamp("fired_at", { withTimezone: true }),
    status: scheduledTaskStatus("status").notNull().default("pending"),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("scheduled_due_idx").on(t.status, t.fireAt)],
);

export const usageKind = pgEnum("usage_kind", [
  "scaffold",
  "feedback",
  "hint",
  "judge",
  "chat",
  "embed",
  "proof",
]);

export const courseRole = pgEnum("course_role", ["instructor", "student"]);

export const courseStatus = pgEnum("course_status", ["active", "archived"]);

// What a file is for. "reference" feeds course chat through the RAG pipeline.
// "reading" is worked through one document at a time in reading mode, and is
// deliberately kept out of course-wide retrieval.
export const materialKind = pgEnum("material_kind", ["reference", "reading"]);

export const materialStatus = pgEnum("material_status", [
  "processing",
  "ready",
  "failed",
  "archived",
]);

export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    sessionId: uuid("session_id").references(() => sessions.id, {
      onDelete: "set null",
    }),
    kind: usageKind("kind").notNull(),
    model: text("model").notNull(),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("usage_user_day_idx").on(t.userId, t.createdAt)],
);

export const instructorGrants = pgTable(
  "instructor_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    courseLimit: smallint("course_limit").notNull().default(1),
    grantedBy: uuid("granted_by").references(() => users.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("instructor_grants_email_idx").on(t.email)],
);

export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    subjectSlug: text("subject_slug").notNull().default("other"),
    joinCode: text("join_code").notNull(),
    restricted: boolean("restricted").notNull().default(true),
    guidance: jsonb("guidance"),
    starters: jsonb("starters"),
    materialRevision: integer("material_revision").notNull().default(0),
    reading: jsonb("reading"),
    status: courseStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("courses_join_code_idx").on(t.joinCode),
    index("courses_owner_idx").on(t.ownerId),
  ],
);

export const courseMembers = pgTable(
  "course_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    role: courseRole("role").notNull().default("student"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("course_members_unique_idx").on(t.courseId, t.userId),
    index("course_members_user_idx").on(t.userId),
  ],
);

export const courseInvites = pgTable(
  "course_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    email: text("email").notNull(),
    invitedBy: uuid("invited_by").references(() => users.id, {
      onDelete: "set null",
    }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("course_invites_unique_idx").on(t.courseId, t.email),
    index("course_invites_email_idx").on(t.email),
  ],
);

export const courseMaterials = pgTable(
  "course_materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, {
      onDelete: "set null",
    }),
    storagePath: text("storage_path").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadState: text("upload_state").notNull().default("committed"),
    reservedBytes: integer("reserved_bytes").notNull().default(0),
    uploadExpiresAt: timestamp("upload_expires_at", { withTimezone: true }),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    processingClaimedAt: timestamp("processing_claimed_at", {
      withTimezone: true,
    }),
    readingGenerationClaimedAt: timestamp("reading_generation_claimed_at", {
      withTimezone: true,
    }),
    contentHash: text("content_hash"),
    kind: materialKind("kind").notNull().default("reference"),
    status: materialStatus("status").notNull().default("processing"),
    error: text("error"),
    chunkCount: integer("chunk_count").notNull().default(0),
    // Per-page extracted text, kept rather than discarded after chunking:
    // reading-mode generation feeds the whole document in one go, and this
    // cannot be rebuilt from course_chunks because the overlap makes
    // reassembly lossy.
    pageText: jsonb("page_text"),
    brief: jsonb("brief"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("course_materials_course_idx").on(t.courseId),
    index("course_materials_kind_idx").on(t.courseId, t.kind),
    index("course_materials_hash_idx").on(t.courseId, t.contentHash),
    index("course_materials_upload_expiry_idx").on(t.uploadExpiresAt),
  ],
);

export const courseChunks = pgTable(
  "course_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialId: uuid("material_id")
      .references(() => courseMaterials.id, { onDelete: "cascade" })
      .notNull(),
    courseId: uuid("course_id")
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    idx: integer("idx").notNull(),
    page: integer("page"),
    content: text("content").notNull(),
    contentTsv: tsvector("content_tsv").generatedAlwaysAs(
      sql`to_tsvector('english', "content")`,
    ),
    embedding: vector("embedding", { dimensions: 768 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("course_chunks_material_idx").on(t.materialId, t.idx),
    index("course_chunks_course_idx").on(t.courseId),
    index("course_chunks_embedding_idx").using(
      "hnsw",
      t.embedding.op("vector_cosine_ops"),
    ),
    index("course_chunks_content_tsv_idx").using("gin", t.contentTsv),
  ],
);

export const chats = pgTable(
  "chats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    courseId: uuid("course_id").references(() => courses.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull().default("New chat"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("chats_user_idx").on(t.userId, t.updatedAt)],
).enableRLS();

// Proof children derive their owner only through this chat FK. Browser roles
// have no grants or policies; immutable revisions are written by the server.
export const chatProofs = pgTable(
  "chat_proofs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    currentRevisionId: uuid("current_revision_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("chat_proofs_chat_unique_idx").on(t.chatId),
    // An explicit return type breaks TypeScript's circular-table inference.
    ((): ForeignKeyBuilder =>
      foreignKey({
        name: "chat_proofs_current_revision_fk",
        columns: [t.id, t.currentRevisionId],
        foreignColumns: [chatProofRevisions.proofId, chatProofRevisions.id],
      }))(),
  ],
).enableRLS();

export const chatProofRevisions = pgTable(
  "chat_proof_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    proofId: uuid("proof_id")
      .notNull()
      .references(() => chatProofs.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: jsonb("content").notNull(),
    sourceHash: text("source_hash").notNull(),
    coverage: jsonb("coverage").notNull(),
    // IDs and the bounded evidence/context are historical records, not live FKs.
    sourceMessageIds: jsonb("source_message_ids").notNull(),
    evidence: jsonb("evidence").notNull(),
    metadata: jsonb("metadata").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("chat_proof_revisions_version_idx").on(t.proofId, t.version),
    uniqueIndex("chat_proof_revisions_parent_id_idx").on(t.proofId, t.id),
  ],
).enableRLS();

export const chatProofGenerations = pgTable(
  "chat_proof_generations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    proofId: uuid("proof_id")
      .notNull()
      .references(() => chatProofs.id, { onDelete: "cascade" }),
    requestId: uuid("request_id").notNull(),
    requestIds: jsonb("request_ids")
      .notNull()
      .default(sql`'[]'::jsonb`),
    sourceHash: text("source_hash").notNull(),
    generatorVersion: text("generator_version").notNull(),
    baseRevisionId: uuid("base_revision_id"),
    status: text("status").notNull().default("pending"),
    phase: text("phase").notNull().default("generate"),
    completedChunks: integer("completed_chunks").notNull().default(0),
    totalChunks: integer("total_chunks").notNull().default(0),
    snapshot: jsonb("snapshot"),
    chunkResults: jsonb("chunk_results"),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    outcome: text("outcome"),
    reason: text("reason"),
    error: text("error"),
    usageIds: jsonb("usage_ids")
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("chat_proof_generations_source_idx").on(
      t.proofId,
      t.sourceHash,
      t.generatorVersion,
    ),
    uniqueIndex("chat_proof_generations_request_idx").on(
      t.proofId,
      t.requestId,
    ),
    index("chat_proof_generations_expiry_idx").on(t.status, t.expiresAt),
    foreignKey({
      name: "chat_proof_generations_base_revision_fk",
      columns: [t.proofId, t.baseRevisionId],
      foreignColumns: [chatProofRevisions.proofId, chatProofRevisions.id],
    }),
  ],
).enableRLS();

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .references(() => chats.id, { onDelete: "cascade" })
      .notNull(),
    role: chatRole("role").notNull(),
    content: text("content").notNull(),
    sources: jsonb("sources"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("chat_messages_chat_idx").on(t.chatId, t.createdAt)],
).enableRLS();

export const chatAttachments = pgTable(
  "chat_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .references(() => chats.id, { onDelete: "cascade" })
      .notNull(),
    messageId: uuid("message_id").references(() => chatMessages.id, {
      onDelete: "cascade",
    }),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    storagePath: text("storage_path").notNull(),
    mediaType: text("media_type").notNull(),
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    // Text rendering of the file, produced once when the message is sent. The
    // raw bytes are only in context on the turn they arrive, so without this
    // the model goes blind to anything a student uploaded on an earlier turn.
    transcript: text("transcript"),
    // When the bytes were purged from storage. The row and its transcript
    // outlive the file: a transcript is a few KB against a 10 MB upload, so
    // keeping it costs almost nothing and means an old conversation still
    // knows what the student shared.
    storageDeletedAt: timestamp("storage_deleted_at", { withTimezone: true }),
    transcribeClaimedAt: timestamp("transcribe_claimed_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("chat_attachments_chat_idx").on(t.chatId, t.createdAt)],
).enableRLS();

// Upload receipts survive chat/message deletion. They are both the daily
// quota ledger and a durable cleanup queue for stored objects.
export const chatUploadEvents = pgTable(
  "chat_upload_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    chatId: uuid("chat_id").notNull(),
    storagePath: text("storage_path").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cleanupAfter: timestamp("cleanup_after", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("chat_upload_events_path_idx").on(t.storagePath),
    index("chat_upload_events_user_day_idx").on(t.userId, t.createdAt),
    index("chat_upload_events_cleanup_idx").on(t.cleanupAfter),
  ],
).enableRLS();

// Storage cleanup outlives course, material, and user rows. Database triggers
// enqueue the immutable identifiers and exact object path before cascades erase
// their source records.
export const courseUploadCleanup = pgTable(
  "course_upload_cleanup",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id").notNull(),
    materialId: uuid("material_id").notNull(),
    storagePath: text("storage_path").notNull(),
    cleanupAfter: timestamp("cleanup_after", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("course_upload_cleanup_path_idx").on(t.storagePath),
    index("course_upload_cleanup_due_idx").on(t.cleanupAfter, t.deletedAt),
  ],
).enableRLS();

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  scheduledTasks: many(scheduledTasks),
  chats: many(chats),
  courseMemberships: many(courseMembers),
  ownedCourses: many(courses),
}));

export const coursesRelations = relations(courses, ({ one, many }) => ({
  owner: one(users, { fields: [courses.ownerId], references: [users.id] }),
  members: many(courseMembers),
  invites: many(courseInvites),
  materials: many(courseMaterials),
  chunks: many(courseChunks),
  chats: many(chats),
}));

export const courseMembersRelations = relations(courseMembers, ({ one }) => ({
  course: one(courses, {
    fields: [courseMembers.courseId],
    references: [courses.id],
  }),
  user: one(users, { fields: [courseMembers.userId], references: [users.id] }),
}));

export const courseInvitesRelations = relations(courseInvites, ({ one }) => ({
  course: one(courses, {
    fields: [courseInvites.courseId],
    references: [courses.id],
  }),
}));

export const courseMaterialsRelations = relations(
  courseMaterials,
  ({ one, many }) => ({
    course: one(courses, {
      fields: [courseMaterials.courseId],
      references: [courses.id],
    }),
    chunks: many(courseChunks),
  }),
);

export const courseChunksRelations = relations(courseChunks, ({ one }) => ({
  material: one(courseMaterials, {
    fields: [courseChunks.materialId],
    references: [courseMaterials.id],
  }),
  course: one(courses, {
    fields: [courseChunks.courseId],
    references: [courses.id],
  }),
}));

export const chatsRelations = relations(chats, ({ one, many }) => ({
  user: one(users, { fields: [chats.userId], references: [users.id] }),
  course: one(courses, { fields: [chats.courseId], references: [courses.id] }),
  messages: many(chatMessages),
}));

export const chatMessagesRelations = relations(
  chatMessages,
  ({ one, many }) => ({
    chat: one(chats, { fields: [chatMessages.chatId], references: [chats.id] }),
    attachments: many(chatAttachments),
  }),
);

export const chatAttachmentsRelations = relations(
  chatAttachments,
  ({ one }) => ({
    chat: one(chats, {
      fields: [chatAttachments.chatId],
      references: [chats.id],
    }),
    message: one(chatMessages, {
      fields: [chatAttachments.messageId],
      references: [chatMessages.id],
    }),
  }),
);

export const sessionsRelations = relations(sessions, ({ one, many }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
  steps: many(steps),
  confidence: many(confidenceRatings),
  retrospectives: many(retrospectives),
  pin: one(portfolioPins, {
    fields: [sessions.id],
    references: [portfolioPins.sessionId],
  }),
}));

export const stepsRelations = relations(steps, ({ one, many }) => ({
  session: one(sessions, {
    fields: [steps.sessionId],
    references: [sessions.id],
  }),
  hints: many(hints),
}));

export const hintsRelations = relations(hints, ({ one }) => ({
  step: one(steps, { fields: [hints.stepId], references: [steps.id] }),
}));

export const readingGenre = pgEnum("reading_genre", ["article", "policy_case"]);

export const readingTier = pgEnum("reading_tier", ["basic", "advanced"]);

export const readingMode = pgEnum("reading_mode", [
  "comprehension",
  "judgment",
]);

export const readingOrigin = pgEnum("reading_origin", [
  "generated",
  "instructor",
]);

export const readingMove = pgEnum("reading_move", [
  "open",
  "elicit",
  "ground",
  "challenge",
  "extend",
  "probe",
  "scaffold",
  "hint",
]);

// Reading data is server-only. Browser roles have no grants or RLS policies;
// authenticated Next.js operations enforce student/course access before using
// the trusted database connection. Keep RLS in schema metadata for generation.
export const readingQuestions = pgTable(
  "reading_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialId: uuid("material_id")
      .references(() => courseMaterials.id, { onDelete: "cascade" })
      .notNull(),
    courseId: uuid("course_id")
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    facet: text("facet").notNull(),
    mode: readingMode("mode").notNull(),
    tier: readingTier("tier").notNull(),
    ordinal: integer("ordinal").notNull(),
    prompt: text("prompt").notNull(),
    // Assessor-only, never shown to the student. Shape follows mode:
    // comprehension holds the points an accurate reading contains plus the
    // passages establishing them; judgment holds a prep sheet (supporting,
    // weakest, tensions, counterCases) so the tutor can press either side.
    anchors: jsonb("anchors"),
    origin: readingOrigin("origin").notNull().default("generated"),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("reading_questions_material_ordinal_idx").on(
      t.materialId,
      t.ordinal,
    ),
    index("reading_questions_material_idx").on(t.materialId, t.enabled),
  ],
).enableRLS();

export const readingSessions = pgTable(
  "reading_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    courseId: uuid("course_id")
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    // Deliberately not cascade. An instructor tidying up files must not
    // silently delete assessed student reasoning; deleteMaterial checks for
    // sessions first and the material is archived instead.
    //
    // "no action" rather than "restrict" on purpose: restrict is checked
    // immediately, so it would abort deleteCourse, where the courses cascade
    // removes materials and sessions in the same statement. No action defers
    // the check to the end of the statement, which still blocks a direct
    // material delete but lets the course-level cascade resolve.
    materialId: uuid("material_id")
      .references(() => courseMaterials.id, { onDelete: "no action" })
      .notNull(),
    status: sessionStatus("status").notNull().default("active"),
    coverage: jsonb("coverage"),
    report: jsonb("report"),
    pasted: boolean("pasted").notNull().default(false),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    elapsedSeconds: integer("elapsed_seconds").notNull().default(0),
  },
  (t) => [
    index("reading_sessions_user_idx").on(t.userId, t.startedAt),
    index("reading_sessions_material_idx").on(t.courseId, t.materialId),
  ],
).enableRLS();

export const readingTurns = pgTable(
  "reading_turns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .references(() => readingSessions.id, { onDelete: "cascade" })
      .notNull(),
    turnNum: smallint("turn_num").notNull(),
    questionId: uuid("question_id").references(() => readingQuestions.id, {
      onDelete: "set null",
    }),
    move: readingMove("move").notNull(),
    prompt: text("prompt").notNull(),
    interpretation: text("interpretation"),
    answer: text("answer"),
    // Judgment turns: what the student claimed, what it rested on, where it is
    // vulnerable, and what happened when it was pressed.
    position: text("position"),
    basis: text("basis"),
    tension: text("tension"),
    pressure: text("pressure"),
    // Comprehension turns: whether the reading was accurate and what is missing.
    verdict: text("verdict"),
    gap: text("gap"),
    citedPages: jsonb("cited_pages"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("reading_turns_session_num_idx").on(t.sessionId, t.turnNum),
  ],
).enableRLS();

export const readingQuestionsRelations = relations(
  readingQuestions,
  ({ one, many }) => ({
    material: one(courseMaterials, {
      fields: [readingQuestions.materialId],
      references: [courseMaterials.id],
    }),
    course: one(courses, {
      fields: [readingQuestions.courseId],
      references: [courses.id],
    }),
    turns: many(readingTurns),
  }),
);

export const readingSessionsRelations = relations(
  readingSessions,
  ({ one, many }) => ({
    user: one(users, {
      fields: [readingSessions.userId],
      references: [users.id],
    }),
    course: one(courses, {
      fields: [readingSessions.courseId],
      references: [courses.id],
    }),
    material: one(courseMaterials, {
      fields: [readingSessions.materialId],
      references: [courseMaterials.id],
    }),
    turns: many(readingTurns),
  }),
);

export const readingTurnsRelations = relations(readingTurns, ({ one }) => ({
  session: one(readingSessions, {
    fields: [readingTurns.sessionId],
    references: [readingSessions.id],
  }),
  question: one(readingQuestions, {
    fields: [readingTurns.questionId],
    references: [readingQuestions.id],
  }),
}));

// ---------------------------------------------------------------------------
// College information assistant
//
// Everything here is server-only (RLS on, no browser policies). Documents,
// notices, FAQs, contacts and college facts are all flattened into
// college_chunks so one retrieval path serves both Universal Search and the
// AI College Assistant, and every answer can point back to its source row.
// ---------------------------------------------------------------------------

export const collegeSourceType = pgEnum("college_source_type", [
  "document",
  "notice",
  "faq",
  "contact",
  "info",
]);

export const collegeDocStatus = pgEnum("college_doc_status", [
  "uploading",
  "processing",
  "ready",
  "failed",
]);

export const collegeDocuments = pgTable(
  "college_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    topic: text("topic").notNull().default("info"),
    description: text("description").notNull().default(""),
    fileName: text("file_name").notNull(),
    storagePath: text("storage_path").notNull().default(""),
    mediaType: text("media_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    contentHash: text("content_hash"),
    status: collegeDocStatus("status").notNull().default("uploading"),
    error: text("error"),
    pageCount: integer("page_count").notNull().default(0),
    chunkCount: integer("chunk_count").notNull().default(0),
    effectiveDate: timestamp("effective_date", { withTimezone: true }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("college_documents_topic_idx").on(t.topic),
    index("college_documents_status_idx").on(t.status),
    index("college_documents_hash_idx").on(t.contentHash),
  ],
).enableRLS();

export const collegeNotices = pgTable(
  "college_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    kind: text("kind").notNull().default("notice"),
    topic: text("topic").notNull().default("info"),
    department: text("department"),
    pinned: boolean("pinned").notNull().default(false),
    eventDate: timestamp("event_date", { withTimezone: true }),
    deadline: timestamp("deadline", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("college_notices_published_idx").on(t.publishedAt),
    index("college_notices_kind_idx").on(t.kind),
  ],
).enableRLS();

export const collegeFaqs = pgTable(
  "college_faqs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    topic: text("topic").notNull().default("help"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("college_faqs_topic_idx").on(t.topic)],
).enableRLS();

export const collegeContacts = pgTable(
  "college_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    role: text("role").notNull().default(""),
    department: text("department").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    location: text("location").notNull().default(""),
    hours: text("hours").notNull().default(""),
    topic: text("topic").notNull().default("help"),
    emergency: boolean("emergency").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("college_contacts_emergency_idx").on(t.emergency)],
).enableRLS();

export const collegeInfo = pgTable(
  "college_info",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    value: text("value").notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("college_info_key_idx").on(t.key)],
).enableRLS();

export const collegeChunks = pgTable(
  "college_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceType: collegeSourceType("source_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    // Denormalised so a hit can be shown and cited without a join per type.
    title: text("title").notNull(),
    topic: text("topic").notNull().default("info"),
    // A human locator such as "Section 4.2". Pages use the page column.
    locator: text("locator"),
    page: integer("page"),
    idx: integer("idx").notNull(),
    content: text("content").notNull(),
    contentTsv: tsvector("content_tsv").generatedAlwaysAs(
      sql`to_tsvector('english', "title" || ' ' || "content")`,
    ),
    embedding: vector("embedding", { dimensions: 768 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("college_chunks_source_idx").on(
      t.sourceType,
      t.sourceId,
      t.idx,
    ),
    index("college_chunks_topic_idx").on(t.topic),
    index("college_chunks_embedding_idx").using(
      "hnsw",
      t.embedding.op("vector_cosine_ops"),
    ),
    index("college_chunks_content_tsv_idx").using("gin", t.contentTsv),
  ],
).enableRLS();
