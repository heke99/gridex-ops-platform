"""Rättelser efter slutgranskningen i steg 5 (2026-12-10). Anropas av bygg_v55.py efter v55_rattelser och före kontrollerna.

Varje rättelse har ett eget fynd-id (S5-nn) i ändringsloggen. Granskarna, deras fynd-id (A-n, B-n) och utfallet per ID står i
GRANSKNING_v55.md. Modulen bedömer också de rader som citerar 26.A men saknar 26.A-ID och slutdatum (BEDOMNING_26A_v55.tsv).
"""
import json
import re
from collections import OrderedDict

from v55_gemensamt import *  # noqa: F401,F403

K.update({
    'S5_S19_VARIANT': ('P 26.A r4 §2.3 s. 36 med fotnot 1; P 27.A r1 ändringslogg 27.A.0; raden V48-B13',
                       'P 26.A r4 fotnot 1: "En transaktionstyp för ’energidelning’ planeras att införas i en kommande version … och kommer '
                       'då ersätta S17"; P 27.A: "En ny transaktionstyp införs, S19"; kolumnen Bevisgräns i fliken Marknadsfält '
                       'energidelning: "26.A visar sin tryckta basfunktion för övergångens S17. S19-varianten följer 27.A."'),
    'S5_312': ('P 26.A r4 s. 1 och s. 17; P 27.A r1 s. 1, s. 17 (§2.2) och §2.6 s. 42; T 24.A r7 §1.4 s. 4',
               'P 27.A r1: "giltig fr o m 1 april 2027"; "Version, fält 312: … E2SE7A (elmarknaden)"; radens egen kolumn: "Kommande E2SE7A '
               'från 2027-04-01"; T §1.4 s. 4: "… två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast '
               'föregående giltiga anvisningen."'),
    'S5_U226': ('U 25.A-5 §3.6.12 s. 41 och Bilaga 1 s. 126 (citatet står i raden FK-U-F-068-1-03/ERR)',
                'U 25.A-5 Bilaga 1, SG6/RFF/C506/1154: "226 Referens till PRODAT-ärendereferens Inga kontroller görs av fältet, se kapitel '
                '3.6.12."'),
    'AGARBESLUT_1210': ('Ägarbeslut 2026-12-10 (AGARBESLUT_v55.md, Ä12 och Ä13); P 26.A r4 och P 27.A r1 Bilaga 4 s. 125',
                        'Ägarbeslut 2026-12-10: följ källan – områdesprövningen av fält 260 för anvisad leverantör i Z04A gäller även '
                        'april–juni 2027 (beslut 2026-12-07 ändras på den punkten); startdatum 2027-04-01 för V48-U02. Bilaga 4 s. 125 i '
                        'båda utgåvorna: "Z04A - giltigt omr.id där leverantören är anvisad leverantör".'),
    'S5_27A_START': ('P 27.A r1 s. 1', 'P 27.A r1: "giltig fr o m 1 april 2027".'),
})

# Åtgärd per fynd-id, till README. Granskarnas fynd-id (A-n, B-n) står i GRANSKNING_v55.md.
ATGARD_S5 = OrderedDict([
    ('S5-01', 'S19-varianten (fliken Marknadsfält energidelning samt ENERGI-Z14S, V48-B09 och V48-B09-SVAR): rader utan startdatum gäller från 2027-04-01.'),
    ('S5-02', 'Fält 312 per huvudtyp (P-F-003/*): gällde från 2027-04-01 men angav E2SE6A; anger nu båda utgåvorna och gäller från 2026-04-01. Samma text i P-K-122-1-03.'),
    ('S5-03', 'M1: förbehållet att syntaxfelet avvisar hela utbytet står nu i alla fält som har ett annat fältavsteg med ERC.'),
    ('S5-04', 'M2 utanför listan: fält 316 (R) i Z14 och Z15, kontroll frivillig, också i 27.A-raderna.'),
    ('S5-05', 'UTILTS fält 226: inga kontroller görs av fältet; felkoderna 41/226 och 42/226 borttagna.'),
    ('S5-06', 'Ny rad för fält 260 i Z04A 2027-04-01–06-30, så att fliken PRODAT 27A per undertyp täcker perioden. Efter ägarbeslut 2026-12-10 prövas området för anvisad leverantör i perioden.'),
    ('S5-07', 'FK-P27-PF-Z04A-260: "tas alltid emot" preciserat; fältfel gäller från 2027-04-01. Efter ägarbeslut 2026-12-10 gäller undantaget bara sistahandsrollen.'),
    ('S5-08', '27.A-rader utan startdatum gäller från 2027-04-01; kolumnen Giltig från i Z04A-BILATERAL-FRAN-2027-07-01 rättad.'),
    ('BESLUT-2026-12-10', 'Ägarbeslut 2026-12-10: områdesprövningen av fält 260 för anvisad leverantör i Z04A gäller även april–juni 2027 (Ä12, P27-PF-Z04A-260-TOM-2027-06-30 och FK-P27-PF-Z04A-260); V48-U02 från 2027-04-01 (Ä13).'),
    ('S5-09', 'V02 (välj 26.A r4 och E2SE6A) gäller 2026-04-01–2027-03-31; V03 tar över från 2027-04-01.'),
    ('S5-10', 'Nio rader om S19-varianterna (Z13S, Z14S, Z15S, Z18S) utanför fliken gäller från 2027-04-01.'),
    ('S5-11', 'Meddelandebeskrivningarna MSG-P-* utan slutdatum anger båda utgåvorna i stället för "Gällande 26.A r4".'),
])

# Det som skiljer P 27.A r1 från P 26.A r4 (README, "Jämförelse av P 26.A r4 och P 27.A r1").
ANDRAT_I_27A = OrderedDict([
    ('S19', re.compile(r'\bS19\b')),
    ('E2SE6A', re.compile(r'E2SE6A')),
    ('Z26', re.compile(r'\bZ26\b')),
    ('anvisad/sistahand', re.compile(r'anvisad|sistahand', re.I)),
    ('energidelning', re.compile(r'energidel', re.I)),
])
BEDOMNING_SKAL = OrderedDict([
    ('från 2027-04-01', 'Raden gäller först från 2027-04-01 eller senare och hör alltså till 27.A-perioden; 26.A citeras som oförändrad '
                        'grundtext. Inget slutdatum ska sättas.'),
    ('oförändrad i 27.A', 'Raden nämner inget av det som skiljer P 27.A r1 från P 26.A r4 (S19, E2SE6A, Z26, anvisad leverantör eller '
                          'sistahandsleverantör, energidelning). Textjämförelsen i omgång 20 visar att övriga avsnitt är oförändrade, så '
                          'regeln gäller också från 2027-04-01. Inget slutdatum ska sättas.'),
    ('nämner ändrad del, läst', 'Raden nämner något av det som ändras i 27.A men kräver varken E2SE6A, S17 vid energidelning eller S19 före '
                                '2027-04-01 (kontrollerna e2se6a_och_s17_utan_slutdatum, s19_fore_2027_04_01 och '
                                'profil_e2se6a_efter_overgang). Regeltexten är läst i steg 5: den anger fältstatus, väg eller format som '
                                'är lika i båda utgåvorna, nämner E2SE6A tillsammans med övergången, eller gäller Z26 och fält 260 för '
                                'anvisad leverantör, som står kvar i 27.A (utvidgningen till sistahandsleverantör bärs av P27-raderna '
                                'från 2027-07-01). Inget slutdatum ska sättas.'),
])

F316 = ('Kontroll frivillig (Bil. 4 s. 121: gråmarkerat fält behöver inte kontrolleras, oavsett om det finns med eller inte). '
        'Saknat fält 316 får ge ERC 41 med A904 316; positiv APERAK är också tillåten.')
M1_HELA = ' Syntaxfelet avvisar hela utbytet med negativt CONTRL, så övriga fältavsteg i raden leder inte till APERAK.'
PROFIL_312 = ('Svensk elprofil E2SE6A till och med 2027-03-31 och E2SE7A från 2027-04-01; inkommande E2SE6A hanteras till och med '
              '2027-04-14 (BD-01, VD-02).')
S5_07_TEXT = ('Tillfälligt val: till och med 2027-06-30 avvisas Z04A inte på grund av mottagarens roll i området (rollbrist), medan '
              'saknat fält 260 (ERC 41) och okänt eller ogiltigt områdes-id (ERC 42, A904 260) gäller redan från 2027-04-01;')
AE12_TEXT = ('Tillfälligt val: till och med 2027-06-30 avvisas Z04A inte på grund av sistahandsleverantörens roll, medan saknat '
             'fält 260 (ERC 41) och okänt eller ogiltigt områdes-id, också ett område där mottagaren inte är anvisad leverantör '
             '(ERC 42, A904 260; Bilaga 4 s. 125, ägarbeslut 2026-12-10), gäller redan från 2027-04-01;')
S5_06_GRUND = ('Status R i Z04 (s.22), väg SG16/RFF+Z05/1154 "Nätområdesid, 3ställig nätområdeskod, fält 260" (s.79). Till och med '
               '2027-06-30 prövas inte mottagarens roll i området (anvisad leverantör eller sistahandsleverantör), och Z04A avvisas inte '
               'av det skälet; rollprövningen gäller från 2027-07-01 (P27-PF-Z04A-260).')
S19_OVRIGA = ('ENERGI-Z14S', 'V48-B09', 'V48-B09-SVAR')
S5_02_OVRIGA = ('P-K-122-1-03',)
S19_UTANFOR_FLIKEN = ('FT-16', 'FT-16-GRIDEX', 'SENERGI-K-Z13S-Z03', 'ENERGI-QUARTER', 'BD-05', 'KRAV-09923FF-SVAR', 'V29-S19-21',
                      'V48-U01', 'V48-U11-SVAR')
GALLANDE_26A = 'Gällande 26.A r4 för svensk el'
GALLANDE_BADA = 'Gällande 26.A r4 till och med 2027-03-31 och 27.A r1 från 2027-04-01 för svensk el'
Z14_Z15_316 = (['%s%s-316' % (pre, v) for pre in ('PF-', 'P27-PF-') for v in ('Z14V', 'Z14VH', 'Z15V', 'Z15VH', 'Z15C')]
               + ['P27-E2SE7A-%s-316-SG8-%s' % (v, n) for v in ('Z14V', 'Z14VH') for n in ('1', 'N')]
               + ['P26-E2SE6A-%s-316-SG8-%s-ED' % (v, n) for v in ('Z14V', 'Z15V') for n in ('1', 'N')])
U226 = ('FK-U-F-057-1-05/E66', 'FK-U-F-052-1-05/S02')


def ar_diag_26a(p):
    """Rad utan 26.A-ID som citerar 26.A och saknar slutdatum (regelrader; INFO och PROV undantagna)."""
    kalla = p['kalla_dokument'] + ' ' + p['kalla_sida']
    return (p['utgava'] == '' and p['sakerhet'] not in ('INFO', 'PROV') and not p['giltig_till']
            and bool(re.search(r'26[.-]A|E2SE6A', kalla))
            and not re.search(r'27[.-]A|E2SE7A', kalla + ' ' + p['regel']))


def bedom_26a(p):
    """Klass och träffade termer för en rad i diagnostiken."""
    if p['giltig_fran'] >= '2027-04-01':
        return 'från 2027-04-01', []
    text = radtext(p)
    termer = [namn for namn, rx in ANDRAT_I_27A.items() if rx.search(text)]
    return ('nämner ändrad del, läst' if termer else 'oförändrad i 27.A'), termer


def m1_saknar_forbehall(p):
    """Sant om ett fält har både 242-formatfelet och ett annat fältavsteg med ERC, utan förbehållet om hela utbytet."""
    return any('242_I_7111_FORMATFEL' in t and re.search(r'· ERC 4\d', t) and M1_HELA.strip() not in t
               for t in [p['regel'], p['forvantat_beteende'], p['testfall']] + [str(v) for v in (p.get('kolumner') or {}).values()])


def kor(R):
    ut = R['ut']
    logg = R['logg']
    per_id = {p['id']: p for p in ut}

    # ---------------- S5-01: S19-varianten utan startdatum (eget fynd och granskare A, A-8) ----------------
    # Fliken beskriver varianterna Z13S, Z14S, Z15S och Z18S, som använder S19. S19 finns först i 27.A (från 2027-04-01).
    # 75 rader i fliken hade redan startdatum 2027-04-01; övriga saknade datum och gällde därmed också januari–mars 2027,
    # då energidelning använder S17 (N13). Samma fel som N13, utanför listan.
    s5_01 = []
    for p in ut:
        if p['flik'] != 'Marknadsfält energidelning' or p['giltig_fran'] != '':
            continue
        kräv(re.match(r'Z1[3458]S-', p['id']) and p['giltig_till'] == '', 'S5-01: oväntad rad ' + p['id'])
        logg.andra(p, 'giltig_fran', '2027-04-01', 'S5-01',
                   'S5-01 (N13, samma fel utanför listan; steg 5-granskningen): raden hör till S19-varianten %s i fliken Marknadsfält '
                   'energidelning men saknade startdatum. S19 finns först i 27.A; januari–mars 2027 gäller S17. Övriga rader i fliken '
                   'har redan 2027-04-01.' % p['id'].split('-')[0], 'S5_S19_VARIANT')
        s5_01.append(p['id'])
    kräv(len(s5_01) == 41, 'S5-01: %d rader, väntat 41' % len(s5_01))
    for i in S19_OVRIGA:
        p = per_id[i]
        kräv(p['giltig_fran'] == '' and p['giltig_till'] == '' and re.search(r'\bS19\b', p['regel']), 'S5-01: oväntad rad ' + i)
        logg.andra(p, 'giltig_fran', '2027-04-01', 'S5-01',
                   'S5-01 (N13, samma fel utanför listan; granskare A, A-8): regeln gäller S19 vid energidelning men saknade startdatum. '
                   'S19 finns först i 27.A (från 2027-04-01); januari–mars 2027 gäller S17.', 'S5_S19_VARIANT')
        s5_01.append(i)

    # ---------------- S5-02: fält 312 per huvudtyp (granskare A, A-5, blockerande) ----------------
    # Raderna gällde från 2027-04-01 utan slutdatum men angav "Aktuell svensk elprofil E2SE6A" och profilen "PRODAT 26.A r4".
    # Fältkravet (R, UNH/S009/0057, an..6) är lika i 26.A och 27.A; raden citerar båda. Värdet följer perioden.
    s5_02 = sorted(i for i in per_id if i.startswith('P-F-003/'))
    kräv(len(s5_02) == 13, 'S5-02: %d rader, väntat 13' % len(s5_02))
    motiv = ('S5-02 (granskare A, A-5): raden gällde från 2027-04-01 utan slutdatum men angav E2SE6A som aktuell profil, vilket ger '
             'fel versionsfacit efter profilbytet. Fältkravet är lika i 26.A r4 och 27.A r1 (raden citerar båda), så raden gäller från '
             '2026-04-01 i båda utgåvorna och anger värdet per period: ' + PROFIL_312)
    for i in s5_02:
        p = per_id[i]
        kräv(p['giltig_fran'] == '2027-04-01' and p['giltig_till'] == '' and p['falt'] == '312'
             and p['kolumner'].get('Profil') == 'PRODAT 26.A r4', 'S5-02: oväntad rad ' + i)
        n = logg.ersatt(p, r'Aktuell svensk elprofil E2SE6A\. Kommande E2SE7A från 2027-04-01 och inkommande övergång enligt BD-01 och '
                           r'VD-02\. · E2SE6A i aktuell svensk elprofil\.', PROFIL_312, 'S5-02', motiv, 'S5_312')
        n += logg.ersatt(p, r'Aktuell svensk elprofil E2SE6A\.', PROFIL_312, 'S5-02', motiv, 'S5_312')
        kräv(n >= 3 and 'E2SE6A i aktuell' not in radtext(p) and 'Aktuell svensk elprofil' not in radtext(p), 'S5-02: mönstret saknas i ' + i)
        logg.andra(p, 'kolumner.Profil', 'PRODAT 26.A r4 och 27.A r1', 'S5-02', motiv, 'S5_312')
        logg.andra(p, 'giltig_fran', '2026-04-01', 'S5-02', motiv, 'S5_312')
        logg.andra(p, 'utgava', '26.A r4 + 27.A r1', 'S5-02', motiv, 'S5_312')
    # Samma fel i den normaliserade tillämpningen av Bilaga 4:s rad för fält 312 (hittad av den nya kontrollen
    # aktuell_profil_e2se6a_efter_overgang). De tryckta kolumnerna återger källan och är orörda.
    for i in S5_02_OVRIGA:
        p = per_id[i]
        n = logg.ersatt(p, r'Svensk elprofil E2SE6A \(BD-01\)\.\s+MC-01:\s+E2SE6A i aktuell svensk elprofil\.',
                        'Svensk elprofil E2SE6A till och med 2027-03-31 och E2SE7A från 2027-04-01 (BD-01, MC-01); inkommande E2SE6A '
                        'hanteras till och med 2027-04-14.', 'S5-02',
                        'S5-02 (samma fel utanför A-5): raden saknar slutdatum men angav E2SE6A som aktuell profil i den normaliserade '
                        'tillämpningen. Båda utgåvorna anges per period.', 'S5_312')
        kräv(n >= 1, 'S5-02: mönstret saknas i ' + i)
        s5_02.append(i)

    # ---------------- S5-03: M1, förbehållet i alla fält (granskare A, A-1) ----------------
    s5_03 = [p['id'] for p in ut if m1_saknar_forbehall(p)]
    kräv(len(s5_03) == 5, 'S5-03: %d rader, väntat 5' % len(s5_03))
    motiv = ('S5-03 (M1, granskare A, A-1): fältet angav ERC 41 för fält 217 bredvid 242-formatfelet utan förbehållet som övriga '
             'M1-rader har. Syntaxfelet avvisar hela utbytet med negativt CONTRL, så inget annat fältavsteg i raden leder till APERAK.')
    for i in s5_03:
        p = per_id[i]
        for f in textfalt(p):
            v = hamta(p, f)
            if isinstance(v, str) and '242_I_7111_FORMATFEL' in v and re.search(r'· ERC 4\d', v) and M1_HELA.strip() not in v:
                logg.andra(p, f, v + M1_HELA, 'S5-03', motiv, 'CONTRL_FORMAT')

    # ---------------- S5-04: M2 utanför listan, fält 316 i Z14 och Z15 (granskare A, A-3) ----------------
    motiv = ('S5-04 (M2, samma fel utanför listan; granskare A, A-3): fält 316 är R i §2.2 och grått i Bilaga 4. "Behöver inte '
             'kontrolleras" är en befrielse, inget förbud: kontrollen är frivillig och avvisning med 41/316 är tillåten. 27.A-raderna '
             'följer samma text som sina rättade 26.A-rader.')
    for i in Z14_Z15_316:
        p = per_id[i]
        kräv(p['falt'] == '316', 'S5-04: oväntad rad ' + i)
        n = logg.ersatt(p, r'Ingen kontroll, varken om fältet finns eller saknas \(Bil\. 4 s\. 121\)\.', F316, 'S5-04', motiv, 'BIL4_316')
        kräv(n > 0 and 'Ingen kontroll, varken' not in radtext(p), 'S5-04: mönstret saknas i ' + i)

    # ---------------- S5-05: UTILTS fält 226 kontrolleras inte (granskare A, A-4) ----------------
    # Regeltexten sa "Ensamt referensfel utlöser ingen negativ APERAK eller UTILTS-ERR" medan felkoderna krävde 41/226 och 42/226.
    # Källan är entydig (Bilaga 1: "Inga kontroller görs av fältet, se kapitel 3.6.12"), så felkoderna tas bort.
    motiv = ('S5-05 (granskare A, A-4): raden sa emot sig själv. U 25.A-5 Bilaga 1 anger att inga kontroller görs av fält 226 '
             '(§3.6.12): varken saknat fält eller oväntat värde får ge negativ APERAK eller UTILTS-ERR.')
    u226_inget = 'inget fel; inga kontroller görs av fältet (U Bilaga 1 s. 126, §3.6.12).'
    for i in U226:
        p = per_id[i]
        n = logg.ersatt(p, r'Villkoret uppfyllt men fältet saknas: A902=41, A904 226\.', 'Saknas: ' + u226_inget, 'S5-05', motiv, 'S5_U226',
                        falt=['kolumner.Felkod'])
        n += logg.ersatt(p, r'Fel innehåll som hindrar inläsning: A902=42, A904 226 \(U Bilaga 1 s\. 121\)\.',
                         'Fel innehåll: ' + u226_inget, 'S5-05', motiv, 'S5_U226', falt=['kolumner.Felkod'])
        n += logg.ersatt(p, r'förväntat: (?:Villkoret uppfyllt men fältet saknas: A902=41, A904 226|A902=42, A904 226)\.',
                         'förväntat: ingen negativ kvittens för fältet.', 'S5-05', motiv, 'S5_U226', falt=['testfall'])
        n += logg.ersatt(p, r'Villkoret uppfyllt men fältet saknas: A902=41, A904 226\.',
                         'Fält 226 kontrolleras inte: saknat fält eller oväntat värde ger varken negativ APERAK eller UTILTS-ERR '
                         '(U Bilaga 1 s. 126, §3.6.12).', 'S5-05', motiv, 'S5_U226', falt=['forvantat_beteende'])
        kräv(n >= 2 and 'A904 226' not in radtext(p), 'S5-05: felkoden står kvar i ' + i)

    # ---------------- S5-06: fält 260 i Z04A 2027-04-01–06-30 (granskare A, A-9) ----------------
    # N14 flyttade P27-PF-Z04A-260 till 2027-07-01, men raden bär också grundkravet (status R, väg, format), som gäller från
    # 2027-04-01. PF-Z04A-260 slutar 2027-03-31, så fliken saknade fältet i Z04A under april–juni. Ny rad för den perioden.
    gammal = per_id['P27-PF-Z04A-260']
    kräv(gammal['giltig_fran'] == '2027-07-01' and gammal['giltig_till'] == '', 'S5-06: oväntat intervall i P27-PF-Z04A-260')
    ny = json.loads(json.dumps(gammal, ensure_ascii=False), object_pairs_hook=OrderedDict)
    ny_id = 'P27-PF-Z04A-260-TOM-2027-06-30'
    kräv(ny_id not in per_id, 'S5-06: raden finns redan')
    grund = ('Status R i Z04 (s.22), väg SG16/RFF+Z05/1154 "Nätområdesid, 3ställig nätområdeskod, fält 260" (s.79). '
             '2027-04-01–2027-06-30 prövas, som i 26.A, att området är ett giltigt nätområde där mottagaren är anvisad leverantör '
             '(Bilaga 4 s. 125; ägarbeslut 2026-12-10), och fel ger ERC 42 med A904 260. Sistahandsleverantörens roll prövas först från '
             '2027-07-01 (P27-PF-Z04A-260), och Z04A avvisas inte av det skälet före dess.')
    ny.update([
        ('id', ny_id), ('befintligt_id', 'P27-PF-Z04A-260'), ('giltig_fran', '2027-04-01'), ('giltig_till', '2027-06-30'),
        ('regel', grund), ('forvantat_beteende', 'PRODAT fält 260: ' + grund),
        ('testfall', 'Indata: PRODAT fält 260 enligt PRODAT 27A per undertyp rad 806, mottaget 2027-04-01–2027-06-30; förväntat: ' + grund),
        ('sakerhet', 'BESLUT'),
        ('sakerhet_grund', 'Ägarbeslut 2026-12-10 (ändrar beslutet 2026-12-07 på denna punkt): områdesprövningen av fält 260 för anvisad '
                           'leverantör i Z04A följer källan och gäller även april–juni 2027; bara sistahandsleverantörens roll prövas '
                           'först från 2027-07-01 (SFS 2026:1282 1 §). Grundkravet (status, väg, format) följer P 27.A r1 s. 22 och 79 från '
                           '2027-04-01. Raden är perioddelen 2027-04-01–2027-06-30 av P27-PF-Z04A-260 (steg 5-granskningen, S5-06).'),
        ('kalla_citat', 'Nätområdesid, 3ställig nätområdeskod, fält 260. | Z04A - giltigt omr.id där leverantören är anvisad leverantör / '
                        'sistahandsleverantör.'),
        ('andringar_v55', ['S5-06', 'BESLUT-2026-12-10']),
    ])
    ny['kolumner']['Regel-ID'] = ny_id
    ny['kolumner']['Profil och giltighet'] = 'PRODAT 27.A r1 – E2SE7A (svensk el), 2027-04-01–2027-06-30'
    ny['kolumner']['När och hur i 27.A'] = ('Ange det giltiga nätområde där mottagaren är anvisad leverantör. Fältet är obligatoriskt '
                                            'i Z04A.')
    ny['kolumner']['Beslut vid mottagning'] = (
        '2027-04-01–2027-06-30: fält 260 ska finnas, ha rätt format och vara ett giltigt nätområde där mottagaren är anvisad leverantör '
        '(Bilaga 4 s. 125; ägarbeslut 2026-12-10). Saknat fält ger ERC 41 och fel område ERC 42 med A904 260 (FK-P27-PF-Z04A-260). '
        'Sistahandsleverantörens roll prövas inte, och Z04A avvisas inte av det skälet före 2027-07-01 (SFS 2026:1282 1 §).')
    ny['kolumner']['Regelgrund'] = 'Perioddel 2027-04-01–2027-06-30 av P27-PF-Z04A-260 (S5-06)'
    kalla, citat = K['AGARBESLUT_1210']
    motiv = ('S5-06 (granskare A, A-9): N14 daterade P27-PF-Z04A-260 från 2027-07-01, men radens grundkrav för fält 260 gäller från '
             '2027-04-01 och PF-Z04A-260 slutar 2027-03-31. Ny rad för perioden 2027-04-01–2027-06-30 med grundkravet och, enligt '
             'ägarbeslut 2026-12-10 (Ä12), områdesprövningen för anvisad leverantör men inte för sistahandsleverantör (giltig_fran 2027-04-01, giltig_till 2027-06-30). Skrivna för perioden: regel, forvantat_beteende, testfall, '
             'sakerhet_grund, kalla_citat, kolumner.Regel-ID, kolumner.Profil och giltighet, kolumner.När och hur i 27.A, '
             'kolumner.Beslut vid mottagning, kolumner.Regelgrund; övriga fält är oförändrade kopior.')
    logg.poster.append(OrderedDict([('rad_id', ny_id), ('fynd_id', 'S5-06'), ('falt', '(ny rad)'), ('fore', None), ('efter', grund),
                                    ('motiv', motiv), ('kalla', kalla), ('citat', citat)]))
    # Raden skapades i S5-06 utan rollprövning (granskad av C och D) och skrevs om efter ägarbeslut 2026-12-10 (Ä12). Posten nedan
    # gör ändringen sökbar under beslutets fynd-id (granskare E, E-1).
    logg.poster.append(OrderedDict([
        ('rad_id', ny_id), ('fynd_id', 'BESLUT-2026-12-10'), ('falt', 'regel'), ('fore', S5_06_GRUND), ('efter', grund),
        ('motiv', 'Ägarbeslut 2026-12-10 (Ä12): områdesprövningen för anvisad leverantör gäller även april–juni 2027; bara '
                  'sistahandsleverantörens roll prövas först från 2027-07-01. Mot den granskade S5-06-raden (utan rollprövning) är också '
                  'forvantat_beteende, testfall, sakerhet_grund, kalla_citat, kolumner.När och hur i 27.A och kolumner.Beslut vid '
                  'mottagning skrivna om på samma sätt.'),
        ('kalla', kalla), ('citat', citat)]))
    ut.insert(ut.index(gammal) + 1, ny)
    per_id[ny_id] = ny

    # ---------------- S5-07: FK-P27-PF-Z04A-260, "tas alltid emot" (granskare A, A-10) ----------------
    p = per_id['FK-P27-PF-Z04A-260']
    n = logg.ersatt(p, r'Tillfälligt val: Z04A tas alltid emot till och med 2027-06-30;',
                    S5_07_TEXT,
                    'S5-07', 'S5-07 (granskare A, A-10): "tas alltid emot till och med 2027-06-30" gick inte ihop med radens felkod '
                    'ERC 42 från 2027-04-01. Undantaget gäller bara rollbrist; fältfel gäller från 2027-04-01, som Felkod och TF2 redan säger.',
                    'BIL4_260', falt=['kolumner.Kontroll vid mottagning'])
    kräv(n == 1, 'S5-07: mönstret saknas')
    # Ägarbeslut 2026-12-10 (Ä12): områdesprövningen för anvisad leverantör gäller även april–juni 2027; bara sistahandsrollen väntar.
    motiv = ('Ägarbeslut 2026-12-10 (Ä12): följ källan. Området för anvisad leverantör prövas utan uppehåll (Bilaga 4 s. 125 i 26.A och '
             '27.A); bara sistahandsleverantörens roll prövas först från 2027-07-01. Beslutet 2026-12-07 ändras på den punkten.')
    n0 = logg.ersatt(p, re.escape(S5_07_TEXT), AE12_TEXT, 'BESLUT-2026-12-10', motiv, 'AGARBESLUT_1210',
                     falt=['kolumner.Kontroll vid mottagning'])
    kräv(n0 == 1, 'Ä12: S5-07-texten saknas')
    n = logg.ersatt(p, r'Rollbrist \(mottagaren har inte rollen i området\) prövas först från 2027-07-01\.',
                    'Sistahandsleverantörens roll prövas först från 2027-07-01; området för anvisad leverantör prövas från 2027-04-01 '
                    '(ägarbeslut 2026-12-10).', 'BESLUT-2026-12-10', motiv, 'AGARBESLUT_1210', falt=['kolumner.Felkod'])
    n += logg.ersatt(p, r'\(inte rollbrist, som prövas först från 2027-07-01\)',
                     '(också ett område där mottagaren inte är anvisad leverantör; sistahandsrollen prövas först från 2027-07-01)',
                     'BESLUT-2026-12-10', motiv, 'AGARBESLUT_1210', falt=['testfall'])
    kräv(n == 2 and 'ollbrist' not in radtext(p).replace('(rollbrist)', ''), 'Ä12: rollbrist står kvar i FK-P27-PF-Z04A-260')
    # Ägarbeslut 2026-12-10 (Ä13): V48-U02 gäller S19-varianten Z13S.
    p = per_id['V48-U02']
    kräv(p['giltig_fran'] == '' and p['giltig_till'] == '' and 'Z13S' in p['regel'], 'Ä13: oväntad rad V48-U02')
    logg.andra(p, 'giltig_fran', '2027-04-01', 'BESLUT-2026-12-10',
               'Ägarbeslut 2026-12-10 (Ä13; granskare D, D-9): raden gäller Z13S vid energidelning, alltså S19-varianten, som finns först '
               'i 27.A (från 2027-04-01). Samma regel i SENERGI-K-Z13S-Z03 har samma startdatum.', 'AGARBESLUT_1210')

    # ---------------- S5-08: 27.A-rader utan startdatum, och en periodkolumn (granskare A, A-11) ----------------
    s5_08 = [p['id'] for p in ut if p['utgava'] == '27.A r1' and p['giltig_fran'] == '']
    kräv(len(s5_08) == 12, 'S5-08: %d rader, väntat 12' % len(s5_08))
    for i in s5_08:
        logg.andra(per_id[i], 'giltig_fran', '2027-04-01', 'S5-08',
                   'S5-08 (granskare A, A-11): raden har 27.A-ID (utgava 27.A r1) men saknade startdatum. P 27.A r1 gäller från 2027-04-01.',
                   'S5_27A_START')
    p = per_id['Z04A-BILATERAL-FRAN-2027-07-01']
    kräv(p['kolumner'].get('Giltig från') == '2026-04-01' and p['giltig_fran'] == '2027-07-01',
         'S5-08: oväntad rad Z04A-BILATERAL-FRAN-2027-07-01')
    logg.andra(p, 'kolumner.Giltig från', '2027-07-01', 'S5-08',
               'S5-08 (granskare A, A-11): kolumnen Giltig från sa 2026-04-01 i den delade radens del från 2027-07-01 (N07).', 'SISTAHAND')

    # ---------------- S5-09: V02 utan datum (granskare D, D-1, blockerande; granskare C, C-5) ----------------
    p = per_id['V02']
    kräv(p['giltig_fran'] == '' and p['giltig_till'] == '' and 'Välj 26.A r4' in p['regel'], 'S5-09: oväntad rad V02')
    kräv(per_id['V03']['giltig_fran'] == '2027-04-01', 'S5-09: V03 börjar inte 2027-04-01')
    motiv = ('S5-09 (granskare D, D-1; granskare C, C-5): raden säger "Välj 26.A r4" och anger PRODAT:D:97A:UN:E2SE6A och '
             'APERAK:D:96A:UN:E2SE6A men saknade datum, så den gällde också efter profilbytet och krockade med V03 (E2SE7A från '
             '2027-04-01). Raden gäller 26.A:s giltighetstid.')
    logg.andra(p, 'giltig_fran', '2026-04-01', 'S5-09', motiv, 'P26_SLUT')
    logg.andra(p, 'giltig_till', '2027-03-31', 'S5-09', motiv, 'P26_SLUT')

    # ---------------- S5-10: S19-varianten utanför fliken (granskare D, D-2) ----------------
    for i in S19_UTANFOR_FLIKEN:
        p = per_id[i]
        kräv(p['giltig_fran'] == '' and p['giltig_till'] == '' and re.search(r'Z1[3458]S', p['meddelande'] + ' ' + radtext(p)),
             'S5-10: oväntad rad ' + i)
        logg.andra(p, 'giltig_fran', '2027-04-01', 'S5-10',
                   'S5-10 (N13, samma fel utanför listan; granskare D, D-2): raden gäller en S19-variant (Z13S, Z14S, Z15S eller Z18S) vid '
                   'energidelning, men saknade startdatum. S19 finns först i 27.A (från 2027-04-01); januari–mars 2027 gäller S17.',
                   'S5_S19_VARIANT')

    # ---------------- S5-11: "Gällande 26.A r4" i meddelandebeskrivningar utan slutdatum (granskare D, D-3) ----------------
    s5_11 = []
    for p in ut:
        if p['id'].startswith('MSG-P-') and not p['giltig_till'] and GALLANDE_26A in radtext(p):
            n = logg.ersatt(p, re.escape(GALLANDE_26A), GALLANDE_BADA, 'S5-11',
                            'S5-11 (granskare D, D-3): meddelandebeskrivningen saknar slutdatum och gäller också från 2027-04-01, men '
                            'statusen sa "Gällande 26.A r4". Funktion, kod och riktning är oförändrade i 27.A r1 enligt jämförelsen i '
                            'omgång 20; statusen anger nu båda utgåvorna.', 'P26_SLUT')
            kräv(n > 0, 'S5-11: mönstret saknas i ' + p['id'])
            s5_11.append(p['id'])
    kräv(len(s5_11) == 33, 'S5-11: %d rader, väntat 33' % len(s5_11))

    # ---------------- Bedömning av 26.A-citerade rader utan 26.A-ID och slutdatum ----------------
    bedomning_26a = [(p['id'],) + bedom_26a(p) for p in ut if ar_diag_26a(p)]

    for p in ut:
        p['kallkategori'] = kallkategori_for(p)
    return {'s5_01': s5_01, 'bedomning_26a': bedomning_26a}
