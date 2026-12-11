// F-313: kvittensbegäran prövas ur registret. Läge aktiv: en otillåten kod gav redan 42/313 före ändringen.
// Ett saknat fält 313 avvisas inte längre (rättat fel, ingen ny avvisning).
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-313-KOD',
  namn: 'Kvittensbegäran (fält 313) har en giltig kod',
  beskrivning: 'BGM/4343 i en mottagen UTILTS ska vara AB eller NA när fältet finns. En utelämnad kvittensbegäran är inget fel och prövas inte (T 24.A r7 §2.2 s. 18).',
  gor: 'Godtar AB och NA i BGM/4343 och ger ERC 42 med A904 313 för annan kod. Ett saknat fält 313 ger ingen negativ kvittens.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S05', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'kodlista',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        falt: '313',
        niva: 'huvud',
        utdrag: {
          segment: 'BGM',
          element: 4,
          komponent: 0,
        },
        koder: ['AB', 'NA'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25-A-5 §3.9 s. 72',
        citat: 'U 25-A-5 §3.9 s. 72: "4343: Eftersom APERAK är obligatoriskt efter UTILTS ska APERAK alltid begäras och koden ”AB” ska alltid anges i 4343. Koden ”NA” ska dock vara möjlig att ta emot, ett meddelande med koden ”NA” får inte avvisas."',
        matrisId: 'FK-U-F-054-1-04/E31',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5; T 24.A r7',
          avsnitt: 'T 24.A r7 §2.2 s. 18',
          citat: 'T 24.A r7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel."',
          matrisId: 'V33-AK-HEAD-313-ABSENT',
        },
      ],
      avvikelser: [
        {
          vad: 'Fältkatalogens kolumn Förväntat beteende för fält 313 anger 41 när fältet saknas. Regeln ger ingen negativ kvittens för ett saknat fält 313.',
          sakerhet: 'KÄLLA',
          beslut: 'Följ T 24.A r7 §2.2 s. 18 (matrisraden V33-AK-HEAD-313-ABSENT) och slutet av fältkatalogradens kolumn Felkod: "Saknad kvittensbegäran är inget fel (T 24.A r7 §2.2 s. 18; Beslut 2026-12-05 Svk4)".',
          motivering: 'Matrisens rader motsäger varandra; den uttryckliga källan och ägarbeslutet Svk4 går före den generella 41-regeln (fel-ID F-313).',
          kallor: [
            {
              dokument: 'U 25.A-5; T 24.A r7',
              avsnitt: 'T 24.A r7 §2.2 s. 18',
              citat: 'T 24.A r7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel."',
              matrisId: 'V33-AK-HEAD-313-ABSENT',
            },
          ],
        },
      ],
      matrisId: [
        'FK-U-F-054-1-04/E31',
        'V33-AK-HEAD-313-ABSENT',
        'V33-AK-HEAD-313-WRONG',
        'FK-U-F-054-1-04/E66',
        'FK-U-F-050-1-09/S02',
        'FK-U-F-050-1-09/S03',
        'FK-U-F-054-1-04/S05',
        'FK-U-F-054-1-04/S07',
      ],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 313 för en otillåten kod i BGM/4343.',
  },
})
