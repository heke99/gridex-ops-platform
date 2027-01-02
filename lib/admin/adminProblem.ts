const guidance = {
  read: 'Ladda om sidan en gång. Om felet finns kvar behöver supporten undersöka det.',
  access: 'Kontrollera valt bolag och din roll. Om de stämmer behöver en administratör kontrollera åtkomsten.',
  repair: 'En ny inläsning hjälper inte. Be supporten kontrollera underlaget och inställningarna.',
  verify: 'Läs in statusen på nytt innan du gör något mer. Upprepa inte åtgärden om utfallet är oklart. Kontakta då supporten.',
  input: 'Kontrollera uppgifterna innan du försöker igen. Kontakta supporten om felet kvarstår.',
}

/** Use only at the failure site, with a fixed screen code. Never log the
 * message, URL, query, record, server exception or the current account. */
export function adminProblem(code: `GX-${string}`, message: string, action: keyof typeof guidance = 'read') {
  const reference = /^GX-[A-Z0-9-]{2,80}$/.test(code) ? code : 'GX-ADMIN'
  console.error('gridex_admin_problem', { code: reference, action })
  const original = (typeof message === 'string' ? message : 'Åtgärden kunde inte slutföras.').trim().replace(/ (?:Läs in sidan igen|Ladda om sidan(?: och försök igen| om en stund)?|Försök igen(?: om en stund| senare| eller kontakta support)?)\.$/i, '')
  const summary = action === 'verify' ? original.replace(/(?: och | eller )försök igen\.$/i,'.') : original
  return `${summary}${/[.!?]$/.test(summary) ? '' : '.'} ${guidance[action]} Ange felkod ${reference} vid kontakt.`
}
