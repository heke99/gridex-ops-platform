// Bara lokalt formulerade råd får visas direkt, aldrig en främmande feltext.
export class SourceNotice extends Error {}

export function sourceFeedback(error: unknown): string {
  if (error instanceof SourceNotice) return error.message
  if (error instanceof SyntaxError) return 'Innehållet kunde inte läsas. Kontrollera filformatet och läs in sidan på nytt.'
  return 'Åtgärden kunde inte bekräftas. Läs in sidan på nytt och kontrollera underlaget innan du försöker igen.'
}

export function evidenceStatus(status: unknown) {
  switch (status) {
    case 'archived': return 'Arkiverat. En annan handläggare behöver granska originalet.'
    case 'authorized': return 'Godkänt'
    case 'rejected': return 'Avslaget. Kontrollera skälet till beslutet.'
    case 'revoked': return 'Återkallat. Kontrollera om det finns ett nytt underlag.'
    case 'held': return 'Behöver kompletteras. Kontrollera underlaget före ny granskning.'
    default: return 'Okänd status. Läs in underlaget på nytt.'
  }
}

export function evidenceGaps(missing: unknown): string {
  if (!Array.isArray(missing)) return 'Kontrollera underlaget med en behörig granskare.'
  return [...new Set(missing.map(code => {
    if (typeof code === 'string') {
      if (/issuer|representation/.test(code)) return 'Kontrollera utfärdarens intyg och rätt att företräda parten.'
      if (/separate.*review|independent.*review/.test(code)) return 'Be en annan behörig granskare pröva originalet.'
      if (/clause/.test(code)) return 'Ange var villkoret finns i det undertecknade originalet.'
      if (/network_registry/.test(code)) return 'Kontrollera nätföretaget och nätregistrets giltighet.'
      if (/signed_contract|signed_agreement/.test(code)) return 'Kontrollera att rätt undertecknat avtal är bifogat.'
    }
    return 'Underlaget är ofullständigt. Kontrollera originalet och avgränsningen med en behörig granskare.'
  }))].join(' ')
}

export function sourceFailure(status: number, body: { error?: unknown; missing?: unknown }) {
  // Behåll de särskilda råden för delgivning och rättsfrister.
  switch (body?.error) {
    case 'Kontrollera delgivningen, sista svarsdag och tidigare åtaganden. Uteblivet svar får registreras först när fristen har gått ut.':
      return new SourceNotice(body.error)
    case 'Kunden har ingen entydig öppen underrättelse för samma betalningsuppmaning.':
      return new SourceNotice('Kontrollera kundens öppna underrättelser. Ingen entydig underrättelse stämmer med betalningsuppmaningen.')
    case 'Betalningsuppmaningen är inte registrerad för kunden, avtalet och anläggningen.':
      return new SourceNotice('Betalningsuppmaningen saknas. Kontrollera kunden, avtalet och anläggningen innan du registrerar delgivningen.')
  }
  switch (status) {
    case 401: return new SourceNotice('Inloggningen kunde inte bekräftas. Logga in igen.')
    case 403: return new SourceNotice('Åtgärden nekades. Kontrollera valt bolag och din behörighet.')
    case 404: return new SourceNotice('Underlaget hittades inte. Kontrollera bolag och referens.')
    case 413: return new SourceNotice('Underlaget är för stort. Kontrollera filstorleken och välj en mindre fil.')
    case 400:
    case 422: return new SourceNotice('Uppgifterna kunde inte läsas. Kontrollera obligatoriska fält, datum och filformat.')
    case 409: return new SourceNotice(Array.isArray(body?.missing) && body.missing.length ? evidenceGaps(body.missing)
      : 'Uppgifterna kunde inte bekräftas. Hämta aktuellt underlag och granska det på nytt.')
    default: return new SourceNotice(sourceFeedback(null))
  }
}

export function mailReviewFailure(error: unknown) {
  switch (error instanceof Error ? error.message : '') {
    case 'Ange ett sökvärde per fält.': return 'Ange ett sökvärde per fält.'
    case 'Ange ett giltigt tenantnamn, kundnamn eller kundnummer.': return 'Ange ett giltigt bolagsnamn, kundnamn eller kundnummer.'
    case 'Ange ett giltigt datum.': return 'Ange ett giltigt datum.'
    case 'Fråndatum måste ligga före tilldatum.': return 'Fråndatum måste ligga före tilldatum.'
    case 'Ogiltig sida.': return 'Sidan finns inte. Börja om från första sidan.'
    case 'Flera tenants matchar. Ange ett mer precist namn.': return 'Flera bolag matchar. Ange ett mer precist namn.'
    case 'Flera kunder matchar. Ange tenant eller ett mer precist kundnamn eller kundnummer.':
      return 'Flera kunder matchar. Ange bolag, kundnummer eller ett mer precist kundnamn.'
    default: return 'Kön kunde inte läsas. Försök igen och kontakta supporten om felet kvarstår.'
  }
}
