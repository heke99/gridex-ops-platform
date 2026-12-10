// F-ERR-531 (del: E47): avvisningsorsaken E47 genererades aldrig. Avtalsstarten i S02 ska
// motsvara ett eget pågående leverantörsbyte. Läge logg: ny skärpning; utfallet mäts innan
// UTILTS-ERR E47 sänds. (E87→E10 följer kontrollordningen i beslut R-UTILTS-531-001.)
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-E47-BYTE',
  namn: 'Avtalsstarten motsvarar ett pågående leverantörsbyte',
  beskrivning: 'Avtal, startdatum (fält 210, SG5/DTM+324) kontrolleras mot att det finns ett leverantörsbyte på angivet datum; annars UTILTS-ERR med avvisningsorsak E47 (U 25.A-5 Bilaga 2 s. 130–132).',
  gor: 'Jämför S02-transaktionens periodstart med startdagen för den matchade egna leveransen.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['S02'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '210', niva: 'transaktion', utdrag: { namngivet: 'pagaendeByte' }, koder: ['BYTE'] },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'Bilaga 2 s. 130–132 | citatets läge: 97210ae7-261001_Ediel_UTILTS-APERAK_Anvi PDF-s. 131',
        citat: 'Avtal, startdatum (fält 210) Kontrollera att det finns ett leverantörsbyte på angivet E47 SG5/DTM+324/C507/2380 datum No ongoing switch for metering point',
        matrisId: 'V36-AC-F531-E47',
      },
      matrisId: ['V36-AC-F531-E47', 'V33-AC-F531-E47'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: '531', kod: 'E47', beskrivning: 'UTILTS-ERR med avvisningsorsak E47 i fält 531 för transaktionen.' },
  alias: ['err:F-ERR-531'],
})
