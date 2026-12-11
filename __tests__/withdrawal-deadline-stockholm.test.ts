import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ supabaseService: () => ({}) }));
vi.mock("@/lib/email/emailEvents", () => ({ triggerEmailEvent: vi.fn() }));

import { stockholmWithdrawalDeadlineDate } from "@/lib/time/stockholm";
import { isSwedishWeekday, swedishPublicHolidaysAndEves, withdrawalLastDay, withdrawalLastDayForDisplay } from "@/lib/time/withdrawalDeadline";
import { helgdag, isBusinessDay } from "@/lib/ediel/rules/calendar/sfs1930_173";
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

  it.each([
    // 2031: påskdagen 13 april; långfredag 11 april.
    { acceptedAt: "2031-03-28T10:00:00.000Z", expected: "2031-04-15", label: "långfredag 2031 -> tisdag efter annandag påsk" },
    // 2031: midsommarafton 20 juni.
    { acceptedAt: "2031-06-06T10:00:00.000Z", expected: "2031-06-23", label: "midsommarafton 2031 -> måndag" },
    // 2035: påskdagen 25 mars, Kristi himmelfärd 3 maj (torsdag).
    { acceptedAt: "2035-04-19T10:00:00.000Z", expected: "2035-05-04", label: "Kristi himmelfärd 2035 -> fredag" },
    // 2035: julafton måndag -> juldag, annandag jul -> torsdag 27 december.
    { acceptedAt: "2035-12-10T10:00:00.000Z", expected: "2035-12-27", label: "julafton 2035 -> torsdag" },
    { acceptedAt: "2035-12-17T10:00:00.000Z", expected: "2036-01-02", label: "nyårsafton 2035 -> onsdag 2 januari" },
  ])("beräknar helgdagar utanför den daterade tabellen ($label)", ({ acceptedAt, expected }) => {
    expect(withdrawalLastDay({ acceptedAt })).toBe(expected);
    expect(withdrawalLastDay({ storedDeadlineAt: stored(acceptedAt) })).toBe(expected);
  });
});

describe("swedishPublicHolidaysAndEves matches the dated SFS 1930:173 table", () => {
  it("has exactly the same days for 2026–2030", () => {
    for (let year = 2026; year <= 2030; year += 1) {
      const own = swedishPublicHolidaysAndEves(year);
      const table: string[] = [];
      for (let day = new Date(Date.UTC(year, 0, 1)); day.getUTCFullYear() === year; day.setUTCDate(day.getUTCDate() + 1)) {
        const iso = day.toISOString().slice(0, 10);
        if (helgdag(iso)) table.push(iso);
        expect(isSwedishWeekday(iso), iso).toBe(isBusinessDay(iso));
      }
      expect([...own].sort(), String(year)).toEqual(table);
    }
  });
});

describe("customer-facing deadline display uses the weekday-shifted last day", () => {
  it.each([
    // Signerat 2026-10-24 (lördag dag 14) -> måndag 9 november.
    { value: stored("2026-10-24T10:00:00.000Z"), expected: "2026-11-09" },
    // Signerat 00:30 CEST 22 oktober; lagrat värde är 23:30 CET 4 november, sista dag 5 november.
    { value: stored("2026-10-21T22:30:00.000Z"), expected: "2026-11-05" },
    // Motorns slut-tidpunkt (23:59:59.999 svensk tid) är redan sista dagen.
    { value: "2026-11-09T22:59:59.999Z", expected: "2026-11-09" },
    { value: "2026-11-09", expected: "2026-11-09" },
    // Signeringsfunktionernas slut på dag 14 (lördag), med mikrosekunder, utan helgflytt i databasen.
    { value: "2026-11-07T22:59:59.999999Z", expected: "2026-11-09" },
    { value: "2026-11-07", expected: "2026-11-09" },
    { value: "nope", expected: "" },
    { value: "2026-02-30", expected: "" },
    { value: null, expected: "" },
  ])("withdrawalLastDayForDisplay($value) = $expected", ({ value, expected }) => {
    expect(withdrawalLastDayForDisplay(value)).toBe(expected);
  });

  it("website application email variables use the weekday-shifted deadline", () => {
    for (const [acceptedAt, expected] of [["2026-10-24T10:00:00.000Z", "2026-11-09"], ["2026-10-21T22:30:00.000Z", "2026-11-05"]]) {
      const vars = eventVariables({
        companyName: "Bolag",
        customer: { full_name: "Test Person" } as never,
        customerNumber: "1",
        withdrawalDeadline: stored(acceptedAt),
      });
      expect(vars.cancellation_deadline).toBe(expected);
    }
  });
});
