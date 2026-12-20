import { redirect } from "next/navigation";

import { ShellContent } from "@/components/shell/app-shell";
import { getCurrentUser } from "@/lib/auth";
import { isCollegeStaff } from "@/lib/server/college/staff";

import { CollegeNav } from "./college-nav";

export default async function CollegeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in?next=/college");
  return (
    <ShellContent>
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-7">
        <CollegeNav isStaff={isCollegeStaff(user.email)} />
        {children}
      </div>
    </ShellContent>
  );
}
