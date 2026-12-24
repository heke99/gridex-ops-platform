/** SV.03: what the alarm row says about the previous list at the time of the failed fetch. */
export function crlAlarmPreviousListText(alarm: { failedAt: string; previousNextUpdate: string | null }): string {
  if (!alarm.previousNextUpdate) return 'ingen tidigare hämtad lista, utgåvans startlista används'
  return Date.parse(alarm.previousNextUpdate) <= Date.parse(alarm.failedAt)
    ? `Föregående lista används sedan ${alarm.previousNextUpdate}` : `föregående lista gäller till ${alarm.previousNextUpdate}`
}
