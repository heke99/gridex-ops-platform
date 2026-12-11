// Fält 327 (tillståndets upphörande) i egen Z18: en dygnsgräns skrivs som 0000
// på det svenska datumet och räknas inte om till normaltid (beslut E19;
// P 26.A r4 Bil. 5 s. 141; G2-F327-KLOCKA). 2026-06-18T00:00+02:00 blir alltså
// 202606180000, inte 202606172300. Andra tidpunkter än dygnsgränsen lämnas orörda.

import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'

export function permissionEndDayBoundary(value: string | null | undefined): string | null {
  if (value == null) return null
  const instant = new Date(value)
  if (!value.includes('T') || !Number.isFinite(instant.getTime())) return value
  const date = stockholmDateForInstant(instant)
  const [year, month, day] = date.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day }).getTime() === instant.getTime() ? date : value
}
