// F-509: saknad underordnad roll mäts ur registret. Läge logg: ny avvisning.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-509-SAKNAS',
  namn: 'Underordnad roll (fält 509) finns',
  beskrivning: 'SG2/NAD/3035 med underordnad roll (utöver MS och MR) är obligatorisk i E66, E31, S02, S03 och S05; saknat värde ger 41/509 (U 25.A-5 §3.7; Bilaga 1).',
  gor: 'Ger ERC 41 med A904 509 när ingen underordnad roll finns i SG2.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S05'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'obligatorisk',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '509',
        niva: 'huvud',
        utdrag: {
          namngivet: 'underordnadRoll',
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 54; U 25.A-5 s. 122',
        citat: '…R R R R R Aktuellt skede, se kod i MKS MKS/C332/3496 207 Sender Avsändare R R R R R R Juridisk avsändare, Ediel-id SG2/NAD+MS/C 082/3039 208 Recipient Mottagare R R R R R R Juridisk mottagare, Ediel-id SG2/NAD+MR/C 082/3039 509 Ancillary Role Underordnad roll R R R R R R Kod för den part som ej är…',
        matrisId: 'FK-U-F-054-1-11/E31',
      },
      matrisId: [
        'FK-U-F-054-1-11/E31',
        'FK-U-F-054-1-11/E66',
        'FK-U-F-051-1-07/S02',
        'FK-U-F-051-1-07/S03',
        'FK-U-F-054-1-11/S05',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '41',
    beskrivning: 'Negativt huvud-APERAK med ERC 41 och A904 509.',
  },
})
