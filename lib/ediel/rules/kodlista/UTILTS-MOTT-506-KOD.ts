// F-506 och E-UTILTS-KODLISTOR (506): produktkoden ur registret. Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-506-KOD',
  namn: 'Produkt (fält 506) har en giltig kod',
  beskrivning: 'SG5/LIN/C212/7140 ska vara en produktkod i U 25.A-5 Bilaga 1 s. 124.',
  gor: 'Ger ERC 42 med A904 506 för transaktionen när produktkoden inte finns i kodlistan.',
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
        falt: '506',
        niva: 'transaktion',
        utdrag: {
          segment: 'LIN',
          element: 3,
          komponent: 0,
        },
        koder: [
          '8716867000016',
          '8716867000023',
          '8716867000030',
          '8716867000047',
          '8716867000054',
          '8716867000061',
          '8716867000078',
          '8716867000085',
          '8716867000139',
          '8716867000146',
          '5410000100016',
          '7331507000013',
          '7331507000020',
          '7331507000051',
        ],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 124',
        citat: '…Säljare, Systemansvarig SG5/NAD/C082/1131 262, 510, 524, SVK 525, 526 SG5/NAD/C082/3055 262, 510, 524, 260 525, 526 SG5/LIN/C212/7140 506 Produkt id 8716867000016 (power active) 8716867000023 (power reactive) 8716867000030 (energy active) 8716867000047 (energy reactive) 8716867000054 (connection cap…',
        matrisId: 'U35-K063',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25.A-5 s. 56; U 25.A-5 s. 124; U 25.A-5 s. 130–133',
          citat: 'Metering grid area not SG5/LOC+232, 233,239/C517/3225 identifiable Produkt id (fält 506) Kontrollera att produkt id stämmer mot masterdata E29 SG5/LIN/C212/7140 (strukturinformation).',
          matrisId: 'FK-U-F-056-1-06/E31',
        },
      ],
      matrisId: [
        'U35-K063',
        'FK-U-F-056-1-06/E31',
        'FK-U-F-056-1-06/E66',
        'FK-U-F-051-1-15/S02',
        'FK-U-F-051-1-15/S03',
        'FK-U-F-056-1-06/S05',
        'FK-U-F-056-1-06/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 506 för transaktionen.',
  },
})
