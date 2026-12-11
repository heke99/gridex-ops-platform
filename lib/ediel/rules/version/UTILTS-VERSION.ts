// versionSelector.ts och guideRegistry.ts läser `versioner`, `anvisning` och `mottagAnvisningar` med param()
// (läge: aktiv; samma val och samma tvåveckorsfönster 2026-10-01–10-14 som tidigare).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-VERSION',
  namn: 'Version och anvisning för UTILTS, UTILTS-ERR och UTILTS-APERAK',
  beskrivning: 'Svensk UTILTS använder E5SE5A. Från 2026-10-01 gäller U 25.A-5; den närmast föregående giltiga anvisningen (U 25.A-3) hanteras vid mottagning i två veckor från och med att den nya började gälla. En UTILTS-APERAK har samma version som det mottagna meddelandet.',
  gor: 'Ger UNH/S009/0057 för UTILTS och UTILTS-APERAK, den anvisning som gäller vid sändning och de anvisningar som tas emot vid mottagningsdagen.',
  kategori: 'version',
  steg: 'validering',
  scope: {
    familj: ['UTILTS', 'UTILTS_ERR', 'APERAK'],
    meddelanden: ['UTILTS', 'UTILTS ERR', 'APERAK'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'bada',
  },
  utvardering: {
    typ: 'version',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: '2026-09-30',
      params: {
        versioner: ['E5SE5A'],
        anvisning: '25-A-3',
        mottagAnvisningar: ['25-A-3'],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 's. 1',
        citat: 'Anvisningsversion: E5SE5A Anvisningsrevision: 5 Giltig fr o m: 1 oktober 2026',
        matrisId: 'V07',
      },
      ovrigaKallor: [
        {
          dokument: 'T 24.A-6 (generella tekniska regler)',
          avsnitt: 'T 24.A-6 (generella tekniska regler), 4',
          citat: '... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas.',
          matrisId: 'BD-01',
        },
      ],
      matrisId: ['V07'],
      lage: 'aktiv',
    },
    {
      giltigFran: '2026-10-01',
      giltigTill: '2026-10-14',
      params: {
        versioner: ['E5SE5A'],
        anvisning: '25-A-5',
        mottagAnvisningar: ['25-A-5', '25-A-3'],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 's. 1',
        citat: 'Anvisningsversion: E5SE5A Anvisningsrevision: 5 Giltig fr o m: 1 oktober 2026',
        matrisId: 'V07',
      },
      ovrigaKallor: [
        {
          dokument: 'T 24.A-6 (generella tekniska regler)',
          avsnitt: 'T 24.A-6 (generella tekniska regler), 4',
          citat: '... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas.',
          matrisId: 'BD-01',
        },
      ],
      matrisId: ['V07'],
      lage: 'aktiv',
    },
    {
      giltigFran: '2026-10-15',
      giltigTill: null,
      params: {
        versioner: ['E5SE5A'],
        anvisning: '25-A-5',
        mottagAnvisningar: ['25-A-5'],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 's. 1',
        citat: 'Anvisningsversion: E5SE5A Anvisningsrevision: 5 Giltig fr o m: 1 oktober 2026',
        matrisId: 'V07',
      },
      ovrigaKallor: [
        {
          dokument: 'Generella tekniska regler T 24.A r7; PRODAT/APERAK P 27.A r1',
          avsnitt: 'T 24.A r7 §1.4 s. 4; P 27.A r1 §3.5 s. 99; P 27.A r1 s. 99 och s. 122 (rad P27-AP-UNH0057); U 25.A-5 s. 108 (rad UA-312)',
          citat: 'U 25.A-5 s. 108, A312: "Samma version som i det mottagna Ediel-meddelandet"',
          matrisId: 'V55-D35-KVITTENS-APERAK-SAND',
        },
      ],
      matrisId: ['V07'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod från denna regel; avvisning av otillåten UTILTS-version (fel-ID F-312) hör till UTILTS-mottagningen.',
  },
})
