"""Rättelserna i omgång 21 (regelmatris v56). Anropas av bygg_v56.py på den låsta v55-matrisen.

Varje ändring loggas med fynd-id, motiv, källa och citat i ANDRINGAR_v56.tsv. Citaten är ordagranna utdrag som redan finns i
repot: i matrisens egna rader (rad-id anges i motivet) eller i ../bilagor/B7_Forfattningar.md. Källan vinner; där källtexten inte
finns i repot är raden inte ändrad utan listad i GRANSKNING_v56.md.
"""
import json
import re
from collections import OrderedDict

from v55_gemensamt import Fel, hamta, kräv, satt, textfalt  # noqa: F401

FYND = OrderedDict([
    ('Ä4', 'Ägarbeslut 2026-12-10 (Ä4): Z04A-BILAT-CLARIFICATION delas i anvisning till och med 2027-06-30 och sistahand från 2027-07-01.'),
    ('Ä12', 'Ägarbeslut 2026-12-10 (Ä12): områdesprövningen av fält 260 för anvisad leverantör gäller även april–juni 2027; '
            '"tas alltid emot" och B4-grunden rättade.'),
    ('6B-01', 'Saknat fält 313 (BGM/4343) i UTILTS är inget fel: ingen avvisning och ingen 41/313 (T 24.A r7 §2.2 s. 18; Svk4; '
              'V33-AK-HEAD-313-ABSENT).'),
    ('6B-02', 'Citatet för fält 502 (MKS/C332/3496) avsåg fält 202; bytt mot citat för 502.'),
    ('6B-03', 'Avhugget citat för fält 312 och UNH/S009-element utan fältnummer; citatet är fullständigt och gäller bara 0057/312.'),
    ('6B-04', 'Fält 513: kodlistan E17–E20 står i U Bilaga 1 s. 127 (som i FK-U-F-057-1-06); "ingen kodkontroll" rättad.'),
    ('6B-05', 'Fält 309: kodlistan E26, E27, E28 står i U Bilaga 1 s. 128; "ingen kodkontroll" rättad.'),
    ('6B-06', 'V33-AK-HEAD-313-WRONG: citatet avsåg APERAK:s huvud; citat för 313 (AB, NA) och INCORRECT DATA tillagt.'),
    ('6B-07', 'E14: citat ur U Bilaga 2 (E10 och E50) tillagt.'),
    ('6A-01', 'BD-01 och Svk13: kalla_dokument och kalla_sida stämmer med citatet (T 24.A r7, P 26.A r4).'),
    ('6A-02', 'R-Z13V-X-001: inaktuell text om kodens deadlineSource struken ur regeln.'),
    ('C-1', 'Mottagningsraderna för APERAK-versionen 2027-04-01–04-14 hade sändtext i kolumnerna.'),
    ('C-4', 'VE-02 delad: ellagen 6 kap. 3 och 3 a §§ till och med 2026-12-31, elmarknadslagen 10 kap. 3–4 §§ från 2027-01-01.'),
    ('C-5', 'DGI-PROFILE: avkortat förväntat beteende och testfall skrivna ut i sin helhet.'),
    ('D-5', 'FK-AP-PRODAT-UNH0057 slutar 2027-03-31 och har utgåvan 26.A r4; 27.A täcks av P27-AP-UNH0057.'),
    ('D-9', 'V48-U02: sakerhet_grund anger ägarbeslutet 2026-12-10 (Ä13), granskare E:s E-4.'),
])

# Källor och citat. Varje citat är hämtat ordagrant ur den rad eller bilaga som anges.
K56 = {
    'Ä4': ('Ägarbeslut 2026-12-10 (Ä4, AGARBESLUT_v55.md); SFS 2026:1282 1 §',
           'Ägarbeslut 2026-12-10, Ä4: "Slutdatum 2027-06-30 för Z04A-BILAT-CLARIFICATION." SFS 2026:1282 1 §: "Elmarknadslagen '
           '(2026:1281) träder i kraft den 1 juli 2027 i fråga om 11 kap. 26-33 §§ och 12 kap. 4-6 §§ och i övrigt den 1 januari 2027."'),
    'Ä12': ('Ägarbeslut 2026-12-10 (Ä12, AGARBESLUT_v55.md); P 26.A r4 och P 27.A r1 Bilaga 4 s. 125',
            'Ägarbeslut 2026-12-10, Ä12: "Följ källan: områdesprövningen av fält 260 för anvisad leverantör i Z04A gäller även '
            'april–juni 2027. Beslut B4 (2026-12-07) ändras på den punkten; bara sistahandsleverantörens roll prövas först från '
            '2027-07-01." P 26.A r4 Bilaga 4 s. 125, fält 260: "Z04A - giltigt omr.id där leverantören är anvisad leverantör"; '
            'P 27.A r1 s. 125: "Z04A - giltigt omr.id där leverantören är anvisad leverantör / sistahandsleverantör".'),
    'T22_313': ('T 24.A r7 §2.2 s. 18; U 25.A-5 §3.9 s. 72 (citat ur raderna V33-AK-HEAD-313-ABSENT och FK-U-F-050-1-09/S02)',
                'T 24.A r7 §2.2 s. 18: "En utelämnad begäran om APERAK ska inte behandlas som ett fel." U 25-A-5 §3.9 s. 72: "Koden '
                '”NA” ska dock vara möjlig att ta emot, ett meddelande med koden ”NA” får inte avvisas."'),
    'U502_51': ('U 25.A-5 s. 51 och Bilaga 1 s. 122 (citat ur raderna R-S02-501-003 och FK-U-F-051-1-03/S02)',
                'U 25.A-5 s. 51: "502 Phase/Domain Skede R R R Aktuellt skede = planning, se kod i MKS"; Bilaga 1 s. 122: '
                '"MKS/C332/3496 502 Skede E02, E03, E04 MKS/C332/3055 502 260"'),
    'U502_54': ('U 25.A-5 s. 54 och Bilaga 1 s. 122 (citat ur raderna U35-0386 och FK-U-F-054-1-07/E31)',
                'U 25.A-5 s. 54: "502 Phase/Domain Skede R R R R R R Aktuellt skede, se kod i MKS MKS/C332/3496"; Bilaga 1 s. 122: '
                '"MKS/C332/3496 502 Skede E02, E03, E04 MKS/C332/3055 502 260"'),
    'U312': ('U 25.A-5 Bilaga 1 s. 121–122 (citat ur raderna U-K-121-1-08 och U35-B01)',
             'U 25.A-5 Bilaga 1 s. 121–122: "UNH/S009/0057 312 Version E5SE5A Aktuell samt föregående version (under en övergångstid '
             'på två veckor) är tillåtet."'),
    'U513': ('U 25.A-5 Bilaga 1 s. 127 (citat ur raden FK-U-F-057-1-06/E66)',
             'U 25.A-5 Bilaga 1 s. 127: "SG7/CAV/C889/7111 254 Avräkningsmetod E01, E02 om CCI/C240/7037 = E02 513 Typ av anläggning(ar) '
             'E17, E18, E19, E20 om CCI/C240/7037 = E12 SG7/CAV/C889/3055 254 eller 513 260 om CCI/C240/7037 = E02 eller E12"'),
    'U309': ('U 25.A-5 Bilaga 1 s. 128 (citat ur raderna U-K-128-1-21 och U35-K032)',
             'U 25.A-5 Bilaga 1 s. 128: "SG12/CCI/C240/7037 309 (om möjligt) E22 SG12/CCI/C240/3055 309 260 SG12/CAV/C889/7111 309 '
             'Mätaravläsare E26, E27, E28"'),
    'U313_WRONG': ('U 25.A-5 Bilaga 1 s. 122, §5.3 s. 113 och §5.5 s. 118 (citat ur raderna V43-REQ-F17, RU-04 och V15-U-E66-BPI-RAD)',
                   'Bilaga 1 s. 122: "BGM/4343 313 Kvittensbegäran AB, NA"; s. 113: "Dokumentnamn, fält A202 R 312 Acknowledgement '
                   'message (positiv) 313 Application error message (negativ)"; s. 118: "42 ska beskrivning alltid vara ”INCORRECT DATA '
                   'XXX” där XXX motsvarar det felaktiga fältets innehåll."'),
    'U_E14': ('U 25.A-5 Bilaga 2 s. 130–131 (citat ur raderna V35-AK-AREA och RU-05-SVAR)',
              'Bilaga 2 s. 130: "Anläggningsid (fält 209) Kontrollera att anläggningen/reglerobjektet är känd ... E10 Metering point not '
              'identifiable"; Bilaga 2 s. 130–131: "Felkoden används också för fallet att anläggningen är känd, men perioden är fel." (E50)'),
    'T14': ('T 24.A r7 §1.4 s. 4',
            '"... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två '
            'veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen."'),
    'SVK13': ('P 26.A r4 §2.6 s. 43; T 24.A r7 §1.4 s. 4; P 26.A r4 §3.3 s. 96 (radens eget citat)',
              'P 26.A r4 §2.6 s. 43: "Version, fält 312: E2SE6B (naturgasmarknaden) eller E2SE6A (elmarknaden)"; T 24.A r7 §1.4 s. 4: "två '
              'veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen."'),
    'H_Z14': ('EIFS 2025:1 12 kap. 10 §; H 26B §10.2.1 tryckt s. 194 (radens eget citat)',
              'H 26B §10.2.1 tryckt s. 194 (PDF 195), tabellraderna Z14 V, VH och N: ”Inom 21 dagar.”'),
    'P27_AP': ('P 26.A r4 §3.5 s. 99; T 24.A r7 §1.4 s. 4; P 27.A r1 s. 99 (rad P27-AP-UNH0057)',
               'P 26.A r4 §3.5 s. 99: "0057 Association assigned R an..6 R E2SE6B (naturgasmarknaden) code eller E2SE6A (elmarknaden)"; '
               'T 24.A r7 §1.4 s. 4: "två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående '
               'giltiga anvisningen."; P27-AP-UNH0057: "Ange APERAK:D:96A:UN:E2SE7A i utgående 27.A-profil."'),
    'ELLAG': ('Ellag (1997:857) 6 kap. 3 § och 3 a §; Elmarknadslag (2026:1281) 10 kap. 3–4 §§; SFS 2026:1282 1–2 §§ '
              '(../bilagor/B7_Forfattningar.md, avsnitt C och D, och radens eget citat)',
              'Ellagen 6 kap. 3 §: "administratörer av mätuppgifter, med undantag för vad som anges i artikel 5.3, [...] '
              'mätpunktsadministratörer, [...] leverantörer av uppgiftstillgång, och [...] tillståndsadministratörer"; 6 kap. 3 a §: "Ett '
              'nätföretag ska på begäran av en elproducent rapportera resultaten av de mätningar som görs enligt 1 § till ett företag som '
              'elproducenten har utsett."; SFS 2026:1282: "Elmarknadslagen (2026:1281) träder i kraft den 1 juli 2027 i fråga om 11 kap. '
              '26-33 §§ och 12 kap. 4-6 §§ och i övrigt den 1 januari 2027." / "Genom denna lag upphävs ellagen (1997:857)."'),
    'DGI': ('P 26.A r4; P 27.A r1 (radens egen regeltext och kolumnen Förväntat utfall)',
            'Kolumnen Förväntat utfall: "Använd 23-DGI-PRODAT och E2SE6A enligt 26.A. Från 1 april 2027 används E2SE7A enligt 27.A."'),
    'Ä13': ('Ägarbeslut 2026-12-10 (Ä13, AGARBESLUT_v55.md)', 'Ägarbeslut 2026-12-10, Ä13: "`V48-U02` gäller från 2027-04-01."'),
}


class Logg56:
    """Ändringsposter i omgång 21: en post per (rad, fält). Raden får fynd-id:t i andringar_v56."""

    def __init__(self):
        self.poster = []
        self.index = {}

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel):
        gammalt = hamta(rad, falt)
        if gammalt == nytt:
            return False
        kräv(fynd in FYND, 'okänt fynd-id ' + fynd)
        kalla, citat = K56[kalla_nyckel]
        nyckel = (rad['id'], falt)
        kräv(nyckel not in self.index, 'två ändringar av samma fält: %s %s' % nyckel)
        post = OrderedDict([('rad_id', rad['id']), ('fynd_id', fynd), ('falt', falt), ('fore', gammalt), ('efter', nytt),
                            ('motiv', motiv), ('kalla', kalla), ('citat', citat)])
        satt(rad, falt, nytt)
        self.poster.append(post)
        self.index[nyckel] = post
        if fynd not in rad['andringar_v56']:
            rad['andringar_v56'].append(fynd)
        return True

    def ersatt(self, rad, monster, ersattning, fynd, motiv, kalla_nyckel, flaggor=0):
        rx = re.compile(monster, flaggor)
        antal = 0
        for f in textfalt(rad):
            v = hamta(rad, f)
            if not isinstance(v, str):
                continue
            nytt = rx.sub(ersattning, v)
            if nytt != v:
                # Flera ersättningar i samma fält slås ihop till en post.
                post = self.index.get((rad['id'], f))
                if post is not None:
                    kräv(post['fynd_id'] == fynd, 'fältet %s i %s ändras av två fynd' % (f, rad['id']))
                    satt(rad, f, nytt)
                    post['efter'] = nytt
                else:
                    self.andra(rad, f, nytt, fynd, motiv, kalla_nyckel)
                antal += 1
        return antal

    def ny_rad(self, ny, fynd, motiv, kalla_nyckel):
        kalla, citat = K56[kalla_nyckel]
        self.poster.append(OrderedDict([('rad_id', ny['id']), ('fynd_id', fynd), ('falt', '(ny rad)'), ('fore', None),
                                        ('efter', ny['regel']), ('motiv', motiv), ('kalla', kalla), ('citat', citat)]))


# Ä12: meningen som ersätter "tas alltid emot" i perioden till och med 2027-06-30.
A12 = ('fält 260 prövas ändå: områdes-id ska vara ett giltigt nätområde där mottagaren är anvisad leverantör, och fel ger ERC 42 med '
       'A904 260 (P 26.A r4 och P 27.A r1 Bilaga 4 s. 125; ägarbeslut 2026-12-10, Ä12)')
A12_RADER = ('MSG-P-Z04A', 'Z04AZ25-R-A-BIL', 'Z04AZ25-K-F260-A-ROLE', 'Z04A-BILATERAL', 'V32-AK-Z04A-OTHER-BILAT', 'Svk5',
             'V32-WIRE-SYN-P26-Z04A')
B4_GAMMAL = 'Ägarbeslut 2026-12-07 (fält 260 från 2027-07-01, enligt lagen).'
B4_NY = ('Ägarbeslut 2026-12-07, ändrat 2026-12-10 (Ä12): områdesprövningen av fält 260 för anvisad leverantör i Z04A gäller även '
         '2027-04-01–2027-06-30 (P27-PF-Z04A-260-TOM-2027-06-30); bara sistahandsleverantörens roll prövas först från 2027-07-01 '
         '(SFS 2026:1282 1 §).')
B4_RADER = ('P27-PF-Z04A-260', 'P27-PF-Z04A-260-SVAR', 'P27-PF-Z04A-260-LUCKA', 'V32-S-01-LUCKA', 'Z04A-P27-ACK')

NY313 = ('Saknas: inget fel; ingen avvisning och ingen 41/313, och kvittens sänds efter normal kontroll (T 24.A r7 §2.2 s. 18: "En '
         'utelämnad begäran om APERAK ska inte behandlas som ett fel."; Svk4; V33-AK-HEAD-313-ABSENT).')
RADER_313 = ('FK-U-F-050-1-09/S02', 'FK-U-F-050-1-09/S03', 'FK-U-F-054-1-04/E31', 'FK-U-F-054-1-04/E66', 'FK-U-F-054-1-04/S05',
             'FK-U-F-054-1-04/S07', 'FK-U-F-062-1-10/E73', 'FK-U-F-062-1-10/E74', 'FK-U-F-066-1-09/ERR')
CITAT_202 = 'BGM/C002/1001 202 Dokumentnamn'
RADER_312 = ('FK-U-F-050-1-05/S02', 'FK-U-F-050-1-05/S03', 'FK-U-F-053-1-05/E31', 'FK-U-F-053-1-05/E66', 'FK-U-F-053-1-05/S05',
             'FK-U-F-053-1-05/S07', 'FK-U-F-062-1-06/E73', 'FK-U-F-062-1-06/E74', 'U-K-121-1-08')
CITAT_312_AVHUGGET = ('UNH/S009/0065 - UTILTS UNH/S009/0052 - D UNH/S009/0054 - 02B UNH/S009/0051 - UN UNH/S009/0057 312 Version '
                      'E5SE5A Aktuell samt föregående version (under en UTILTS-APERAK Sida 121 av 135 Dokumentnamn:')


def galler_312(p):
    """Sant om raden gäller fält 312 (UNH/S009/0057), inte de andra UNH/S009-elementen eller BGM-dokumentnamnet 312."""
    return str(p['falt']) == '312' or p['id'] in ('U-K-121-1-08', 'U35-K121')


CITAT_312 = 'UNH/S009/0057 312 Version E5SE5A Aktuell samt föregående version (under en övergångstid på två veckor) är tillåtet.'


def kor(per_id, ut_lista):
    """Rättar raderna i per_id (id -> rad, samma objekt som i ut_lista). Returnerar loggen och de nya raderna (id före -> ny rad)."""
    logg = Logg56()
    nya_efter = OrderedDict()

    def rad(i):
        kräv(i in per_id, 'rad saknas: ' + i)
        return per_id[i]

    def kopia(p, ny_id, fynd):
        ny = json.loads(json.dumps(p))
        ny['id'] = ny_id
        ny['befintligt_id'] = ny_id
        ny['andringar_v56'] = [fynd]
        for k, v in list((ny.get('kolumner') or {}).items()):
            if v == p['id']:
                ny['kolumner'][k] = ny_id
        return ny

    # ---------------- Ä4: Z04A-BILAT-CLARIFICATION delas per period ----------------
    p = rad('Z04A-BILAT-CLARIFICATION')
    kräv(p['giltig_fran'] == '' and p['giltig_till'] == '' and 'Från 2027-07-01 används Z04A bara när sistahandsleverantören tar över'
         in p['regel'], 'Ä4: oväntad rad Z04A-BILAT-CLARIFICATION')
    ny = kopia(p, 'Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01', 'Ä4')
    BILAT_A = ('Z04A har CAV+Z26 och används vid anvisning till och med 2027-06-30; den får skickas tidigast dagen efter inflyttsdagen. '
               'Nätet ska enligt lag ha avtal med den anvisade leverantören. P 27.A §2.6 s. 66 ("I övrigt får koderna Z26 (Z04A) och E34 '
               '(Z06E) endast användas efter bilateral överenskommelse") anger inte om anvisning enligt lag kräver en separat '
               'överenskommelse. Enligt ägarens beslut modelleras lagkravet och bilaterala tekniska överenskommelser som separata '
               'uppgifter. Ett mottaget Z04A ger ingen avvisning för saknade förutsättningar hos mottagaren; ' + A12 + '. Perioden från '
               '2027-07-01 står i Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01.')
    BILAT_B = ('Från 2027-07-01 används Z04A (CAV+Z26) bara när sistahandsleverantören tar över. P 27.A §2.6 s. 66 ("I övrigt får '
               'koderna Z26 (Z04A) och E34 (Z06E) endast användas efter bilateral överenskommelse") anger inte om anvisning enligt lag '
               'kräver en separat överenskommelse. Enligt ägarens beslut modelleras lagkravet och bilaterala tekniska överenskommelser '
               'som separata uppgifter, och från 2027-07-01 avvisas ett Z04A när förutsättningarna saknas (kvittens enligt F-011).')
    citat = p['kalla_citat']
    delar = citat.split(' / ')
    kräv(len(delar) == 3 and delar[1].startswith('s.15') and delar[2].startswith('H:'), 'Ä4: oväntat citat')
    motiv_a = ('Ä4: raden beskrev både anvisning till och med 2027-06-30 och sistahand från 2027-07-01. Ägaren bekräftade slutdatum '
               '2027-06-30 (Ä4); delen från 2027-07-01 är en ny rad, Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01, så att inget av '
               'innehållet faller bort. Mottagningen i perioden följer Ä12 (fält 260 prövas för anvisad leverantör). Citatet för '
               'sistahand (P 27.A s. 15) står i den nya raden.')
    logg.andra(p, 'giltig_till', '2027-06-30', 'Ä4', motiv_a, 'Ä4')
    logg.andra(p, 'regel', BILAT_A, 'Ä4', motiv_a, 'Ä4')
    logg.andra(p, 'forvantat_beteende', 'Z04A: ' + BILAT_A, 'Ä4', motiv_a, 'Ä4')
    logg.andra(p, 'testfall', 'Indata: Z04A enligt Öppna källfrågor Z04A och Z25 rad 10, mottaget till och med 2027-06-30; förväntat: '
               + BILAT_A, 'Ä4', motiv_a, 'Ä4')
    logg.andra(p, 'kalla_citat', delar[0] + ' / ' + delar[2], 'Ä4', motiv_a, 'Ä4')
    logg.andra(p, 'sakerhet_grund', 'Ägarbeslut 2026-12-10 (Ä4): raden gäller till och med 2027-06-30; perioden från 2027-07-01 står i '
               'Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01. ' + p['sakerhet_grund'], 'Ä4', motiv_a, 'Ä4')
    ny['giltig_fran'] = '2027-07-01'
    ny['giltig_till'] = ''
    ny['regel'] = BILAT_B
    ny['forvantat_beteende'] = 'Z04A: ' + BILAT_B
    ny['testfall'] = 'Indata: Z04A enligt Öppna källfrågor Z04A och Z25 rad 10, mottaget från 2027-07-01; förväntat: ' + BILAT_B
    ny['kalla_citat'] = delar[0] + ' / ' + delar[1]
    ny['sakerhet_grund'] = ('Ägarbeslut 2026-12-10 (Ä4): delad ur Z04A-BILAT-CLARIFICATION, perioden från 2027-07-01. '
                            + ny['sakerhet_grund'])
    nya_efter.setdefault(p['id'], []).append(ny)
    logg.ny_rad(ny, 'Ä4', 'Ä4: delen från 2027-07-01 av Z04A-BILAT-CLARIFICATION (giltig_fran 2027-07-01, giltig_till tom). '
                'Fälten regel, forvantat_beteende, testfall, kalla_citat, sakerhet_grund, id, befintligt_id och kolumnen Rad-ID är '
                'skrivna för perioden; övriga fält är kopior.', 'Ä4')

    # ---------------- Ä12: "tas alltid emot" april–juni 2027 ----------------
    P1 = (r'(?P<m>[Mm]ottaget (?:Z04A|meddelande)) tas alltid emot och behandlas; ingen avvisning för saknade förutsättningar hos '
          r'mottagaren (?P<s>\(daterad regel med källa, Svk5, se Beslut 2026-12-05\))(?P<e> \([^()]*\))?')
    P1_NY = r'\g<m> tas emot och behandlas utan avvisning för saknade förutsättningar hos mottagaren \g<s>\g<e>; ' + A12
    TV = r'Tillfälligt val: Z04A tas alltid emot\.'
    TV_NY = ('Tillfälligt val: Z04A ger ingen avvisning för saknade förutsättningar hos mottagaren; fält 260 prövas för anvisad '
             'leverantör (Ä12).')
    motiv12 = ('Ä12: ägaren har beslutat (2026-12-10) att områdesprövningen av fält 260 för anvisad leverantör i Z04A följer källan '
               'och gäller även 2027-04-01–2027-06-30; bara sistahandsrollen prövas först från 2027-07-01. Raden sa att Z04A "tas alltid '
               'emot" i perioden utan att undanta fältfel i 260 (granskare C, C-2; granskare E). Ingen avvisning för saknade '
               'förutsättningar hos mottagaren står kvar.')
    for i in A12_RADER:
        p = rad(i)
        kräv(p['giltig_till'] == '2027-06-30', 'Ä12: %s gäller inte till och med 2027-06-30' % i)
        if i == 'Z04AZ25-K-F260-A-ROLE':
            utfall = ('ERC 42 med A904 260: området i fält 260 är inte ett nätområde där mottagaren är anvisad leverantör (P 26.A r4 och '
                      'P 27.A r1 Bilaga 4 s. 125; ägarbeslut 2026-12-10, Ä12). I övrigt ger saknade förutsättningar hos mottagaren '
                      'ingen avvisning (daterad regel med källa, Svk5, se Beslut 2026-12-05) (EIFS 2025:1 11 kap. 12 §; K-023, Q24). '
                      'Sistahandsrollen prövas först från 2027-07-01 (Z04AZ25-K-F260-A-ROLE-FRAN-2027-07-01); det som källan inte '
                      'anger för 2027 står i lucklistan L27-04.')
            indata = 'F260 är syntaktiskt treställig men området tillhör annan anvisad eller sistahandsleverantör.'
            m = motiv12 + ' Provets indata (området tillhör en annan leverantör) ger därför ERC 42 med A904 260 i perioden.'
            logg.andra(p, 'regel', 'Period till och med 2027-06-30 (anvisning): ' + utfall, 'Ä12', m, 'Ä12')
            logg.andra(p, 'forvantat_beteende', 'Z04A fält 208 – ' + indata + ' ⇒ ' + utfall, 'Ä12', m, 'Ä12')
            logg.andra(p, 'testfall', 'Indata: ' + indata + '; förväntat: ' + utfall, 'Ä12', m, 'Ä12')
            logg.andra(p, 'kolumner.Källutfall', utfall, 'Ä12', m, 'Ä12')
            logg.andra(p, 'kolumner.ERC', '42', 'Ä12', m, 'Ä12')
            continue
        if i == 'Svk5':
            gammal = 'och som alltid tas emot (H 26B §4.1.2 s. 74; SFS 2026:1282 1 § och 21 §).'
            ny_text = ('och som tas emot utan avvisning för saknade förutsättningar hos mottagaren (H 26B §4.1.2 s. 74; SFS 2026:1282 1 § '
                       'och 21 §); ' + A12 + '.')
            n = logg.ersatt(p, re.escape(gammal), ny_text.replace('\\', r'\\'), 'Ä12', motiv12, 'Ä12')
            kräv(n == 4, 'Ä12: Svk5 hade %d fält med "alltid tas emot"' % n)
            gammalt_krav = 'Z04A 2027-06-30 med fält 260 för ett nätområde där Gridex inte är sistahandsleverantör tas emot.'
            kräv(gammalt_krav in p['kolumner']['Testkrav'], 'Ä12: oväntat testkrav i Svk5')
            logg.andra(p, 'kolumner.Testkrav', p['kolumner']['Testkrav'].replace(
                gammalt_krav, 'Z04A 2027-06-30 med fält 260 för ett nätområde där Gridex är anvisad leverantör men inte '
                'sistahandsleverantör tas emot. Z04A 2027-06-30 med fält 260 för ett nätområde där Gridex inte är anvisad leverantör '
                'ger ERC 42 med A904 260 (Ä12).'), 'Ä12', motiv12, 'Ä12')
            continue
        n = logg.ersatt(p, P1, P1_NY, 'Ä12', motiv12, 'Ä12')
        n += logg.ersatt(p, TV, TV_NY, 'Ä12', motiv12, 'Ä12')
        kräv(n > 0, 'Ä12: ingen ändring i ' + i)
    for i in A12_RADER:
        t = json.dumps(rad(i), ensure_ascii=False)
        kräv('tas alltid emot' not in t and 'alltid tas emot' not in t and 'Rollbristen i 260' not in t, 'Ä12: kvar i ' + i)
        kräv('anvisad leverantör' in t and 'A904 260' in t, 'Ä12: prövningen saknas i ' + i)

    motiv_b4 = ('Ä12: grunden "fält 260 från 2027-07-01" (B4) är ändrad av ägaren 2026-12-10. Raden gäller från 2027-07-01 och dess '
                'regel är oförändrad; grunden anger nu att prövningen för anvisad leverantör gäller redan från 2027-04-01 '
                '(P27-PF-Z04A-260-TOM-2027-06-30) och att bara sistahandsrollen börjar 2027-07-01.')
    for i in B4_RADER:
        p = rad(i)
        kräv(p['sakerhet_grund'].startswith(B4_GAMMAL) and p['giltig_fran'] == '2027-07-01', 'Ä12: oväntad B4-grund i ' + i)
        logg.andra(p, 'sakerhet_grund', B4_NY + p['sakerhet_grund'][len(B4_GAMMAL):], 'Ä12', motiv_b4, 'Ä12')
    # Granskare E (E-3): fältkatalogens 27.A-rad för fält 260 i Z04A.
    p = rad('FK-P27-PF-Z04A-260')
    motiv_e3 = ('Ä12 (granskare E, E-3): kalla_citat saknade Bilaga 4-citatet för områdesprövningen, och byggregeln angav inte när '
                'sistahandsrollen börjar.')
    kräv(p['regel'] == 'Ange det giltiga nätområde där mottagaren har den relation som faktiskt gäller, som anvisad leverantör eller '
         'sistahandsleverantör.', 'Ä12: oväntad regel i FK-P27-PF-Z04A-260')
    logg.andra(p, 'regel', 'Ange det giltiga nätområde där mottagaren har den relation som faktiskt gäller, som anvisad leverantör (från '
               '2027-04-01) eller sistahandsleverantör (från 2027-07-01).', 'Ä12', motiv_e3, 'Ä12')
    logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | Bilaga 4 s. 125: "Z04A - giltigt omr.id där leverantören är anvisad '
               'leverantör / sistahandsleverantör."', 'Ä12', motiv_e3, 'Ä12')

    # ---------------- 6B-01: saknat fält 313 i UTILTS ----------------
    motiv = ('6B-01: kolumnen Felkod och provet sa "Saknas: negativt APERAK, A902=41, A904 313", men en utelämnad begäran om APERAK '
             'ska inte behandlas som ett fel (T 24.A r7 §2.2 s. 18), vilket V33-AK-HEAD-313-ABSENT och Svk4 ("UTILTS utan BGM/4343 '
             'avvisas inte") redan säger. Samma text i FK-U-F-062-1-10 och FK-U-F-066-1-09 är rättad på samma sätt.')
    for i in RADER_313:
        p = rad(i)
        n = logg.ersatt(p, r'Saknas: negativt APERAK, A902=41, A904 313 \(U 25\.A-5 Bilaga 1 s\. 121\)\.',
                        NY313.replace('\\', r'\\'), '6B-01', motiv, 'T22_313')
        n += logg.ersatt(p, r'Saknas: negativt APERAK, A902=41, A904 313 \(U 25\.A-5 Bilaga 1 s\.(?= \||$)', NY313.replace('\\', r'\\'),
                         '6B-01', motiv, 'T22_313')
        kräv(n >= 1 and 'A904 313 (U 25.A-5 Bilaga 1 s.' not in json.dumps(p, ensure_ascii=False), '6B-01: ' + i)

    # ---------------- 6B-02: citatet för fält 502 ----------------
    for i, nyckel in [('FK-U-F-051-1-04/S02', 'U502_51'), ('FK-U-F-051-1-04/S03', 'U502_51'), ('FK-U-F-054-1-08/E31', 'U502_54'),
                      ('FK-U-F-054-1-08/E66', 'U502_54'), ('FK-U-F-054-1-08/S05', 'U502_54'), ('FK-U-F-054-1-08/S07', 'U502_54')]:
        p = rad(i)
        kräv(p['falt'] == '502' and p['kalla_citat'].startswith(CITAT_202), '6B-02: oväntat citat i ' + i)
        logg.andra(p, 'kalla_citat', K56[nyckel][1], '6B-02',
                   '6B-02: citatet gällde BGM/C002/1001 (fält 202), inte MKS/C332/3496 (fält 502). Nytt citat ur samma sidor (tabellen '
                   'och Bilaga 1 s. 122), hämtat ur raderna som anges i källan.', nyckel)

    # ---------------- 6B-03: avhugget citat för fält 312 ----------------
    for i in RADER_312:
        kräv(rad(i)['kalla_citat'] == CITAT_312_AVHUGGET, '6B-03: oväntat citat i ' + i)
    varianter = [p['id'] for p in ut_lista if p['kalla_citat'] == CITAT_312_AVHUGGET and p['id'] not in RADER_312 and galler_312(p)]
    kräv(len(varianter) == 17, '6B-03: %d varianter' % len(varianter))
    for i in list(RADER_312) + varianter:
        p = rad(i)
        m = ('6B-03: citatet var avhugget vid sidbrytningen ("(under en UTILTS-APERAK Sida 121 av 135 Dokumentnamn:") och innehöll '
             'UNH/S009-element utan fältnummer. Det nya citatet gäller bara 0057/fält 312 och är helt (Bilaga 1 s. 121–122). Samma '
             'citat är rättat i alla rader för fält 312; rader om 0065, 0052, 0054 och 0051 (som saknar fältnummer) behåller det.')
        logg.andra(p, 'kalla_citat', CITAT_312, '6B-03', m, 'U312')
        if p['kalla_sida'].endswith('U 25.A-5 s. 121'):
            logg.andra(p, 'kalla_sida', p['kalla_sida'] + '–122', '6B-03', m, 'U312')
        logg.ersatt(p, r'Aktuell samt föregående version \(under en(?=\.|$)',
                    'Aktuell samt föregående version (under en övergångstid på två veckor) är tillåtet', '6B-03', m, 'U312')

    # ---------------- 6B-04: fält 513 har kodlista i Bilaga 1 s. 127 ----------------
    TILL_513 = ('U Bilaga 1 s. 127: SG7/CAV/C889/7111: 513 Typ av anläggning(ar) E17, E18, E19, E20 om CCI/C240/7037 = E12 · '
                'SG7/CAV/C889/3055: 260 om CCI/C240/7037 = E12')
    for i in ('FK-U-F-057-1-08/E31', 'FK-U-F-057-1-08/E66', 'FK-U-F-057-1-08/S05', 'FK-U-F-057-1-08/S07'):
        p = rad(i)
        m = ('6B-04: raden sa "Ingen kodkontroll för fältet i U 25.A-5 Bilaga 1", men Bilaga 1 s. 127 anger koderna E17–E20 för 513 '
             '(samma citat som i FK-U-F-057-1-06). Fel kod ger 42/513.')
        kräv(p['kolumner']['Tillåtna kodvärden'].startswith('Ingen kodkontroll'), '6B-04: ' + i)
        logg.andra(p, 'kolumner.Tillåtna kodvärden', TILL_513, '6B-04', m, 'U513')
        logg.andra(p, 'kolumner.Kontroll vid mottagning', 'Anvisningskontroll (' + TILL_513 + ').', '6B-04', m, 'U513')
        logg.ersatt(p, r'Fel innehåll som hindrar inläsning: A902=42, A904 513 \(U Bilaga 1 s\. 121\)\.',
                    'Fel kod eller fel innehåll: A902=42, A904 513 (U Bilaga 1 s. 121 och 127).', '6B-04', m, 'U513')
        logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; U 25.A-5 s. 127', '6B-04', m, 'U513')
        logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + K56['U513'][1], '6B-04', m, 'U513')

    # ---------------- 6B-05: fält 309 har kodlista i Bilaga 1 s. 128 ----------------
    TILL_309 = ('U Bilaga 1 s. 128: SG12/CAV/C889/7111: 309 Mätaravläsare E26, E27, E28 · SG12/CCI/C240/7037: 309 (om möjligt) E22 · '
                'SG12/CCI/C240/3055: 309 260')
    for i in ('FK-U-F-059-2-08/E66', 'FK-U-F-059-2-08/S07'):
        p = rad(i)
        m = ('6B-05: raden sa "Ingen kodkontroll för fältet i U 25.A-5 Bilaga 1", men Bilaga 1 s. 128 anger E26, E27 och E28 för 309 '
             '(citatet står i U-K-128-1-21 och U35-K032). Kodlistan finns alltså i källan och är införd; fel kod ger 42/309.')
        kräv(p['kolumner']['Tillåtna kodvärden'].startswith('Ingen kodkontroll'), '6B-05: ' + i)
        logg.andra(p, 'kolumner.Tillåtna kodvärden', TILL_309, '6B-05', m, 'U309')
        logg.andra(p, 'kolumner.Kontroll vid mottagning', 'Anvisningskontroll (' + TILL_309 + ').', '6B-05', m, 'U309')
        logg.ersatt(p, r'Fel innehåll som hindrar inläsning: A902=42, A904 309 \(U Bilaga 1 s\. 121\)\.',
                    'Fel kod eller fel innehåll: A902=42, A904 309 (U Bilaga 1 s. 121 och 128).', '6B-05', m, 'U309')
        logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; U 25.A-5 s. 128', '6B-05', m, 'U309')
        logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + K56['U309'][1], '6B-05', m, 'U309')

    # ---------------- 6B-06 och 6B-07: citat ----------------
    p = rad('V33-AK-HEAD-313-WRONG')
    kräv(p['kalla_citat'].startswith('312, 313 BGM/C002/1001 A203'), '6B-06: oväntat citat')
    logg.andra(p, 'kalla_citat', K56['U313_WRONG'][1], '6B-06',
               '6B-06: citatet återgav APERAK:s huvudfält (A203–A205) och bar inte påståendet att annat värde än AB/NA i 313 ger '
               'negativt huvud-APERAK med ERC 42 och INCORRECT DATA. Nytt citat ur Bilaga 1 s. 122 och §5.3–5.5.', 'U313_WRONG')
    p = rad('E14')
    kräv(p['kalla_citat'] == '', '6B-07: E14 har redan citat')
    logg.andra(p, 'kalla_citat', K56['U_E14'][1], '6B-07',
               '6B-07: raden angav U 25.A-5 Bilaga 2 s. 130–131 utan citat. Citatet för E10 (okänd anläggning) och E50 (känd anläggning, '
               'fel period) är infört; att ett bolag inte får se en annan tenants innehav är Gridex eget beslut (E14).', 'U_E14')

    # ---------------- 6A ----------------
    p = rad('BD-01')
    m = ('6A-01: citatet är T 24.A r7 §1.4 s. 4 (samma mening som i K-citatet T14 och i README för v55), men kalla_dokument och '
         'kalla_sida angav T 24.A-6.')
    logg.andra(p, 'kalla_dokument', 'T 24.A r7', '6A-01', m, 'T14')
    logg.andra(p, 'kalla_sida', 'T 24.A r7 §1.4 s. 4', '6A-01', m, 'T14')
    p = rad('Svk13')
    m = '6A-01: citatet är ur både P 26.A r4 och T 24.A r7, men kalla_dokument angav bara T 24.A r7; kalla_sida saknade semikolon.'
    logg.andra(p, 'kalla_dokument', 'T 24.A r7; P 26.A r4', '6A-01', m, 'SVK13')
    logg.andra(p, 'kalla_sida', 'P 26.A r4 §2.6 s. 43; T 24.A r7 §1.4 s. 4; P 26.A r4 §3.3 s. 96', '6A-01', m, 'SVK13')
    p = rad('R-Z13V-X-001')
    n = logg.ersatt(p, r'Policyindata och kodens deadlineSource anger äldre utgåva 26A s\. 207 §11\.3; gällande källa är', 'Källa:',
                    '6A-02', '6A-02: meningen beskrev kodens policyindata (deadlineSource), inte regeln, och hör inte hemma i matrisen. '
                    'Källhänvisningen till H 26B står kvar. Kodens källhänvisning tas i steg 6.', 'H_Z14')
    kräv(n == 2, '6A-02: %d fält' % n)

    # ---------------- C-1: mottagningsraderna för APERAK-versionen ----------------
    p = rad('FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14')
    m = ('C-1: mottagningsraden 2027-04-01–2027-04-14 hade kvar sändtext ur ursprungsraden ("E2SE6A i aktuell profil", sänt APERAK) '
         'i regeln och fyra kolumner. Sändning sker från 2027-04-01 med E2SE7A (P27-AP-UNH0057).')
    MOTTAG = ('Mottaget APERAK med APERAK:D:96A:UN:E2SE6A godtas 2027-04-01–2027-04-14 som närmast föregående version (T 24.A r7 §1.4 '
              's. 4); eget APERAK sänds med E2SE7A (P27-AP-UNH0057).')
    kräv(p['regel'].endswith(' E2SE6A i aktuell profil med APERAK:D:96A:UN.'), 'C-1: oväntad regel')
    logg.andra(p, 'regel', p['regel'][:-len(' E2SE6A i aktuell profil med APERAK:D:96A:UN.')], 'C-1', m, 'P27_AP')
    logg.ersatt(p, r'PRODAT-APERAK Tekniskt huvud: sänt APERAK följer UNH/S009/0057 \(R\); mottaget: ',
                'PRODAT-APERAK Tekniskt huvud, mottaget med E2SE6A: ', 'C-1', m, 'P27_AP')
    logg.ersatt(p, r'enligt kolumnen Byggregel', 'enligt kolumnen Tillåtna kodvärden', 'C-1', m, 'P27_AP')
    logg.andra(p, 'kolumner.Giltighet', 'P 26.A r4 (APERAK D.96A, E2SE6A): mottagning 2027-04-01–2027-04-14; sändning med E2SE7A från '
               '2027-04-01 (P27-AP-UNH0057)', 'C-1', m, 'P27_AP')
    logg.andra(p, 'kolumner.Villkor', 'R (obligatoriskt). ' + MOTTAG, 'C-1', m, 'P27_AP')
    logg.andra(p, 'kolumner.Tillåtna kodvärden', 'P §3.3 s. 91–96 och T 24.A r7 §1.4 s. 4: ' + MOTTAG, 'C-1', m, 'P27_AP')
    logg.andra(p, 'kolumner.Byggregel vid sändning', 'Ingen sändning med E2SE6A från 2027-04-01; eget APERAK har E2SE7A '
               '(P27-AP-UNH0057).', 'C-1', m, 'P27_AP')
    p = rad('AP-PRODAT-UNH0057-MOTTAG-2027-04-14')
    gammal = 'E2SE6A i aktuell profil med APERAK:D:96A:UN. Profilbytet 1 april 2027 och den tekniska övergången följs separat enligt BD-01 och VD-02.'
    kräv(p['regel'].endswith(gammal), 'C-1: oväntad regel i AP-raden')
    n = logg.ersatt(p, re.escape(gammal), MOTTAG, 'C-1', m.replace('fyra kolumner', 'kolumnen Kod eller villkor'), 'P27_AP')
    n += logg.ersatt(p, r'(APERAK|förväntat): E2SE6A i aktuell profil med APERAK:D:96A:UN\.', r'\1: ' + MOTTAG, 'C-1', m, 'P27_AP')
    kräv(n >= 4, 'C-1: AP-raden %d fält' % n)
    for i in ('FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14', 'AP-PRODAT-UNH0057-MOTTAG-2027-04-14'):
        kräv('i aktuell profil' not in json.dumps(rad(i), ensure_ascii=False), 'C-1: sändtext kvar i ' + i)

    # ---------------- C-4: VE-02 delas per lag ----------------
    p = rad('VE-02')
    kräv(p['giltig_fran'] == '' and p['giltig_till'] == '' and p['regel'] == 'Roller och art. 5.3-undantaget; 10 kap. 4 §.',
         'C-4: oväntad rad VE-02')
    ny = kopia(p, 'VE-02-FRAN-2027-01-01', 'C-4')
    REGEL_A = ('Roller och art. 5.3-undantaget; ellagen (1997:857) 6 kap. 3 § och 3 a § till och med 2026-12-31 (från 2027-01-01: '
               'VE-02-FRAN-2027-01-01).')
    REGEL_B = 'Från 2027-01-01 (elmarknadslagen (2026:1281), SFS 2026:1282 1 §): roller och art. 5.3-undantaget; 10 kap. 3–4 §§.'
    m = ('C-4: VE-02 var odaterad men byggde på elmarknadslagen 10 kap. 3–4 §§, som gäller från 2027-01-01, medan kolumnen Källställe '
         'anger ellagen 6 kap. 3 §. Lagtexten för båda finns i ../bilagor/B7_Forfattningar.md (ellagen 6 kap. 3 och 3 a §§ motsvaras '
         'av elmarknadslagen 10 kap. 3 och 4 §§). Raden delas: denna del gäller ellagen till och med 2026-12-31; delen från '
         '2027-01-01 är VE-02-FRAN-2027-01-01.')
    byggregel = p['kolumner']['Byggregel och kontroll']
    kräv(byggregel.count('Elmarknadslagen (2026:1281) 10 kap. 3 §') == 1 and '\n\nREV4-FLOW-08:' in byggregel, 'C-4: oväntad kolumn')
    bygg_a = byggregel.split('\n\nREV4-FLOW-08:')[0].replace('Elmarknadslagen (2026:1281) 10 kap. 3 §', 'Ellagen (1997:857) 6 kap. 3 §')
    bygg_a += ('\n\nProducentens utsedda företag: ellagen 6 kap. 3 a § ("Ett nätföretag ska på begäran av en elproducent rapportera '
               'resultaten av de mätningar som görs enligt 1 § till ett företag som elproducenten har utsett."). Från 2027-01-01 gäller '
               'elmarknadslagen 10 kap. 3–4 §§ (VE-02-FRAN-2027-01-01).')
    logg.andra(p, 'giltig_till', '2026-12-31', 'C-4', m, 'ELLAG')
    logg.andra(p, 'regel', REGEL_A, 'C-4', m, 'ELLAG')
    logg.andra(p, 'forvantat_beteende', 'ALLM: ' + REGEL_A, 'C-4', m, 'ELLAG')
    logg.andra(p, 'testfall', 'Indata: ALLM enligt Flöden och byggregler rad 498 (till och med 2026-12-31); förväntat: ' + REGEL_A,
               'C-4', m, 'ELLAG')
    logg.andra(p, 'kalla_dokument', 'Ellag (1997:857)', 'C-4', m, 'ELLAG')
    logg.andra(p, 'kalla_sida', 'Ellag (1997:857) 6 kap. 3 § och 3 a §', 'C-4', m, 'ELLAG')
    logg.andra(p, 'kalla_citat', '6 kap. 3 § "administratörer av mätuppgifter, med undantag för vad som anges i artikel 5.3, [...] '
               'mätpunktsadministratörer, [...] leverantörer av uppgiftstillgång, och [...] tillståndsadministratörer" 3 a § "Ett '
               'nätföretag ska på begäran av en elproducent rapportera resultaten av de mätningar som görs enligt 1 § till ett företag '
               'som elproducenten har utsett."', 'C-4', m, 'ELLAG')
    logg.andra(p, 'kolumner.Byggregel och kontroll', bygg_a, 'C-4', m, 'ELLAG')
    logg.andra(p, 'sakerhet_grund', 'Omgång 21 (C-4): delad per lag; denna del gäller ellagen till och med 2026-12-31 (lagtexten i '
               '../bilagor/B7_Forfattningar.md). ' + p['sakerhet_grund'], 'C-4', m, 'ELLAG')
    ny['giltig_fran'] = '2027-01-01'
    ny['regel'] = REGEL_B
    ny['forvantat_beteende'] = 'ALLM: ' + REGEL_B
    ny['testfall'] = 'Indata: ALLM enligt Flöden och byggregler rad 498 (från 2027-01-01); förväntat: ' + REGEL_B
    ny['sakerhet_grund'] = 'Omgång 21 (C-4): delad ur VE-02, perioden från 2027-01-01 (SFS 2026:1282 1 §). ' + ny['sakerhet_grund']
    nya_efter.setdefault('VE-02', []).append(ny)
    logg.ny_rad(ny, 'C-4', 'C-4: delen från 2027-01-01 av VE-02 (elmarknadslagen 10 kap. 3–4 §§). Fälten id, befintligt_id, kolumnen '
                'Regel-ID, giltig_fran, regel, forvantat_beteende, testfall och sakerhet_grund är skrivna för perioden; källa, citat och '
                'kolumnen Byggregel och kontroll är oförändrade kopior.', 'ELLAG')

    # ---------------- C-5: DGI-PROFILE ----------------
    p = rad('DGI-PROFILE')
    m = 'C-5: förväntat beteende och testfall var avhuggna efter första meningen och angav bara E2SE6A; nu hela regeltexten.'
    nar = p['kolumner']['När']
    kräv(p['forvantat_beteende'] == 'PRODAT fält 311 – ' + nar + ' ⇒ Använd 23-DGI-PRODAT och E2SE6A enligt 26.A.', 'C-5: oväntad text')
    logg.andra(p, 'forvantat_beteende', 'PRODAT fält 311 – ' + nar + ' ⇒ ' + p['regel'], 'C-5', m, 'DGI')
    logg.andra(p, 'testfall', 'Indata: ' + nar + '; förväntat: ' + p['regel'], 'C-5', m, 'DGI')

    # ---------------- D-5: utgåvan i FK-AP-PRODAT-UNH0057 ----------------
    p = rad('FK-AP-PRODAT-UNH0057')
    m = ('D-5: raden slutar 2027-03-31 men hade utgåvan "26.A r4 + 27.A r1" eftersom kolumnen Giltighet nämnde E2SE7A. Raden är '
         '26.A-raden; 27.A täcks av P27-AP-UNH0057 och mottagningen 2027-04-01–04-14 av FK-AP-PRODAT-UNH0057-MOTTAG-2027-04-14.')
    kräv(p['utgava'] == '26.A r4 + 27.A r1' and p['giltig_till'] == '2027-03-31', 'D-5: oväntad rad')
    logg.andra(p, 'utgava', '26.A r4', 'D-5', m, 'P27_AP')
    logg.andra(p, 'kolumner.Giltighet', 'P 26.A r4 (APERAK D.96A, E2SE6A) till och med 2027-03-31; från 2027-04-01 gäller '
               'P27-AP-UNH0057 (E2SE7A)', 'D-5', m, 'P27_AP')

    # ---------------- D-9 (E-4): V48-U02 ----------------
    p = rad('V48-U02')
    kräv(p['giltig_fran'] == '2027-04-01' and 'Ä13' not in p['sakerhet_grund'], 'D-9: oväntad rad')
    logg.andra(p, 'sakerhet_grund', 'Ägarbeslut 2026-12-10 (Ä13): gäller från 2027-04-01, eftersom Z13S är S19-varianten i 27.A. '
               + p['sakerhet_grund'], 'D-9', 'D-9 (granskare E, E-4): sakerhet_grund nämnde inte beslutet som gav startdatumet.', 'Ä13')

    return logg, nya_efter
