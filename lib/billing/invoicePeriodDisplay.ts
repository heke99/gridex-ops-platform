import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'

/**
 * Databasen sparar fakturaperiodens slut som dagen efter den sista dagen (november: 2026-11-01 till
 * 2026-12-01). Kunden, handläggaren och fakturapartnern ska se den sista dagen (2026-11-30).
 * Allt som visar eller skriver ut perioden går genom den här funktionen; sparade rader ändras inte.
 */
export function invoicePeriodLastDay(end: string | null | undefined): string | null {
  if (!end) return null
  const day = /^\d{4}-\d{2}-\d{2}$/.test(end) ? end : null
  if (day) return addCalendarDays(day, -1)
  const instant = new Date(end)
  return Number.isNaN(instant.getTime()) ? end : stockholmDateForInstant(new Date(instant.getTime() - 1))
}
