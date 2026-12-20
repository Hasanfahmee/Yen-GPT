import { listContacts, listFaqs } from "@/lib/server/college/content";
import { topicLabel } from "@/lib/college";

import { ContactCard, Empty, PageHeader, eyebrow } from "../ui";

export const metadata = { title: "Help & contacts" };

export default async function HelpPage() {
  const [contacts, faqs] = await Promise.all([listContacts(), listFaqs()]);
  const emergency = contacts.filter((c) => c.emergency);
  const rest = contacts.filter((c) => !c.emergency);

  return (
    <>
      <PageHeader
        kicker="Help & support"
        title="Who to ask, and common questions."
      >
        Offices, desks, the grievance cell and emergency numbers, followed by
        frequently asked questions.
      </PageHeader>

      {emergency.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={eyebrow}>Emergency</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {emergency.map((c) => (
              <ContactCard key={c.id} c={c} />
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className={eyebrow}>Offices and contacts</h2>
        {rest.length === 0 ? (
          <Empty>No contacts have been published yet.</Empty>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rest.map((c) => (
              <ContactCard key={c.id} c={c} />
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={eyebrow}>Frequently asked questions</h2>
        {faqs.length === 0 ? (
          <Empty>No FAQs have been published yet.</Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {faqs.map((f) => (
              <li
                key={f.id}
                id={`faq-${f.id}`}
                className="glass scroll-mt-24 rounded-[var(--radius-lg)] p-4 target:ring-2 target:ring-[var(--mint-300)]"
              >
                <details>
                  <summary className="cursor-pointer text-[length:var(--text-sm)] font-semibold">
                    {f.question}
                    <span className="ml-2 text-[length:var(--text-2xs)] font-normal text-[color:var(--color-ink-subtle)]">
                      {topicLabel(f.topic)}
                    </span>
                  </summary>
                  <p className="mt-2 text-[length:var(--text-xs)] leading-relaxed whitespace-pre-line text-[color:var(--color-ink-muted)]">
                    {f.answer}
                  </p>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
