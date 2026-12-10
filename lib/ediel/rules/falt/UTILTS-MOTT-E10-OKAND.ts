// F-E10: okänd anläggning i S02/S07 ger UTILTS-ERR E10 (i dag prövas E10 bara för E30 och E66).
// Läge logg: ny skärpning; utfallet mäts i runtime.regelMatning innan regeln blir aktiv.
// Regeln är data; registerKontroll.ts läser matchningen enligt params.utdrag (anlaggningKand).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-E10-OKAND',
  namn: 'Anläggningen (fält 209) är känd i S02 och S07',
  beskrivning:
    'Giltigt format men eget objekt saknas eller stämmer ej inom eget nätområde ger UTILTS-ERR med avvisningsorsak E10 (U 25.A-5 s. 130; TGT 6.0.6 U1.2.2).',
  gor: 'Ger UTILTS-ERR E10 för transaktionen när matchningen anger att LOC+172 inte är en känd anläggning.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['S02', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: { falt: '209', niva: 'transaktion', utdrag: { namngivet: 'anlaggningKand' }, koder: ['KAND'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'UTILTS-APERAK-anvisning 25.A-5',
        avsnitt: 's. 130',
        citat: 'E10 Metering point not identifiable',
        matrisId: 'UTILTS-V36-CHK-E10',
      },
      matrisId: ['UTILTS-V36-CHK-E10', 'OBJ-PROV-U1.2.2'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: '531',
    kod: 'E10',
    beskrivning: 'UTILTS-ERR med avvisningsorsak E10 i fält 531 för transaktionen (U 25.A-5 Bilaga 2 s. 130).',
  },
  alias: ['err:F-E10'],
})
