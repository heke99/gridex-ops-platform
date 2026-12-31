// E-A903-KODER (energiprodukt 506): hållningen före TGT behålls, men operatörens beslut
// bygger APERAK ur regelns vidFel (operatorEnergyProductAperakErrors). Läge manuell:
// utfallet mäts och styr ingen automatisk kvittens.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-506-FEL',
  namn: 'PRODAT 506: energiprodukten är en GS1-kod',
  beskrivning: 'Mottaget Z14V/Z14VH med felaktigt Produkt id (Energiprodukt) ger ERC 42 med A904 506 (P 26.A r4 s. 21, 70, 124).',
  gor: 'Prövar att energiprodukten i CCI+Z14 är en 13-siffrig GS1-kod.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z14'],
    varianter: ['Z14V', 'Z14VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'monster' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '506', plats: 'CCI+Z14/CAV:4', monster: '^[0-9]{13}$' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 77; P 26.A r4 s. 21; P 26.A r4 s. 70; P 26.A r4 s. 124; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Product identification 506 Produkt id (Energiprodukt)',
        matrisId: 'FK-PF-Z14V-506',
      },
      matrisId: ['FK-PF-Z14V-506', 'FK-PF-Z14VH-506'],
      lage: 'manuell',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '506', plats: 'CCI+Z14/CAV:4', monster: '^[0-9]{13}$' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 21 (§2.2); P 27.A r1 s. 21; P 27.A r1 s. 70; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: 'Product identification Produkt id Avser ”Energiprodukt”',
        matrisId: 'FK-P27-PF-Z14V-506',
      },
      matrisId: ['FK-P27-PF-Z14V-506', 'FK-P27-PF-Z14VH-506'],
      lage: 'manuell',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 506: Felaktigt Produkt id (Energiprodukt) <värde>' },
  alias: ['err:E-A903-KODER'],
})
