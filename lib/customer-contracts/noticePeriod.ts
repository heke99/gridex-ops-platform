// Uppsägningstid anges i månader eller i dagar, aldrig båda.

export const NOTICE_DAYS_MAX = 365

export type NoticePeriod = { notice_months?: number | null; notice_days?: number | null }

const present = (value: number | null | undefined): value is number => value !== null && value !== undefined

/** "14 dagar", "1 månad" eller null när uppgiften saknas. Dagar gäller före noll månader. */
export function noticePeriodText(row: NoticePeriod | null | undefined): string | null {
  const days = row?.notice_days, months = row?.notice_months
  if (present(days) && days > 0) return `${days} ${days === 1 ? 'dag' : 'dagar'}`
  if (present(months)) return `${months} ${months === 1 ? 'månad' : 'månader'}`
  return null
}

export type NoticePeriodInput =
  | { ok: true; noticeMonths: number | null; noticeDays: number | null }
  | { ok: false; field: 'notice_months' | 'notice_days'; message: string }

/** Läser formulärets två fält. Är dagarna ifyllda ska månaderna vara tomma eller noll. */
export function parseNoticePeriod(months: unknown, days: unknown): NoticePeriodInput {
  const text = (value: unknown) => String(value ?? '').trim()
  if (text(months) && !/^\d{1,3}$/.test(text(months))) return { ok: false, field: 'notice_months', message: 'Ange uppsägningstiden som ett helt antal månader.' }
  if (text(days) && (!/^\d{1,3}$/.test(text(days)) || Number(text(days)) < 1 || Number(text(days)) > NOTICE_DAYS_MAX)) {
    return { ok: false, field: 'notice_days', message: `Ange uppsägningstiden som ett helt antal dagar, 1 till ${NOTICE_DAYS_MAX}.` }
  }
  const noticeMonths = text(months) ? Number(text(months)) : null
  const noticeDays = text(days) ? Number(text(days)) : null
  if (noticeDays !== null && noticeMonths) return { ok: false, field: 'notice_days', message: 'Ange uppsägningstiden i månader eller i dagar, inte båda.' }
  return { ok: true, noticeMonths: noticeDays === null ? noticeMonths : null, noticeDays }
}
