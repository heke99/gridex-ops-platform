// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-SAND-Z13-506-KOD',
  namn: 'Z13 506: giltig kod när Gridex bygger meddelandet',
  beskrivning: 'Fält 506 i egen Z13 ska ha en giltig kod (8716867000030) när meddelandet byggs (P 26.A r4 §2.6; Bilaga 4 s. 123–124).',
  gor: 'Prövar CCI+Z14/CAV:4 i det byggda meddelandet.',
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
      params: { falt: '506', plats: 'CCI+Z14/CAV:4', tillatna: ['8716867000030'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 77; P 26.A r4 s. 21; P 26.A r4 s. 70; P 26.A r4 s. 124; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Z31, Z32 settlement Giltiga koder se tabell vid segmentbeskrivningen ovan (el), 6109, 242 Product (code/type) Produktkod 6113 (naturgas) Product identification 506 Produkt id (Energiprodukt) Giltig kod:',
        matrisId: 'FK-PF-Z13V-506',
      },
      matrisId: ['FK-PF-Z13V-506', 'FK-PF-Z13VH-506'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '506', plats: 'CCI+Z14/CAV:4', tillatna: ['8716867000030'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 21 (§2.2); P 27.A r1 s. 21; P 27.A r1 s. 70; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: 'läggningar) Product identification Produkt id Avser ”Energiprodukt”. Anges i Z13 och Z14, 506 - - - - - - - - - R D - - (Energy product) (Energiprodukt) utom i Z14N. Party connected to 310 Kundstatus - - - - D D - D - - - - - Fältet används endast i anslutnin',
        matrisId: 'FK-P27-PF-Z13V-506',
      },
      matrisId: ['FK-P27-PF-Z13V-506', 'FK-P27-PF-Z13VH-506'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 506: Motparten avvisar en ogiltig kod' },
  alias: ['err:V2-SEND-KODLISTA'],
})
