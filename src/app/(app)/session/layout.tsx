import { ShellContent } from "@/components/shell/app-shell";
import { SessionSidebar } from "@/components/shell/session-sidebar";
import { getCurrentUser } from "@/lib/auth";

export default async function SessionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  // The leaf pages know their full destination (including the sample query).
  // Let them redirect so sign-in can return there.
  if (!user) return <ShellContent>{children}</ShellContent>;

  return (
    <ShellContent
      sidebarLabel="Guided history"
      sidebar={<SessionSidebar userId={user.id} />}
    >
      {children}
    </ShellContent>
  );
}
