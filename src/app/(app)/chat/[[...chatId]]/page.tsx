import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { after } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { getChatForUser } from "@/lib/server/chats";
import { getChatHistory } from "@/lib/server/chat-history";
import {
  parseStarters,
  refreshCourseStarters,
  resolveCourseForChat,
} from "@/lib/server/course-chat";
import { listCoursesForUser } from "@/lib/server/courses";
import { getChatProofStatus } from "@/lib/server/chat-proofs";
import { errorName, logEvent } from "@/lib/server/audit";

import { ChatView } from "./chat-view";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata: Metadata = { title: "Chat" };

export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ chatId?: string[] }>;
  searchParams: Promise<{
    course?: string | string[];
    fresh?: string | string[];
  }>;
}) {
  const { chatId } = await params;
  if (chatId && chatId.length > 1) notFound();
  const id = chatId?.[0];

  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in");

  if (!id) {
    const memberships = await listCoursesForUser(user.id);
    const courseOptions = memberships
      .filter((c) => c.status === "active")
      .map((c) => ({ id: c.id, title: c.title }));

    // ?course=<id> scopes the empty composer to a course. The chat row is
    // only created when the first message is sent, same as a plain new chat.
    const { course, fresh } = await searchParams;
    const courseParam = typeof course === "string" ? course : undefined;
    let pendingCourse: { id: string; title: string } | null = null;
    let courseArchived = false;
    let courseNotice: string | null = null;
    let starters: string[] = [];
    if (course !== undefined) {
      if (!courseParam || !UUID_RE.test(courseParam)) {
        courseNotice = "That course link is invalid. This is a general chat.";
      } else {
        const resolved = await resolveCourseForChat(courseParam, user.id);
        if (resolved.status === "none") {
          courseNotice =
            "That course is unavailable to you. This is a general chat.";
        } else {
          pendingCourse = {
            id: resolved.course.id,
            title: resolved.course.title,
          };
          courseArchived = resolved.status === "archived";
          if (resolved.status === "ok") {
            starters = parseStarters(resolved.course.starters);
            if (starters.length === 0) {
              // Backfill missing starters without blocking the page; the next
              // visit will show them without delaying this one.
              const courseRow = resolved.course;
              after(() => refreshCourseStarters(courseRow, user.id));
            }
          }
        }
      }
    }

    const contextKey = courseParam
      ? `new-${courseParam}`
      : course !== undefined
        ? "new-invalid-course"
        : "new";
    return (
      <ChatView
        key={`${contextKey}${typeof fresh === "string" ? `-${fresh}` : ""}`}
        initial={{
          chatId: null,
          messages: [],
          history: { hasOlder: false, olderCursor: null, startCursor: null },
        }}
        userId={user.id}
        userName={user.name}
        courseTitle={pendingCourse?.title ?? null}
        courseArchived={courseArchived}
        courseNotice={courseNotice}
        courseStarters={starters}
        pendingCourseId={courseArchived ? null : (pendingCourse?.id ?? null)}
        courseOptions={courseOptions}
      />
    );
  }

  const chat = await getChatForUser(id, user.id);
  if (!chat) notFound();

  const [page, initialProofStatus, resolvedCourse] = await Promise.all([
    getChatHistory(id, user.id),
    getChatProofStatus(id, user.id, { lightweightNoProof: true }).catch(
      (error: unknown) => {
        logEvent("chat_proof_hydration_failed", {
          route: "chat-page",
          chatId: id,
          errorName: errorName(error),
        });
        return null;
      },
    ),
    chat.courseId
      ? resolveCourseForChat(chat.courseId, user.id)
      : Promise.resolve(null),
  ]);
  if (!page) notFound();
  const { messages, history } = page;

  let courseTitle: string | null = null;
  let courseStarters: string[] = [];
  let courseArchived = false;
  if (resolvedCourse) {
    const resolved = resolvedCourse;
    if (resolved.status !== "none") {
      courseTitle = resolved.course.title;
      courseArchived = resolved.status === "archived";
      if (resolved.status === "ok" && messages.length === 0) {
        courseStarters = parseStarters(resolved.course.starters);
        if (courseStarters.length === 0) {
          const courseRow = resolved.course;
          after(() => refreshCourseStarters(courseRow, user.id));
        }
      }
    }
  }

  return (
    <ChatView
      key={id}
      initial={{ chatId: id, messages, history }}
      userId={user.id}
      userName={user.name}
      courseTitle={courseTitle}
      courseStarters={courseStarters}
      courseArchived={courseArchived}
      pendingCourseId={courseTitle && !courseArchived ? chat.courseId : null}
      initialProofStatus={initialProofStatus}
    />
  );
}
