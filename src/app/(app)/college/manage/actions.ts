"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { INFO_FIELDS, isCollegeTopic, isNoticeKind } from "@/lib/college";
import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/server/audit";
import {
  deleteContact,
  deleteFaq,
  deleteNotice,
  saveContact,
  saveFaq,
  saveInfo,
  saveNotice,
} from "@/lib/server/college/content";
import { isCollegeStaff } from "@/lib/server/college/staff";
import { ensureUserRow } from "@/lib/server/sessions";

export type ActionState = { ok?: string; error?: string } | null;

async function staff() {
  const user = await getCurrentUser();
  if (!user || !isCollegeStaff(user.email)) return null;
  await ensureUserRow(user);
  return user;
}

const topic = z.string().refine(isCollegeTopic, "Pick a topic.");
const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v && v.length > 0 ? new Date(v) : null))
  .refine((d) => d === null || !Number.isNaN(d.getTime()), "Invalid date.");

function fail(err: z.ZodError): ActionState {
  return { error: err.issues[0]?.message ?? "Check the form." };
}

const noticeSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  title: z.string().trim().min(3, "Add a title.").max(200),
  body: z.string().trim().min(3, "Add the notice text.").max(6000),
  kind: z.string().refine(isNoticeKind, "Pick a type."),
  topic,
  department: z.string().trim().max(120).optional(),
  pinned: z.string().optional(),
  eventDate: optionalDate,
  deadline: optionalDate,
});

export async function saveNoticeAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const user = await staff();
  if (!user) return { error: "Not allowed." };
  const parsed = noticeSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail(parsed.error);
  const d = parsed.data;
  await saveNotice(
    user.id,
    {
      title: d.title,
      body: d.body,
      kind: d.kind,
      topic: d.topic,
      department: d.department ? d.department : null,
      pinned: d.pinned === "on",
      eventDate: d.eventDate,
      deadline: d.deadline,
    },
    d.id ? d.id : undefined,
  );
  logEvent("college_notice_saved", { edited: Boolean(d.id) });
  revalidatePath("/college", "layout");
  return { ok: d.id ? "Notice updated." : "Notice published." };
}

const faqSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  question: z.string().trim().min(5, "Add the question.").max(300),
  answer: z.string().trim().min(3, "Add the answer.").max(4000),
  topic,
});

export async function saveFaqAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const user = await staff();
  if (!user) return { error: "Not allowed." };
  const parsed = faqSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail(parsed.error);
  const { id, ...rest } = parsed.data;
  await saveFaq(user.id, rest, id ? id : undefined);
  revalidatePath("/college", "layout");
  return { ok: id ? "FAQ updated." : "FAQ added." };
}

const contactSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  name: z.string().trim().min(2, "Add a name.").max(160),
  role: z.string().trim().max(160).default(""),
  department: z.string().trim().max(160).default(""),
  phone: z.string().trim().max(60).default(""),
  email: z.string().trim().max(160).default(""),
  location: z.string().trim().max(200).default(""),
  hours: z.string().trim().max(200).default(""),
  topic,
  emergency: z.string().optional(),
});

export async function saveContactAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const user = await staff();
  if (!user) return { error: "Not allowed." };
  const parsed = contactSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail(parsed.error);
  const { id, emergency, ...rest } = parsed.data;
  if (rest.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rest.email)) {
    return { error: "That email address does not look right." };
  }
  await saveContact(
    { ...rest, emergency: emergency === "on" },
    id ? id : undefined,
  );
  revalidatePath("/college", "layout");
  return { ok: id ? "Contact updated." : "Contact added." };
}

export async function saveInfoAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const user = await staff();
  if (!user) return { error: "Not allowed." };
  for (const f of INFO_FIELDS) {
    const v = fd.get(f.key);
    if (typeof v === "string") await saveInfo(f.key, v.trim().slice(0, 1500));
  }
  revalidatePath("/college", "layout");
  return { ok: "College details saved." };
}

const idOnly = z.object({
  id: z.string().uuid(),
  kind: z.enum(["notice", "faq", "contact"]),
});

export async function deleteItemAction(fd: FormData): Promise<void> {
  const user = await staff();
  if (!user) return;
  const parsed = idOnly.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return;
  const { id, kind } = parsed.data;
  if (kind === "notice") await deleteNotice(id);
  if (kind === "faq") await deleteFaq(id);
  if (kind === "contact") await deleteContact(id);
  logEvent("college_item_deleted", { kind });
  revalidatePath("/college", "layout");
}
