// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-222-KOD',
  namn: 'PRODAT 222: rapporteringsfrekvens ur kodlistan vid mottagning',
  beskrivning: 'Rapporteringsfrekvens (222) i ett mottaget PRODAT ska vara D, W, M, Q eller Y (Bilaga 4). Fel innehåll ger ERC 42 med A904 222.',
  gor: 'Prövar varje mottaget 222 i första registret mot kodlistan.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04', 'PRODAT Z06', 'PRODAT Z10', 'PRODAT Z14'],
    varianter: ['Z04-Z25', 'Z04A', 'Z04C', 'Z04D', 'Z04L', 'Z04LK', 'Z06E', 'Z06F', 'Z06G', 'Z10M', 'Z14V', 'Z14VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '222', plats: 'CCI+Z12/CAV:3', tillatna: ['D', 'W', 'M', 'Q', 'Y'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 59; P 26.A r4 s. 20; P 26.A r4 s. 65; P 26.A r4 s. 53; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Description C889 CHARACTERISTIC M M VALUE 7111 Characteristic value, D an..3 X coded 1131 Code list qualifier X an..3 3055 Code list responsible D an..3 X agency, coded 7110 Characteristic value D an..35 R Rapporteringsfrekvens, fält 222 D Dygn W Vecka M Månad Q Kvartal Y År 7110 Characteristic value X an..35 Exempel:',
        matrisId: 'FK-PF-Z04-Z25-222',
      },
      matrisId: [
        'FK-PF-Z04-Z25-222',
        'FK-PF-Z04A-222',
        'FK-PF-Z04C-222',
        'FK-PF-Z04D-222',
        'FK-PF-Z04L-222',
        'FK-PF-Z04LK-222',
        'FK-PF-Z06E-222',
        'FK-PF-Z06F-222',
        'FK-PF-Z06G-222',
        'FK-PF-Z10M-222',
        'FK-PF-Z14V-222',
        'FK-PF-Z14VH-222',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 222: Felaktigt Rapporteringsfrekvens <värde>' },
  alias: ['err:V2-KODLISTA-MOTT', 'err:V2-Z14-MOTT'],
})
