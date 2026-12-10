// V2-Z06E-UD: elanvändaren (NAD+UD med kund-id 227) krävs i varje mottagen Z06E.
// Läge logg: ny skärpning; i dag prövas NAD+UD inte i mottagen Z06E.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-227-Z06E-KRAV',
  namn: 'PRODAT 227: elanvändaren (NAD+UD) krävs i Z06E',
  beskrivning:
    'Z06E kräver NAD+UD och dess 227/228/316 med rätt kodlistor. Saknat kund-id (227) i en mottagen Z06E ger ERC 41 med A904 227, "Kund-id saknas" (P 26.A r4 s. 23, 81–82).',
  gor: 'Prövar att varje objekt i en mottagen Z06E har NAD+UD med kund-id.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z06'],
    varianter: ['Z06E'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '227', plats: 'NAD+UD', saknas: 'fel' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 104; P 26.A r4 s. 23; P 26.A r4 s. 81; P 26.A r4 s. 82; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Om koderna i dataelement 1131 eller 3055 är felaktiga för elanvändaren i NAD+UD anges fel med fält 227, kund-id.',
        matrisId: 'FK-PF-Z06E-227',
      },
      matrisId: ['FK-PF-Z06E-227', 'FK-PF-Z06E-228'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '227', plats: 'NAD+UD', saknas: 'fel' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 23 (§2.2); P 27.A r1 s. 23; P 27.A r1 s. 81; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '227 End user ID Kund-id',
        matrisId: 'FK-P27-PF-Z06E-227',
      },
      matrisId: ['FK-P27-PF-Z06E-227', 'FK-P27-PF-Z06E-228'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'ERC 41 med A904 227: Kund-id saknas' },
  alias: ['err:V2-Z06E-UD'],
})
