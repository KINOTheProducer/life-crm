"use server";

import { interactionTypes, todayIn } from "@life-crm/core";
import { and, desc, eq, inArray, isNotNull, isNull, schema } from "@life-crm/db";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fullName } from "@/lib/data/contacts";
import { drifting } from "@/lib/data/dashboard";
import { toIsoDate } from "@/lib/data/dates";
import { deleteInteraction, insertInteraction } from "@/lib/data/entries";
import { requireUser, tenantQuery } from "@/lib/session";

const { contacts } = schema;

export interface QuickLogPerson {
  id: string;
  name: string;
  firstName: string;
  avatarRef: string | null;
  /** Why they're suggested: "52 days", "Talked yesterday". */
  hint: string | null;
}

export interface QuickLogOptions {
  today: string;
  yesterday: string;
  suggested: QuickLogPerson[];
  /** Whoever the sheet was opened for, so they show up selected even if they aren't suggested. */
  preselected: QuickLogPerson[];
}

const SUGGESTED = 6;
const DAY = 86_400_000;

function agoHint(last: Date | null) {
  if (!last) return null;
  const days = Math.floor((Date.now() - last.getTime()) / DAY);
  if (days <= 0) return "Talked today";
  if (days === 1) return "Yesterday";
  return `${days} days`;
}

/** Who to offer first: people who are overdue, then whoever you talked to most recently. */
export async function quickLogOptions(preselect: string[] = []): Promise<QuickLogOptions> {
  const ids = preselect.filter((id) => z.uuid().safeParse(id).success).slice(0, 20);
  return tenantQuery(async (tx, user) => {
    const today = todayIn(user.timeZone);
    const yesterday = new Date(Date.UTC(today.year, today.month - 1, today.day) - DAY);
    const overdue = await drifting(tx, SUGGESTED);
    const recent = await tx
      .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, avatarRef: contacts.avatarRef, last: contacts.lastInteractionAt })
      .from(contacts)
      .where(and(isNull(contacts.deletedAt), eq(contacts.isSelf, false), eq(contacts.isDeceased, false), isNotNull(contacts.lastInteractionAt)))
      .orderBy(desc(contacts.lastInteractionAt))
      .limit(SUGGESTED);
    const picked = ids.length
      ? await tx
          .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, avatarRef: contacts.avatarRef, last: contacts.lastInteractionAt })
          .from(contacts)
          .where(and(inArray(contacts.id, ids), isNull(contacts.deletedAt)))
      : [];

    const suggested: QuickLogPerson[] = overdue.map((p) => ({
      id: p.id,
      name: p.name,
      firstName: p.name.split(" ")[0] ?? p.name,
      avatarRef: p.avatarRef,
      hint: p.daysSince == null ? "New" : `${p.daysSince} days`,
    }));
    for (const r of recent) {
      if (suggested.length >= SUGGESTED) break;
      if (suggested.some((s) => s.id === r.id)) continue;
      suggested.push({ id: r.id, name: fullName(r), firstName: r.firstName, avatarRef: r.avatarRef, hint: agoHint(r.last) });
    }
    return {
      today: toIsoDate(today),
      yesterday: yesterday.toISOString().slice(0, 10),
      suggested,
      preselected: ids
        .map((id) => picked.find((p) => p.id === id))
        .filter((p): p is (typeof picked)[number] => !!p)
        .map((p) => ({ id: p.id, name: fullName(p), firstName: p.firstName, avatarRef: p.avatarRef, hint: agoHint(p.last) })),
    };
  });
}

const quickLogSchema = z.object({
  contactIds: z.array(z.uuid()).min(1, "Pick who you caught up with").max(50),
  type: z.enum(interactionTypes),
  date: z.iso.date(),
  summary: z.string().trim().max(2000).default(""),
});

export type QuickLogResult = { ok: true; interactionId: string; count: number } | { ok: false; error: string };

/** One catch-up with everyone picked. Resets their check-ins like any other catch-up. */
export async function quickLog(input: z.input<typeof quickLogSchema>): Promise<QuickLogResult> {
  const parsed = quickLogSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Something's missing" };
  const user = await requireUser();
  const { contactIds, type, date, summary } = parsed.data;
  if (date > toIsoDate(todayIn(user.timeZone))) return { ok: false, error: "That date is in the future" };

  const result = await tenantQuery(async (tx, user) => {
    const found = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(inArray(contacts.id, contactIds), isNull(contacts.deletedAt)));
    if (found.length !== new Set(contactIds).size) return null;
    return insertInteraction(tx, user.tenantId, contactIds, { type, date, location: null, summary });
  });
  if (!result) return { ok: false, error: "Someone you picked isn't in your people any more" };

  for (const id of contactIds) revalidatePath(`/people/${id}`);
  revalidatePath("/dashboard");
  revalidatePath("/reminders");
  revalidatePath("/people");
  return { ok: true, interactionId: result, count: contactIds.length };
}

/** Take back a catch-up logged a moment ago. */
export async function undoQuickLog(interactionId: string) {
  if (!z.uuid().safeParse(interactionId).success) return;
  const people = await tenantQuery((tx) => deleteInteraction(tx, interactionId));
  for (const id of people) revalidatePath(`/people/${id}`);
  revalidatePath("/dashboard");
  revalidatePath("/reminders");
  revalidatePath("/people");
}
