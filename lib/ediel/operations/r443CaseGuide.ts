// R44.3 r443/handlaggning.jsonl • SHA-256 04363bf687851a49dffe07878f7ded6d1a752bc016bfe2cc20c94d8218550b5f
// Reference material only. No case classification, deadlines or authorization.
const guide = [
  {
    id: "Sak.S05",
    question: "Z02 och anläggnings-id",
    owner: "Marknadsprocess",
    timing: "KQ6 för frågan. KQ7 för mottaget Z02.",
    action: "Knyt svaret till Z01 i samma bolag med rätt parter, F226 och F260. Kontrollera F209 mot frågan. Vid konflikt lås endast ärendeeffekten. En kommande Z03 krävs inte för att hitta frågan.",
    open: "Testet är positivt och använder samma anläggning också i Z03. Ingen särskild reaktion för avvikande F209 kan bevisas med detta. Begär korrigerad hänvisning eller negativt exempel.",
    source: "P26/P27 s.14,122,125 • H s.32–33 • TG s.36 • F11 C474:D494",
  },
  {
    id: "Sak.S07",
    question: "Bakåtdaterad Z13S",
    owner: "Tillståndsansvarig",
    timing: "S19 från 1 april 2027. KQ7 löper som vanligt.",
    action: "Pröva delningsändamål, DGI, rätt utgåva, datum i F302 och kvart. Vid tidigare begärd start ska handläggaren utreda den särskilt. Ändra inte indata eller undertyp.",
    open: "Ingen belagd maximal retroaktivitet och inget generellt förbud. Invänta uttryckligt besked för den berörda starten. Varken tre år eller noll dagar är en styrkt S19-gräns.",
    source: "ET09 s.2–3 §4.1 • ET10 s.2–3 §4.1 • P27 s.18,36,123,139–140 • H s.202",
  },
  {
    id: "B.Q3",
    question: "Flera UNH–UNT i UTILTS",
    owner: "Edieljour",
    timing: "KQ1–4, KQ8–10. Behåll ankomsttid även vid manuell handläggning.",
    action: "Skicka endast ett UNH–UNT i eget kuvert. För läsbart inkommande utbyte gör en sammanhållen syntaxprövning. UCI 4 vid syntaxfel, 1 när syntaxen är godkänd. Kontrollera den otillåtna paketeringen separat på applikationsnivå.",
    open: "Sammanvägd tillämpning av T och U. Det saknas uttryckligt svenskt exempelsvar för hur APERAK ska delas och refereras vid just det otillåtna paketet. Ingen automatisk positiv affärskvittens.",
    source: "T s.12–16,25 • U s.48,101,103,106 • TX",
  },
  {
    id: "B.Q22",
    question: "PRODAT till fel mottagare",
    owner: "Edieljour",
    timing: "Omedelbart enligt tillämpligt avtal. KQ1–4 och KQ7.",
    action: "Skilj intern tvetydighet från faktiskt fel mottagare. Vid uppenbar felsändning följ även avtalet om omedelbar underrättelse och radering med loggundantag. A204 gäller omfattning, A902 felklass. A902=40 kräver A903.",
    open: "Ingen verifierad motsvarighet i A903 för just fel mottagare. 110 gäller avsändaren. Gissa inte 107, 110 eller 42/208. Eskalera kodvalet direkt. Ingen vidarebefordran till annan kund.",
    source: "A26 §4.3 • P26/P27 s.90,92–95,100,105 • TG s.43,80 • MT13",
  },
  {
    id: "B.Q14",
    question: "Sjunde syftet i Z13",
    owner: "Tillståndsansvarig",
    timing: "Före Z13 och oberoende kontroll vid utlämnande.",
    action: "Använd enbart styrkt syfte vid F323. Saknas matchande kod, stoppa denna sändning för utredning. Särskilj en avvikelse i ett åtkomstregister från en ny begäran. Vid icke-fysisk person pröva undantag och profil.",
    open: "Inget belägg för en sjunde överföringskod. Inget belägg för att undantaget för juridiska personer får användas för en fysisk person. Skapa inte B77, A75, A02 eller ett standardavtal i F323.",
    source: "E 12 kap. 8–9,11 §§ • EUX tabell IV G–I • P26/P27 s.22,76–77,125 • NORD",
  },
  {
    id: "B.Q20",
    question: "Företag utsett av elproducent",
    owner: "Producentansvarig",
    timing: "Vid start och avslut. Bevaka rapportering från nätet separat enligt E 7 kap.",
    action: "Välj först rätt grund. Vid styrkt DGI-process tillämpas ordinarie Z13, Z14, Z18 och Z15 enligt villkor. Vid fristående producentuppdrag verifieras juridisk person, mandat, inmatningspunkt, mätriktning, mottagare och format med nätet.",
    open: "Utsett företag utan styrkt DGI-process saknar entydig svensk start- och avslutsprofil i granskat underlag. Varken fullmakt, produktionsriktning eller gemensam e-post gör bolaget till DGI.",
    source: "E 1 kap., 7 kap. 12 § s.15 • EI • PROD s.2–5 • H s.142,201–204",
  },
  {
    id: "B.Q28",
    question: "Leverantörens uppsägning",
    owner: "Elhandelsansvarig",
    timing: "Samma dag, ingen rullande 24-timmarsfrist. J03, T26 och separat T17.",
    action: "Starta T26 när uppsägningen görs. Utse ansvarig direkt. Registrera juridisk leverantör, uttagspunkt, systemansvarig, tid, uppsägningsdag, avslutsdag, faktiskt använd kanal och leveransbevis. Pröva hävning separat.",
    open: "Ingen verifierad generell svensk Z-kod för uppsägning. Z08H gäller hävning. Säkerställ verklig anmälan i tid via bekräftad mottagningsväg. Ett internt köbesked räcker inte.",
    source: "B27 12 kap. 12 § • I 1 § • MOT avsnitt 7.2 och författningskommentar • P27 s.15,66",
  },
  {
    id: "B.INM",
    question: "Övertagande av inmatning",
    owner: "Balansansvarig handläggare",
    timing: "Från 1 juli 2027. Följ 26 eller 27 § och därefter 28–32 §§. J05–08.",
    action: "Pröva faktisk anmälan, berörd punkt och riktning, verifierat företag och giltighet. Säkra övertagande och information även när meddelandekoden utreds. Hantera leverans och mottagande separat.",
    open: "Ingen belagd automatisk kombination för inmatningsgrenen av meddelande, transaktionstyp och riktning. Välj inte Z04A/Z26 eller Z04D/Z70 på analogi. Kontrollera nästa handbok mot lagen.",
    source: "B27 11 kap. 26–32 §§ • I 1 § • BRZ • ET10 s.2–3 • NY27",
  },
  {
    id: "B.A209",
    question: "Positiv APERAK på Z14N",
    owner: "Edieljour",
    timing: "KQ7. Kontroll av ärendet och svarsprofilen omgående.",
    action: "Håll verksamhetsavslag skilt från tekniskt godkänt mottagande. I TGT-fallet gäller A204=34, A902=100, A905=OK. Hämta A226 från originalets F226 och A255 från dokumentet. Ingen påhittad F209, A209 eller F325.",
    open: "P s.92 undantar uttryckligen Z13 från A209 vid positivt svar. S.107 knyter referensen till förekomst. Att TGT anger tre svarsvärden ger ingen uttrycklig dispens för A209 i positivt svar på Z14N.",
    source: "TG s.77 steg d–f • F11 ESCO r.4–15 • AGP s.19 E6 • P26/P27 s.17,48,92,107 • P27 s.141–142",
  },
  {
    id: "T.02",
    question: "Två LI-referenser i samma LIN",
    owner: "Edieljour",
    timing: "KQ1–4 och KQ7. Kontrollera syntax före profil.",
    action: "Räkna alla SG16 per LIN och bedöm LI separat. Sänd en entydig LI per eget objekt. Vid dubbla LI i samma LIN bevara bådas position och värde i behörigt ärende och håll den oklara matchningen.",
    open: "Inget stöd för 104 enbart vid två LI i en LIN. Inget generellt ja till tio LI eftersom grupptaket är tio. Saknas entydig felreaktion måste den avgöras separat.",
    source: "P26/P27 s.40,80,93–95,125 • T s.12–13 • Grupptak",
  },
  {
    id: "T.05",
    question: "Datum i Z14V och Z14VH",
    owner: "Tillståndsansvarig",
    timing: "KQ7. Pröva D01–05. Håll Z14N och S separat.",
    action: "Kontrollera F302 och F321 var för sig. Vid styrkt fältinnehållsfel 42 med A904 för just fältet och A905. För 40 krävs ett belagt A903. Saknat obligatoriskt fält är en annan kontroll. E22 är ingen av PRODATs ERC-koder.",
    open: "Ett avvikande datum är inte alltid fel. Ett enstaka gott VH-exempel fastställer inte alla tillåtna slutavvikelser. Inget automatiskt 40, 42 eller E22 när orsaken är oklar.",
    source: "H s.202–203 • TG s.77–78 • F11 ESCO r.23–24,49–51 • P26/P27 s.18,50–51,93–96",
  },
  {
    id: "T.08",
    question: "E47 och F210 i UTILTS",
    owner: "Mätvärdesansvarig",
    timing: "KQ8–10. Funktionskontrollen startar ingen ny mottagningstid.",
    action: "Använd F245 enligt den aktuella transaktionen där den ska återges. När avsett datum är säkert och byte saknas efter godkänd anvisningskontroll, använd ERR med F528=41 och F531=E47. Bevara F503, F504, F529 och egen F505 enligt profil.",
    open: "Inget allmänt belägg för hur ett enda bytesdatum väljs ur en tvetydig leveransperiod. Lås bara den tolkningen. Ingen PRODAT-referens i UTILTS som lösning.",
    source: "U s.103,125–126,130–131 • UEN s.132 • F28",
  },
  {
    id: "T.09",
    question: "Skyddad kundidentitet",
    owner: "Behörig skyddshandläggare",
    timing: "Före sändning. Sekretess gäller även support, export och loggar.",
    action: "Gridex val vid Z03L/LK för berörd kund när ordinarie id inte används är verifierad nätidentitet först. F227 i NAD+UD med 3055=89 och utan 1131. Födelsedatum endast där tillåtet och säkert, då 1131=1 och 3055=260.",
    open: "Internt val utifrån allmänt råd. Behörig handläggare avgör verklig konflikt eller oklar identitet. Ingen generell avvisning av inkommande alternativ. Födelsedatum är inte tillåtet som F227 i Z13.",
    source: "E 10 kap. 1 § råd s.18–19 • H s.33,78,111 • P26/P27 s.82,126",
  },
] as const

export function searchCaseGuide(query: string) {
  const terms = query.normalize('NFC').trim().toLocaleLowerCase('sv-SE').split(/\s+/)
  return guide.filter(row => {
    const text = Object.values(row).join(' ').normalize('NFC').toLocaleLowerCase('sv-SE')
    return terms.every(term => text.includes(term))
  })
}
