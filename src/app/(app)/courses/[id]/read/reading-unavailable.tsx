import { ShellContent } from "@/components/shell/app-shell";
import { LinkButton } from "@/components/ui/button";

import { StartChatButton } from "../start-chat-button";

export function ReadingUnavailable({
  courseId,
  title,
  description,
  canChat = true,
}: {
  courseId: string;
  title: string;
  description: string;
  canChat?: boolean;
}) {
  return (
    <ShellContent>
      <section className="glass mx-auto flex w-full max-w-[680px] flex-col gap-4 rounded-[var(--radius-lg)] p-6 sm:p-8">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--lavender-800)] uppercase">
          Reading
        </span>
        <h1 className="text-[length:var(--text-xl)] font-semibold text-[color:var(--color-ink)]">
          {title}
        </h1>
        <p className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
          {description}
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <LinkButton href={`/courses/${courseId}`} variant="secondary">
            Back to course
          </LinkButton>
          {canChat && (
            <StartChatButton courseId={courseId}>
              Start a course chat
            </StartChatButton>
          )}
        </div>
      </section>
    </ShellContent>
  );
}
