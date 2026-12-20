import { isAdminEmail } from "@/lib/server/admin";

/**
 * Staff can manage the college knowledge base. Admins always can; extra staff
 * are listed in COLLEGE_STAFF_EMAILS (comma separated).
 */
export function isCollegeStaff(email: string): boolean {
  if (isAdminEmail(email)) return true;
  const raw = process.env.COLLEGE_STAFF_EMAILS ?? "";
  const staff = raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
  return staff.includes(email.trim().toLowerCase());
}
