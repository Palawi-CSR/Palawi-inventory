import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths, followUpDateFor, reminders, sameDateNextYear, whatsappLink } from "./sahbhojan-rules.ts";

test("follow-up dates: yearly calls come 15 days before the same date next year", () => {
  assert.equal(followUpDateFor("2025-12-20", "YEAR"), "2026-12-05");
  assert.equal(followUpDateFor("2026-01-10", "YEAR"), "2026-12-26");
  assert.equal(followUpDateFor("2026-06-15", "SIX_MONTHS"), "2026-12-15");
  assert.equal(followUpDateFor("2026-09-30", "THREE_MONTHS"), "2026-12-30");
  assert.equal(followUpDateFor("2026-06-15", "CUSTOM", "2026-08-01"), "2026-08-01");
  assert.equal(followUpDateFor("2026-06-15", "CUSTOM", ""), null);
  assert.equal(followUpDateFor("2026-06-15", "NONE"), null);
});

test("months and years that lack the day fall back to the month's last day", () => {
  assert.equal(addMonths("2026-08-31", 6), "2027-02-28");
  assert.equal(sameDateNextYear("2028-02-29"), "2029-02-28");
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
});

test("reminders: upcoming meals, meals to close and follow-up calls", () => {
  const today = "2026-12-10";
  const row = (id: string, date: string, status: string, followUpDate: string | null = null, followUpStatus: string | null = null) => ({ id, date, status, followUpDate, followUpStatus });
  const r = reminders(
    [
      row("today", "2026-12-10", "SCHEDULED"),
      row("soon", "2026-12-15", "SCHEDULED"),
      row("later", "2026-12-24", "SCHEDULED"),
      row("unclosed", "2026-12-08", "SCHEDULED"),
      row("overdueCall", "2025-12-20", "SERVED", "2026-12-05", "DUE"),
      row("callSoon", "2025-12-28", "SERVED", "2026-12-13", "DUE"),
      row("callLater", "2026-01-02", "SERVED", "2026-12-18", "DUE"),
      row("alreadyCalled", "2025-12-22", "SERVED", "2026-12-07", "BOOKED"),
      row("cancelled", "2025-12-21", "CANCELLED", "2026-12-06", "DUE"),
    ],
    today,
  );
  assert.deepEqual(r.upcoming.map((x) => x.id), ["today", "soon"]);
  assert.deepEqual(r.toClose.map((x) => x.id), ["unclosed"]);
  assert.deepEqual(r.followUps.map((x) => x.id), ["overdueCall", "callSoon"]);
});

test("WhatsApp link carries the number with India's code and an encoded message", () => {
  assert.equal(whatsappLink("9822011101", "नमस्कार, हो?"), "https://wa.me/919822011101?text=%E0%A4%A8%E0%A4%AE%E0%A4%B8%E0%A5%8D%E0%A4%95%E0%A4%BE%E0%A4%B0%2C%20%E0%A4%B9%E0%A5%8B%3F");
});
