// Sahbhojan (सहभोजन) rules: choices, follow-up dates and which reminders are due. Pure functions (unit tested).

export const SAHBHOJAN_REASONS = ["BIRTHDAY", "WEDDING_ANNIVERSARY", "MEMORIAL", "FESTIVAL", "OTHER"] as const;
export const SAHBHOJAN_MEALS = ["DINNER", "LUNCH", "BREAKFAST", "OTHER"] as const;

type Translate = (key: string) => string;
/** The meal in words: the typed text for "Other" (e.g. sweets, snacks), otherwise its label. */
export function mealLabel(t: Translate, s: { meal: string; mealNote?: string | null }): string {
  return s.meal === "OTHER" && s.mealNote ? s.mealNote : t(`sahbhojan.meals.${s.meal}`);
}
export const SAHBHOJAN_STATUSES = ["SCHEDULED", "SERVED", "CANCELLED"] as const;
/** When to call the donor again. YEAR = some days before the same date next year (the usual case: birthdays, memorials). */
export const FOLLOW_UPS = ["YEAR", "SIX_MONTHS", "THREE_MONTHS", "CUSTOM", "NONE"] as const;
export type FollowUpChoice = (typeof FOLLOW_UPS)[number];

/** Call this many days before the yearly date, so the donor can plan. */
export const YEARLY_LEAD_DAYS = 15;
/** Upcoming meals and follow-up calls show up this many days ahead. */
export const REMINDER_WINDOW_DAYS = 7;
/** "Call later" moves a follow-up call this many days ahead. */
export const SNOOZE_DAYS = 7;

const DAY = 86400000;
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const toDay = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  return toDay(new Date(toDate(day).getTime() + n * DAY));
}

/** Same calendar day `n` months later; a day that does not exist there (31st, 29 Feb) becomes that month's last day. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return toDay(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}

/** The same date next year (the suggestion when a donor books again). */
export function sameDateNextYear(day: string): string {
  return addMonths(day, 12);
}

/** The day to call the donor again for a meal on `day`, or null for no follow-up. */
export function followUpDateFor(day: string, choice: FollowUpChoice, custom?: string | null): string | null {
  switch (choice) {
    case "YEAR":
      return addDays(sameDateNextYear(day), -YEARLY_LEAD_DAYS);
    case "SIX_MONTHS":
      return addMonths(day, 6);
    case "THREE_MONTHS":
      return addMonths(day, 3);
    case "CUSTOM":
      return custom || null;
    case "NONE":
      return null;
  }
}

export type BookingLike = {
  id: string;
  date: string;
  status: string;
  followUpDate: string | null;
  followUpStatus: string | null;
};

/**
 * Reminders for `today`:
 * - upcoming: meals still scheduled for today or the next days (prepare, call to confirm)
 * - toClose: meals whose day has passed but were not marked served or cancelled
 * - followUps: calls due now, overdue, or within the next days, for bookings that were not cancelled
 */
export function reminders<T extends BookingLike>(rows: T[], today: string) {
  const horizon = addDays(today, REMINDER_WINDOW_DAYS);
  const byDate = (a: T, b: T) => a.date.localeCompare(b.date);
  return {
    upcoming: rows.filter((r) => r.status === "SCHEDULED" && r.date >= today && r.date <= horizon).sort(byDate),
    toClose: rows.filter((r) => r.status === "SCHEDULED" && r.date < today).sort(byDate),
    followUps: rows
      .filter((r) => r.status !== "CANCELLED" && r.followUpStatus === "DUE" && r.followUpDate !== null && r.followUpDate <= horizon)
      .sort((a, b) => a.followUpDate!.localeCompare(b.followUpDate!)),
  };
}

/** WhatsApp chat link with a ready message; the number is an Indian 10-digit mobile. */
export function whatsappLink(mobile: string, message: string): string {
  return `https://wa.me/91${mobile}?text=${encodeURIComponent(message)}`;
}
