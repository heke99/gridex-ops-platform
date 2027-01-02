// Endast visning. En förklaring får aldrig användas för att avgöra om en väg kan öppnas.
export const gridOwnerActions = [
  {
    reasons: ['weak_key'],
    title: 'För svag nyckel',
    problem: 'Nyckeln i certifikatet uppfyller inte kraven för Ediel.',
    action: 'Be nätägaren beställa ett nytt certifikat med en godkänd nyckel och publicera det för rätt mottagaradress.',
    next: 'Vid nästa kontroll prövar systemet det nya certifikatet. En ny kontroll av samma nyckel löser inte felet.',
  },
  {
    reasons: ['route_unclear', 'address_ambiguous', 'new_address_ambiguous', 'new_address_missing', 'address', 'route'],
    title: 'Oklar sändningsväg',
    problem: 'Det går inte att avgöra vilken adress som gäller för meddelandet.',
    action: 'Den registeransvariga jämför Ediel-id, ombud och adress med den senaste registerfilen. Be nätägaren bekräfta rätt adress för avtal respektive mätvärden och rätta källan vid behov.',
    next: 'När uppgifterna är rättade och publicerade kan plattformens administratör kontrollera vägen och certifikatet på nytt.',
  },
  {
    reasons: ['certificate_revoked'],
    title: 'Spärrat certifikat',
    problem: 'Utfärdaren har spärrat nätägarens certifikat. Det får inte användas.',
    action: 'Be nätägaren kontakta utfärdaren och publicera ett nytt certifikat för rätt adress.',
    next: 'Systemet kontrollerar ersättaren mot utfärdarens aktuella spärrlista. Det gamla certifikatet förblir spärrat.',
  },
  {
    reasons: ['inventory', 'details_conflict', 'route_mismatch', 'register_unclear', 'register_entry_unclear', 'register_changed',
      'details_missing', 'certificate_address_changed', 'duplicate', 'contact', 'identity', 'ambiguous', 'binding'],
    title: 'Uppgifterna stämmer inte',
    problem: 'Det saknas en entydig koppling mellan nätägaren, registeruppgifterna och certifikatet.',
    action: 'Den registeransvariga jämför namn, organisationsnummer, Ediel-id och mottagaradress med originalet. Be nätägaren rätta fel i registret eller certifikatkatalogen.',
    next: 'Efter rättelsen jämför plattformens administratör uppgifterna igen och granskar en eventuell ny adress innan den används.',
  },
] as const

export function gridOwnerActionText(reason: unknown) {
  return gridOwnerActions.find(item => item.reasons.some(code => code === reason))
}
