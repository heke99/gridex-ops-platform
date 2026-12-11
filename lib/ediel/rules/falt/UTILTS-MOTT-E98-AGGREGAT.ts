// F-516-AGG: negativt aggregat ger UTILTS-ERR E98 (i dag APERAK 41/511a).
// Läge logg: ny skärpning; utfallet mäts innan UTILTS-ERR E98 sänds.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-E98-AGGREGAT',
  namn: 'Aggregerade energivärden har rätt tecken',
  beskrivning: 'Tecknet på energivolymen (fält 515, 516) kontrolleras för aggregerade värden; uttag och inmatning rapporteras teckenlöst. Negativt värde ger UTILTS-ERR med avvisningsorsak E98 (U 25.A-5 Bilaga 2 s. 132).',
  gor: 'Mäter negativa QTY+135/136 i mottagen E31, S03 och S05.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S03', 'S05'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '516', niva: 'transaktion', utdrag: { namngivet: 'negativKvantitet' }, koder: ['EJ_NEGATIV'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 132',
        citat: 'Energimängd (fält 515, 516) Kontrollera tecken på (energi-)volymen i E30 och för E98 SG11/QTY+135,136/C186/ aggregerade värden.',
        matrisId: 'U-K-132-1-13',
      },
      matrisId: ['U-K-132-1-13'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: '531', kod: 'E98', beskrivning: 'UTILTS-ERR med avvisningsorsak E98 i fält 531 för transaktionen.' },
  alias: ['err:F-516-AGG'],
})
