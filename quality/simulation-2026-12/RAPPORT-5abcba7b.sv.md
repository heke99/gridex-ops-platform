# Hela simuleringen på 5abcba7bea392ceef4e222aa8b8b39d702650ef4

Kördes 2027-01-02 i min egen lokala testmiljö med exakt den här versionen. Alla uppgifter är påhittade. Inget riktigt Ediel-meddelande, mejl eller faktura skickades. Ingen produktkod rättades.

## Svar

**Ett fel stoppar första kunden om priset skrivs för hand och bolaget ska skicka avtalet självt.** Med avtal från prislistan, eller om superadmin skickar avtalet, går kedjan igenom i testmiljön. Produktionsläget är inte provat.

## Tillägg: uppgifter från den andra chatten

Uppgifterna nedan kommer från den andra chatten. Jag har inte kontrollerat dem själv.
- I produktion har rollerna `pricing_manager` och `super_admin` rättigheten `contracts.create`.
- Ägaren har enligt uppgift beslutat 2027-01-01 att bolagsägare, bolagsadministratör och kundtjänst får skicka avtal men inte skapa eller ändra priser och villkor. Då är stoppet vid handskrivet pris avsett och inte ett fel.
- Första kunden ska enligt uppgift gå via prislistan. Den vägen är rätt i mina prov: länken skickades när ägaren registrerade kunden.

Eget fynd: migreringarna ger inte `pricing_manager` rättigheten `contracts.create`, men produktionen uppges ha den. En databas som byggs från migreringarna får alltså andra rättigheter än produktionen.

### Prov som prisansvarig (`pricing_manager`)

Kördes i ett nytt bolag, på samma version. Bevis i `bevis-5abcba7b-pris/F1-PRISANSV.json`.

| Prov | Resultat |
|---|---|
| Ägaren bjuder in prisansvarig | Rätt |
| Skicka handskrivet pris med de rättigheter migreringarna ger | Nekas. "Be bolagets administratör kontrollera din behörighet innan du fortsätter." |
| Samma avtal när `contracts.create` är tillagd | Rätt för fast pris, timpris, månadspris och kvartspris |
| Prisansvarig registrerar själv en ny kund | Går inte. Rollen har bara läsrätt till kunder. Texten säger "Kontrollera först kundlistan" och nämner inte behörigheten. |

Ägaren registrerar alltså kunden och prisansvarig skickar avtalet. Jag lade till `contracts.create` i min databas. Övriga rättigheter är systemets standardprofil, inte avlästa i produktion. "Skickat" betyder att begäran om underskrift skapades. Själva mejlet hölls kvar lokalt (`blocked_tenant_state`).

## Stoppet vid handskrivet pris, som det såg ut i provet

**Bolagets egna personer kan inte skicka ett avtal med handskrivet pris för underskrift.**
- Gäller fast pris, timpris, kvartspris och månadspris, både som bolagsägare och kundtjänst, och i båda bolagen.
- Användaren ser: "En avtalsansvarig behöver först färdigställa avtalets priser och villkor."
- Orsak: `signature/policy.ts` (`usesSavedSignatureOnly`) kräver rättigheten `contracts.create`. Ingen roll får den. Den saknas i `gridex_staff_role_profile_v1` för alla roller, även ägaren.
- Själva prisunderlaget är rättat sedan förra gången.
- Så går det ändå: superadmin skickar samma sparade avtal. Det fungerade för alla fyra pristyperna. Därefter kan ägaren och kundtjänst skicka om det.
- Jag har inte läst vilka rättigheter som finns i produktion.
- Återskapa: `F1-HAND`, `ES-F1-HAND`, `F1-KTJ`.

## Rätt

| Prov | Resultat |
|---|---|
| Nytt bolag, ägare, inbjuden kundtjänst | Rätt |
| Balansansvarig | Rätt. Bara val och Ediel-id. |
| Avtal från prislistan, underskrift | Rätt i båda bolagen |
| Byte och bekräftelse | Rätt i båda bolagen. CONTRL 1, positivt APERAK, leveransen bekräftad. |
| Mätvärden | Rätt. Tre dygn, 72 kWh. |
| Fakturautkast | Rätt. 87,84 + moms 21,96 = 109,80 kr. Inte skickat. |
| Rättelse | Rätt. 77 kWh, det gamla utkastet spärras och en uppgift skapas. |
| Avslut | Rätt. Leveransen slutar den 1 december. |
| Uppsägningsbegäran från Mina sidor | Rätt för utflyttning. Ett ärende även vid dubbeltryck, en annan person nekas. Det finns ingen knapp för uppsägning utan flytt. |
| Delad solel | Rätt. Registrering, bekräftelse och 50 procent. Ett annat bolag nekas. |
| Mätarbyte | Rätt. Får nu automatiskt svar (`G-MATARBYTE`), se gränsen nedan. |
| Uppskattad förbrukning | Rätt i repots egna prov |
| Gemensamma stoppet | Rätt. Bara superadmin kan stänga. Inget går ut, meddelandet väntar och går ut en enda gång efter öppning. |
| Nätägare som nekar mätvärden | Rätt (`AT-27`) |
| Gränsen mellan bolag | Rätt. Ägare och kundtjänst i båda bolagen, 548 tabeller och vyer, inget från det andra bolaget. |
| 50 kunder samtidigt | Rätt. 49 leveranser bekräftade. Den med fel anläggning stoppades. |
| Repots egna prov för kedjan | 150 prov i 14 filer, alla rätt |

Mätvärden, utkast, rättelse och avslut kördes i ett eget bolag där leveransen redan pågick, eftersom tiden inte kan flyttas fram. Den delen kördes i en vanlig elhandlare, inte i bolaget med båda rollerna.

## Rättat sedan förra rapporten

- Mätarbyte besvaras automatiskt.
- Fel kontrollsiffra i mätpunkts-id stoppas med tydlig text, både för ny kund och på kundkortet.
- En mätpunkt som läggs till på kundkortet kan kopplas till nätägarens svar.
- Texten om verifierad nätägare stämmer.
- Loggen sparas när bolagets Ediel-uppgifter ändras.

## Fel som inte stoppar första kunden

1. **Uppgiften efter ett nej från nätägaren säger inte varför.** Den säger bara "BGM 34. Korrigera PRODAT-felet". Orsaken, till exempel fel kund-id, syns inte i uppgiften (`AT-57`, `N08`). Ny anmälan med knappen fungerar (`N08c`).
2. **En bekräftelse (Z04) med okänd anläggning får inget automatiskt nej** när meddelandet hör till ett pågående byte. En person får en uppgift och måste svara inom 30 minuter (`AT-08`). Samma som i tidigare versioner.

Gräns att känna till:
- Mätarbyte besvaras automatiskt bara när bytet skapades före leveransstart. Annars får en person en uppgift med 30 minuters frist (`AT-60`, `Z10REN`). Vanliga nya kunder påverkas inte.

## Simuleringsfallen

142 av 171 sparade fall har alla kontroller rätt. Resten är genomgångna. Inga nya fel jämfört med tidigare versioner, utom felet ovan. Övriga avvikelser kommer från gammalt facit eller mitt startläge:
- Ägarens beslut gäller i stället för facit: `AT-02` (blanktecken), `UTL-06-TIM4` (fyra decimaler).
- Gammalt facit eller ersatt av ett annat prov: `AT-12`, `AT-13`, `AT-18`, `AT-28`, `AT-33`, `N04`, `N07`, `N08b`, `N10`, `UI01` och filnedladdningen i `MAIN04`. Filen är provad rätt i `MAIN05-FIL`.
- `AT-28-fortsatt`: provets inloggning saknar giltig session. Den riktiga läsvägen ger alla 96 värden.
- `TYST-E66`: bedöms för hand. Larmet kommer som det ska.

## Inte provat

- Produktionsläget: riktiga rättigheter, nätägare ur registret och automatisk sändning i drift.
- Energitjänstens avslut mot nätägaren (Z18V). Det kräver nätägarens produktionsväg, certifikat och bekräftad tom subadress även i testläge (`N09`). Det bör provas innan den första energitjänstkunden avslutar.
- Slutfaktura efter rättelse och avslut.

## Startlägen jag satte

- Bolaget öppnades direkt i databasen, eftersom driftunderlag saknas lokalt. Funktioner slogs på och mejldomänen markerades som godkänd.
- Aktörsregister, nätägare, balansansvarig, provcertifikat, brevlåda och testväg är påhittade.
- Kundens solelspunkt och kopplingen till Mina sidor lades in direkt.
- Rollernas rättigheter kom från systemets egen standardprofil.
- Webbygget kördes utan typkontroll i min kopia. Typkontrollen kördes för sig och var ren.
