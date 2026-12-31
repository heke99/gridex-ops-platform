// G2-206-OFFSET: svensk avsändare (NAD+MS med Ediel-id SVK/260) anger +0100 i DTM+735.
// Mättes i läge logg till och med 2026-12-30. Aktiv därefter: källan är entydig (SIM-11).
// Regeln är data; registerKontroll.ts läser offseten enligt params.utdrag (svenskAvsandareOffset).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-206-SVENSK-OFFSET',
  namn: 'Tidzon (fält 206) är +0100 för svensk avsändare',
  beskrivning:
    'Svensk UTILTS använder fast +0100 hela året; annan offset får bara förekomma i meddelanden från andra länder (U 25.A-5 s. 54, s. 122). Avsändare med Ediel-id (SVK/260) i NAD+MS är svensk; en annan offset ger 42/206.',
  gor: 'Ger ERC 42 med A904 206 när en svensk avsändare anger annan offset än +0100 i DTM+735.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['UTILTS'],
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
      giltigTill: '2026-12-30',
      params: {
        falt: '206',
        niva: 'huvud',
        utdrag: {
          namngivet: 'svenskAvsandareOffset',
        },
        koder: ['+0100'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 54; U 25.A-5 s. 122',
        citat:
          'DTM+735/C507/2380 206 Tidzon +0100 +0100 gäller endast samma tidzon som Sverige, i meddelanden från andra länder kan annan tidzon (offset till UTC) förekomma.',
        matrisId: 'FK-U-F-054-1-06/E66',
      },
      matrisId: [
        'FK-U-F-050-1-11/S02',
        'FK-U-F-050-1-11/S03',
        'FK-U-F-054-1-06/E31',
        'FK-U-F-054-1-06/E66',
        'FK-U-F-054-1-06/S05',
        'FK-U-F-054-1-06/S07',
        'FK-U-F-066-1-11/ERR',
      ],
      lage: 'logg',
    },
    {
      giltigFran: '2026-12-31',
      giltigTill: null,
      params: {
        falt: '206',
        niva: 'huvud',
        utdrag: {
          namngivet: 'svenskAvsandareOffset',
        },
        koder: ['+0100'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 54; U 25.A-5 s. 122',
        citat:
          'DTM+735/C507/2380 206 Tidzon +0100 +0100 gäller endast samma tidzon som Sverige, i meddelanden från andra länder kan annan tidzon (offset till UTC) förekomma.',
        matrisId: 'FK-U-F-054-1-06/E66',
      },
      matrisId: [
        'FK-U-F-050-1-11/S02',
        'FK-U-F-050-1-11/S03',
        'FK-U-F-054-1-06/E31',
        'FK-U-F-054-1-06/E66',
        'FK-U-F-054-1-06/S05',
        'FK-U-F-054-1-06/S07',
        'FK-U-F-066-1-11/ERR',
      ],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 206.',
  },
  alias: ['err:G2-206-OFFSET'],
})
