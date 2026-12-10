// G2-S05-532: i S05 får periodens slut inte ligga efter registrerings-/uppdateringstiden (532);
// fel ger UTILTS-ERR E50. Läge logg: ny skärpning; utfallet mäts innan regeln blir aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-532-PERIODSLUT',
  namn: 'Periodens slut ligger inte efter registrerings-/uppdateringstiden (532)',
  beskrivning:
    'Den uppmätta periodens slut (DTM+324) ska senast vara registrerings-/uppdateringstidpunkten (532, DTM+368) enligt bilaga 2; annars UTILTS-ERR E50 (U 25.A-5 s. 130–131). Undantagen för planering och drift gäller inte S05.',
  gor: 'Ger UTILTS-ERR med avvisningsorsak E50 när periodslutet i en mottagen S05 ligger efter 532.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['S05'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'inteSenareAn' },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: { falt: '532', niva: 'transaktion', utdrag: { namngivet: 'periodslutMot532' } },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 35; U 25.A-5 s. 43–44; U 25.A-5 s. 50–68; U 25.A-5 s. 82; U 25.A-5 s. 96; U 25.A-5 s. 131',
        citat: 'Validera att den uppmätta periodens slut senast är registrerings-/uppdateringstidpunkten enligt bilaga 2.',
        matrisId: 'KRAV-7A97273',
        matrisFalt: 'regel',
      },
      matrisId: ['KRAV-7A97273'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: '531',
    kod: 'E50',
    beskrivning: 'UTILTS-ERR med avvisningsorsak E50 i fält 531 för transaktionen (U 25.A-5 Bilaga 2 s. 130).',
  },
  alias: ['err:G2-S05-532'],
})
