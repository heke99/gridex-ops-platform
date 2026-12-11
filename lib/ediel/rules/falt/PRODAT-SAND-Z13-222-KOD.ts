// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-SAND-Z13-222-KOD',
  namn: 'Z13 222: giltig kod när Gridex bygger meddelandet',
  beskrivning: 'Fält 222 i egen Z13 ska ha en giltig kod (D, W, M, Q, Y) när meddelandet byggs (P 26.A r4 §2.6; Bilaga 4 s. 123–124).',
  gor: 'Prövar CCI+Z12/CAV:3 i det byggda meddelandet.',
  kategori: 'falt',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z13'],
    varianter: ['Z13V', 'Z13VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '222', plats: 'CCI+Z12/CAV:3', tillatna: ['D', 'W', 'M', 'Q', 'Y'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 59; P 26.A r4 s. 20; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '222 | Meter reading frequency | Rapporteringsfrekvens | - | - | - | R | - | R | - | - | R | R | D | - | - | Hur ofta rapportering sker (dagligen, månatligen) enligt kod. Z13, Z14: avser tidsplan för överföring. Skickas i Z14 utom i Z14N.',
        matrisId: 'FK-PF-Z13V-222',
      },
      matrisId: ['FK-PF-Z13V-222', 'FK-PF-Z13VH-222'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '222', plats: 'CCI+Z12/CAV:3', tillatna: ['D', 'W', 'M', 'Q', 'Y'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 20 (§2.2); P 27.A r1 s. 20; P 27.A r1 s. 64; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '222 Rapporteringsfrekvens - - - R - R - - R R D - - enligt kod. Z13, Z14: avser tidsplan för frequency överföring. Skickas i Z14 utom i Z14N. Reason for Transaktionstyp Transaktionstyp (undertyp) enligt kod. (Giltiga',
        matrisId: 'FK-P27-PF-Z13V-222',
      },
      matrisId: ['FK-P27-PF-Z13V-222', 'FK-P27-PF-Z13VH-222'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 222: Motparten avvisar en ogiltig kod' },
  alias: ['err:V2-SEND-KODLISTA'],
})
