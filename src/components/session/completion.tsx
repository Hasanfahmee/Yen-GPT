"use client";

import { motion } from "framer-motion";

import { LinkButton } from "@/components/ui/button";
import { Confetti } from "@/components/session/confetti";
import { ContinueChatButton } from "@/components/session/continue-chat-button";
import { ProofCard } from "@/components/session/proof-card";
import { GuidedFeedbackEmbed } from "@/components/feedback/guided-feedback-embed";
import type { ProofSummary } from "@/lib/server/ai/guided";
import { fadeUp, staggerContainer } from "@/lib/motion";

function thinkingLabel(seconds: number): string | null {
  const minutes = Math.round(seconds / 60);
  if (minutes < 2 || minutes > 180) return null;
  if (minutes > 60) return "over an hour of thinking";
  return `${minutes} minutes of thinking`;
}

export function Completion({
  sessionId,
  topic,
  summary,
  movesAnswered,
  elapsedSeconds,
  pasted,
}: {
  sessionId: string;
  topic: string;
  summary: ProofSummary;
  movesAnswered: number;
  elapsedSeconds: number;
  pasted: boolean;
}) {
  const thinking = thinkingLabel(elapsedSeconds);
  return (
    <motion.div
      variants={staggerContainer(0.08)}
      initial="hidden"
      animate="visible"
      className="relative flex flex-col items-center gap-6"
    >
      <Confetti />

      <motion.div
        variants={fadeUp}
        className="flex flex-col items-center gap-1 text-center"
      >
        <h2 className="text-hero-gradient text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em]">
          You reasoned it through.
        </h2>
        <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
          {movesAnswered} responses &middot;{" "}
          {thinking && <>{thinking} &middot; </>}saved to your portfolio
        </p>
      </motion.div>

      <motion.div variants={fadeUp} className="w-full">
        <ProofCard topic={topic} summary={summary} pasted={pasted} />
      </motion.div>

      <motion.div
        variants={fadeUp}
        className="flex flex-wrap items-center justify-center gap-3"
      >
        <LinkButton href="/portfolio">View portfolio</LinkButton>
        <LinkButton href={`/proof/${sessionId}`} variant="secondary">
          View full record
        </LinkButton>
        <LinkButton href="/session/new" variant="ghost">
          Start another
        </LinkButton>
        <ContinueChatButton sessionId={sessionId} variant="ghost">
          Keep exploring in chat
        </ContinueChatButton>
      </motion.div>

      <motion.div variants={fadeUp} className="w-full">
        <GuidedFeedbackEmbed sessionId={sessionId} />
      </motion.div>
    </motion.div>
  );
}
