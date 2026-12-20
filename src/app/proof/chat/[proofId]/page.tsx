import { notFound, redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { getChatProof } from "@/lib/server/chat-proofs";

import { ProofDetail } from "./proof-detail";

export const metadata = {
  title: "Chat reasoning proof",
  robots: { index: false, follow: false },
};

export default async function ChatProofPage({
  params,
  searchParams,
}: {
  params: Promise<{ proofId: string }>;
  searchParams: Promise<{ version?: string | string[] }>;
}) {
  const [{ proofId }, query] = await Promise.all([params, searchParams]);
  const version =
    query.version === undefined ? undefined : Number(query.version);
  if (
    Array.isArray(query.version) ||
    (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
  ) {
    notFound();
  }
  const user = await getCurrentUser();
  if (!user) {
    const next = `/proof/chat/${proofId}${version ? `?version=${version}` : ""}`;
    redirect(`/auth/sign-in?next=${encodeURIComponent(next)}`);
  }
  const record = await getChatProof(proofId, user.id, version);
  if (!record) notFound();
  return <ProofDetail {...record} />;
}
