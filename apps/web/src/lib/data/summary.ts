import "server-only";
import { formatIsoDate, todayIn, upcoming } from "@life-crm/core";
import { and, asc, eq, isNull, lte, schema, sql, type Tx } from "@life-crm/db";
import { fullName } from "./contacts";
import { drifting } from "./dashboard";
import { listCustomReminders, listInbox } from "./reminders";

const { contacts, debts, importantDates, tasks } = schema;
const notHere = and(isNull(contacts.deletedAt), eq(contacts.isSelf, false));

/** What a home dashboard needs: who to talk to and what's coming up in the next `days` days. */
export async function dashboardSummary(tx: Tx, userId: string, timeZone: string, days: number) {
  const now = todayIn(timeZone);
  const today = formatIsoDate(now);
  const end = isoAfter(now, days);

  const dates = await tx
    .select({
      contactId: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      type: importantDates.type,
      label: importantDates.label,
      year: importantDates.year,
      month: importantDates.month,
      day: importantDates.day,
      deceased: contacts.isDeceased,
    })
    .from(importantDates)
    .innerJoin(contacts, eq(contacts.id, importantDates.contactId))
    .where(notHere);

  const openTasks = await tx
    .select({ id: tasks.id, title: tasks.title, dueOn: tasks.dueOn, contactId: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
    .from(tasks)
    .innerJoin(contacts, eq(contacts.id, tasks.contactId))
    .where(and(notHere, isNull(tasks.doneAt), lte(tasks.dueOn, end)))
    .orderBy(asc(tasks.dueOn))
    .limit(20);

  const owed = await tx
    .select({
      contactId: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      direction: debts.direction,
      currency: debts.currency,
      amountCents: sql<number>`sum(${debts.amountCents})::int`,
    })
    .from(debts)
    .innerJoin(contacts, eq(contacts.id, debts.contactId))
    .where(and(notHere, isNull(debts.settledAt)))
    .groupBy(contacts.id, debts.direction, debts.currency);

  return {
    today,
    timeZone,
    dates: dates
      .filter((d) => !(d.deceased && d.type === "birthday"))
      .map((d) => {
        const next = upcoming({ year: d.year, month: d.month, day: d.day }, now);
        return { contactId: d.contactId, name: fullName(d), type: d.type, label: d.label, date: formatIsoDate(next.date), daysAway: next.daysAway, turning: next.turning };
      })
      .filter((d) => d.daysAway <= days)
      .sort((a, b) => a.daysAway - b.daysAway),
    inbox: (await listInbox(tx, userId, timeZone, 10)).map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      dueOn: n.dueOn,
      contactId: n.contactId,
      overdue: n.overdue,
    })),
    reminders: (await listCustomReminders(tx, userId))
      .filter((r) => r.dueOn >= today && r.dueOn <= end)
      .map((r) => ({ id: r.id, title: r.title, dueOn: r.dueOn, contactId: r.contactId, contactName: r.contactName })),
    tasks: openTasks.map((t) => ({ id: t.id, title: t.title, dueOn: t.dueOn, contactId: t.contactId, name: fullName(t) })),
    drifting: (await drifting(tx)).map((d) => ({ contactId: d.id, name: d.name, daysSince: d.daysSince, cadenceDays: d.cadenceDays, note: d.note })),
    money: owed.map((m) => ({ contactId: m.contactId, name: fullName(m), direction: m.direction, currency: m.currency, amountCents: m.amountCents })),
  };
}

function isoAfter(d: { year: number; month: number; day: number }, n: number) {
  return new Date(Date.UTC(d.year, d.month - 1, d.day + n)).toISOString().slice(0, 10);
}
