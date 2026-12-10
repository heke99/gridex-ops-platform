import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: () => ({}) }));
vi.mock("@/lib/email/emailEvents", () => ({ triggerEmailEvent: vi.fn() }));

import { stockholmWithdrawalDeadlineDate } from "@/lib/time/stockholm";
import { withdrawalLastDay } from "@/lib/time/withdrawalDeadline";
import { eventVariables } from "@/lib/website/customerApplicationCommunication";

// Stored value mirrors the DB: accepted_at + interval '14 days' (UTC).
function stored(acceptedAtIso: string) {
  return new Date(new Date(acceptedAtIso).getTime() + 14 * 86_400_000).toISOString();
}

describe("cooling-off deadline is shown as end of Stockholm signing date + 14 days", () => {
  it("signed 2026-10-09 00:30 Stockholm (2026-10-08 22:30Z) ends 2026-10-23", () => {
    const acceptedAt = "2026-10-08T22:30:00.000Z";
    expect(stockholmWithdrawalDeadlineDate({ acceptedAt })).toBe("2026-10-23");
    expect(stockholmWithdrawalDeadlineDate({ storedDeadlineAt: stored(acceptedAt) })).toBe("2026-10-23");
  });

  it("is correct across the October DST change", () => {
    // 2026-10-20 00:30 CEST, deadline period crosses 2026-10-25 DST end.
    const acceptedAt = "2026-10-19T22:30:00.000Z";
    expect(stockholmWithdrawalDeadlineDate({ storedDeadlineAt: stored(acceptedAt) })).toBe("2026-11-03");
  });

  it("returns null for missing or invalid values", () => {
    expect(stockholmWithdrawalDeadlineDate({ storedDeadlineAt: null })).toBeNull();
    expect(stockholmWithdrawalDeadlineDate({ storedDeadlineAt: "nope" })).toBeNull();
  });

  it("website application email variables use the Stockholm deadline", () => {
    const vars = eventVariables({
      companyName: "Bolag",
      customer: { full_name: "Test Person" } as never,
      customerNumber: "1",
      withdrawalDeadline: stored("2026-10-08T22:30:00.000Z"),
    });
    expect(vars.cancellation_deadline).toBe("2026-10-23");
  });
});

// Lag (1930:173) 2 §: infaller sista dagen på lördag, söndag, allmän helgdag,
// midsommarafton, julafton eller nyårsafton flyttas fristen till nästa vardag.
describe("cooling-off deadline moves to the next weekday (SFS 1930:173)", () => {
  it.each([
    { acceptedAt: "2026-10-23T10:00:00.000Z", expected: "2026-11-06", label: "fredag blir kvar" },
    { acceptedAt: "2026-10-24T10:00:00.000Z", expected: "2026-11-09", label: "lördag -> måndag" },
    { acceptedAt: "2026-10-04T10:00:00.000Z", expected: "2026-10-19", label: "söndag -> måndag" },
    { acceptedAt: "2027-03-12T10:00:00.000Z", expected: "2027-03-30", label: "långfredag 2027 -> tisdag efter annandag påsk" },
    { acceptedAt: "2026-06-05T10:00:00.000Z", expected: "2026-06-22", label: "midsommarafton 2026-06-19 -> måndag" },
    { acceptedAt: "2026-12-10T10:00:00.000Z", expected: "2026-12-28", label: "julafton 2026 -> måndag efter annandag jul" },
    { acceptedAt: "2027-12-17T10:00:00.000Z", expected: "2028-01-03", label: "nyårsafton 2027 -> måndag" },
    { acceptedAt: "2028-05-11T10:00:00.000Z", expected: "2028-05-26", label: "Kristi himmelfärd 2028 -> fredag" },
  ])("$label", ({ acceptedAt, expected }) => {
    expect(withdrawalLastDay({ acceptedAt })).toBe(expected);
    expect(withdrawalLastDay({ storedDeadlineAt: stored(acceptedAt) })).toBe(expected);
  });

  it("fails closed outside the dated holiday calendar", () => {
    expect(() => withdrawalLastDay({ acceptedAt: "2031-01-10T10:00:00.000Z" })).toThrow(/ediel_calendar_out_of_range/);
  });
});
