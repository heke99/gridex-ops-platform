// G2-UTILTS-508-UPPLOSNING: paren ur registret. Läge logg. Att perioden delas jämnt prövas inte här.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-508-PAR',
  namn: 'Upplösning (fält 508) passar formatet',
  beskrivning: 'DTM+354/C507/2380 är 1 när 2379 är 801, 802 eller 804 och 15 eller 60 när 2379 är 806 (U 25.A-5 Bilaga 1 s. 125).',
  gor: 'Ger ERC 42 med A904 508 för transaktionen när värde och format i DTM+354 inte hör ihop.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S03', 'S05', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'tillatnaPar',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '508',
        niva: 'transaktion',
        utdrag: {
          namngivet: 'upplosning',
        },
        par: [
          ['801', '1'],
          ['802', '1'],
          ['804', '1'],
          ['806', '15'],
          ['806', '60'],
        ],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 56; U 25.A-5 s. 125; U 25.A-5 s. 130–133',
        citat: 'SG5/DTM+324/C507/2379 245 719 SG5/DTM+354/C507/2005 508 (om möjligt) 354 SG5/DTM+354/C507/2380 508 Upplösning 1 om 2379 = 801, 802, 804 2379 = 801 och 804 är endast tillåtna efter 1519, 60 om 2379 = 806 överenskommelse.',
        matrisId: 'FK-U-F-056-1-08/E31',
      },
      matrisId: [
        'FK-U-F-056-1-08/E31',
        'FK-U-F-056-1-11/E31',
        'FK-U-F-056-1-11/E66',
        'FK-U-F-051-1-19/S03',
        'FK-U-F-056-1-11/S05',
        'FK-U-F-056-1-11/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 508 för transaktionen.',
  },
})
