/** Den enda definitionen av föreskrivna kvittenser: CONTRL, APERAK, UTILTS_ERR
 * och UTILTS lagrat med meddelandekod ERR. De spärras aldrig av beredskap,
 * pilotläge, SMTP-strypning eller CRL-tidsgränsen (rättningsplanen steg 4).
 * Wire-, bolags- och källvalidering körs ändå i sändvägen. */
export function isPrescribedEdielResponse(message: { message_family?: string | null; message_code?: string | null }): boolean {
  const family = message.message_family?.trim().toUpperCase() ?? ''
  return ['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(family) ||
    (family === 'UTILTS' && message.message_code?.trim().toUpperCase() === 'ERR')
}
