export {};

declare global {
  interface Window {
    __guidedActionPending?: Promise<void>;
    __releaseGuidedAction?: () => void;
    __renderAdmin: (props: unknown) => void;
    __renderCourseManage: () => void;
    __proofPageRecord: unknown;
    __renderProofPage: (record: unknown, version?: string) => Promise<void>;
    __renderProofLibrary: (proofs: unknown[]) => void;
    __renderErrorPage: () => void;
    __retryCalls: number;
    __renderChatWorkspace: (props: unknown) => void;
    __renderProofCard: (proof: unknown, showLinks?: boolean) => void;
    __renderSignedInShell: (screen: "home" | "chat" | "guided") => void;
    __renderReading: (initial: unknown) => void;
    __renderChatWithSidebar: (props: unknown) => void;
    __renderChat: (props: unknown) => void;
    __renderGuided: () => void;
    __renderSession: (initial: unknown) => void;
    __renderStartControls: (
      courses: unknown[],
      currentCourseId?: string | null,
    ) => void;
    __renderNavigation: (courseId: string | null) => void;
    __pushed: string[];
    __submitted: Record<string, string>[];
  }
}
