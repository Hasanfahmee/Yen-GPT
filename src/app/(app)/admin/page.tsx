import { notFound, redirect } from "next/navigation";

import { ShellContent } from "@/components/shell/app-shell";
import { getCurrentUser } from "@/lib/auth";
import {
  isAdminEmail,
  listAllCoursesForAdmin,
  listGrants,
} from "@/lib/server/admin";

import { AdminView } from "./admin-view";

export const metadata = { title: "Admin" };

export default async function AdminPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in?next=/admin");
  if (!isAdminEmail(user.email)) notFound();

  const [grants, courses] = await Promise.all([
    listGrants(),
    listAllCoursesForAdmin(),
  ]);

  return (
    <ShellContent>
      <AdminView initialGrants={grants} initialCourses={courses} />
    </ShellContent>
  );
}
