// Bara lokalt formulerade råd får visas direkt, aldrig en främmande feltext.
export class SourceNotice extends Error {}

export function sourceFeedback(error: unknown): string {
  if (error instanceof SourceNotice) return error.message
  if (error instanceof Error && (error.message === 'Ange sidan och kryssa i intyget, eller lämna båda tomma.' ||
    error.message === 'Ange sidan i originalet som ett heltal från 1 till 9999.')) return error.message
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
      switch (code) {
        case 'authentic_current_bilateral_dso_receipt_and_representation':
          return 'Kontrollera nätföretagets kvitto och företrädarens aktuella behörighet.'
        case 'authentic_current_brp_purpose_issuer_representation_receipt':
          return 'Kontrollera utfärdarens kvitto, behörighet och rätt att styrka balansansvaret.'
        case 'actual_current_signed_contract_document_registry_scope':
        case 'same_current_signed_contract_document_registry_scope':
          return 'Kontrollera att det undertecknade avtalet, originalet och nätregistret fortfarande gäller för samma uppgifter.'
        case 'actual_signed_bilateral_pdf_and_verbatim_customer_clause':
          return 'Kontrollera det undertecknade PDF-originalet och ange avtalsvillkoret för kundändringen ordagrant.'
        case 'verbatim_signed_agreement_brp_clause_review':
          return 'Kontrollera det undertecknade avtalet och ange villkoret för balansansvar ordagrant.'
        case 'current_bilateral_source_authority_unavailable':
          return 'Behörigheten för kundändringen kunde inte styrkas. Kontrollera överenskommelsen med nätföretaget.'
        case 'existing_brp_source_current_authority':
          return 'Kontrollera att det befintliga underlaget för balansansvar fortfarande gäller.'
        case 'archived_source_revoked': return 'Underlaget är återkallat. Välj ett giltigt original.'
        case 'separate_bilateral_source_review_required':
        case 'separate_current_source_review': return 'Be en annan behörig granskare pröva originalet.'
        case 'explicit_source_review_hold':
        case 'explicit_bilateral_source_review_hold': return 'Granskaren har begärt komplettering. Läs motiveringen och komplettera underlaget.'
        case 'explicit_bilateral_source_review_rejection': return 'Granskaren har avslagit underlaget. Läs motiveringen.'
      }
    }
    return 'Underlaget är ofullständigt. Kontrollera originalet och avgränsningen med en behörig granskare.'
  }))].join(' ')
}

export function sourceFailure(status: number, body: { error?: unknown; missing?: unknown }) {
  // Behåll de särskilda råden för delgivning och rättsfrister.
  switch (body?.error) {
    case 'Kopplingen kunde inte göras. Kontrollera att underlaget är godkänt och hör till en väntande anvisning i bolaget.':
      return new SourceNotice(body.error)
    case 'Välj ett behörigt bolag.': return new SourceNotice('Välj ett bolag där du har behörighet för åtgärden.')
    case 'Behörigheten kunde inte verifieras.': return new SourceNotice('Behörigheten kunde inte verifieras. Logga in igen och kontrollera valt bolag.')
    case 'Ogiltigt källunderlag eller granskningsval.':
      return new SourceNotice('Ogiltigt källunderlag eller granskningsval. Kontrollera originalet och beslutet.')
    case 'Underlaget är inte tillgängligt med aktuell behörighet och källauktoritet.':
      return new SourceNotice('Underlaget är inte tillgängligt. Kontrollera både din behörighet och om originalet fortfarande gäller.')
    case 'Kontrollera delgivningen, sista svarsdag och tidigare åtaganden. Uteblivet svar får registreras först när fristen har gått ut.':
      return new SourceNotice(body.error)
    case 'Kunden har ingen entydig öppen underrättelse för samma betalningsuppmaning.':
      return new SourceNotice(body.error + ' Kontrollera kundens öppna underrättelser.')
    case 'Betalningsuppmaningen är inte registrerad för kunden, avtalet och anläggningen.':
      return new SourceNotice(body.error + ' Kontrollera uppgifterna innan du registrerar delgivningen.')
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
    case 'Tenant- och kundnamn kunde inte hämtas.': return 'Bolags- och kundnamn kunde inte hämtas. Läs in kön på nytt.'
    case 'Tenantnamnet kunde inte sökas.': return 'Bolagsnamnet kunde inte sökas. Kontrollera namnet och försök igen.'
    case 'Kunden kunde inte sökas.': return 'Kunden kunde inte sökas. Kontrollera kundnumret och försök igen.'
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
