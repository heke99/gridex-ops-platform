// G2-S02-AVTAL: S02 utan registrerad bilateral överenskommelse med avsändaren.
// Beslut E31: kvitteras tekniskt positivt, prognosen hålls i karantän och larm går.
// Överenskommelsen förhämtas asynkront ur tenant_bilateral_agreements (lib/ediel/utilts/bilateralaAvtal.ts).
// Läge logg: utfallet mäts innan karantänen blir aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-S02-AVTAL',
  namn: 'S02 kräver en registrerad bilateral överenskommelse',
  beskrivning: 'S02 utan överenskommelse kvitteras tekniskt positivt, prognosen läggs i karantän utan att bli gällande och larm går (beslut E31; källan säger att S02 utan överenskommelse troligen avvisas, Svk31).',
  gor: 'Läser den förhämtade överenskommelsen (capability utilts_s02) med avsändaren och mäter S02 utan överenskommelse.',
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
      params: { falt: '207', niva: 'huvud', utdrag: { namngivet: 'bilateraltAvtal' }, koder: ['AVTAL'] },
      sakerhet: 'GRIDEX',
      kalla: {
        dokument: 'Gridex beslut 2026-12-05',
        avsnitt: 'E31',
        citat: 'S02 för dygnsavräknad anläggning utan överenskommelse kvitteras tekniskt positivt enligt profilen, prognosen läggs i karantän utan att bli gällande och larm går.',
        matrisId: 'E31',
        matrisFalt: 'regel',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken 26B; U 25.A-5',
          avsnitt: 'H s. 135, 141–142; U s. 132',
          citat: 'Finns inte en sådan överenskommelse kommer ett eventuellt meddelande troligen avvisas med negativt APERAK av mottagaren.',
          matrisId: 'Svk31',
        },
      ],
      matrisId: ['E31', 'Svk31'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Positiv APERAK; prognosen hålls i karantän och larm går (beslut E31).' },
  alias: ['err:G2-S02-AVTAL'],
})
