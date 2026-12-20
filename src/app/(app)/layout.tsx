import { ShellFrame } from "@/components/shell/app-shell";
import { getCurrentUser } from "@/lib/auth";
import { isAdminEmail } from "@/lib/server/admin";
import { getLearningAvailability } from "@/lib/server/learning-availability";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const shellUser = user
    ? { name: user.name, email: user.email, isAdmin: isAdminEmail(user.email) }
    : null;
  const availability = user ? await getLearningAvailability(user.id) : null;
  return (
    <ShellFrame
      user={shellUser}
      readingCourse={availability?.readingCourse ?? null}
      readingCourseIds={
        availability?.readingCourses.map((course) => course.id) ?? []
      }
    >
      {children}
    </ShellFrame>
  );
}
