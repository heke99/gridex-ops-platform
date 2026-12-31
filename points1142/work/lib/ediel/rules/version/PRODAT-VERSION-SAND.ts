// versionSelector.ts och guideRegistry.ts läser `versioner`, `anvisning`, `revision` och `faltmatris` med param()
// och getRule. `faltmatris: 'certifierad'` gäller bara när varje handskriven PRODAT-regel som gäller dagen före
// anvisningen också har en period från anvisningens första dag (guideRegistry.ts, steg 7).
// Perioden till och med 2027-03-31 ger samma val som tidigare (läge: aktiv). Från 2027-04-01
// gäller E2SE7A (V03); APERAK-versionen för ett E2SE6A-original 2027-04-01–04-14 är HÄRLEDD och ska
// styrkas i motpartsprov VD-02 (ägarbeslut Ä9).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-VERSION-SAND',
  namn: 'Version vid sändning av PRODAT och PRODAT-APERAK',
  beskrivning: 'Gridex sänder alltid den version av anvisningen som gäller när meddelandet skickas: E2SE6A (P 26.A r4) till och med 2027-03-31 och E2SE7A (P 27.A r1) från 2027-04-01, också vid omsändning och för APERAK på ett original med äldre version.',
  gor: 'Ger UNH/S009/0057 (fält 312) och anvisningen för utgående PRODAT och PRODAT-APERAK vid sändningstillfället, och avgör om en version är den som ska sändas.',
  kategori: 'version',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT', 'APERAK'],
    meddelanden: ['PRODAT', 'APERAK'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  utvardering: {
    typ: 'version',
  },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: {
        versioner: ['E2SE6A'],
        anvisning: '26-A',
        revision: 4,
        faltmatris: 'certifierad',
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4',
        avsnitt: 'P 26.A r4 s. 19',
        citat: 'Version 26.A och 16.B – giltig fr o m 1 april 2026',
        matrisId: 'V02',
      },
      ovrigaKallor: [
        {
          dokument: 'T 24.A r7; P 27.A r1',
          avsnitt: 'T 24.A r7; P 27.A r1, T s. 19; P s. 42',
          citat: 'PRODAT … E2SE6A (från 1 april 2026) E2SE7A (från 1 april 2027) [tabellen över UNH-koder]',
          matrisId: 'R-Z04LK-X-002-SVAR',
        },
        {
          dokument: 'T 24.A-6 (generella tekniska regler)',
          avsnitt: 'T 24.A-6 (generella tekniska regler), 4',
          citat: '... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas.',
          matrisId: 'BD-01',
        },
      ],
      matrisId: ['V02'],
      lage: 'aktiv',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: {
        versioner: ['E2SE7A'],
        anvisning: '27-A',
        revision: 1,
        faltmatris: 'certifierad',
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 8; P 27.A r1 s. 42; P 27.A r1 s. 99; P 27.A r1 s. 19',
        citat: 'Anvisningen tas i bruk 2027-04-01 för elbranschen. Då anges ny version i UNH-segmentet (E2SE7A)',
        matrisId: 'V03',
      },
      ovrigaKallor: [
        {
          dokument: 'Generella tekniska regler T 24.A r7; PRODAT/APERAK P 27.A r1',
          avsnitt: 'T 24.A r7 §1.4 s. 4; P 27.A r1 §3.5 s. 99; P 27.A r1 s. 99 och s. 122 (rad P27-AP-UNH0057); U 25.A-5 s. 108 (rad UA-312)',
          citat: 'P 27.A r1 s. 99, DE 0057 i APERAK-profilen: E2SE7A (elmarknaden).',
          matrisId: 'V55-D35-KVITTENS-APERAK-SAND',
        },
        {
          dokument: 'T 24.A-6 (generella tekniska regler)',
          avsnitt: 'T 24.A-6 (generella tekniska regler), 4',
          citat: '... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas.',
          matrisId: 'BD-01',
        },
      ],
      matrisId: ['V03', 'V55-D35-KVITTENS-APERAK-SAND'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Ett meddelande med annan version byggs inte.',
  },
})
