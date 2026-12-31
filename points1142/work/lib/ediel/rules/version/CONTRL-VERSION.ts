// versionSelector.ts läser `versioner` med param() (läge: aktiv; samma EDIEL2 som tidigare).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'CONTRL-VERSION',
  namn: 'Version för CONTRL',
  beskrivning: 'CONTRL har alltid UNH/S009 = CONTRL:2:2:UN:EDIEL2. Profilbytet för PRODAT 2027-04-01 ändrar inte CONTRL.',
  gor: 'Ger associationskoden (EDIEL2) för CONTRL och avgör om en version är tillåten.',
  kategori: 'version',
  steg: 'kvittens',
  scope: {
    familj: ['CONTRL'],
    meddelanden: ['CONTRL'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'bada',
  },
  utvardering: {
    typ: 'version',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        versioner: ['EDIEL2'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Generella tekniska regler T 24.A r7',
        avsnitt: 'T 24.A r7 §2.1.3 s. 15 och §1.4 s. 4',
        citat: "T s. 15, exempel: \"UNH+1+CONTRL:2:2:UN:EDIEL2'\"; §1.4 s. 4: \"alltid använda aktuell version av en Ediel-anvisning\".",
        matrisId: 'V55-D35-KVITTENS-CONTRL',
      },
      matrisId: ['V55-D35-KVITTENS-CONTRL'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod från denna regel.',
  },
})
