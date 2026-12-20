import "server-only";

import { asc, desc, eq, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { INFO_FIELDS, noticeKindLabel } from "@/lib/college";

import { deleteChunks, replaceChunks } from "./indexing";
import { splitText, type RawChunk } from "./text";

export type NoticeRow = typeof schema.collegeNotices.$inferSelect;
export type FaqRow = typeof schema.collegeFaqs.$inferSelect;
export type ContactRow = typeof schema.collegeContacts.$inferSelect;
export type InfoRow = typeof schema.collegeInfo.$inferSelect;

export function formatDate(d: Date | null | undefined): string {
  if (!d) return "";
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function single(text: string): RawChunk[] {
  const parts = splitText(text);
  return parts.map((content) => ({ content, page: null, locator: null }));
}

// ---------------------------------------------------------------- notices

export function noticeText(n: NoticeRow): string {
  const lines = [
    n.title,
    `Type: ${noticeKindLabel(n.kind)}`,
    n.department ? `Department: ${n.department}` : null,
    `Published: ${formatDate(n.publishedAt)}`,
    n.eventDate ? `Event date: ${formatDate(n.eventDate)}` : null,
    n.deadline ? `Deadline: ${formatDate(n.deadline)}` : null,
    "",
    n.body,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

async function indexNotice(n: NoticeRow) {
  return replaceChunks(
    { sourceType: "notice", sourceId: n.id, title: n.title, topic: n.topic },
    single(noticeText(n)),
  );
}

export type NoticeInput = {
  title: string;
  body: string;
  kind: string;
  topic: string;
  department: string | null;
  pinned: boolean;
  eventDate: Date | null;
  deadline: Date | null;
  publishedAt?: Date;
};

export async function saveNotice(
  userId: string | null,
  input: NoticeInput,
  id?: string,
): Promise<NoticeRow> {
  const values = { ...input, updatedAt: new Date() };
  const [row] = id
    ? await db
        .update(schema.collegeNotices)
        .set(values)
        .where(eq(schema.collegeNotices.id, id))
        .returning()
    : await db
        .insert(schema.collegeNotices)
        .values({ ...values, createdBy: userId })
        .returning();
  await indexNotice(row);
  return row;
}

export async function deleteNotice(id: string): Promise<void> {
  await deleteChunks("notice", id);
  await db
    .delete(schema.collegeNotices)
    .where(eq(schema.collegeNotices.id, id));
}

export async function listNotices(
  opts: { kind?: string; limit?: number } = {},
) {
  const rows = await db
    .select()
    .from(schema.collegeNotices)
    .orderBy(
      desc(schema.collegeNotices.pinned),
      desc(schema.collegeNotices.publishedAt),
    )
    .limit(opts.limit ?? 200);
  return opts.kind ? rows.filter((r) => r.kind === opts.kind) : rows;
}

// ------------------------------------------------------------------- faqs

async function indexFaq(f: FaqRow) {
  return replaceChunks(
    { sourceType: "faq", sourceId: f.id, title: f.question, topic: f.topic },
    single(`Q: ${f.question}\nA: ${f.answer}`),
  );
}

export async function saveFaq(
  userId: string | null,
  input: { question: string; answer: string; topic: string },
  id?: string,
): Promise<FaqRow> {
  const values = { ...input, updatedAt: new Date() };
  const [row] = id
    ? await db
        .update(schema.collegeFaqs)
        .set(values)
        .where(eq(schema.collegeFaqs.id, id))
        .returning()
    : await db
        .insert(schema.collegeFaqs)
        .values({ ...values, createdBy: userId })
        .returning();
  await indexFaq(row);
  return row;
}

export async function deleteFaq(id: string): Promise<void> {
  await deleteChunks("faq", id);
  await db.delete(schema.collegeFaqs).where(eq(schema.collegeFaqs.id, id));
}

export async function listFaqs(topic?: string | null): Promise<FaqRow[]> {
  const rows = await db
    .select()
    .from(schema.collegeFaqs)
    .orderBy(asc(schema.collegeFaqs.topic), asc(schema.collegeFaqs.question));
  return topic ? rows.filter((r) => r.topic === topic) : rows;
}

// --------------------------------------------------------------- contacts

export function contactText(c: ContactRow): string {
  return [
    `${c.name}${c.role ? ` (${c.role})` : ""}`,
    c.department ? `Department: ${c.department}` : null,
    c.phone ? `Phone: ${c.phone}` : null,
    c.email ? `Email: ${c.email}` : null,
    c.location ? `Location: ${c.location}` : null,
    c.hours ? `Available: ${c.hours}` : null,
    c.emergency ? "This is an emergency contact." : null,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

async function indexContact(c: ContactRow) {
  return replaceChunks(
    { sourceType: "contact", sourceId: c.id, title: c.name, topic: c.topic },
    single(contactText(c)),
  );
}

export type ContactInput = Omit<ContactRow, "id" | "createdAt" | "updatedAt">;

export async function saveContact(
  input: ContactInput,
  id?: string,
): Promise<ContactRow> {
  const values = { ...input, updatedAt: new Date() };
  const [row] = id
    ? await db
        .update(schema.collegeContacts)
        .set(values)
        .where(eq(schema.collegeContacts.id, id))
        .returning()
    : await db.insert(schema.collegeContacts).values(values).returning();
  await indexContact(row);
  return row;
}

export async function deleteContact(id: string): Promise<void> {
  await deleteChunks("contact", id);
  await db
    .delete(schema.collegeContacts)
    .where(eq(schema.collegeContacts.id, id));
}

export async function listContacts(): Promise<ContactRow[]> {
  return db
    .select()
    .from(schema.collegeContacts)
    .orderBy(
      desc(schema.collegeContacts.emergency),
      asc(schema.collegeContacts.department),
      asc(schema.collegeContacts.name),
    );
}

/** Who to send a student to when the documents do not answer the question. */
export async function fallbackContacts(): Promise<ContactRow[]> {
  const all = await listContacts();
  const office = all.filter((c) =>
    /office|administration|admin|help/i.test(
      `${c.department} ${c.name} ${c.role}`,
    ),
  );
  const picks = (
    office.length > 0 ? office : all.filter((c) => !c.emergency)
  ).slice(0, 2);
  return picks;
}

// ------------------------------------------------------------------- info

export async function listInfo(): Promise<InfoRow[]> {
  return db
    .select()
    .from(schema.collegeInfo)
    .orderBy(asc(schema.collegeInfo.sortOrder));
}

export async function saveInfo(key: string, value: string): Promise<void> {
  const field = INFO_FIELDS.find((f) => f.key === key);
  if (!field) return;
  const order = INFO_FIELDS.findIndex((f) => f.key === key);
  if (value.trim().length === 0) {
    const [existing] = await db
      .select()
      .from(schema.collegeInfo)
      .where(eq(schema.collegeInfo.key, key));
    if (existing) {
      await deleteChunks("info", existing.id);
      await db
        .delete(schema.collegeInfo)
        .where(eq(schema.collegeInfo.id, existing.id));
    }
    return;
  }
  const [row] = await db
    .insert(schema.collegeInfo)
    .values({ key, label: field.label, value, sortOrder: order })
    .onConflictDoUpdate({
      target: schema.collegeInfo.key,
      set: { value, label: field.label, updatedAt: new Date() },
    })
    .returning();
  await replaceChunks(
    { sourceType: "info", sourceId: row.id, title: row.label, topic: "info" },
    single(`${row.label}: ${row.value}`),
  );
}

// ------------------------------------------------------------------ views

export async function getTopicContent(slug: string) {
  const [docs, notices, faqs, contacts] = await Promise.all([
    db
      .select()
      .from(schema.collegeDocuments)
      .where(eq(schema.collegeDocuments.topic, slug))
      .orderBy(desc(schema.collegeDocuments.createdAt)),
    db
      .select()
      .from(schema.collegeNotices)
      .where(eq(schema.collegeNotices.topic, slug))
      .orderBy(desc(schema.collegeNotices.publishedAt))
      .limit(10),
    db
      .select()
      .from(schema.collegeFaqs)
      .where(eq(schema.collegeFaqs.topic, slug)),
    db
      .select()
      .from(schema.collegeContacts)
      .where(eq(schema.collegeContacts.topic, slug)),
  ]);
  return {
    documents: docs.filter((d) => d.status === "ready"),
    notices,
    faqs,
    contacts,
  };
}

export async function topicCounts(): Promise<Record<string, number>> {
  const rows = (await db.execute(sql`
    select topic, count(distinct source_id)::int as n
    from college_chunks group by topic
  `)) as unknown as { topic: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.topic, r.n]));
}

export async function collegeStats() {
  const [r] = (await db.execute(sql`
    select
      (select count(*)::int from college_documents where status = 'ready') as documents,
      (select count(*)::int from college_notices) as notices,
      (select count(*)::int from college_faqs) as faqs,
      (select count(*)::int from college_contacts) as contacts,
      (select count(*)::int from college_chunks) as chunks,
      (select count(*)::int from college_chunks where embedding is null) as unembedded
  `)) as unknown as {
    documents: number;
    notices: number;
    faqs: number;
    contacts: number;
    chunks: number;
    unembedded: number;
  }[];
  return r;
}
