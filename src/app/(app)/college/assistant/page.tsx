import { isCollegeTopic } from "@/lib/college";

import { PageHeader } from "../ui";
import { AssistantView } from "./assistant-view";

export const metadata = { title: "College Assistant" };

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; topic?: string }>;
}) {
  const { q, topic } = await searchParams;
  return (
    <>
      <PageHeader
        kicker="AI College Assistant"
        title="Ask instead of searching fifty PDFs."
      >
        Ask about fees, rules, timings, forms or procedures. The answer is built
        only from the college&apos;s own documents and always shows where it
        came from. If the documents do not cover it, the assistant says so and
        points you to the right office.
      </PageHeader>
      <AssistantView
        initialQuestion={typeof q === "string" ? q.slice(0, 500) : ""}
        topic={isCollegeTopic(topic) ? topic : null}
      />
    </>
  );
}
