// V2-Z14VH-321: rapportslutdatum (321) krävs i varje mottagen Z14VH, också när
// originalets Z13VH-kontext saknas. Läge logg: ny skärpning; utfallet mäts innan
// regeln blir aktiv (i dag godtas en Z14VH utan 321 när kontexten saknas).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-321-Z14VH-KRAV',
  namn: 'PRODAT 321: rapportslutdatum krävs i Z14VH',
  beskrivning:
    'Historikleveransens avgränsade period kräver rapportstart och rapportslut. Saknat 321 (DTM+91) i en mottagen Z14VH ger ERC 41 med A904 321, "Rapportslutdatum saknas" (P 26.A r4 s. 18, 51).',
  gor: 'Prövar att varje objekt i en mottagen Z14VH har DTM+91.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z14'],
    varianter: ['Z14VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '321', plats: 'DTM+91', saknas: 'fel' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 25; P 26.A r4 s. 18; P 26.A r4 s. 51; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Description C507 DATE/TIME/PERIOD M M 2005 Date/time/period M an..3 M 91 Report end date qualifier 2380 Date/time/period R an..35 R Rapportslutdatum, fält 321.',
        matrisId: 'FK-PF-Z14VH-321',
      },
      matrisId: ['FK-PF-Z14VH-321'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '321', plats: 'DTM+91', saknas: 'fel' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 18 (§2.2); P 27.A r1 s. 18; P 27.A r1 s. 50; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '321 Report end date Rapportslutdatum',
        matrisId: 'FK-P27-PF-Z14VH-321',
      },
      matrisId: ['FK-P27-PF-Z14VH-321'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'ERC 41 med A904 321: Rapportslutdatum saknas' },
  alias: ['err:V2-Z14VH-321'],
})
