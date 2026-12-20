"use client";

import { createContext, useContext, useMemo, useState } from "react";

const ChatContext = createContext({
  courseId: null as string | null,
  setCourseId: (_courseId: string | null) => {},
});

export function ChatContextProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [courseId, setCourseId] = useState<string | null>(null);
  const value = useMemo(() => ({ courseId, setCourseId }), [courseId]);
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export const useChatContext = () => useContext(ChatContext);
