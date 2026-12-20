import Link from "next/link";
import { FirstRunPanel } from "@/components/onboarding/first-run";
import { ResumeCard } from "@/components/onboarding/resume-card";
import { SampleProblemCards } from "@/components/onboarding/sample-problems";
import { ShellContent } from "@/components/shell/app-shell";
import { timeAgo } from "@/components/shell/session-sidebar";
import { StatsPanel } from "@/components/shell/stats-panel";
import { LinkButton } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { listUserSessions } from "@/lib/server/sessions";
import { getUserStats } from "@/lib/server/stats";
import {
  getLearningAvailability,
  type LearningAvailability,
} from "@/lib/server/learning-availability";

const eyebrowClass =
  "text-[length:var(--text-2xs)] font-semibold uppercase tracking-[0.16em] text-[var(--color-ink-subtle)]";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) return <SignedOutLanding />;

  const [sessions, stats, availability] = await Promise.all([
    listUserSessions(user.id, 12),
    getUserStats(user.id),
    getLearningAvailability(user.id),
  ]);
  const activeSession = sessions.find((s) => s.status === "active") ?? null;

  return (
    <ShellContent
      mobileSidebar={false}
      sidebar={
        <div className="flex min-h-full flex-col gap-7">
          <LinkButton href="/session/new" size="sm" className="w-full">
            + New problem
          </LinkButton>
          <nav aria-label="Your workspace" className="flex flex-col gap-1">
            <p className={`${eyebrowClass} px-3 pb-2`}>Your workspace</p>
            {[
              { href: "/chat", label: "Socratic chat" },
              { href: "/college", label: "College assistant" },
              { href: "/courses", label: "Courses & reading" },
              { href: "/portfolio", label: "Portfolio of proof" },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-[var(--radius)] px-3 py-2.5 font-medium text-[var(--color-ink-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--color-ink)]"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          {sessions.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className={`${eyebrowClass} px-3`}>Recent practice</h2>
              <ul className="space-y-1">
                {sessions.slice(0, 5).map((session) => (
                  <li key={session.id}>
                    <Link
                      href={`/session/${session.id}`}
                      className="block rounded-[var(--radius)] px-3 py-2.5 transition-colors hover:bg-[var(--surface-2)]"
                    >
                      <span className="line-clamp-2 text-[length:var(--text-xs)] font-medium">
                        {session.problemText}
                      </span>
                      <span className="mt-1 block text-[length:var(--text-2xs)] text-[var(--color-ink-subtle)]">
                        {session.status === "active"
                          ? "In progress"
                          : "Completed"}{" "}
                        · {timeAgo(session.startedAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-8 lg:gap-10">
        <header className="flex flex-col gap-3">
          <p className={eyebrowClass}>Your space to think</p>
          <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.04em] text-[var(--mint-900)]">
            {user.name?.trim()
              ? `Hello, ${user.name.trim()}.`
              : "Welcome back."}
          </h1>
          <p className="max-w-2xl text-[length:var(--text-base)] text-[var(--color-ink-muted)]">
            A question, a difficult idea, a fresh perspective. Where will your
            thinking take you today?
          </p>
        </header>
        {activeSession && (
          <ResumeCard
            id={activeSession.id}
            problemText={activeSession.problemText}
            startedLabel={timeAgo(activeSession.startedAt)}
            currentStep={activeSession.currentStep}
            totalSteps={activeSession.totalSteps}
          />
        )}
        <LearningModes availability={availability} />
        {sessions.length === 0 && <FirstRunPanel />}
        {stats.completedSessions > 0 && (
          <StatsPanel
            stats={stats}
            variant="panel"
            className="sm:grid sm:grid-cols-2 [&>div:first-child]:sm:col-span-2"
          />
        )}
      </div>
    </ShellContent>
  );
}

function LearningModes({
  availability,
}: {
  availability: LearningAvailability;
}) {
  const { hasCourses, readingCourse, readingReady } = availability;
  const modes = [
    {
      href: "/session/new",
      label: "Guided",
      title: "Reason it through in five steps",
      description:
        "What do you know, where is it hard, what could you try, find the principle, teach it back. Hints on request, never answers.",
      action: "Start a session",
      number: "01",
      color: "bg-[var(--mint-100)] text-[var(--mint-700)]",
    },
    {
      href: "/chat",
      label: "Chat",
      title: "Talk it through (Socratic chat)",
      description:
        "Explore a question at your own pace with a tutor that helps you think further.",
      action: "Open a conversation",
      number: "02",
      color: "bg-[var(--lavender-100)] text-[var(--lavender-800)]",
    },
    {
      href: readingCourse ? `/courses/${readingCourse.id}/read` : "/courses",
      label: "Reading",
      title: readingReady
        ? "Read with intention"
        : readingCourse
          ? "Your readings are on their way"
          : hasCourses
            ? "Reading follows your course"
            : "Reading starts with a course",
      description: readingReady
        ? `Explore the ideas, evidence, and arguments in ${readingCourse?.title}.`
        : readingCourse
          ? `${readingCourse.title} has Reading enabled. Activities will be available once your instructor prepares them.`
          : hasCourses
            ? "Your current courses do not have Reading enabled. You can still use Chat and Guided on your own."
            : "Join a course with Reading enabled to work through its texts.",
      action: readingReady
        ? "Open your readings"
        : readingCourse
          ? "View reading status"
          : hasCourses
            ? "View your courses"
            : "Join a course",
      number: "03",
      color: "bg-[var(--surface-soft)] text-[var(--color-ink-muted)]",
    },
  ];
  modes.push({
    href: "/college",
    label: "College",
    title: "Ask about your college",
    description:
      "Search notices, rules, fees and forms, or ask a question and get an answer with the document it came from.",
    action: "Open college assistant",
    number: "04",
    color: "bg-[var(--mint-100)] text-[var(--mint-700)]",
  });
  return (
    <section
      aria-label="Choose how to learn"
      className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
    >
      {modes.map((mode) => (
        <Link
          key={mode.href}
          href={mode.href}
          className="glass group flex flex-col gap-3 rounded-[var(--radius-lg)] p-5 transition-[border-color,box-shadow] hover:border-[var(--mint-300)] hover:shadow-[var(--shadow-card)]"
        >
          <div className="mb-1 flex items-center justify-between">
            <span
              className={`rounded-lg px-2.5 py-1 text-[length:var(--text-2xs)] font-semibold ${mode.color}`}
            >
              {mode.label}
            </span>
            <span
              aria-hidden="true"
              className="text-[length:var(--text-2xs)] text-[var(--color-ink-subtle)] tabular-nums"
            >
              {mode.number}
            </span>
          </div>
          <h2 className="text-[length:var(--text-base)] font-semibold tracking-tight">
            {mode.title}
          </h2>
          <p className="text-[length:var(--text-xs)] leading-relaxed text-[var(--color-ink-muted)]">
            {mode.description}
          </p>
          <span className="mt-auto flex items-center gap-2 pt-4 text-[length:var(--text-xs)] font-semibold text-[var(--mint-700)]">
            {mode.action}
            <Arrow />
          </span>
        </Link>
      ))}
    </section>
  );
}

function SignedOutLanding() {
  return (
    <ShellContent signedIn={false}>
      <div className="flex flex-col gap-12 py-3 sm:gap-16 sm:py-6">
        <section className="grid items-center gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-14">
          <div className="flex flex-col items-start gap-5">
            <span className="inline-flex items-center gap-2 rounded-full border border-[var(--border-soft)] bg-[var(--surface-2)] px-3 py-1.5 text-[length:var(--text-2xs)] font-medium text-[var(--mint-700)]">
              <span
                className="h-1.5 w-1.5 rounded-full bg-[var(--mint-500)]"
                aria-hidden="true"
              />{" "}
              Reason it through. Then find your way around college.
            </span>
            <h1 className="max-w-xl text-[length:var(--text-3xl)] leading-[1.08] font-semibold tracking-[-0.045em] text-[var(--mint-900)]">
              Reason it
              <br className="hidden sm:block" /> through.
            </h1>
            <p className="max-w-lg text-[length:var(--text-base)] leading-relaxed text-[var(--color-ink-muted)]">
              Yen GPT is a tutor that asks thoughtful questions instead of
              handing over answers, plus a college assistant that finds the
              notice, rule or form you need and shows you its source. Math,
              physics, code, essays, or anything else.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <LinkButton href="/auth/sign-up" size="lg">
                Start thinking <Arrow />
              </LinkButton>
              <LinkButton href="/auth/sign-in" variant="ghost">
                Sign in
              </LinkButton>
            </div>
            <p className="text-[length:var(--text-2xs)] text-[var(--color-ink-subtle)]">
              Five-step reasoning · Socratic chat · College assistant
            </p>
          </div>
          <div className="relative">
            <div className="glass rounded-[var(--radius-lg)] p-5 shadow-[var(--shadow-card)] sm:p-7">
              <div className="mb-6 flex items-center justify-between border-b border-[var(--border-ink)] pb-4">
                <span className={eyebrowClass}>A moment of understanding</span>
                <span className="rounded-full bg-[var(--mint-100)] px-2.5 py-1 text-[length:var(--text-2xs)] font-medium text-[var(--mint-700)]">
                  Guided
                </span>
              </div>
              <div className="flex flex-col gap-5 text-[length:var(--text-sm)]">
                <div className="ml-7 rounded-2xl rounded-tr-sm bg-[var(--lavender-100)] p-4 text-[var(--lavender-800)]">
                  I have an argument. How do I know if it holds up?
                </div>
                <div className="mr-3 border-l-2 border-[var(--mint-300)] py-1 pl-4">
                  <p className="mb-2 text-[length:var(--text-2xs)] font-semibold text-[var(--mint-700)]">
                    YEN GPT
                  </p>
                  <p className="leading-relaxed">
                    What would someone who disagrees with you say? Start with
                    their strongest point.
                  </p>
                </div>
                <div className="ml-7 rounded-2xl rounded-tr-sm bg-[var(--surface-soft)] p-4 text-[var(--color-ink-muted)]">
                  Maybe my evidence shows a connection, but doesn’t explain what
                  causes it.
                </div>
              </div>
              <div className="mt-6 flex items-center gap-2 border-t border-[var(--border-ink)] pt-4 text-[length:var(--text-2xs)] text-[var(--color-ink-subtle)]">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="m3 8 3 3 7-7"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>{" "}
                Your thinking is the work. We help it move forward.
              </div>
            </div>
            <p className="mt-3 text-center text-[length:var(--text-2xs)] text-[var(--color-ink-subtle)]">
              An example of learning with Yen GPT
            </p>
          </div>
        </section>
        <section className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className={eyebrowClass}>Find your starting point</p>
            <h2 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.03em]">
              Bring your curiosity. We’ll bring the questions.
            </h2>
            <p className="text-[length:var(--text-sm)] text-[var(--color-ink-muted)]">
              Choose a sample to explore, or start with an idea of your own.
            </p>
          </div>
          <SampleProblemCards showSignInNote />
        </section>
        <section
          className="grid gap-6 border-y border-[var(--border-ink)] py-8 sm:grid-cols-3"
          aria-label="How Yen GPT helps"
        >
          {[
            {
              title: "Think a little deeper",
              text: "Break a difficult idea into questions you can work with, one step at a time.",
            },
            {
              title: "Follow your curiosity",
              text: "Bring an essay, a problem, or a course reading. Explore it in your own words.",
            },
            {
              title: "See your progress",
              text: "Return to your conversations and keep a record of the reasoning you have built.",
            },
          ].map((item) => (
            <div key={item.title}>
              <h3 className="mb-2 text-[length:var(--text-sm)] font-semibold">
                {item.title}
              </h3>
              <p className="text-[length:var(--text-xs)] leading-relaxed text-[var(--color-ink-muted)]">
                {item.text}
              </p>
            </div>
          ))}
        </section>
        <footer className="flex flex-wrap items-center justify-between gap-4 pb-2 text-[length:var(--text-2xs)] text-[var(--color-ink-subtle)]">
          <span>Yen GPT · A space for better questions.</span>
          <div className="flex gap-5">
            <Link href="/privacy" className="hover:underline">
              Privacy
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms
            </Link>
          </div>
        </footer>
      </div>
    </ShellContent>
  );
}

function Arrow() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 8h10m0 0L9 4m4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
