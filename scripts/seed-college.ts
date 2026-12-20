/**
 * Loads the SAMPLE college corpus (a fictional "Yen Demo College") into the
 * database so the assistant and search can be demonstrated end to end.
 *
 *   npm run seed:college            add anything missing
 *   npm run seed:college -- --reset wipe all college content first
 *
 * Needs DATABASE_URL, SUPABASE_* and GOOGLE_GENERATIVE_AI_API_KEY (embeddings).
 * Without an AI key the content is still saved and keyword search works; add
 * embeddings later from /college/manage.
 *
 * Replace this corpus with the participating college's authorised documents
 * before any real use: nothing in data/college-sample is real.
 */
import "dotenv/config";

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";

import { db, schema } from "../src/lib/db";
import { INFO_FIELDS, isCollegeTopic } from "../src/lib/college";
import {
  saveContact,
  saveFaq,
  saveInfo,
  saveNotice,
} from "../src/lib/server/college/content";
import {
  COLLEGE_DOCS_BUCKET,
  ensureBucket,
} from "../src/lib/server/college/documents";
import { replaceChunks } from "../src/lib/server/college/indexing";
import { chunkMarkdown } from "../src/lib/server/college/text";
import { getAdminClient } from "../src/lib/supabase/admin";

const ROOT = path.join(process.cwd(), "data", "college-sample");

function frontMatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: raw.slice(m[0].length) };
}

async function reset() {
  for (const t of [
    schema.collegeChunks,
    schema.collegeDocuments,
    schema.collegeNotices,
    schema.collegeFaqs,
    schema.collegeContacts,
    schema.collegeInfo,
  ]) {
    await db.delete(t);
  }
  console.log("Cleared existing college content.");
}

async function main() {
  if (process.argv.includes("--reset")) await reset();

  let storageOk = true;
  try {
    await ensureBucket();
  } catch (err) {
    storageOk = false;
    console.warn(
      "Storage unavailable; documents will be searchable but not downloadable.",
      (err as Error).message,
    );
  }

  const dir = path.join(ROOT, "documents");
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()) {
    const raw = readFileSync(path.join(dir, file), "utf8");
    const { meta, body } = frontMatter(raw);
    const title = meta.title ?? file;
    if (!isCollegeTopic(meta.topic))
      throw new Error(`${file}: bad topic ${meta.topic}`);

    const [existing] = await db
      .select({ id: schema.collegeDocuments.id })
      .from(schema.collegeDocuments)
      .where(eq(schema.collegeDocuments.title, title));
    if (existing) {
      console.log(`skip   ${title}`);
      continue;
    }

    const bytes = new TextEncoder().encode(body);
    const [row] = await db
      .insert(schema.collegeDocuments)
      .values({
        title,
        topic: meta.topic,
        description: meta.description ?? "",
        fileName: file,
        mediaType: "text/markdown",
        sizeBytes: bytes.byteLength,
        contentHash: createHash("sha256").update(bytes).digest("hex"),
        effectiveDate: meta.effective ? new Date(meta.effective) : null,
        status: "processing",
      })
      .returning({ id: schema.collegeDocuments.id });

    let storagePath = "";
    if (storageOk) {
      const p = `${row.id}/${file}`;
      const { error } = await getAdminClient()
        .storage.from(COLLEGE_DOCS_BUCKET)
        .upload(p, bytes, { contentType: "text/markdown", upsert: true });
      if (!error) storagePath = p;
    }

    const chunks = chunkMarkdown(body);
    const res = await replaceChunks(
      { sourceType: "document", sourceId: row.id, title, topic: meta.topic },
      chunks,
    );
    await db
      .update(schema.collegeDocuments)
      .set({ status: "ready", storagePath, chunkCount: chunks.length })
      .where(eq(schema.collegeDocuments.id, row.id));
    console.log(
      `added  ${title} (${chunks.length} passages, ${res.embedded} embedded)`,
    );
  }

  const content = JSON.parse(
    readFileSync(path.join(ROOT, "content.json"), "utf8"),
  ) as {
    info: Record<string, string>;
    contacts: Parameters<typeof saveContact>[0][];
    notices: (Record<string, unknown> & {
      title: string;
      body: string;
      kind: string;
      topic: string;
      department: string | null;
      pinned: boolean;
      published: string;
      eventDate?: string;
      deadline?: string;
    })[];
    faqs: { question: string; answer: string; topic: string }[];
  };

  for (const f of INFO_FIELDS) {
    if (content.info[f.key]) await saveInfo(f.key, content.info[f.key]);
  }
  console.log("saved college details");

  const haveContacts = new Set(
    (
      await db
        .select({ n: schema.collegeContacts.name })
        .from(schema.collegeContacts)
    ).map((r) => r.n),
  );
  for (const c of content.contacts) {
    if (!haveContacts.has(c.name)) await saveContact(c);
  }
  console.log(`contacts: ${content.contacts.length}`);

  const haveNotices = new Set(
    (
      await db
        .select({ t: schema.collegeNotices.title })
        .from(schema.collegeNotices)
    ).map((r) => r.t),
  );
  for (const n of content.notices) {
    if (haveNotices.has(n.title)) continue;
    await saveNotice(null, {
      title: n.title,
      body: n.body,
      kind: n.kind,
      topic: n.topic,
      department: n.department,
      pinned: n.pinned,
      eventDate: n.eventDate ? new Date(n.eventDate) : null,
      deadline: n.deadline ? new Date(n.deadline) : null,
      publishedAt: new Date(n.published),
    });
  }
  console.log(`notices: ${content.notices.length}`);

  const haveFaqs = new Set(
    (
      await db
        .select({ q: schema.collegeFaqs.question })
        .from(schema.collegeFaqs)
    ).map((r) => r.q),
  );
  for (const f of content.faqs) {
    if (!haveFaqs.has(f.question)) await saveFaq(null, f);
  }
  console.log(`faqs: ${content.faqs.length}`);

  console.log("Done. Open /college to try it.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
