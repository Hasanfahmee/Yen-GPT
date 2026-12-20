import React, { useState } from "react";
import { Toaster } from "sonner";
import { AdminView } from "../../src/app/(app)/admin/admin-view";
import { createRoot } from "react-dom/client";

import {
  ChatView,
  type ChatViewInitial,
} from "../../src/app/(app)/chat/[[...chatId]]/chat-view";
import { NewSessionForm } from "../../src/app/(app)/session/new/new-session-form";
import {
  SessionView,
  type SessionInitial,
} from "../../src/app/(app)/session/[id]/session-view";
import {
  ChatContextSelector,
  NewChatButton,
  type NewChatCourse,
} from "../../src/components/chat/new-chat-button";
import { MobileBottomBar } from "../../src/components/shell/mobile-bottom-bar";
import { ModeSwitch } from "../../src/components/shell/mode-switch";
import {
  ReadingView,
  type ReadingInitial,
} from "../../src/app/(app)/courses/[id]/read/[materialId]/reading-view";
import type { ChatProofStatus } from "../../src/lib/chat-proof";
import type { ChatProofRevision } from "../../src/lib/chat-proof";
import { ChatProofCard } from "../../src/components/chat/chat-proof-card";
import { ChatContextProvider } from "../../src/components/chat/chat-context";
import { ShellFrame, ShellContent } from "../../src/components/shell/app-shell";
import ErrorPage from "../../src/app/error";
import ChatProofPage from "../../src/app/proof/chat/[proofId]/page";
import { ChatProofEntries } from "../../src/app/(app)/portfolio/chat-proof-entries";
import { CourseManage } from "../../src/app/(app)/courses/[id]/course-manage";
import { managedCourseFixture } from "./fixtures";

const root = createRoot(document.getElementById("app")!);

function StartControls({
  courses,
  currentCourseId = null,
}: {
  courses: NewChatCourse[];
  currentCourseId?: string | null;
}) {
  const [value, setValue] = useState(currentCourseId);
  return (
    <div className="mx-auto flex min-h-[600px] w-full max-w-[420px] flex-col justify-end gap-4 p-4">
      <NewChatButton currentCourseId={value} />
      <ChatContextSelector
        courses={courses}
        value={value}
        onChange={setValue}
      />
      <span data-testid="selected-context">{value ?? "general"}</span>
    </div>
  );
}

type ChatProps = {
  strictMode?: boolean;
  initialProofStatus?: ChatProofStatus | null;
  initial: ChatViewInitial;
  userId: string;
  userName?: string | null;
  courseTitle?: string | null;
  courseStarters?: string[];
  courseArchived?: boolean;
  courseNotice?: string | null;
  courseOptions?: { id: string; title: string }[];
  pendingCourseId?: string | null;
};

Object.assign(window, {
  __renderAdmin: (props: React.ComponentProps<typeof AdminView>) =>
    root.render(
      <>
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-8">
          <AdminView {...props} />
        </main>
        <Toaster />
      </>,
    ),
  __renderCourseManage: () =>
    root.render(<CourseManage {...managedCourseFixture} />),
  __renderProofLibrary: (proofs: ChatProofRevision[]) =>
    root.render(
      <div className="mx-auto max-w-5xl p-4 sm:p-8">
        <ChatProofEntries proofs={proofs} />
      </div>,
    ),
  __renderProofPage: async (record: unknown, version?: string) => {
    window.__proofPageRecord = record;
    root.render(
      await ChatProofPage({
        params: Promise.resolve({ proofId: "proof-record-1" }),
        searchParams: Promise.resolve(version ? { version } : {}),
      }),
    );
  },
  __renderErrorPage: () =>
    root.render(
      <ErrorPage
        error={new Error("Isolated recoverable fixture error")}
        retry={() => {
          window.__retryCalls = (window.__retryCalls ?? 0) + 1;
        }}
      />,
    ),
  __renderChatWorkspace: (props: ChatProps) => {
    const Wrapper = props.strictMode ? React.StrictMode : React.Fragment;
    root.render(
      <Wrapper>
        <ShellFrame
          user={{ name: "Test learner", email: "learner@example.test" }}
        >
          <ShellContent>
            <ChatView key={props.initial.chatId ?? "new"} {...props} />
          </ShellContent>
        </ShellFrame>
      </Wrapper>,
    );
  },
  __renderProofCard: (proof: ChatProofRevision, showLinks = true) =>
    root.render(
      <div className="mx-auto max-w-3xl p-4">
        <ChatProofCard proof={proof} evidenceOpen showLinks={showLinks} />
      </div>,
    ),
  __renderSignedInShell: (screen: "home" | "chat" | "guided") =>
    root.render(
      <ShellFrame
        user={{ name: "Test learner", email: "learner@example.test" }}
      >
        <ShellContent
          sidebar={
            <a
              href={
                screen === "home"
                  ? "/courses"
                  : screen === "chat"
                    ? "/chat/test-chat"
                    : "/session/test-session"
              }
            >
              Saved {screen} fixture
            </a>
          }
          mobileSidebar={screen !== "home"}
          sidebarLabel={screen === "chat" ? "Chat history" : "Guided history"}
        >
          <h1>
            {screen === "home" ? "Home" : screen === "chat" ? "Chat" : "Guided"}
          </h1>
        </ShellContent>
      </ShellFrame>,
    ),
  __renderReading: (initial: ReadingInitial) =>
    root.render(
      <div className="h-dvh">
        <ReadingView initial={initial} />
      </div>,
    ),
  __renderChatWithSidebar: (props: ChatProps) =>
    root.render(
      <ChatContextProvider>
        <NewChatButton />
        <ChatView {...props} />
      </ChatContextProvider>,
    ),
  __renderChat: (props: ChatProps) => root.render(<ChatView {...props} />),
  __renderGuided: () => root.render(<NewSessionForm />),
  __renderSession: (initial: SessionInitial) =>
    root.render(<SessionView initial={initial} />),
  __renderStartControls: (
    courses: NewChatCourse[],
    currentCourseId: string | null = null,
  ) =>
    root.render(
      <StartControls
        key={`${courses.length}-${currentCourseId}`}
        courses={courses}
        currentCourseId={currentCourseId}
      />,
    ),
  __renderNavigation: (readingCourseId: string | null) =>
    root.render(
      <>
        <ModeSwitch readingCourseId={readingCourseId} />
        <MobileBottomBar readingCourseId={readingCourseId} />
      </>,
    ),
});
