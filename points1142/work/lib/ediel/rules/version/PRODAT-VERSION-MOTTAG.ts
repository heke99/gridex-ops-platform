// Läge logg: en version som inte är tillåten ger mer negativa kvittenser än i dag (G-UTGANGEN-VERSION).
// Utfallet och vidFel loggas av versionSelector.ts (versionsbeslut); behandlingen styrs inte förrän
// läget är aktiv efter jämförelse. I logg godtas också den föregående periodens versioner.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-VERSION-MOTTAG',
  namn: 'Tillåtna versioner vid mottagning av PRODAT och PRODAT-APERAK',
  beskrivning: 'Giltig version för PRODAT el är E2SE6A från 2026-04-01 och E2SE7A från 2027-04-01. Den närmast föregående versionen tas emot under två veckor från att den nya anvisningen börjat gälla, så E2SE6A godtas 2027-04-01–2027-04-14. E2SE5A och annan utgången version utanför fönstret ger BGM 27 med ERC 42 och A904 312.',
  gor: 'Avgör om versionen i ett mottaget PRODAT eller PRODAT-APERAK (UNH/S009/0057, fält 312) är tillåten vid mottagningsdagen.',
  kategori: 'version',
  steg: 'validering',
  scope: {
    familj: ['PRODAT', 'APERAK'],
    meddelanden: ['PRODAT', 'APERAK'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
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
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'T 24.A r7',
        avsnitt: 'P 26.A r4 §2.6 s. 43; T 24.A r7 §1.4 s. 4 P 26.A r4 §3.3 s. 96',
        citat: 'P 26.A r4 §2.6 s. 43: "Version, fält 312: E2SE6B (naturgasmarknaden) eller E2SE6A (elmarknaden)"; T 24.A r7 §1.4 s. 4: "två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen." P 26.A r4 §3.3 s. 96: "42 ”Felaktigt <<fältnamn>> XXXX”".',
        matrisId: 'Svk13',
      },
      ovrigaKallor: [
        {
          dokument: 'P 26.A r4',
          avsnitt: 'P 26.A r4 s. 19',
          citat: 'Version 26.A och 16.B – giltig fr o m 1 april 2026',
          matrisId: 'V02',
        },
      ],
      matrisId: ['Svk13'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: '2027-04-14',
      params: {
        versioner: ['E2SE7A', 'E2SE6A'],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Generella tekniska regler T 24.A r7; PRODAT/APERAK P 27.A r1',
        avsnitt: 'T 24.A r7 §1.4 s. 4; P 27.A r1 §3.5 s. 99',
        citat: 'T §1.4 s. 4: "... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas."; P 27.A r1 s. 99, DE 0057 i APERAK-profilen: E2SE7A (elmarknaden).',
        matrisId: 'V55-D35-KVITTENS-MOTTAG',
      },
      ovrigaKallor: [
        {
          dokument: 'T 24.A r7 + P 27.A r1',
          avsnitt: 'T s. 4; P27 s. 8',
          citat: 'under en övergångsperiod, två veckor från och med att en ny anvisning börjar gälla',
          matrisId: 'V04',
        },
        {
          dokument: 'T 24.A r7',
          avsnitt: 'P 26.A r4 §2.6 s. 43; T 24.A r7 §1.4 s. 4 P 26.A r4 §3.3 s. 96',
          citat: 'E2SE6A godtas 2027-04-01–2027-04-14',
          matrisId: 'Svk13',
          matrisFalt: 'regel',
        },
      ],
      matrisId: ['V55-D35-KVITTENS-MOTTAG', 'V04'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-15',
      giltigTill: null,
      params: {
        versioner: ['E2SE7A'],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'T 24.A r7',
        avsnitt: 'P 26.A r4 §2.6 s. 43; T 24.A r7 §1.4 s. 4 P 26.A r4 §3.3 s. 96',
        citat: 'E2SE5A och annan utgången version utanför fönstret ger BGM 27 med ERC 42, A904 312',
        matrisId: 'Svk13',
        matrisFalt: 'regel',
      },
      ovrigaKallor: [
        {
          dokument: 'Generella tekniska regler T 24.A r7; PRODAT/APERAK P 27.A r1',
          avsnitt: 'T 24.A r7 §1.4 s. 4; P 27.A r1 §3.5 s. 99',
          citat: 'Från 2027-04-15 hanteras E2SE6A inte längre',
          matrisId: 'V55-D35-KVITTENS-MOTTAG',
          matrisFalt: 'regel',
        },
      ],
      matrisId: ['Svk13'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'APERAK med BGM 27, ERC 42, A904 312 och A905 ”Felaktigt Version <värde>” (Svk13).',
  },
})
