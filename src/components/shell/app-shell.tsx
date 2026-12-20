import { cn } from "@/lib/utils";
import { ContentTransition } from "./content-transition";
import { MobileBottomBar } from "./mobile-bottom-bar";
import { MobileDrawer } from "./mobile-drawer";
import { Nav } from "./nav";
import { RouteAnnouncer } from "./route-announcer";
import { ShellProvider, SidebarRegistrar } from "./shell-provider";
import { ShellOverlays } from "./shell-overlays";

type ShellUser = {
  name: string | null;
  email: string;
  isAdmin?: boolean;
} | null;

export function ShellFrame({
  user,
  readingCourse = null,
  readingCourseIds = [],
  children,
}: {
  user: ShellUser;
  readingCourse?: { id: string; title: string } | null;
  readingCourseIds?: string[];
  children: React.ReactNode;
}) {
  const signedIn = Boolean(user);

  return (
    <ShellProvider enableShortcuts={signedIn}>
      <div data-app-shell className="flex h-dvh max-h-full flex-col">
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <RouteAnnouncer />
        <Nav
          user={user}
          readingCourse={readingCourse}
          readingCourseIds={readingCourseIds}
        />
        <div className="min-h-0 flex-1">{children}</div>

        {signedIn && (
          <MobileBottomBar
            readingCourseId={readingCourse?.id ?? null}
            readingCourseIds={readingCourseIds}
          />
        )}
        {signedIn && <ShellOverlays isAdmin={Boolean(user?.isAdmin)} />}
      </div>
    </ShellProvider>
  );
}

type ShellContentProps = {
  signedIn?: boolean;
  sidebar?: React.ReactNode;
  mobileSidebar?: boolean;
  sidebarLabel?: string;
  rightPanel?: React.ReactNode;
  children: React.ReactNode;
};

export function ShellContent({
  signedIn = true,
  sidebar,
  mobileSidebar = true,
  sidebarLabel = "History",
  rightPanel,
  children,
}: ShellContentProps) {
  return (
    <div
      className={cn(
        "grid h-full min-h-0 min-w-0",
        "grid-cols-1",
        sidebar && rightPanel
          ? "lg:grid-cols-[var(--sidebar-w)_minmax(0,1fr)_var(--rightpanel-w)]"
          : sidebar
            ? "lg:grid-cols-[var(--sidebar-w)_minmax(0,1fr)]"
            : rightPanel
              ? "lg:grid-cols-[minmax(0,1fr)_var(--rightpanel-w)]"
              : "lg:grid-cols-1",
      )}
    >
      {sidebar && (
        <aside
          className={cn(
            "hidden lg:block",
            "min-h-0 overflow-y-auto",
            "border-r border-[color:var(--border-soft)]",
            "bg-[color:var(--surface-soft)] backdrop-blur",
            "p-[var(--space-5)]",
          )}
        >
          {sidebar}
        </aside>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-0 min-w-0 overflow-y-auto overscroll-contain focus-visible:outline-none"
      >
        <ContentTransition>
          <div
            className={cn(
              "mx-auto w-full",
              "px-4 pt-5 md:px-[var(--space-6)] md:pt-[var(--space-8)]",

              signedIn
                ? "pb-[calc(3.5rem+env(safe-area-inset-bottom)+1.25rem)] lg:pb-[var(--space-8)]"
                : "pb-5 md:pb-[var(--space-8)]",
            )}
            style={{ maxWidth: "var(--content-max)" }}
          >
            {children}
          </div>
        </ContentTransition>
      </main>

      {rightPanel && (
        <aside
          className={cn(
            "hidden lg:block",
            "min-h-0 overflow-y-auto",
            "border-l border-[color:var(--border-soft)]",
            "bg-[color:var(--surface-soft)] backdrop-blur",
            "p-[var(--space-5)]",
          )}
        >
          {rightPanel}
        </aside>
      )}

      {sidebar && mobileSidebar && (
        <>
          <SidebarRegistrar label={sidebarLabel} />
          <MobileDrawer>{sidebar}</MobileDrawer>
        </>
      )}
    </div>
  );
}
