// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-SAND-Z03-217-KOD',
  namn: 'Z03 217: giltig kod när Gridex bygger meddelandet',
  beskrivning: 'Fält 217 i egen Z03 ska ha en giltig kod (Z03, Z04) när meddelandet byggs (P 26.A r4 §2.6; Bilaga 4 s. 123–124).',
  gor: 'Prövar CCI+Z04/CAV:0 i det byggda meddelandet.',
  kategori: 'falt',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z03'],
    varianter: ['Z03-Z25', 'Z03C', 'Z03L', 'Z03LK'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z03', 'Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 42; P 26.A r4 s. 19; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Konstant, gammal 215 Old Constant - - - - - - - - O - - - - mätare Anger om anläggningen har eller kommer få 217 Measure method Mätmetod - R R R - D - D R R D - - kvartsvis/timvis/månadsvis/årsvis mätning.',
        matrisId: 'FK-PF-Z03-Z25-217',
      },
      matrisId: ['FK-PF-Z03-Z25-217', 'FK-PF-Z03C-217', 'FK-PF-Z03L-217', 'FK-PF-Z03LK-217'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z03', 'Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 19; P 27.A r1 s. 20; P 27.A r1 s. 58; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: 'Konstant, gammal 215 Old Constant - - - - - - - - O - - - - mätare Anger om anläggningen har eller kommer få 217 Measure method Mätmetod - R R R - D - D R R D - - kvartsvis/timvis/månadsvis/årsvis mätning.',
        matrisId: 'FK-P27-PF-Z03-Z25-217',
      },
      matrisId: ['FK-P27-PF-Z03-Z25-217', 'FK-P27-PF-Z03C-217', 'FK-P27-PF-Z03L-217', 'FK-P27-PF-Z03LK-217'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 217: Motparten avvisar en ogiltig kod' },
  alias: ['err:V2-SEND-KODLISTA'],
})
