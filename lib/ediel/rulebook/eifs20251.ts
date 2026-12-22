/** EIFS 2025:1 som lagrad regelkälla (R44.3 rad 130, J12). Hämtad ur Energimarknadsinspektionens
 * egen publicering på ei.se. PDF-filen ligger inte i repot: adress, hämtningstid och SHA-256
 * identifierar exakt den lydelse som citaten är hämtade ur. Citaten är ordagranna; bara
 * radbrytningar och avstavning är borttagna. "[…]" anger att text är utelämnad.
 * Registret och sidan visar läget vid hämtningen. En senare ändring syns först vid en ny
 * kontroll mot Ei (lib/ediel/operations/regulationSourceReview.ts). */
export type RegulationAmendment = 'none' | 'decided' | 'unknown'

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value) }
  return value
}

export const EIFS_2025_1_SOURCE = deepFreeze({
  designation: 'EIFS 2025:1',
  document: 'Energimarknadsinspektionens föreskrifter och allmänna råd om mätning och rapportering av överförd el',
  publisher: 'Energimarknadsinspektionen',
  page: 'https://ei.se/om-oss/publikationer/publikationer/foreskrifter-el/2025/foreskrift-eifs-20251',
  locator: 'https://ei.se/download/18.5094606019684fe27e01895/1746156902909/EIFS-2025-1-om-m%C3%A4tning-och-rapportering-av-%C3%B6verf%C3%B6rd-el.pdf',
  sha256: '492066416bea739ba15e291a060b882b2add85cb6b53e377f45b43a533d4c4ce',
  retrievedAt: '2026-12-21T23:38:55Z',
  language: 'sv' as const,
  pages: 32,
  decided: '2025-04-08',
  published: '2025-05-02',
  effectiveFrom: '2025-06-01',
  replaces: 'EIFS 2023:1',
  /** Ikraftträdande- och övergångsbestämmelser, s. 32. */
  commencement: [
    'Dessa föreskrifter träder i kraft den 1 juni 2025.',
    'Genom föreskrifterna upphävs Energimarknadsinspektionens föreskrifter och allmänna råd (EIFS 2023:1) om mätning, beräkning och rapportering av överförd el.',
    'Äldre föreskrifter gäller fortfarande för rapportering av mätvärden som avser tiden före den 1 juni 2025.',
  ],
  /** Förordningarna som föreskriften är meddelad med stöd av, s. 1. */
  authorisations: ['1999:716', '2022:585', '2023:241', '2023:242'],
  /** Ei:s besked om föreskriftsrätten vid årsskiftet. */
  transfer: {
    effectiveFrom: '2027-01-01',
    locator: 'https://ei.se/om-oss/lagar-och-regler/foreskrifter/foreskrifter---el',
    reviewedByPublisher: '2026-11-27',
    retrievedAt: '2026-12-21T23:38:36Z',
    wording: 'Den 1 januari 2027 övergår Ei:s föreskriftsrätt enligt följande förordningar till elsystemförordningen (2026:1522): […] Dessa förordningar upphävs samtidigt men Ei:s föreskrifter, som är meddelande med stöd av bemyndiganden i dem, gäller oförändrat. Föreskrifterna kommer att uppdateras successivt.',
    /** Förordningarna i Ei:s uppräkning a–f. */
    ordinances: ['1995:1145', '1999:716', '2018:1520', '2022:585', '2023:241', '2023:242'],
    newAuthority: '2026:1522',
  },
  /** Register över Energimarknadsinspektionens författningssamling. Fotnoten till EIFS 2025:1
   * nämner ingen ändring; ändrade föreskrifter har där texten "Ändrad genom EIFS …". */
  amendment: {
    status: 'none' as RegulationAmendment,
    locator: 'https://ei.se/download/18.545e849319d9b1d826d57c5/1794581585928/Register-%C3%B6ver-f%C3%B6rfattningssamling.pdf',
    sha256: 'ec7dc369adb9073886da79cdeb28aed9fcae70b478fbf1d4cac6e4781e1cbf65',
    registerDate: '2026-11-13',
    retrievedAt: '2026-12-21T23:39:00Z',
    wording: 'Ersätter EIFS 2023:1.',
  },
})

/** Bestämmelsen som var och en av mätreglerna M01–M13 bygger på. */
export const EIFS_2025_1_PROVISIONS = deepFreeze({
  M01: { section: '7 kap. 3 §', wording: 'Nätföretaget ska rapportera enskilda mätvärden i en inmatningspunkt senast kl. 09.00 dagen efter mätdygnet till:' },
  M02: { section: '7 kap. 4 §', wording: 'Nätföretaget ska rapportera enskilda mätvärden i en kvartsmätt dygnsavräknad uttagspunkt senast kl. 09.00 dagen efter mätdygnet till:' },
  M03: { section: '7 kap. 7 §', wording: 'Nätföretaget ska rapportera enskilda mätvärden till elleverantören i en månadsavräknad uttagspunkt senast den femte vardagen i månaden efter leveransperiodens slut.' },
  M04: { section: '7 kap. 5 §', wording: 'Om mätvärden saknas vid föreskriven rapporteringstidpunkt ska nätföretaget inom en vardag efter det att mätvärdet är tillgängligt rapportera korrigerade mätvärden till mottagare enligt 3, 4 och 7 §§.' },
  M05: { section: '7 kap. 5 §', wording: 'Rapportering av slutgiltiga kvartsmätvärden som är dygnsavräknade ska ske senast den tolfte dagen efter mätdygnet.' },
  M06: { section: '7 kap. 5 §', wording: 'Om insamling av mätvärden kräver platsbesök för felavhjälpning och anläggningen har en huvudsäkring om högst 63 ampere ska rapportering av slutgiltiga mätvärden ske senast den trettionde dagen efter mätdygnet.' },
  M07: { section: '7 kap. 5 §', wording: 'Om mätvärden för en månadsavräknad mätpunkt saknas enligt tredje stycket, ska nätföretaget vidta nödvändiga åtgärder för att kunna rapportera mätvärden senast vid nästkommande rapporteringstillfälle.' },
  M08: { section: '7 kap. 9 §', wording: 'Nätföretaget ska vid fel i mätvärden inom skälig tid redovisa orsaken till felet, uppmätt eller beräknad energimängd, vilken tidsperiod felet avser och vilka intressenter felet påverkar.' },
  M09: { section: '7 kap. 10 §', wording: 'Rapporteringen ska ske senast tre kalenderdagar före det att elleveransen ska övertas, eller senast fyra vardagar efter det att en elleverantör eller anvisad elleverantör har påbörjat en elleverans i uttagspunkten.' },
  M10: { section: '7 kap. 10 §', wording: 'Rapporteringen ska ske senast tre kalenderdagar före det att elleveransen ska övertas, eller senast fyra vardagar efter det att en elleverantör eller anvisad elleverantör har påbörjat en elleverans i uttagspunkten.' },
  M11: { section: '9 kap. 2 och 3 §§', wording: 'Nätföretaget ska senast den 24:e i månaden innan leveransmånaden rapportera preliminära andelstal för förbrukning till' },
  M12: { section: '9 kap. 5 och 6 §§', wording: 'Nätföretaget ska senast den sista dagen i den andra månaden efter leveransmånaden rapportera slutliga andelstal för förbrukning till' },
  M13: { section: '9 kap. 7 §', wording: 'Nätföretaget ska, efter det att rättning skett av slutliga andelstal, omedelbart rapportera de korrigerade slutliga andelstalen. Rapporteringen ska ske innan preliminära andelstal beräknas för motsvarande leveransmånad tolv månader senare.' },
})
export type Eifs20251Rule = keyof typeof EIFS_2025_1_PROVISIONS
export const eifs20251Provision = (rule: string) => Object.hasOwn(EIFS_2025_1_PROVISIONS, rule) ? EIFS_2025_1_PROVISIONS[rule as Eifs20251Rule] : null
