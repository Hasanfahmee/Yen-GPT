import { redirect } from "next/navigation";
import { count, eq } from "drizzle-orm";

import { getCurrentUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";

import { SettingsView } from "./settings-view";

export const metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in?next=/settings");

  const [owned] = await db
    .select({ count: count() })
    .from(schema.courses)
    .where(eq(schema.courses.ownerId, user.id));

  return (
    <SettingsView
      name={user.name}
      email={user.email}
      ownedCourseCount={owned?.count ?? 0}
    />
  );
}
