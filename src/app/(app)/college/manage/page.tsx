import Link from "next/link";
import { notFound } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { noticeKindLabel, topicLabel } from "@/lib/college";
import {
  collegeStats,
  formatDate,
  listContacts,
  listFaqs,
  listInfo,
  listNotices,
} from "@/lib/server/college/content";
import { listDocuments } from "@/lib/server/college/documents";
import { isCollegeStaff } from "@/lib/server/college/staff";
import { cn } from "@/lib/utils";

import { Badge, Empty, PageHeader, eyebrow } from "../ui";
import { deleteItemAction } from "./actions";
import {
  ContactForm,
  DocumentActions,
  DocumentUploader,
  EmbedButton,
  FaqForm,
  InfoForm,
  NoticeForm,
} from "./forms";

export const metadata = { title: "Manage college content" };

const TABS = [
  { key: "documents", label: "Documents" },
  { key: "notices", label: "Notices" },
  { key: "faqs", label: "FAQs" },
  { key: "contacts", label: "Contacts" },
  { key: "info", label: "College details" },
] as const;

export default async function ManagePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; edit?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || !isCollegeStaff(user.email)) notFound();
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.tab)?.key ?? "documents";
  const editId = typeof sp.edit === "string" ? sp.edit : null;
  const stats = await collegeStats();

  return (
    <>
      <PageHeader kicker="Staff" title="Manage college content.">
        Everything students can search or ask about comes from here. Only
        publish material the college has authorised for students.
      </PageHeader>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ["Documents", stats.documents],
          ["Notices", stats.notices],
          ["FAQs", stats.faqs],
          ["Contacts", stats.contacts],
          ["Searchable passages", stats.chunks],
        ].map(([k, v]) => (
          <div key={String(k)} className="glass rounded-[var(--radius-md)] p-3">
            <dt className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              {k}
            </dt>
            <dd className="text-[length:var(--text-lg)] font-semibold tabular-nums">
              {v}
            </dd>
          </div>
        ))}
      </dl>
      {stats.unembedded > 0 && <EmbedButton remaining={stats.unembedded} />}

      <div
        role="tablist"
        aria-label="Content type"
        className="flex flex-wrap gap-2"
      >
        {TABS.map((t) => (
          <Link
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            href={`/college/manage?tab=${t.key}`}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium",
              tab === t.key
                ? "border-[var(--mint-700)] bg-[var(--mint-100)] text-[color:var(--mint-700)]"
                : "border-[color:var(--border-soft)] text-[color:var(--color-ink-muted)] hover:bg-[var(--surface-soft)]",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "documents" && <DocumentsTab />}
      {tab === "notices" && <NoticesTab editId={editId} />}
      {tab === "faqs" && <FaqsTab editId={editId} />}
      {tab === "contacts" && <ContactsTab editId={editId} />}
      {tab === "info" && <InfoTab />}
    </>
  );
}

async function DocumentsTab() {
  const docs = await listDocuments();
  return (
    <div className="flex flex-col gap-5">
      <DocumentUploader />
      <h2 className={eyebrow}>Library</h2>
      {docs.length === 0 ? (
        <Empty>No documents yet.</Empty>
      ) : (
        <ul className="flex flex-col gap-2">
          {docs.map((d) => (
            <li
              key={d.id}
              className="glass flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] p-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-[length:var(--text-sm)] font-semibold">
                  {d.title}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Badge
                    tone={
                      d.status === "ready"
                        ? "mint"
                        : d.status === "failed"
                          ? "lavender"
                          : "plain"
                    }
                  >
                    {d.status}
                  </Badge>
                  <Badge tone="plain">{topicLabel(d.topic)}</Badge>
                  <Badge tone="plain">{d.chunkCount} passages</Badge>
                </div>
                {d.error && (
                  <p className="text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]">
                    {d.error}
                  </p>
                )}
              </div>
              <DocumentActions id={d.id} status={d.status} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DeleteForm({
  id,
  kind,
}: {
  id: string;
  kind: "notice" | "faq" | "contact";
}) {
  return (
    <form action={deleteItemAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <button className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink)]">
        Delete
      </button>
    </form>
  );
}

async function NoticesTab({ editId }: { editId: string | null }) {
  const notices = await listNotices();
  const edit = notices.find((n) => n.id === editId);
  return (
    <div className="flex flex-col gap-5">
      <NoticeForm edit={edit} />
      <ul className="flex flex-col gap-2">
        {notices.map((n) => (
          <li
            key={n.id}
            className="glass flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] p-4"
          >
            <div>
              <p className="text-[length:var(--text-sm)] font-semibold">
                {n.title}
              </p>
              <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                {noticeKindLabel(n.kind)} · {formatDate(n.publishedAt)}
              </p>
            </div>
            <span className="flex items-center gap-3">
              <Link
                className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]"
                href={`/college/manage?tab=notices&edit=${n.id}`}
              >
                Edit
              </Link>
              <DeleteForm id={n.id} kind="notice" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

async function FaqsTab({ editId }: { editId: string | null }) {
  const faqs = await listFaqs();
  const edit = faqs.find((f) => f.id === editId);
  return (
    <div className="flex flex-col gap-5">
      <FaqForm edit={edit} />
      <ul className="flex flex-col gap-2">
        {faqs.map((f) => (
          <li
            key={f.id}
            className="glass flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] p-4"
          >
            <p className="text-[length:var(--text-sm)] font-semibold">
              {f.question}
            </p>
            <span className="flex items-center gap-3">
              <Link
                className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]"
                href={`/college/manage?tab=faqs&edit=${f.id}`}
              >
                Edit
              </Link>
              <DeleteForm id={f.id} kind="faq" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

async function ContactsTab({ editId }: { editId: string | null }) {
  const contacts = await listContacts();
  const edit = contacts.find((c) => c.id === editId);
  return (
    <div className="flex flex-col gap-5">
      <ContactForm edit={edit} />
      <ul className="flex flex-col gap-2">
        {contacts.map((c) => (
          <li
            key={c.id}
            className="glass flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] p-4"
          >
            <div>
              <p className="text-[length:var(--text-sm)] font-semibold">
                {c.name}
              </p>
              <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                {[c.department, c.phone, c.emergency ? "Emergency" : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="flex items-center gap-3">
              <Link
                className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]"
                href={`/college/manage?tab=contacts&edit=${c.id}`}
              >
                Edit
              </Link>
              <DeleteForm id={c.id} kind="contact" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

async function InfoTab() {
  const info = await listInfo();
  return (
    <InfoForm values={Object.fromEntries(info.map((i) => [i.key, i.value]))} />
  );
}
