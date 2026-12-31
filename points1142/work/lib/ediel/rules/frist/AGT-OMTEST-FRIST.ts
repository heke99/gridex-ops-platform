// Nytt aktörstest efter ändrade uppgifter (r4456: NY.68, R5.18). Regeln är data;
// utvärderaren `frist` i utvarderare/frist.ts kör den, och databasen läser samma längd med
// gridex_ediel_rules.param i svaret på om bolaget får göra nya affärer.
// Fakta: godkandAt (när portalens nya godkännande gäller) och kontrolleradAt (bevakningens tid).
// Ankaret (`at`) är när godkännandet föll bort. Läget är logg: fristen räknas fram och visas,
// men larm och ärenden byggs separat.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'AGT-OMTEST-FRIST',
  namn: 'Nytt aktörstest inom två veckor efter ändrade uppgifter',
  beskrivning:
    'När Ediel-id, adress, ombud eller system ändras faller godkännandet för meddelandetypen bort. Ett nytt aktörstest ska vara godkänt inom två veckor från bortfallet.',
  gor: 'Räknar fram när det nya aktörstestet senast ska vara godkänt, räknat från när godkännandet föll bort.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT', 'UTILTS'],
    meddelanden: ['AKTORSTEST'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'frist',
    utford: 'godkandAt',
    kontroll: 'kontrolleradAt',
    villkor: [],
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 14,
        enhet: 'kalenderdagar',
        ankare: 'GODKANNANDE_BORTFALLET',
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'TGT 6.0.6; AGT PRODAT 5.0.2; AGT UTILTS 5.0.0',
        avsnitt: 'TGT 6.0.6 s. 12; TGT 6.0.6 s. 19; TGT 6.0.6 s. 24; AGT PRODAT 5.0.2 s. 9; AGT PRODAT 5.0.2 s. 20; AGT UTILTS 5.0.0 s. 9; AGT UTILTS 5.0.0 s. 20',
        citat: 'Fristen är två veckor från bortfallet av det berörda godkännandet.',
        matrisId: 'GC7-05',
        matrisFalt: 'regel',
      },
      ovrigaKallor: [
        {
          dokument: 'Kravspecifikation och systemdesign, Gridex OPS',
          avsnitt: 'TEST-12 (AGT-P §2.10–2.11 s. 9; AGT-U §2.10–2.11 s. 9; NBS-A §2.8–2.9 s. 8)',
          citat: 'Ny AGT krävs, görs när det nya är produktionssatt, **inom två veckor** efter förlorat godkännande.',
          fil: 'quality/audits/ediel-regelgranskning-2026-12-03/KRAVSPEC_OCH_SYSTEMDESIGN.md',
        },
      ],
      matrisId: ['GC7-05'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Meddelandetypen är Under test tills ett nytt godkännande är registrerat med bevis.',
  },
})
