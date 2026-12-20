import { redirect } from "next/navigation";

import { ShellContent } from "@/components/shell/app-shell";
import { LinkButton } from "@/components/ui/button";
import { SpotIllustration } from "@/components/ui/spot-illustration";
import { getCurrentUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { getCourseAccess, getCourseByJoinCode } from "@/lib/server/courses";
import { subjectLabel } from "@/lib/subjects";
import { and, eq } from "drizzle-orm";

import { JoinButton } from "./join-button";

export const metadata = { title: "Join course" };

export default async function JoinPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/auth/sign-in?next=/join/${encodeURIComponent(code)}`);
  }

  const course = await getCourseByJoinCode(code);

  if (!course || course.status !== "active") {
    return (
      <Frame>
        <SpotIllustration kind="compass" />
        <h1 className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
          This join link is not valid.
        </h1>
        <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
          The link may have been rotated or the course archived. Ask your
          instructor for a fresh one.
        </p>
        <LinkButton href="/courses" variant="secondary">
          Back to courses
        </LinkButton>
      </Frame>
    );
  }

  const access = await getCourseAccess(course.id, user.id);
  if (access) redirect(`/courses/${course.id}`);

  const email = user.email.trim().toLowerCase();
  const [invite] = await db
    .select({ id: schema.courseInvites.id })
    .from(schema.courseInvites)
    .where(
      and(
        eq(schema.courseInvites.courseId, course.id),
        eq(schema.courseInvites.email, email),
      ),
    )
    .limit(1);

  const blocked = course.restricted && !invite;

  return (
    <Frame>
      <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
        {subjectLabel(course.subjectSlug)}
      </div>
      <h1 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.01em] text-[color:var(--color-ink)]">
        {course.title}
      </h1>
      {course.description.length > 0 && (
        <p className="max-w-[48ch] text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
          {course.description}
        </p>
      )}
      {blocked ? (
        <p className="max-w-[48ch] text-[length:var(--text-sm)] text-[color:var(--lavender-800)]">
          This course is invite only, and {user.email} is not on its list yet.
          Ask your instructor to add your email, then open this link again.
        </p>
      ) : (
        <JoinButton code={code} />
      )}
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <ShellContent>
      <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-4 pt-10 text-center">
        <div className="glass flex w-full flex-col items-center gap-4 rounded-[var(--radius-lg)] p-10">
          {children}
        </div>
      </div>
    </ShellContent>
  );
}
