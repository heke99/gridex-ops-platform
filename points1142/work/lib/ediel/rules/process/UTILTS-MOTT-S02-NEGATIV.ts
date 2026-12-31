// G2-S02-BILATERAL-DRIFTVAL: negativt värde i 515 i S02. Tillfälligt driftval (Svk31):
// kvitteras utan felkod, prognosen blir inte gällande och larm går. Läge logg: mäts först.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-S02-NEGATIV',
  namn: 'S02 innehåller inga negativa värden',
  beskrivning: 'Negativa värden ska inte förekomma i S02. Tillfälligt driftval: ett negativt värde i 515 kvitteras utan felkod, prognosen blir inte gällande och larm går (Svk31; H 26B s. 139–140).',
  gor: 'Mäter negativa QTY-värden i mottagen S02.',
  kategori: 'process',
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
      params: { falt: '515', niva: 'transaktion', utdrag: { namngivet: 'negativKvantitet' }, koder: ['EJ_NEGATIV'] },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken 26B; U 25.A-5',
        avsnitt: 'H s. 135, 141–142; U s. 132',
        citat: 'tillfälligt driftval: ett negativt värde i 515 och S02 för dygnsavräknad anläggning utan bilateral överenskommelse kvitteras utan felkod, prognosen blir inte gällande och larm går',
        matrisId: 'Svk31',
        matrisFalt: 'regel',
      },
      matrisId: ['Svk31'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen felkod; prognosen blir inte gällande och larm går (Svk31).' },
  alias: ['err:G2-S02-BILATERAL-DRIFTVAL'],
})
