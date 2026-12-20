import type { ChatProofRevision } from "@/lib/chat-proof";

import {
  ChatProofBrowser,
  type ChatProofLibraryEntry,
} from "./chat-proof-browser";

export function ChatProofEntries({ proofs }: { proofs: ChatProofRevision[] }) {
  // Keep quotes, source identifiers, and generation metadata out of the client
  // library payload. The proof detail page owns the full evidence record.
  const entries: ChatProofLibraryEntry[] = proofs.map((proof) => {
    const { title, position, contributions, development } = proof.content;
    const claims = [position, ...contributions, development].filter(
      (claim) => claim !== null,
    );
    return {
      id: proof.proofId,
      title,
      summary: position?.text ?? contributions[0]?.text ?? "",
      searchText: [title, ...claims.map((claim) => claim.text)].join(" "),
      createdAt: proof.createdAt,
      version: proof.version,
      contributionCount: contributions.length,
      evidenceCount: new Set(
        claims.flatMap((claim) =>
          claim.evidence.map((item) =>
            JSON.stringify([item.messageId, item.quote]),
          ),
        ),
      ).size,
    };
  });
  return <ChatProofBrowser proofs={entries} />;
}
