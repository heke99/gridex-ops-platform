import { companyActionAdvice } from './operatorReadAdvice'

// Fel i adressfältet kan komma utifrån. Visa bara kända besked och behåll
// spårningen i åtgärdsloggen, även när två läsfel har slagits ihop.
export function contractFormAdvice(value: string) {
  const reason = value.replace(/ Referens: [A-F0-9]{12}\.$/, '')
  switch (reason) {
    case 'Avtalet saknar en komplett och låst prisversion.':
      return 'Kontrollera prislistan och godkänn priset för avtalet.'
    case 'Avtalet är inte publiceringsklart. Komplettera juridik, pris eller bolagsuppgifter enligt readiness-statusen.':
      return 'Kontrollera pris, villkor och bolagsuppgifter innan du publicerar avtalet.'
    case 'Avtalet kunde inte behandlas eftersom databasen inte är synkroniserad med den här versionen.':
      return 'Avtalet kunde inte behandlas. Kontakta systemansvarig innan du fortsätter.'
    case 'Du saknar behörighet att genomföra den här avtalsåtgärden.':
      return 'Be bolagets administratör om behörighet att ändra avtalet.'
    case 'Avtalsversionen för tilldelningen saknas.':
      return 'Välj en godkänd avtalsversion för bolaget.'
  }
  const known = companyActionAdvice(reason)
  if (known === companyActionAdvice() || /Referens:|readiness|databas|variabler|\b[A-Z_]{4,}\b/.test(known)) {
    return 'Åtgärden kunde inte bekräftas. Öppna avtalet och kontrollera vad som är sparat innan du fortsätter.'
  }
  return /\b(Kontrollera|Välj|Ange|Läs|Granska|Fyll|Öppna|Be|Spara|Ta bort)\b/i.test(known)
    ? known : known + ' Kontrollera uppgifterna i avtalet innan du fortsätter.'
}

export function rowAdvice(error: unknown) {
  switch (error instanceof Error ? error.message : '') {
    case 'value_kwh saknas eller är ogiltigt':
      return 'Ange förbrukningen i kilowattimmar.'
    case 'Kunde inte mappa mätpunkten från filraden':
      return 'Kontrollera att anläggningsnumret stämmer med kundkortet.'
    default:
      return 'Kontrollera vilka rader som redan har sparats. Be om hjälp med den felaktiga raden innan du läser in den igen.'
  }
}
