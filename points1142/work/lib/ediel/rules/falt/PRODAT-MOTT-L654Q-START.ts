// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-L654Q-START',
  namn: 'PRODAT 242: L654Q används från 2026-10-01',
  beskrivning: 'Produktkoden L654Q (industriförbrukning över 50 MW) börjar användas 2026-10-01. För tidigare användning är produkten otillåten.',
  gor: 'Jämför objektets avsedda datum (216, 210 eller 205) med produktens startdatum.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04', 'PRODAT Z06', 'PRODAT Z10'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'produktFranDatum' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: null,
      params: { falt: '242', plats: 'CCI+Z14/CAV:3', fran: { L654Q: '2026-10-01' } },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'P 26.A r4',
        avsnitt: 'P 26.A r4 s. 71; P 26.A r4 s. 8; P 26.A r4 s. 124; P 27.A r1 §2.6 s. 71–72 (jämfört med P 26.A r4 i omgång 20)',
        citat: 'Z31, Z32 settlement Giltiga koder se tabell vid segmentbeskrivningen ovan (el), 6109, 242 Product (code/type) Produktkod 6113 (naturgas) Product identification 506 Produkt id (Energiprodukt) Giltig kod: | P 27.A r1 s. 71: "DE 7110: Produktkod"; "L639Q Uppmätt förbr. NA, BR Vanlig kvartsmätt Z04 (kvart) Z32"; "L917 Slutliga andelstal per Månadsavräknad Z01 Z31"; s. 72: "L653Q Energilager Z04 (kvart) Z32 B25". Kodtabellen är densamma som i P 26.A r4 utom radbrytning och fotnotsnummer.',
        matrisId: 'P26-R4-Z06-F242-L654Q',
      },
      matrisId: [
        'P26-R4-Z06-F242-L654Q',
        'L654Q-2026-10-CUTOVER',
        'V16-Z06F-DATUM-L654Q-DAGEN-FORE',
        'V16-Z06G-DATUM-L654Q-DAGEN-FORE',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 242: Felaktigt Produktkod <värde>' },
  alias: ['err:C2-L654Q'],
})
