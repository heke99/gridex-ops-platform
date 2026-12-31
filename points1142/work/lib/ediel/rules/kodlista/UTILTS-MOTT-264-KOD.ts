// F-264 och E-UTILTS-KODLISTOR (264): enhetens kodlista ur registret. Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-264-KOD',
  namn: 'Enhet (fält 264) har en giltig kod',
  beskrivning: 'SG5/MEA+AAZ/C174/6411 ska vara en enhet i U 25.A-5 Bilaga 1 s. 126. Ogiltig enhet ger APERAK 42/264 med felvärdet; UTILTS-ERR E73 gäller bara enhet mot masterdata.',
  gor: 'Ger ERC 42 med A904 264 för transaktionen när enheten inte finns i kodlistan.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S05', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'kodlista',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '264',
        niva: 'transaktion',
        utdrag: {
          segment: 'MEA',
          kval: {
            element: 1,
            komponent: 0,
            varde: 'AAZ',
          },
          element: 3,
          komponent: 0,
          del: 'huvud',
        },
        koder: [
          'KWH',
          'KVR',
          'KVA',
          'KWT',
          'MAW',
          '3B',
          'GWH',
          'K3',
          'MWH',
          'E08',
          'MQH',
          'MTQ',
          'E46',
          'D90',
          'P1',
          'HTZ',
        ],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 126',
        citat: '…k E10, E14, E16, E18, E29, E47, E49, E50, E51, E55, E61, E62, E73, E87, E90, E97, E98 SG5/STS+E01/C556/3055 531 260 SG5/MEA/6311 264 AAZ SG5/MEA/C174/6411 264 Enhet KWH, KVR, KVA, KWT, MAW, 3B, GWH, K3, MWH, E08, MQH, MTQ, E46, D90, P1, HTZ SG6/RFF/C506/1153 503 Referens till meddelandetyp E30, E31,…',
        matrisId: 'U35-K075',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25.A-5 s. 57; U 25.A-5 s. 126; U 25.A-5 s. 130–133',
          citat: '264 Unit measurement Enhet - R R D D R Ange enhet för hela transaktionen.',
          matrisId: 'FK-U-F-057-1-04/E31',
        },
      ],
      matrisId: [
        'U35-K075',
        'FK-U-F-057-1-04/E31',
        'FK-U-F-057-1-04/E66',
        'FK-U-F-052-1-04/S02',
        'FK-U-F-052-1-04/S03',
        'FK-U-F-057-1-04/S05',
        'FK-U-F-057-1-04/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 264 för transaktionen.',
  },
})
