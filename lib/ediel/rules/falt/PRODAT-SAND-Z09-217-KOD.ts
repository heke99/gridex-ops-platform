// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-SAND-Z09-217-KOD',
  namn: 'Z09 217: giltig kod när Gridex bygger meddelandet',
  beskrivning: 'Fält 217 i egen Z09 ska ha en giltig kod (Z04) när meddelandet byggs (P 26.A r4 §2.6; Bilaga 4 s. 123–124).',
  gor: 'Prövar CCI+Z04/CAV:0 i det byggda meddelandet.',
  kategori: 'falt',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z09'],
    varianter: ['Z09F', 'Z09G'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 42; P 26.A r4 s. 19; P 26.A r4 s. 59; P 26.A r4 s. 20; P 26.A r4 s. 124; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Konstant, gammal 215 Old Constant - - - - - - - - O - - - - mätare Anger om anläggningen har eller kommer få 217 Measure method Mätmetod - R R R - D - D R R D - - kvartsvis/timvis/månadsvis/årsvis mätning.',
        matrisId: 'FK-PF-Z09F-217',
      },
      matrisId: ['FK-PF-Z09F-217', 'FK-PF-Z09G-217'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 19 (§2.2); P 27.A r1 s. 19; P 27.A r1 s. 20; P 27.A r1 s. 58; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '217 Measure method Mätmetod - R R R - D - D R R D - - kvartsvis/timvis/månadsvis/årsvis mätning. Z03: Anger antingen om elleverantören har avtal med elanvändaren om kvartsvis mätning (kod för kvart används), eller att elleverantören låter nätägaren avgöra mätmetoden. Z06: Obligatorisk i Z06F (transaktionstyp=E64). Frivillig i Z06E och Z06G. Anger om anläggningen har timvis mätning, eller kvartsvis',
        matrisId: 'FK-P27-PF-Z09F-217',
      },
      matrisId: ['FK-P27-PF-Z09F-217', 'FK-P27-PF-Z09G-217'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 217: Motparten avvisar en ogiltig kod' },
  alias: ['err:V2-SEND-KODLISTA'],
})
