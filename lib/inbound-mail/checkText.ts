import type { InboundSmokeTestResult } from './smokeTests'

const checks = new Map([
  ['Parse CONTRL', 'Mottagningsbesked'],
  ['Parse APERAK', 'Svar på anmälan'],
  ['Parse UTILTS_ERR', 'Felbesked om mätvärden'],
  ['Parse Batch 4 routing envelope', 'Val av mottagare'],
  ['IMAP active mailboxes', 'Aktiva brevlådor'],
  ['Shared test mailbox', 'Gemensam brevlåda för prov'],
  ['Shared production mailbox', 'Gemensam brevlåda för ordinarie post'],
  ['Cron secret', 'Behörighet för automatisk hämtning'],
  ['Cron schedule', 'Tider för automatisk hämtning'],
])

export function mailCheckText({name, status, details}: InboundSmokeTestResult) {
  const ok = status === 'pass'
  if (name.startsWith('IMAP senaste pollning: ')) {
    return ['Senaste hämtning från ' + name.slice('IMAP senaste pollning: '.length),
      'Det gick inte att hämta posten. Kontrollera brevlådans inställningar och försök igen.']
  }
  if (name.startsWith('IMAP config: ')) {
    const title = 'Inställningar för ' + name.slice('IMAP config: '.length)
    if (ok) return [title, 'Brevlådan har de inställningar som behövs.']
    const missing = []
    if (details?.hasImapHost === false) missing.push('adressen till e-posttjänsten')
    if (details?.hasUsername === false) missing.push('användarnamnet')
    if (details?.hasResolvedPassword === false) missing.push('lösenordet')
    return [title, missing.length ? 'Kontrollera ' + missing.join(', ') + '.' :
      'Kontrollera mappen, anslutningen och hur ofta posten ska hämtas.']
  }
  if (name === 'IMAP mailbox config') return ['Aktiva brevlådor', status === 'warning'
    ? 'Det finns ingen aktiv brevlåda. Aktivera en brevlåda för att hämta post.'
    : 'Aktiva brevlådor kunde inte läsas. Försök igen. Kontakta supporten om felet kvarstår.']
  if (name === 'Cron schedule') return [checks.get(name)!, 'Automatisk hämtning är schemalagd. Kontrollera även att posten kommer fram.']
  if (name.startsWith('Table: ')) return ['Åtkomst till lagrade uppgifter',
    ok ? 'Uppgifterna går att läsa.' : 'Uppgifterna går inte att läsa. Kontakta supporten.']
  const title = checks.get(name) ?? 'Kontroll av inkommande post'
  if (name.startsWith('Shared ')) return [title, ok ? 'Brevlådan är klar.' : 'Välj en aktiv gemensam brevlåda.']
  return [title, ok ? 'Kontrollen gick bra.' : 'Kontrollen behöver följas upp. Kontakta supporten.']
}
