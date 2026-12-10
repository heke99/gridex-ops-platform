"""Rättelserna i omgång 20: M1–M11, N01–N22, D35, granskningarna av PR #1338 och ägarbesluten 2026-12-07.

Anropas av bygg_v55.py. Tar emot indata som en ordbok och returnerar alla resultat som en ordbok."""
import csv
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict

from v55_gemensamt import *  # noqa: F401,F403


def kor(S):
    M_LISTOR = S.get('M_LISTOR')
    N = S.get('N')
    ej_rattade = S.get('ej_rattade')
    f = S.get('f')
    flyttas = S.get('flyttas')
    fp_skal = S.get('fp_skal')
    i = S.get('i')
    ids = S.get('ids')
    logg = S.get('logg')
    m = S.get('m')
    n = S.get('n')
    nya_efter = S.get('nya_efter')
    p = S.get('p')
    r = S.get('r')
    rader = S.get('rader')
    v54 = S.get('v54')
    v54_utanfor = S.get('v54_utanfor')
    x = S.get('x')

    # ---------------- M1: formatfel i 7111 ger negativt CONTRL ----------------
    # Bara 242-avsteget ersätts; övriga avsteg i raden (217, 254) står kvar. Avkortade texter (…) ersätts också.
    M1_GAMMAL = re.compile(r'242_SAKNAS_I_FÖRSTA_7110\s*·\s*fält 242\s*·\s*ERC 41\s*·\s*'
                           r'(?:El kräver 242 i C889 position 4\. Ett separat eller oanvänt element fyller det inte\.|[^|;\n]*?…)')
    M1_NY = ('242_I_7111_FORMATFEL · fält 242 · negativt CONTRL (UCI/0083 = 4), ingen APERAK · '
             'Produktkoden (4–5 tecken) ryms inte i C889/7111 (an..3). Formatfelet är ett syntaxfel som '
             'upptäcks i syntaxkontrollen (T 24.A r7 §2.1.2; P 26.A r4 s. 87).')
    M1_HELA = (' Syntaxfelet avvisar hela utbytet med negativt CONTRL, så övriga fältavsteg i raden leder inte till APERAK.')
    for i in M_LISTOR['M1']:
        p = rader[i]
        kol = 'kolumner.Fältavsteg och felkod'
        gammal = hamta(p, kol)
        kräv(gammal and M1_GAMMAL.search(gammal), 'M1: 242-avsteget saknas i ' + i)
        motiv = 'M1: formatfel i dataelement (7111 an..3) är ett syntaxfel och ger negativt CONTRL, inte APERAK 41/242.'
        n = 0
        for f in textfalt(p):
            v = hamta(p, f)
            if not isinstance(v, str) or not M1_GAMMAL.search(v):
                continue
            ny_v = M1_GAMMAL.sub(M1_NY, v)
            if re.search(r'\b(?!242_)\d{3}_[A-ZÅÄÖ_]+\s*·', ny_v):
                ny_v = ny_v.rstrip() + M1_HELA
            logg.andra(p, f, ny_v, 'M1', motiv, 'CONTRL_FORMAT')
            n += 1
        for f in ('forvantat_beteende', 'testfall'):
            if '242_I_7111_FORMATFEL' not in p[f]:
                logg.andra(p, f, p[f].rstrip() + ' Raden har också formatfelet i 7111 (fält 242), som ger negativt CONTRL för hela '
                           'utbytet; APERAK-utfallet nås därför inte.', 'M1', motiv, 'CONTRL_FORMAT')
        kräv(not any(isinstance(hamta(p, f), str) and '242_SAKNAS_I_FÖRSTA_7110' in hamta(p, f) for f in textfalt(p)),
             'M1: gammalt utfall kvar i ' + i)
        logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; T 24.A r7 §2.1.2 s. 12–13; P 26.A r4 s. 87', 'M1', motiv, 'CONTRL_FORMAT')
        logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + K['CONTRL_FORMAT'][1], 'M1', motiv, 'CONTRL_FORMAT')

    # ---------------- M2 och N02: fält 316 (R), kontroll frivillig ----------------
    F316 = ('Kontroll frivillig (Bil. 4 s. 121: gråmarkerat fält behöver inte kontrolleras, oavsett om det finns med eller inte). '
            'Saknat fält 316 får ge ERC 41 med A904 316; positiv APERAK är också tillåten.')
    ersatt_316 = [
        (r'Ingen kontroll, varken om fältet finns eller saknas \(Bil\. 4 s\. 121\)\.', F316),
        (r'En särskild tvingande APERAK-kod kan därmed inte härledas enbart från utelämningen\.',
         'Avvisning med ERC 41/316 är därför tillåten men inte tvingande.'),
        (r'Ingen tvingande negativ APERAK-kod fastställs enbart av utelämningen\.',
         'Avvisning med ERC 41/316 är tillåten men inte tvingande (kontroll frivillig, Bil. 4 s. 121).'),
        (r'Ingen kontroll: grå rad i bilaga 4 (s\.\d+)\.', r'Grå rad i bilaga 4 \1: kontroll frivillig.'),
        (r'Saknat eller felaktigt fält ger ingen negativ APERAK\.',
         'Saknat fält får ge ERC 41 och felaktigt innehåll ERC 42, med A904 316; positiv APERAK är också tillåten.'),
        (r'Grått eller X-fält kontrolleras inte och ger ingen avvisning \(Bil\. 4 s\. 121\)\.',
         'Grått fält behöver inte kontrolleras (Bil. 4 s. 121): för fält 316 (R) är både positiv APERAK och ERC 41/316 tillåtna. '
         'X-fält ger aldrig avvisning (T §7.5).'),
        (r'"mottagning": "accepted"', '"mottagning": "accepted|rejected_41_316"'),
    ]
    for fynd, ids in (('M2', M_LISTOR['M2']), ('N02', N['N02'])):
        motiv = ('%s: fält 316 är R i §2.2 och grått i Bilaga 4. "Behöver inte kontrolleras" är en befrielse, inget förbud: '
                 'kontrollen är frivillig och avvisning med 41/316 är tillåten.' % fynd)
        for i in ids:
            p = rader[i]
            n = 0
            for monster, ny in ersatt_316:
                n += logg.ersatt(p, monster, ny, fynd, motiv, 'BIL4_316')
            kräv(n > 0, '%s: inget mönster i %s' % (fynd, i))

    # ---------------- N03: grå O-fält ----------------
    for i in N['N03']:
        p = rader[i]
        f = p['falt']
        motiv = 'N03: grått O-fält. Saknat O-fält ger aldrig avvisning, men felaktigt medskickat innehåll får ge 42 (kontroll frivillig).'
        ny = ('Saknat O-fält ger aldrig avvisning. Felaktigt medskickat innehåll får ge ERC 42 med A904 %s; '
              'positiv APERAK är också tillåten (kontroll frivillig).' % f)
        if f == '249' and 'Datumformatet bör ändå kontrolleras' not in json.dumps(p, ensure_ascii=False):
            ny += ' Datumformatet bör kontrolleras (Bil. 4 s. 121).'  # granskare B (B-10): ingen dubblering
        n = logg.ersatt(p, r'Ingen kontroll: grå rad i bilaga 4 (s\.\d+)\.', r'Grå rad i bilaga 4 \1: kontroll frivillig.',
                        'N03', motiv, 'BIL4_DATUM' if f == '249' else 'BIL4')
        n += logg.ersatt(p, r'Saknat eller felaktigt fält ger ingen negativ APERAK\.', ny.replace('\\', '\\\\'),
                         'N03', motiv, 'BIL4_DATUM' if f == '249' else 'BIL4')
        kräv(n > 0, 'N03: inget mönster i ' + i)

    # ---------------- N04: grå D-fält ----------------
    for i in N['N04']:
        p = rader[i]
        f = p['falt'] if p['falt'] != 'X' else 'för fakturamottagargruppen'
        motiv = 'N04: grått D-fält. Ouppfyllt villkor ger ingen avvisning; uppfyllt villkor betyder kontroll frivillig med 41/42 tillåtet.'
        ny = ('Ouppfyllt villkor: medskickat fält ger ingen negativ APERAK (Bil. 4 s. 121). Uppfyllt villkor: kontroll frivillig; '
              'saknat fält får ge ERC 41 och felaktigt innehåll ERC 42, med A904 %s.' % f)
        n = logg.ersatt(p, r'Ingen kontroll: grå rad i bilaga 4 (s\.\d+)\.', r'Grå rad i bilaga 4 \1: kontroll frivillig.',
                        'N04', motiv, 'BIL4_D')
        n += logg.ersatt(p, r'Saknat eller felaktigt fält ger ingen negativ APERAK\.', ny, 'N04', motiv, 'BIL4_D')
        kräv(n > 0, 'N04: inget mönster i ' + i)

    # ---------------- N01 (+ samma motsägelse i sändrader i fältkatalogen) ----------------
    INGEN = 'Ingen kontroll, varken om fältet finns eller saknas (Bil. 4 s. 121).'
    FRIVILLIG = ('Kontroll frivillig (Bil. 4 s. 121: gråmarkerat fält behöver inte kontrolleras, oavsett om det finns med eller inte). '
                 'Görs kontrollen gäller kolumnen Felkod; avstår Gridex från kontrollen ges ingen negativ kvittens för fältet.')
    positiv_erc = re.compile(r'ERC 4[12]\b')
    n01 = set(N['N01'])
    n01_extra = []
    for p in rader.values():
        if p['typ'] != 'fält':
            continue
        kvm = hamta(p, 'kolumner.Kontroll vid mottagning') or ''
        felkod = hamta(p, 'kolumner.Felkod') or ''
        if INGEN not in kvm or not positiv_41_42(felkod):
            continue
        if p['id'] not in n01:
            n01_extra.append(p['id'])
    for i in N['N01'] + n01_extra:
        p = rader[i]
        extra = i not in n01
        motiv = ('N01: kolumnen Kontroll vid mottagning sade "Ingen kontroll" medan Felkod och TF1/TF2 kräver ERC 41/42. '
                 'Källan gör kontrollen frivillig; båda utfallen anges som tillåtna.')
        if extra:
            motiv = ('N01 (samma motsägelse i en sändrad i fältkatalogen, utanför N01:s lista): kolumnerna Kontroll vid mottagning '
                     'och Felkod motsäger varandra. Källan gör kontrollen frivillig.')
        kvm = hamta(p, 'kolumner.Kontroll vid mottagning')
        kräv(INGEN in kvm, 'N01: mönstret saknas i ' + i)
        logg.andra(p, 'kolumner.Kontroll vid mottagning', kvm.replace(INGEN, FRIVILLIG), 'N01', motiv, 'BIL4')
        if not extra and positiv_erc.search(p['testfall']):
            logg.andra(p, 'testfall', p['testfall'] + ' Kontrollen är frivillig (Bil. 4 s. 121): positiv APERAK för fältet är också ett tillåtet utfall.',
                       'N01', motiv, 'BIL4')
        if not extra and positiv_erc.search(p['forvantat_beteende']):
            logg.andra(p, 'forvantat_beteende', p['forvantat_beteende'] + ' (Kontroll frivillig enligt Bil. 4 s. 121; positiv APERAK är också tillåten.)',
                       'N01', motiv, 'BIL4')

    # ---------------- Varianter av N01–N04 utanför listorna ----------------
    # Samma text ("Ingen kontroll, varken om fältet finns eller saknas") i en rad som på annat ställe kräver ERC 41/42.
    FRIVILLIG_RAD = ('Kontroll frivillig (Bil. 4 s. 121: gråmarkerat fält behöver inte kontrolleras, oavsett om det finns med eller inte). '
                     'Görs kontrollen gäller radens felkod; avstår Gridex från kontrollen ges ingen negativ kvittens för fältet.')
    variant_n01 = []
    for p in rader.values():
        t = radtext(p)
        if INGEN not in t or not positiv_41_42(t.replace(INGEN, '')):
            continue
        status = (hamta(p, 'kolumner.Tryckt status för huvudtyp') or hamta(p, 'kolumner.R/D/O i undertypen') or '').strip()[:1]
        fynd = 'N01' if p['typ'] == 'fält' else {'D': 'N04', 'O': 'N03', 'R': 'N02'}.get(status, 'N01')
        motiv = ('%s (samma motsägelse utanför fyndets lista): raden sade "Ingen kontroll" men kräver på annat ställe ERC 41/42. '
                 'Källan gör kontrollen frivillig; båda utfallen är tillåtna.' % fynd)
        n = 0
        for f in textfalt(p):
            v = hamta(p, f)
            if isinstance(v, str) and INGEN in v:
                logg.andra(p, f, v.replace(INGEN, FRIVILLIG_RAD), fynd, motiv, 'BIL4_D' if fynd == 'N04' else 'BIL4')
                n += 1
        kräv(n > 0, 'variant N01: inget fält ändrat i ' + p['id'])
        variant_n01.append(p['id'])

    # ---------------- M3: P26-R4-10-NO-OLD-METER ----------------
    p = rader['P26-R4-10-NO-OLD-METER']
    motiv = 'M3: raden sade emot sig själv (regeln 41/225, kolumnerna positiv APERAK och ERC 100). Kontrollen är frivillig; 41/225 är tillåtet.'
    gammal_regel = p['regel']
    ny_regel = ('Kontroll frivillig (Bil. 4 s. 125). Kontrolleras fältet ger saknat fält 225 i Z10M, register 1, negativ APERAK med ERC 41 '
                'och A904=225; positiv APERAK är också förenlig med källan.')
    for f in TEXTFALT:
        if gammal_regel in p[f]:
            logg.andra(p, f, p[f].replace(gammal_regel, ny_regel), 'M3', motiv, 'M3')
    logg.andra(p, 'kolumner.Förväntat källutfall',
               '225 är grått i Bil. 4 s. 125: kontrollen är frivillig, inget förbud. Kontrolleras fältet ger saknat 225 negativ APERAK '
               'med ERC 41 och A904=225, som regeln anger; positiv APERAK (BGM 34, ERC 100) är också förenlig med källan. '
               'Egen sändning ska ändå ha 225 enligt §2.2.', 'M3', motiv, 'M3')
    logg.andra(p, 'kolumner.ERC', '41 (tillåtet); 100 om kontrollen inte görs', 'M3', motiv, 'M3')

    # ---------------- N05: fält som inte används i UTILTS ----------------
    for i in N['N05']:
        p = rader[i]
        motiv = 'N05: fältet används inte i varianten (–). Ett medskickat, även felaktigt, värde får inte ge ERC 42 eller negativt APERAK (T §7.5).'
        n = logg.ersatt(p, r'Skickas det ändå prövas bara giltiga koder.*\Z',
                        'Skickas det ändå läses värdet inte, eller läses utan verkan: ett medskickat värde, även ett felaktigt, '
                        'får aldrig ge ERC 42 eller negativt APERAK, och transaktionen går vidare (T 24.A r7 §7.5 s. 37).',
                        'N05', motiv, 'T75', flaggor=re.S)
        kräv(n > 0, 'N05: inget mönster i ' + i)
        if 'Svk27' in json.dumps(p['kolumner'], ensure_ascii=False):
            # Granskare B (B-10): raden har öppen fråga Svk27 om att produktlistan kräver fältet för vissa E66-produkter.
            logg.ersatt(p, r'och transaktionen går vidare \(T 24\.A r7 §7\.5 s\. 37\)\.',
                        'och transaktionen går vidare (T 24.A r7 §7.5 s. 37). Gäller när fältet är – för den aktuella produkten; '
                        'för U108Q, UT304Q och UT305Q, där produktlistan anger fältet, se den öppna frågan Svk27 (L-Svk27).',
                        'N05', motiv + ' Granskare B (B-10): undantaget för produkterna i Svk27 anges.', 'T75',
                        falt=['kolumner.Mottagarens kontroll'])

    # ---------------- N06: avslutande blank ger negativt CONTRL ----------------
    for i in N['N06']:
        p = rader[i]
        motiv = ('N06: provets indata har en avslutande blank i kvalificeraren ("92 "). Det är ett syntaxfel som ger negativt CONTRL. '
                 'Fallet med ledande blank läggs som ett nytt prov med APERAK 41.')
        original = json.loads(json.dumps(p))
        ersatt = [
            (r'Ledande/avslutande blank ska inte reparera fysisk kvalificerare\. Objektet saknar då både 210 och 211: BGM 34, ERC 41, '
             r'A904 210 och/eller 211 \(TGT 5\.4\.1\)\.',
             'Avslutande blank i dataelement är ett syntaxfel (T 24.A r7 §2.1.1 s. 12): negativt CONTRL (UCI/0083 = 4), ingen APERAK.'),
            (r'Ledande/avslutande blank ska inte reparera fysisk kvalificerare\.',
             'Avslutande blank i dataelement är ett syntaxfel: negativt CONTRL, ingen APERAK.'),
            (r'"a204": "34"', '"a204": null'),
            (r'"mottagning": "rejected"', '"mottagning": "contrl_negativ"'),
            (r'"falt_erc": "41"', '"falt_erc": null'),
            (r'"felalternativ": \["210", "211"\]', '"felalternativ": []'),
        ]
        n = 0
        for monster, ny in ersatt:
            n += logg.ersatt(p, monster, ny, 'N06', motiv, 'BLANK')
        kräv(n > 0, 'N06: inget mönster i ' + i)
        logg.andra(p, 'kalla_sida', 'T 24.A r7 §2.1.1 s. 12', 'N06', motiv, 'BLANK')
        # Granskare B (B-10): metadata som hörde till det gamla APERAK-utfallet följer med till ledande blank-provet, inte hit.
        motiv_b = motiv + ' Granskare B (B-10): dokument, provkoppling och hänvisning till TGT 5.4.1 hörde till APERAK-utfallet.'
        logg.andra(p, 'kalla_dokument', 'Generella tekniska regler T 24.A r7', 'N06', motiv_b, 'BLANK')
        logg.andra(p, 'provar_regel', 'okopplad', 'N06', motiv_b, 'BLANK')
        logg.ersatt(p, r' \| Se TGT 5\.4\.1', '', 'N06', motiv_b, 'BLANK', falt=['testfall'])
        logg.andra(p, 'kolumner.Regel-ID', '', 'N06', motiv_b, 'BLANK')
        logg.andra(p, 'kolumner.Officiell källa', '', 'N06', motiv_b, 'BLANK')
        logg.andra(p, 'kalla_citat', K['BLANK'][1], 'N06', motiv, 'BLANK')
        # Nytt prov: ledande blank (syntaktiskt giltigt i an..3, ogiltig kvalificerare)
        ny = original
        ny['id'] = i + '-LEDANDE-BLANK'
        ny['befintligt_id'] = ny['id']
        for f in textfalt(ny):
            v = hamta(ny, f)
            if isinstance(v, str):
                v = v.replace('DTM+92 :', 'DTM+ 92:').replace('DTM+93 :', 'DTM+ 93:')
                v = v.replace('Ledande/avslutande blank ska inte reparera fysisk kvalificerare.',
                              'Ledande blank i kvalificeraren (blanktecken före 92 eller 93) är syntaktiskt giltig i an..3 '
                              'men ingen giltig kvalificerare.')
                satt(ny, f, v)
        ny['kolumner']['Prov-ID'] = ny['id']
        ny['sakerhet_grund'] = ('Omgång 20 (N06): nytt prov delat ur %s. Ledande blank är syntaktiskt giltig, så felet prövas i APERAK '
                                '(41/210 eller 41/211). ' % i) + ny['sakerhet_grund']
        ny['andringar_v55'] = ['N06']
        nya_efter.setdefault(i, []).append(ny)
        logg.poster.append(OrderedDict([
            ('rad_id', ny['id']), ('fynd_id', 'N06'), ('falt', '(ny rad)'), ('fore', None), ('efter', ny['regel']),
            ('motiv', 'N06: provet delas. Ledande blank ger APERAK 41/210 eller 41/211; avslutande blank ger negativt CONTRL (se %s).' % i),
            ('kalla', K['BLANK'][0]), ('citat', K['BLANK'][1]),
        ]))

    # ---------------- N21: Z14N-fält ----------------
    for i in N['N21']:
        p = rader[i]
        motiv = 'N21: regeltexten sade "i Z14: R" fast fältet utelämnas i Z14N. Huvudtypens status anges separat.'
        n = logg.ersatt(p, r'^Fält (\d+) \(([^)]*)\) i Z14: R;', r'Fält \1 (\2) i Z14N: – (utelämna). Huvudtyp Z14: R;',
                        'N21', motiv, 'Z14N', falt=list(TEXTFALT), flaggor=re.M)
        n += logg.ersatt(p, r'Fält (\d+) \(([^)]*)\) i Z14: R;', r'Fält \1 (\2) i Z14N: – (utelämna). Huvudtyp Z14: R;',
                         'N21', motiv, 'Z14N', falt=list(TEXTFALT))
        kräv(n > 0, 'N21: inget mönster i ' + i)

    # ---------------- N07: omöjliga intervall, delas i två perioder ----------------
    # Varje fält delas per period: fraser och utfallskolumner som beskriver båda perioderna ersätts med periodens egen del.
    # Från 2027-07-01 följer B-delen Svk5 och beslutsraderna: fel i fält 260 ger ERC 42 med A904 260 (P 27.A r1 Bilaga 4 s. 125).
    # Felkod när den materiella förutsättningen saknas anges inte i källan (L27-04); det tidigare tillfälliga valet A904 223 utgår.
    N07_B_SATS = ('prövas mot fält 260: områdes-id ska vara ett giltigt nätområde där mottagaren är sistahandsleverantör, och fel ger '
                  'ERC 42 med A904 260 (P 27.A r1 Bilaga 4 s. 125; Svk5); P 27.A §2.1 s. 15 säger ”bör avvisas”. Felkod när den '
                  'materiella förutsättningen (förlorat balansansvar som inte återställts) saknas anges inte i källan (lucklistan L27-04)')
    N07_A_SATS = 'tas alltid emot och behandlas; ingen avvisning för saknade förutsättningar hos mottagaren (daterad regel med källa, Svk5, se Beslut 2026-12-05)'
    N07_TVA = ('tas alltid emot och behandlas till och med 2027-06-30 (Daterad regel med källa (Svk5, se Beslut 2026-12-05); det som '
               'källan inte anger för 2027 står i lucklistan L27-04 och tas inte med nu. Tillfälligt val: från 2027-07-01 kontrolleras '
               'fält 260 (giltigt nätområde där mottagaren är sistahandsleverantör, P 27.A rev 1 Bilaga 4 s. 125), och ERC 42 med A904 '
               '223 (härledd, ej uttrycklig) sänds när förutsättningarna uppenbart saknas, annars handläggning; P 27.A §2.1 s. 15 säger '
               '”bör avvisas”)')
    N07_FRASER = [
        # (gammal text, del till och med 2027-06-30, del från 2027-07-01); literal ersättning i given ordning
        (N07_TVA, N07_A_SATS, N07_B_SATS),
        (N07_TVA.replace('tas alltid emot och behandlas till', 'tas alltid emot till'), N07_A_SATS, N07_B_SATS),
        ('Tillfälligt val: Z04A tas alltid emot till och med 2027-06-30; från 2027-07-01 kontrolleras fält 260 (giltigt nätområde där '
         'mottagaren är sistahandsleverantör, P 27.A rev 1 Bilaga 4 s. 125), och ERC 42 med A904 223 (härledd, ej uttrycklig) sänds när '
         'förutsättningarna (förlorat balansansvar som inte återställts) uppenbart saknas, annars handläggning.',
         'Tillfälligt val: Z04A tas alltid emot.',
         'Fält 260 kontrolleras: områdes-id ska vara ett giltigt nätområde där mottagaren är sistahandsleverantör, och fel ger ERC 42 '
         'med A904 260 (P 27.A r1 Bilaga 4 s. 125; Svk5). Felkod när den materiella förutsättningen (förlorat balansansvar som inte '
         'återställts) saknas anges inte i källan (lucklistan L27-04).'),
        ('Till och med 2027-06-30 ingen avvisning för saknade förutsättningar hos sistahandsmottagaren; från 2027-07-01 tillämpas '
         'P 27.A §2.1 ("bör avvisas").',
         'Ingen avvisning för saknade förutsättningar hos mottagaren.',
         'P 27.A §2.1 tillämpas ("bör avvisas").'),
        ('Till och med 2027-06-30 ger rollbristen i 260 ingen avvisning; från 2027-07-01 prövas förutsättningarna enligt P 27.A §2.1 '
         'och P 26.A rev 4 Bil. 4 s. 125 fält 260 ("Z04A - giltigt omr.id där leverantören är anvisad leverantör").',
         'Rollbristen i 260 ger ingen avvisning.',
         'Förutsättningarna prövas enligt P 27.A §2.1 och P 27.A r1 Bilaga 4 s. 125 fält 260 ("Z04A - giltigt omr.id där leverantören '
         'är anvisad leverantör / sistahandsleverantör"); fel ger ERC 42 med A904 260.'),
        ('Gällande 26.A r4 för svensk el',
         'Gällande 26.A r4 (till och med 2027-03-31) och 27.A r1 (2027-04-01–2027-06-30) för svensk el',
         'Gällande 27.A r1 för svensk el'),
    ]
    # Avkortade fält (förväntat beteende och testfall) slutar mitt i frasen.
    N07_AVKORTAD = re.compile(r'(tas alltid emot (?:och behandlas )?till och med 2027-06-30 \(Daterad regel med källa).*\Z', re.S)
    N07_REFKOLUMNER = ('kolumner.Källställen', 'kolumner.Källhänvisning och avsnitt', 'kolumner.Källa')
    N07_BARA_JULI = {'Z04AZ25-K-A-JULY-MISSING-ROLE'}  # provfallet gäller själv tiden efter 1 juli
    # Utfallskolumner per period. A204 är 34 i båda: koden 27 används bara när ingen anläggning kan läsas (P §3.5 s. 100).
    N07_KOLUMNER = {
        'kolumner.ERC': {'A': '100', 'B': '42'},
        'kolumner.Guideutgåva': {'A': 'P26 (till och med 2027-03-31) och P27 (2027-04-01–2027-06-30)', 'B': 'P27'},
    }

    def dela_period(v, period):
        for gammal, a, b in N07_FRASER:
            v = v.replace(gammal, a if period == 'A' else b)
        m = N07_AVKORTAD.search(v)
        if m:
            v = v[:m.start()] + (N07_A_SATS if period == 'A' else N07_B_SATS) + '.'
        return v

    def dela_rad(p, period):
        """Nya värden per fält för perioden ('A' till och med 2027-06-30, 'B' från 2027-07-01)."""
        nya = OrderedDict()
        for f in textfalt(p):
            v = hamta(p, f)
            if not isinstance(v, str) or f in N07_REFKOLUMNER:
                continue
            if f in N07_KOLUMNER:
                ny_v = N07_KOLUMNER[f][period] if (f != 'kolumner.Guideutgåva' or v == 'P26') else v
            else:
                ny_v = dela_period(v, period)
            if ny_v != v:
                nya[f] = ny_v
        return nya

    n07_delade = {}

    def dela_ny_rad(i, p, original, motiv_a, fynd, kalla_nyckel, prefix_a, prefix_b, extra_a=None, extra_b=None):
        """Gör p till delen till och med 2027-06-30 och lägger till en ny rad för tiden från 2027-07-01."""
        nya_a = dela_rad(p, 'A')
        nya_a.update(extra_a or {})
        for f, ny_v in nya_a.items():
            logg.andra(p, f, ny_v, fynd, motiv_a, kalla_nyckel)
        if prefix_a:
            logg.andra(p, 'regel', prefix_a + p['regel'], fynd, motiv_a, kalla_nyckel)
        ny = original
        andrade_b = dela_rad(ny, 'B')
        andrade_b.update(extra_b or {})
        for f, ny_v in andrade_b.items():
            satt(ny, f, ny_v)
        ny['id'] = i + '-FRAN-2027-07-01'
        ny['befintligt_id'] = ny['id']
        for k_, v_ in list(ny['kolumner'].items()):
            if v_ == i:
                ny['kolumner'][k_] = ny['id']
                andrade_b['kolumner.' + k_] = ny['id']
        ny['giltig_fran'] = '2027-07-01'
        ny['giltig_till'] = ''
        ny['regel'] = prefix_b + ny['regel']
        ny['sakerhet_grund'] = 'Omgång 20 (%s): delad ur %s, perioden från 2027-07-01. ' % (fynd, i) + ny['sakerhet_grund']
        ny['andringar_v55'] = [fynd]
        nya_efter.setdefault(i, []).append(ny)
        n07_delade[i] = ('A', ny)
        falt_lista = ', '.join(sorted(set(andrade_b) | {'regel'}))
        logg.poster.append(OrderedDict([
            ('rad_id', ny['id']), ('fynd_id', fynd), ('falt', '(ny rad)'), ('fore', None), ('efter', ny['regel']),
            ('motiv', '%s: delen från 2027-07-01 av den delade raden %s (giltig_fran 2027-07-01, giltig_till tom). Följande fält är '
                      'skrivna för perioden från 2027-07-01: %s; övriga fält är oförändrade kopior utan periodberoende innehåll.'
                      % (fynd, i, falt_lista)),
            ('kalla', K[kalla_nyckel][0]), ('citat', K[kalla_nyckel][1]),
        ]))

    for i in N['N07']:
        p = rader[i]
        kräv(p['giltig_fran'] == '2027-07-01' and p['giltig_till'] == '2027-06-30', 'N07: oväntade datum i ' + i)
        original = json.loads(json.dumps(p))
        if i in N07_BARA_JULI:
            motiv = ('N07: giltig_fran 2027-07-01 låg efter giltig_till 2027-06-30. Provfallet gäller själv tiden efter 1 juli '
                     '(Styrkt förutsättning), så raden gäller från 2027-07-01 och alla fält, också ERC och guideutgåvan, beskriver '
                     'bara den perioden. A904 260 enligt Svk5 och Bilaga 4 s. 125; A204 förblir 34 (P §3.5 s. 100).')
            logg.andra(p, 'giltig_till', '', 'N07', motiv, 'BIL4_260')
            for f, ny_v in dela_rad(p, 'B').items():
                logg.andra(p, f, ny_v, 'N07', motiv, 'BIL4_260')
            n07_delade[i] = ('B', None)
            continue
        motiv = ('N07: giltig_fran 2027-07-01 låg efter giltig_till 2027-06-30, så raden gällde aldrig. Raden delas per period i alla '
                 'fält, utfallskolumner och guideutgåva: denna del gäller till och med 2027-06-30 (anvisning); delen från 2027-07-01 '
                 '(sistahand, ERC 42 med A904 260 enligt Svk5) får ID %s-FRAN-2027-07-01.' % i)
        logg.andra(p, 'giltig_fran', '', 'N07', motiv, 'SISTAHAND')
        dela_ny_rad(i, p, original, motiv, 'N07', 'BIL4_260', 'Period till och med 2027-06-30 (anvisning): ',
                    'Period från 2027-07-01 (sistahand, elmarknadslagen 11 kap. 26–33 §§): ')

    # Svk5 blandar båda perioderna i samma rad och delas på samma sätt (variant av N07).
    SVK5_A = ('Till och med 2027-06-30 är Z04A från nätföretaget vid anvisning en ordinarie rutin som sänds senast tre dagar efter att '
              'leveransen påbörjats och som alltid tas emot (H 26B §4.1.2 s. 74; SFS 2026:1282 1 § och 21 §).')
    p = rader['Svk5']
    kräv(p['regel'].startswith(SVK5_A) and hamta(p, 'kolumner.Regel') == p['regel'], 'Svk5: oväntad text')
    svk5_b = p['regel'][len(SVK5_A):].strip()
    kräv(svk5_b.startswith('Från 2027-07-01') and 'A904 260' in svk5_b, 'Svk5: oväntad B-del')
    original = json.loads(json.dumps(p))
    motiv = ('N07 (samma fel i Svk5, utanför listan): raden blandade perioden till och med 2027-06-30 (anvisning) och perioden från '
             '2027-07-01 (sistahand). Raden delas: denna del gäller till och med 2027-06-30; delen från 2027-07-01 får ID '
             'Svk5-FRAN-2027-07-01.')
    logg.andra(p, 'giltig_till', '2027-06-30', 'N07', motiv, 'BIL4_260')
    dela_ny_rad('Svk5', p, original, motiv, 'N07', 'BIL4_260', '', '',
                extra_a=OrderedDict([
                    ('regel', SVK5_A), ('kolumner.Regel', SVK5_A),
                    ('forvantat_beteende', 'Z04A fält 260: ' + SVK5_A),
                    ('testfall', 'Indata: Z04A fält 260 enligt Beslut 2026-12-05 rad 90 (till och med 2027-06-30); förväntat: ' + SVK5_A),
                    ('kolumner.Testkrav', 'Z04A utan registrerad överenskommelse 2027-06-30 tas emot. Z04A 2027-06-30 med fält 260 för '
                                          'ett nätområde där Gridex inte är sistahandsleverantör tas emot.'),
                ]),
                extra_b=OrderedDict([
                    ('regel', svk5_b), ('kolumner.Regel', svk5_b),
                    ('forvantat_beteende', 'Z04A fält 260: ' + svk5_b),
                    ('testfall', 'Indata: Z04A fält 260 enligt Beslut 2026-12-05 rad 90 (från 2027-07-01); förväntat: ' + svk5_b),
                    ('kolumner.Testkrav', 'Z04A 2027-07-01 med och utan förlorat, ej återställt balansansvar; konkurs ensam utlöser inte '
                                          'godkänd Z04A. Z04A 2027-07-01 med fält 260 för ett nätområde där Gridex inte är '
                                          'sistahandsleverantör ger ERC 42 med A904 260.'),
                ]))

    # ---------------- N08 ----------------
    for i in N['N08']:
        p = rader[i]
        logg.andra(p, 'giltig_till', '', 'N08',
                   'N08: giltig_fran 2027-04-01 låg efter giltig_till 2027-03-31. Regeln (S19, E2SE7A) gäller från 2027-04-01 utan slutdatum.', 'P27')

    # ---------------- N09 ----------------
    for i in N['N09']:
        p = rader[i]
        kräv(p['giltig_till'] is None, 'N09: giltig_till är inte null i ' + i)
        logg.andra(p, 'giltig_till', '', 'N09', 'N09: giltig_till var null; formatet föreskriver tom sträng.', 'DATAFORMAT')

    # ---------------- N10 ----------------
    for i in N['N10']:
        p = rader[i]
        motiv = 'N10: 26.A-regel (E2SE6A) var daterad från 2027-04-01. Den gäller 2026-04-01–2027-03-31, som fältkatalogens FK-PF-*-312.'
        logg.andra(p, 'giltig_fran', '2026-04-01', 'N10', motiv, 'P26_312')
        logg.andra(p, 'giltig_till', '2027-03-31', 'N10', motiv, 'P26_312')

    # ---------------- Radens eget fönster (S17 vid energidelning januari–mars 2027) ----------------
    FONSTER_JAN_MARS = re.compile(r'2027-01-01\s*[–-]\s*2027-03-31|under januari[–-]mars 2027')
    FONSTER_KOLUMNER = ('Gren', 'När det gäller')

    def eget_fonster(p):
        """Fönstret 2027-01-01–2027-03-31 när radens egen gren eller situation anger det."""
        for k in FONSTER_KOLUMNER:
            if FONSTER_JAN_MARS.search(str((p.get('kolumner') or {}).get(k, ''))):
                return ('2027-01-01', '2027-03-31')
        return None

    def datera_26a(p, fynd, motiv, kalla_nyckel):
        f = eget_fonster(p)
        if f:
            motiv += (' Raden anger själv fönstret %s–%s (S17 vid energidelning enligt P 26.A §2.3), så det används i stället för '
                      '2026-04-01.' % f)
            logg.andra(p, 'giltig_fran', f[0], fynd, motiv, 'S17')
            logg.andra(p, 'giltig_till', f[1], fynd, motiv, 'S17')
            return
        if p['giltig_fran'] == '':
            logg.andra(p, 'giltig_fran', '2026-04-01', fynd, motiv, kalla_nyckel)
        kräv(p['giltig_fran'] <= '2027-03-31', '%s: giltig_fran efter 2027-03-31 i %s' % (fynd, p['id']))
        logg.andra(p, 'giltig_till', '2027-03-31', fynd, motiv, kalla_nyckel)

    # ---------------- N11 ----------------
    for i in N['N11']:
        p = rader[i]
        motiv = ('N11: E2SE6A-kravet för fält 312 saknade slutdatum och gällde parallellt med E2SE7A från 2027-04-01. '
                 'Slutdatum 2027-03-31; mottagning av E2SE6A till och med 2027-04-14 följer BD-01 och V55-D35-KVITTENS-MOTTAG.')
        datera_26a(p, 'N11', motiv, 'P26_312')

    DELSUFFIX = ('-SVAR2', '-SVAR', '-LUCKA', '-GRIDEX', '-EDIEL')

    def huvud_id(i):
        andrat = True
        while andrat:
            andrat = False
            for s_ in DELSUFFIX:
                if i.endswith(s_) and i[:-len(s_)] in rader:
                    i = i[:-len(s_)]
                    andrat = True
        return i


    # Familjer: huvudrad och delrader, och provfall med samma Prov-ID (med regeln som bär samma värde i Regel-ID).
    _forald = {}

    def _rot(x):
        while _forald.get(x, x) != x:
            x = _forald[x]
        return x

    def _forena(a, b):
        ra, rb = _rot(a), _rot(b)
        if ra != rb:
            _forald[max(ra, rb)] = min(ra, rb)

    _prov_ids = {str(r_.get('kolumner', {}).get('Prov-ID', '')) for r_ in rader.values()} - {''}
    for i_, r_ in rader.items():
        _forena(i_, huvud_id(i_))
        k_ = r_.get('kolumner') or {}
        for kol_ in ('Prov-ID', 'Regel-ID'):
            v_ = str(k_.get(kol_, ''))
            if v_ and v_ != i_ and v_ in _prov_ids and (kol_ == 'Prov-ID' or not v_ in rader):
                _forena(i_, 'PROV:' + v_)

    def grupp_id(i):
        return _rot(i)

    # ---------------- N12: alla 26.A-rader får slutdatum ----------------
    n12 = set(N['N12'])
    p27_ids = {i for i in rader if i.startswith(('P27-', 'FK-P27-'))}

    def motsvarighet(i):
        kand = []
        if i.startswith('P26-R4-'):
            kand += ['P27-R1-' + i[7:], 'P27-' + i[7:]]
        if i.startswith('P26-'):
            kand.append('P27-' + i[4:].replace('E2SE6A', 'E2SE7A'))
        if i.startswith('PF-'):
            kand.append('P27-PF-' + i[3:])
        if i.startswith('FK-PF-'):
            kand.append('FK-P27-PF-' + i[6:])
        kand += [k + '-ANVISAD' for k in list(kand)]
        if rader.get(i, {}).get('falt') == '312':
            m = re.search(r'Z\d\d[A-Z]{0,2}', i.split('E2SE6A-')[-1])
            if m:
                kand.append('FK-P27-PF-%s-312' % m.group(0))
        for k in kand:
            if k in p27_ids:
                return k
        return ''

    # Kluster som jämförts mot P 27.A r1 (omgång 20): oförändrade, så raderna gäller i båda utgåvorna utan slutdatum.
    # Undantag: fält 312 (versionen), som byter till E2SE7A och täcks av 27.A:s fältkatalog.
    JAMFORDA_KLUSTER = {'Z06 el fältkombinationer', 'Z04D och Z10M fält', 'Z04D och Z10M byggvillkor',
                        'Z10M villkor för 242 och 254', 'Z04D Z10M förväntade kontroller', 'Z06 el produktkoder'}
    JAMFORDA_RADER = {'PF-EL-320', 'PF-EL-240'}
    JAMFORELSE_PREFIX = 'Gäller i 26.A r4 och oförändrat i 27.A r1 (från 2027-04-01 med profil E2SE7A): '
    jamforda = []

    def jamford(p):
        return (p['utgava'] == '26.A r4' and p['falt'] != '312' and p['sakerhet'] not in ('INFO', 'PROV')
                and (p['flik'] in JAMFORDA_KLUSTER or p['id'] in JAMFORDA_RADER))

    utan_motsvarighet = []
    for p in list(rader.values()):
        i = p['id']
        if p['utgava'] == '26.A r4 + 27.A r1':
            if i in n12 and p['giltig_fran'] == '':
                logg.andra(p, 'giltig_fran', '2026-04-01', 'N12',
                           'N12: raden gäller oförändrat i 26.A och 27.A (kolumnen utgava = 26.A r4 + 27.A r1). Startdatum 2026-04-01, inget slutdatum.',
                           'P26_SLUT')
            continue
        if p['utgava'] != '26.A r4':
            continue
        if jamford(p):
            kn_jmf = 'P27_PRODUKTKODER' if p['flik'] == 'Z06 el produktkoder' else 'P27_OFORANDRAD'
            # Granskare B (B-7): för andra fält än 217/242/254 hänvisar raden till 27.A-fältkatalogens rad för samma undertyp och fält,
            # i stället för det allmänna citatet om fält 242 och 254.
            m_v = re.search(r'Z04D|Z10M|-04D-|-10-', i)
            if m_v and p['falt'] not in ('217', '242', '254', 'X', ''):
                v_ = {'-04D-': 'Z04D', '-10-': 'Z10M'}.get(m_v.group(0), m_v.group(0))
                fk27 = 'FK-P27-PF-%s-%s' % (v_, p['falt'])
                if fk27 in rader and rader[fk27]['kalla_citat']:
                    kn_jmf = 'FK27:' + fk27
                    K[kn_jmf] = ('%s (27.A-fältkatalogens rad %s, jämförd med P 26.A r4 i omgång 20)'
                                 % (rader[fk27]['kalla_sida'], fk27), rader[fk27]['kalla_citat'])
            motiv = ('N12: raden jämförd mot P 27.A r1 (omgång 20). Avsnittet är oförändrat utom profil (E2SE7A), datum i exemplen och '
                     'sidhuvuden, så raden gäller i både 26.A r4 och 27.A r1 utan slutdatum; v54/bygghandbok/99_andringar_2027.md §4 '
                     '(PV-012): "Övriga fält och APERAK-koder: Oförändrade".')
            logg.andra(p, 'utgava', '26.A r4 + 27.A r1', 'N12', motiv, kn_jmf)
            if p['giltig_fran'] == '':
                logg.andra(p, 'giltig_fran', '2026-04-01', 'N12', motiv, kn_jmf)
            logg.andra(p, 'giltig_till', '', 'N12', motiv, kn_jmf)
            logg.andra(p, 'regel', JAMFORELSE_PREFIX + p['regel'], 'N12', motiv, kn_jmf)
            logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; ' + K[kn_jmf][0], 'N12', motiv, kn_jmf)
            logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + K[kn_jmf][1], 'N12', motiv, kn_jmf)
            jamforda.append(i)
            continue
        mot = motsvarighet(i)
        if not mot:
            utan_motsvarighet.append(i)
        if i.startswith('FK-'):
            continue
        if p['giltig_till'] == '2027-03-31' and p['giltig_fran'] != '' and not (
                eget_fonster(p) and p['giltig_fran'] != eget_fonster(p)[0]):
            continue
        bas = 'N12' if i in n12 else 'N12 (26.A-rad utanför N12:s lista, samma fel)'
        motiv = ('%s: 26.A-regel utan slutdatum gällde parallellt med 27.A efter 2027-04-01. 27.A-motsvarighet: %s.'
                 % (bas, mot or 'saknas med samma ID-mönster; se täckningsluckan i kolumnen lucka'))
        datera_26a(p, 'N12', motiv, 'P26_SLUT')

    # ---------------- N13: S17 januari–mars, S19 från 2027-04-01 ----------------
    p = rader['PV-004']
    logg.andra(p, 'giltig_fran', '2027-04-01', 'N13',
               'N13: S19 finns först i 27.A. Januari–mars 2027 gäller 26.A med S17 (MSG-P-DELNING-26, N27-05).', 'S17')
    for i in ('MSG-P-DELNING-26', 'N27-05', 'ENERGI-JAN'):
        p = rader[i]
        motiv = 'N13: raden anger själv fönstret 2027-01-01–2027-03-31 (S17 och E2SE6A vid energidelning) men datumfälten var tomma.'
        if i == 'ENERGI-JAN':
            motiv = 'N13 (samma fel utanför listan): radens situation är "energidelning under januari–mars 2027" men datumfälten var tomma.'
            kräv(eget_fonster(p), 'N13: ENERGI-JAN saknar fönster')
        logg.andra(p, 'giltig_fran', '2027-01-01', 'N13', motiv, 'S17')
        logg.andra(p, 'giltig_till', '2027-03-31', 'N13', motiv, 'S17')
    # Regelrader som kräver S19 men saknar startdatum: S19 finns först i 27.A.
    for i in ('SENERGI-K-27-S17-FALSE', 'ENERGI-Z13S', 'ENERGI-Z18S', 'ENERGI-Z15S', 'V12', 'V48-B08'):
        p = rader[i]
        kräv(p['giltig_fran'] == '' and re.search(r'\bS19\b', p['regel']), 'N13: oväntad rad ' + i)
        logg.andra(p, 'giltig_fran', '2027-04-01', 'N13',
                   'N13 (samma fel utanför listan): raden kräver S19, som finns först i 27.A (från 2027-04-01), men saknade startdatum. '
                   'Januari–mars 2027 gäller S17.', 'S17')

    # ---------------- N14: sistahand från 2027-07-01 ----------------
    for i in N['N14']:
        p = rader[i]
        motiv = ('N14: sistahandsavvisning gällde 2027-04-01–06-30, före lagens 2027-07-01, och motsade Z04AZ25-K-F260-A-ROLE. '
                 'Gäller från 2027-07-01.')
        logg.andra(p, 'giltig_fran', '2027-07-01', 'N14', motiv, 'SISTAHAND')
        logg.andra(p, 'giltig_till', '', 'N14', motiv, 'SISTAHAND')
    # Samma fel i ägarbeslutsraderna (BESLUT, daterade 2027-04-01) och i en odaterad källrad. Källan vinner: lagens datum gäller
    # för sistahandsavvisningen. Kontrollen av fält 260 för anvisad leverantör finns i Bilaga 4 s. 125 i både 26.A och 27.A, så om den
    # ska gälla redan 2027-04-01–06-30 är ägarens val (fråga i README).
    motiv_260 = ('N14 (samma fel utanför listan): sistahandsavvisningen var daterad före lagens 2027-07-01 (SFS 2026:1282 1 §). Datumet '
                 'följer lagen; ägarbeslutets felkod (ERC 42, A904 260) står kvar. Bilaga 4 s. 125 har kontrollen av fält 260 i både 26.A '
                 '("anvisad leverantör") och 27.A ("anvisad leverantör / sistahandsleverantör"), så om kontrollen för anvisad leverantör ska '
                 'gälla redan 2027-04-01–06-30 styrs av ägarens val; frågan ställs till ägaren (README).')
    for i in ('P27-PF-Z04A-260-LUCKA', 'V32-S-01-LUCKA', 'Z04A-P27-ACK'):
        p = rader[i]
        kräv(p['giltig_fran'] == '2027-04-01' and 'Från 2027-04-01: ett Z04A' in p['regel'], 'N14: oväntad text i ' + i)
        logg.andra(p, 'giltig_fran', '2027-07-01', 'N14', motiv_260, 'BIL4_260')
        logg.ersatt(p, r'Från 2027-04-01: ett Z04A', 'Från 2027-07-01: ett Z04A', 'N14', motiv_260, 'BIL4_260')
    p = rader['V32-AK-Z04A-ROLE-SL']
    kräv(p['giltig_fran'] == '' and 'sistahandsrollen' in p['regel'], 'N14: oväntad text i V32-AK-Z04A-ROLE-SL')
    logg.andra(p, 'giltig_fran', '2027-07-01', 'N14',
               'N14 (samma fel utanför listan): raden avser P27:s sistahandsroll med avvisning men saknade datum; sistahandsrollen gäller '
               'från 2027-07-01 (SFS 2026:1282 1 §).', 'BIL4_260')
    # Rader som efter N14 gäller bara från 2027-07-01 får periodens text i alla fält (som B-delen i N07).
    n14_bara_juli = []
    for i in ('P27-PF-Z04A-260', 'P27-PF-Z04A-260-SVAR', 'P27-PF-Z04A-260-LUCKA', 'V32-S-01-LUCKA', 'Z04A-P27-ACK',
              'V32-AK-Z04A-ROLE-SL', 'PRODAT-F7C4506-SVAR'):
        p = rader[i]
        kräv(p['giltig_fran'] == '2027-07-01', 'N14: %s gäller inte från 2027-07-01' % i)
        motiv = ('N14: raden gäller från 2027-07-01 men beskrev också perioden till och med 2027-06-30. Alla fält skrivs för perioden '
                 'från 2027-07-01 (fel i fält 260 ger ERC 42 med A904 260 enligt Svk5 och Bilaga 4 s. 125).')
        for f, ny_v in dela_rad(p, 'B').items():
            logg.andra(p, f, ny_v, 'N14', motiv, 'BIL4_260')
        n14_bara_juli.append(i)

    # Rader som kräver sistahandsavvisning men gällde före 2027-07-01 dateras från 2027-07-01; huvudrad och delrader följs åt.
    SISTAHAND_DATERA = ('P27-E2SE7A-Z04A-el-SISTAHAND', 'Z04A-SISTA-WIRE', 'V32-AK-Z04A-ROLE-DENIED', 'V32-S-02', 'V32-BESLUT-14',
                        'Z04A-P27-ACK-SVAR')
    sistahand_daterade = []
    for i in SISTAHAND_DATERA:
        for j in sorted({j for j in rader if huvud_id(j) == huvud_id(i)} | {i}):
            p = rader[j]
            if p['giltig_fran'] >= '2027-07-01' or p['sakerhet'] in ('INFO', 'PROV'):
                continue
            kräv(not p['giltig_till'] or p['giltig_till'] >= '2027-07-01', 'sistahand: %s slutar före 2027-07-01' % j)
            motiv = ('N14 (samma fel utanför listan): raden kräver att Z04A för sistahandsleverantör avvisas (P 27.A §2.1 "bör '
                     'avvisas") men gällde före 2027-07-01. Sistahandsrollen gäller från 2027-07-01 (SFS 2026:1282 1 §); %s'
                     % ('raden ingår i familjen till %s.' % i if j != i else 'raden dateras därifrån.'))
            logg.andra(p, 'giltig_fran', '2027-07-01', 'N14', motiv, 'BIL4_260')
            sistahand_daterade.append(j)
    # 27.A:s fältkatalograd för fält 260 gäller från 2027-04-01; där tidsbestäms meningen om sistahandsavvisning.
    p = rader['FK-P27-PF-Z04A-260']
    n = logg.ersatt(p, r'§2\.1 anger att Z04A bör avvisas vid ouppfyllda förutsättningar',
                    'Från 2027-07-01 anger §2.1 att Z04A för sistahandsleverantör bör avvisas vid ouppfyllda förutsättningar', 'N14',
                    'N14: fältkatalogens 27.A-rad gäller från 2027-04-01; meningen om sistahandsavvisning gäller från 2027-07-01.', 'BIL4_260')
    kräv(n > 0, 'sistahand: mönstret saknas i FK-P27-PF-Z04A-260')
    # Fältkatalograden: från 2027-04-01 prövas bara okänt eller ogiltigt områdes-id; rollbrist först från 2027-07-01.
    motiv_fk = ('N14 (sista kontrollen av PR #1338): fältkatalogens 27.A-rad gäller från 2027-04-01. Felkoden ERC 42 med A904 260 '
                'gäller där okänt eller ogiltigt områdes-id. Att mottagaren saknar rollen (anvisad leverantör eller sistahandsleverantör '
                'i området) prövas först från 2027-07-01 (SFS 2026:1282 1 §).')
    n = logg.ersatt(p, r'TF2 indata: PRODAT Z04A med otillåtet värde i fält 260;',
                    'TF2 indata: PRODAT Z04A från 2027-04-01 med okänt eller ogiltigt områdes-id i fält 260 (inte rollbrist, som '
                    'prövas först från 2027-07-01);', 'N14', motiv_fk, 'BIL4_260')
    kräv(n > 0, 'sistahand: TF2 saknas i FK-P27-PF-Z04A-260')
    n = logg.ersatt(p, r'Fel innehåll: ERC 42, A904 260,', 'Fel innehåll (okänt eller ogiltigt områdes-id, från 2027-04-01): ERC 42, '
                    'A904 260,', 'N14', motiv_fk, 'BIL4_260', falt=['kolumner.Felkod'])
    kräv(n == 1, 'sistahand: Felkod saknas i FK-P27-PF-Z04A-260')
    logg.andra(p, 'kolumner.Felkod', p['kolumner']['Felkod'].rstrip() + ' Rollbrist (mottagaren har inte rollen i området) prövas '
               'först från 2027-07-01.', 'N14', motiv_fk, 'BIL4_260')

    # Bredare sistahandskontroll (fristående "avvisa"/"avvisas"): rader som kräver avvisning före 2027-07-01.
    p = rader['Z04A-BILAT-CLARIFICATION']
    n = logg.ersatt(p, r'och ett Z04A avvisas när förutsättningarna saknas',
                    'och från 2027-07-01 avvisas ett Z04A när förutsättningarna saknas', 'N14',
                    'N14 (sista kontrollen av PR #1338): beslutsraden saknar datum men kräver avvisning av Z04A. Avvisningen enligt '
                    'P 27.A §2.1 ("bör avvisas") gäller sistahandsleverantören, som finns från 2027-07-01 (SFS 2026:1282 1 §). '
                    'Satsen tidsbestäms; ägarbeslutet i övrigt är oförändrat.', 'SISTAHAND')
    kräv(n > 0, 'sistahand: mönstret saknas i Z04A-BILAT-CLARIFICATION')
    p = rader['Z04A-F-223']
    n = logg.ersatt(p, r"27\.A:s bör-avvisa-mening gäller när", 'Från 2027-07-01 gäller 27.A:s bör-avvisa-mening när', 'N14',
                    'N14 (sista kontrollen av PR #1338): raden saknar datum men hänvisar till 27.A:s krav att avvisa Z04A för '
                    'sistahandsleverantör, som gäller från 2027-07-01 (SFS 2026:1282 1 §). Satsen tidsbestäms.', 'SISTAHAND')
    kräv(n > 0, 'sistahand: mönstret saknas i Z04A-F-223')
    p = rader['V32-GRÄNS-15']
    kräv(p['giltig_fran'] == '' and p['kolumner'].get('Scenario', '').startswith('Från 1 juli'), 'sistahand: oväntad text i V32-GRÄNS-15')
    logg.andra(p, 'giltig_fran', '2027-07-01', 'N14',
               'N14 (sista kontrollen av PR #1338): provet förväntar att mottagaren avvisar en Z04A som påstår sistahandsroll, och '
               'scenariot gäller "Från 1 juli". Datumfältet var tomt; sistahandsrollen gäller från 2027-07-01 (SFS 2026:1282 1 §).',
               'SISTAHAND')
    sistahand_bredare = ['Z04A-BILAT-CLARIFICATION', 'Z04A-F-223', 'V32-GRÄNS-15']

    # Enhetlig felkod för kontrollen av fält 260: Svk5 och beslutsraderna anger ERC 42 med A904 260 (Bilaga 4 s. 125).
    # Det tidigare tillfälliga valet A904 223 (härledd, ej uttrycklig) med handläggning saknar stöd i källan och ersätts överallt.
    A904_223 = re.compile(r'och ERC 42 med A904 223 \(härledd, ej uttrycklig\) sänds när förutsättningarna'
                          r'(?: \(förlorat balansansvar som inte återställts\))? uppenbart saknas, annars handläggning')
    A904_260 = ('och fel ger ERC 42 med A904 260 (P 27.A r1 Bilaga 4 s. 125; Svk5); felkod när den materiella förutsättningen '
                '(förlorat balansansvar som inte återställts) saknas anges inte i källan (L27-04)')
    a904_enhetliga = []
    for p in rader.values():
        if logg.ersatt(p, A904_223.pattern, A904_260, 'N14',
                       'N14: felkoden för kontrollen av fält 260 görs enhetlig med Svk5 och beslutsraderna (ERC 42, A904 260 enligt '
                       'Bilaga 4 s. 125). A904 223 var ett tillfälligt val utan stöd i källan.', 'BIL4_260'):
            a904_enhetliga.append(p['id'])

    # ---------------- N15: lagdatum ----------------
    N15_DATUM = OrderedDict([
        ('Ö-03-SVAR', '2027-07-01'), ('Z04A-FUTURE-ACTOR-SVAR', '2027-07-01'), ('V32-GRÄNS-07', '2027-07-01'),
        ('KRAV-ABD02E5-SVAR', '2027-07-01'), ('ED-ANM-01', '2027-01-01'), ('Svk37', '2027-01-01'), ('N27-08', '2027-01-01'),
        ('Z04D-SWEDISH-2027-SELF-SHARING', '2027-01-01'), ('Z05C-2027-JANUARY', '2027-01-01'),
    ])
    kräv(set(N15_DATUM) == set(N['N15']), 'N15: listan stämmer inte')
    for i, d in N15_DATUM.items():
        p = rader[i]
        motiv = 'N15: raden anger själv startdatum enligt lag (%s) men datumfältet var %s.' % (d, 'tomt' if not p['giltig_fran'] else 'fel')
        logg.andra(p, 'giltig_fran', d, 'N15', motiv, 'SFS1522')

    # ---------------- N16 och N22: lagdatum efter radvis kontroll ----------------
    N16_2027 = [
        'SF-18', 'SF-19', 'SF-23', 'SF-23-GRIDEX', 'SF-24', 'SF-24-LUCKA', 'SF-24-SVAR', 'KRAV-D7FF4A9',
        'VT-26', 'GT7-09', 'GT7-09-SVAR', 'Z09FG-METERING-2027',
        'Z09B-LOSS-NOTICE-CHAIN', 'Z09B-LOSS-NOTICE-CHAIN-GRIDEX', 'V46-SE-R-TIMELINE', 'V46-SE-R-AGREEMENT-ORDER-LUCKA',
        'AGG-2027-LEGAL', 'ENERGI-DEBIT', 'V48-AV-F04', 'V48-AV-F04-LUCKA', 'V48-AV-F06-SVAR', 'V48-SE-R-EU-METER-DATA-SVAR',
        'V48-SE-R-DELEGATION', 'V48-PRO-ORGANISATOR', 'V48-PRO-ORGANISATOR-SVAR', 'V48-AV-R02', 'V48-AV-R03-SVAR', 'V48-AV-R06',
        'V49-SE-R-AGENT', 'V49-SE-R-AGENT-SVAR', 'V49-SE-R-SHARING-BOUNDARY', 'ED-ANM-02', 'ED-ANM-03',
        'ED-ANM-04', 'N27-07', 'V48-B05', 'V48-U05', 'V48-U07', 'V48-K13',
    ]
    N16_EJ = OrderedDict([
        # Granskare B (B-4): raderna anger själva äldre rätt för samma krav; ett startdatum 2027-01-01 skulle stänga av kravet 2026.
        ('GS7-09', 'granskare B: kravet finns redan i förordning (2023:242) 16–19 §§ (radens eget källställe); fortsätter i elsystemförordningen 12 kap. 19–20 §§'),
        ('VE-02', 'granskare B: rollerna finns redan i ellagen (1997:857) 6 kap. 3 § (radens eget källställe); fortsätter i elmarknadslagen 10 kap. 3–4 §§'),
        ('R-PRODAT-X-002', 'granskare B: raden bygger på förordning (1999:716) 6–6 d och 9 §§, som gäller till 2026-12-31 (radens eget källställe); fortsätter i elsystemförordningen 10 kap.'),
        ('VT-24', 'granskare B: 90–60-dagarsfönstret finns redan i ellagen (radens kolumn Byggregel); fortsätter i elmarknadslagen 12 kap. 11 §'),
        ('GT7-03-LUCKA', 'granskare B: rätten att överta senast 14 dagar efter anmälan finns redan i ellagen (1997:857) 9 kap. 2 och 11 §§ (radens eget källställe); jfr Z04L-ORDINARY-14D-THREE-WEEKS och FT-03'),
        ('V49-SE-R-COST', 'granskare B: avgiftsregeln finns redan i ellagen 6:7 a (radens eget källställe); fortsätter i elmarknadslagen 10 kap. 9 §'),
        ('MSG-U-E66', 'meddelandebeskrivning för E66 (U 25.A-5); inget nytt lagkrav från 2027'),
        ('KRAV-1705209', 'källan är Elmarknadshandboken (ELHANDEL 2025 K), inte 2026 års lagar'),
        ('GS7-04', 'motsvarande krav finns redan i förordning (2023:242) 10 §; datum kräver kontroll mot gällande rätt'),
        ('ES-04', 'källan är EIFS 2025:1 och handboken, inte 2026 års lagar'),
        ('E-07-07', 'källan är EIFS 2025:1 (femte vardagen), inte 2026 års lagar'),
        ('TM-18', 'kravet finns redan i ellagen (1997:857) 9 kap. och förordning (2023:242); fortsätter i elmarknadslagen'),
        ('FT-03', 'raden beskriver själva övergången 2026-12-31–2027-01-01'),
        ('FT-11', 'slutfaktura inom sex veckor finns redan i ellagen (1997:857); fortsätter i elmarknadslagen 12 kap. 9 §'),
        ('R-ALLM-X-026-SVAR', 'källan är handboken H 1.1.1, inte 2026 års lagar'),
        ('Z04L-ORDINARY-14D-THREE-WEEKS', 'handbokens 14-dagarsregel gäller redan; lagdelen (12 kap. 3 §) från 2027-01-01 behöver egen rad'),
        ('E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR', 'blandar P 26.A (gäller nu) och elmarknadslagen; behöver delas radvis'),
        ('N27-17', 'Ei:s rapportering, inget systemkrav med eget startdatum'),
        ('V32-BESLUT-15', 'källan är EIFS och P 26.A, inte 2026 års lagar'),
        ('Z04A-BILAT-CLARIFICATION', 'ägarbeslut (BESLUT) om anvisning till och med 2027-06-30; slutdatum kräver ägarens bekräftelse'),
    ])
    kräv(set(N16_2027) | set(N16_EJ) == set(N['N16']), 'N16: klassningen täcker inte listan: %s'
         % sorted(set(N['N16']) ^ (set(N16_2027) | set(N16_EJ))))
    kräv(not set(N16_2027) & set(N16_EJ), 'N16: överlapp')
    n22 = set(N['N22'])
    for i in N16_2027:
        p = rader[i]
        fynd = 'N22' if i in n22 else 'N16'
        motiv = ('%s: raden bygger på elmarknadslagen (2026:1281) eller elsystemförordningen (2026:1522), som gäller från 2027-01-01, '
                 'men saknade giltig_fran. Radvis kontrollerad: kravet är nytt från 2027-01-01 (inte 11 kap. 26–33 §§ eller 12 kap. 4–6 §§).' % fynd)
        if fynd == 'N22':
            motiv += ' L4a: avdrag är huvudregel från 2027-01-01 (14 kap. 6 §).'
        kräv(p['giltig_fran'] == '', 'N16: giltig_fran redan satt i ' + i)
        logg.andra(p, 'giltig_fran', '2027-01-01', fynd, motiv, 'SFS1522')
        if i in n22:
            logg.index[(i, 'giltig_fran')]['fynd_id'] = 'N22;N16'
            if 'N16' not in p['andringar_v55']:
                p['andringar_v55'].append('N16')
    for i, skal in N16_EJ.items():
        ej_rattade.append(('N16', i, skal))
    kräv(n22 <= set(N16_2027), 'N22 ska vara rättad via N16')

    # ---------------- Märkning: nätets krav med Gridex del (M7, M8, N18, N19) ----------------
    MARK = [
        ('M7', M_LISTOR['M7'], 'nätföretaget (väljer räkneverkskod)',
         'mottagningskontroll mot strukturinformation (E62) står kvar', 'REGKOD',
         'M7: räkneverkskoden väljs av nätet. Raden märks som nätets val; mottagarregeln står kvar.'),
        ('M8', M_LISTOR['M8'], 'nätföretaget (sändfrist)',
         'bevakning: Gridex bevakar att meddelandet kommer och följer upp internt; ingen avvisning', 'NATFRIST',
         'M8: sändfristen är nätets skyldighet. För Gridex gäller bara bevakningen.'),
        ('N18', N['N18'], 'nätföretaget (innehåll i nätets meddelanden och nätets kontroller)',
         'förväntat innehåll när Gridex tar emot meddelandet', 'EIFS_NAT_INNEHALL',
         'N18: underpunkt till nätets skyldighet. Raden märks som nätets sändinnehåll; Gridex del är mottagningen.'),
        ('N19', N['N19'], 'nätföretaget (nätets handläggning)',
         'förväntan och bevakning av nätets svar', 'NAT_PROCESS',
         'N19: regeln är nätets handläggning. Raden märks som nätets krav; Gridex del är förväntan och bevakning.'),
    ]
    # Granskare B (B-5): 11 kap. 18 § gäller den anvisade elleverantörens ställning (Gridex roll), inte nätets sändinnehåll.
    N18_EJ = {'EIFS-D-11-18-009': 'granskare B: regeln gäller den anvisade elleverantörens ställning ("ska den anvisade '
                                  'elleverantören automatiskt anses vara leverantör i uttagspunkten"), inte nätets sändinnehåll'}
    kräv(set(N18_EJ) <= set(N['N18']), 'N18: undantag utanför listan')
    for i, skal in N18_EJ.items():
        ej_rattade.append(('N18', i, skal))
    for fynd, ids, ansvar, gridex_del, kalla_nyckel, motiv in MARK:
        for i in ids:
            if fynd == 'N18' and i in N18_EJ:
                continue
            p = rader[i]
            if p['sakerhet'] == 'GRIDEX':
                # Granskare B (B-10): Gridex egna krav märks inte som nätets (samma princip som skyddad nivå i rollfynden).
                ej_rattade.append((fynd, i, 'granskare B: nivån GRIDEX är Gridex eget krav och märks inte som nätets'))
                continue
            logg.andra(p, 'ansvar', ansvar, fynd, motiv, kalla_nyckel)
            logg.andra(p, 'gridex_del', gridex_del, fynd, motiv, kalla_nyckel)

    # ---------------- M6: E74 och S07, manuell hantering ----------------
    for i in M_LISTOR['M6']:
        p = rader[i]
        logg.andra(p, 'hantering',
                   'manuell: bilateralt meddelande (E74/S07) som avgörs manuellt i varje fall (rättningsplanen 2026-12-07; beslut AP-B6)',
                   'M6', 'M6: E74 och S07 ingår i rollen men är bilaterala. Enligt rättningsplanen avgörs de manuellt.', 'E74S07')

    # ---------------- Rollfynd: flytta, eller behåll med märkning (M4, M5, M9, M11, N17, N20) ----------------
    # Radvis prövning: en rad flyttas bara när den saknar Gridex del. Rader där Gridex är aktör behålls utan märkning;
    # rader där Gridex tar emot, kontrollerar eller bevakar behålls med ansvar och gridex_del.
    REFKOL = re.compile(r'^(Käll|Officiell|Kompletterande)', re.I)
    GRIDEX_AKTOR = re.compile(
        r'(?:^|[.;:!?]\s+|\b(?:Ansvarig roll|Ansvar):\s*)(?:Elleverantören|Elhandelsföretag(?:et)?|Elhandlaren|Leverantören|'
        r'Avgående elleverantör|Tillträdande elleverantör|Den berättigade parten|Berättigad part|Ett ombud|Energitjänsteföretag(?:et)?)\b'
        r'|leverantörer med Ediel-avtal ska göra AGT', re.I)
    GRIDEX_TERM = re.compile(r'elleverantör|elhandel|leverantör|berättigad|energitjänst|ombud|\bDGI\b|\bDDQ\b|Gridex|APERAK|mottagare', re.I)

    def rolltext(p):
        return ' '.join([p['regel']] + [str(v) for k, v in (p.get('kolumner') or {}).items() if not REFKOL.match(k)])

    def pröva_roll(p):
        k = p.get('kolumner') or {}
        if p['flik'] == 'Ediel provsteg' and k.get('Roll') in ('nätägare', 'balansansvarig part'):
            return 'FLYTTA', 'provsteg för rollen %s (testaktör), inte för DDQ/DGI' % k.get('Roll')
        m = GRIDEX_AKTOR.search(p['regel'])
        if m:
            return 'GRIDEX', 'Gridex roll är aktör i raden ("%s")' % m.group(0).strip(' .;:')
        m = GRIDEX_TERM.search(rolltext(p))
        if m:
            return 'MOTTAG', 'raden berör Gridex som mottagare eller part ("%s")' % m.group(0)
        return 'FLYTTA', 'ingen Gridex del: nätets, BRP:s eller annan rolls egen skyldighet eller beskrivning'

    BEHALL_KRAV = {  # granskarnas uttryckliga krav (PR #1338)
        'M5': set(M_LISTOR['M5']),
        'M11': {'H-7.4.3-03', 'H-7.4.3-04', 'H-7.5.4-04', 'V44-VD08-R09', 'V49-SE-R-AGENT', 'V49-SE-R-SVK-TEST-SVAR'},
        'N20': {'OM-01', 'Z09B-ESETT-DAILY-14-HANDBOOK', 'ST-10'},  # ST-10: granskare B (B-10), omgång 11 bedömde flytten som fel
    }
    flytt_skal = OrderedDict()   # id -> skäl (för README)
    behallna = OrderedDict()     # id -> (fynd, utfall, skäl)
    ROLLFYND = [
        ('M4', M_LISTOR['M4'], 'AVGRANSNING', None),
        ('M5', M_LISTOR['M5'], 'AVGRANSNING', 'M5'),
        ('M9', M_LISTOR['M9'], 'AVGRANSNING', None),
        ('M11', M_LISTOR['M11'], 'AVGRANSNING', 'pröva'),
        ('N17', N['N17'], 'EIFS_NAT', 'pröva'),
        ('N20', N['N20'], 'ESETT_GAS', 'N20'),
    ]
    FAST_SKAL = {
        'M4': 'Allmän APERAK 05.B för DELFOR/MSCONS ligger utanför rollerna DDQ och DGI',
        'M9': 'Energidelning: överlåtarens, organisatörens och nätets skyldigheter (Gridex är inte organisatör)',
    }

    def behall(fynd, i, utfall, skal, kalla_nyckel):
        p = rader[i]
        behallna[i] = (fynd, utfall, skal)
        if utfall != 'MOTTAG':
            return
        motiv = '%s: raden prövad för sig och behålls (%s).' % (fynd, skal)
        ansvar = {'M5': 'nätföretaget (skapar AI- och BI-listan)',
                  'N20': 'eSett och balansansvarig (registrering)'}.get(fynd, 'nätföretaget eller annan roll enligt raden')
        gdel = {'M5': 'Gridex läser och kontrollerar listan',
                'N20': 'styr när Gridex sänder Z09B'}.get(fynd, 'mottagning, kontroll eller bevakning hos Gridex')
        logg.andra(p, 'ansvar', ansvar, fynd, motiv, kalla_nyckel)
        logg.andra(p, 'gridex_del', gdel, fynd, motiv, kalla_nyckel)

    # Skydd mot flytt (granskningen av PR #1338):
    #  1. nivåerna GRIDEX, BESLUT och LUCKA flyttas aldrig (Gridex egna krav, ägarens beslut, öppna luckor);
    #  2. termerna tillstånd, Z15, Z18, F327 och DGI skyddar (Gridex tar emot eller sänder själv, t.ex. F327 i Z18 som DGI);
    #  3. en huvudrad och dess delrader (-SVAR, -LUCKA, -GRIDEX …) delar utfall: behålls en, behålls alla.
    SKYDDAD_NIVA = ('GRIDEX', 'BESLUT', 'LUCKA')
    SKYDDSTERM = re.compile(r'tillstånd|\bZ15\w*|\bZ18\w*|\bF327\b|fält 327|\bDGI\b', re.I)
    # Granskare B (B-6): raderna beskriver mätvärden, rättelser och tillståndsobjekt som Gridex tar emot som elleverantör eller
    # berättigad part. Ordtestet missade dem ("mottagarna", "korrigerade mätvärden"); de behålls och märks som N17/N18.
    BEHALL_GRANSKNING_B = {
        'V45-VD08-F01': 'preliminärt och slutgiltigt mätvärde som Gridex tar emot och fakturerar på',
        'V44-VD08-F03': 'mätarställningar i den rapport Gridex tar emot',
        'V44-VD08-F05': 'uppgiften beräknat eller uppmätt i den rapport Gridex tar emot (jfr behållna EIFS-D-07-01-004)',
        'V44-KAL-R04': 'korrigerade mätvärden till mottagarna inom en vardag (jfr behållna EIFS-D-07-05-003)',
        'V44-VD08-R16': 'fristen för slutgiltiga värden som Gridex bevakar (jfr behållna EIFS-D-07-05-004)',
        'V44-KAL-R02': 'fristen för slutgiltiga värden som Gridex bevakar (jfr behållna EIFS-D-07-05-004)',
        'V44-M-F-QUALITY-21': 'kvalitetsstatus 21/56 i mätvärden som Gridex tar emot',
        'V33-GRÄNS-11': 'rättad serie som Gridex tar emot',
        'V33-GRÄNS-12': 'omsänd serie som Gridex tar emot',
        'V49-OBJ-F-G3': 'tillståndsobjekt B som Gridex stämmer av som berättigad part (DGI)',
        'V49-OBJ-F-G5': 'tillståndsobjekt G5 (frekvens) som Gridex tar emot som berättigad part (DGI)',
    }
    kräv(set(BEHALL_GRANSKNING_B) <= set(M_LISTOR['M11']), 'B-6: rad utanför M11')
    beslut_roll = OrderedDict()   # id -> (fynd, utfall, skäl, kalla_nyckel)
    for fynd, ids, kalla_nyckel, satt_sätt in ROLLFYND:
        for i in ids:
            if i in beslut_roll:
                continue
            p = rader[i]
            if p['sakerhet'] in SKYDDAD_NIVA:
                beslut_roll[i] = (fynd, 'GRIDEX', 'nivån %s flyttas aldrig' % p['sakerhet'], kalla_nyckel)
                continue
            if i in BEHALL_GRANSKNING_B:
                beslut_roll[i] = (fynd, 'MOTTAG', 'granskare B: ' + BEHALL_GRANSKNING_B[i], 'MATNING_MOTTAG')
                continue
            m = SKYDDSTERM.search(rolltext(p))
            if m:
                beslut_roll[i] = (fynd, 'MOTTAG', 'skyddsterm "%s": Gridex tar emot eller sänder själv' % m.group(0), kalla_nyckel)
                continue
            if satt_sätt is None:
                utfall, skal = 'FLYTTA', '%s; prövad: ingen skyddad nivå eller skyddsterm' % FAST_SKAL[fynd]
            elif satt_sätt == 'M5':
                utfall, skal = 'MOTTAG', 'AI- och BI-listan går från nätet till elhandlaren, som läser och kontrollerar den'
            elif satt_sätt == 'N20':
                if i in BEHALL_KRAV['N20']:
                    utfall, skal = 'MOTTAG', 'eSett- och BRP-registreringen styr när Gridex sänder Z09B'
                else:
                    utfall, skal = 'FLYTTA', ('Gasmarknaden ligger utanför första etappen' if re.search(r'\bgas', p['regel'], re.I)
                                              else 'eSetts och BRP:s registrering utan Gridex del')
            else:
                utfall, skal = pröva_roll(p)
            beslut_roll[i] = (fynd, utfall, skal, kalla_nyckel)
    # Provfall (samma Prov-ID) där alla steg är provsteg för nätägaren eller BRP flyttas som helhet, även steg utanför fyndlistan,
    # om inget steg har skyddad nivå. Annars följer stegen familjeregeln nedan.
    ANNAN_ROLL = ('nätägare', 'balansansvarig part')
    prov_grupper = OrderedDict()
    for i, r_ in rader.items():
        v_ = (r_.get('kolumner') or {}).get('Prov-ID')
        if v_:
            prov_grupper.setdefault(v_, []).append(i)
    annan_roll_provfall = set()
    for v_, ids_ in prov_grupper.items():
        # Granskare B (B-10): också provfall utanför fyndlistorna, när alla steg gäller rollen nätägare eller BRP.
        if not any(i in beslut_roll for i in ids_) and not all(
                rader[i]['flik'] == 'Ediel provsteg' and (rader[i]['kolumner'] or {}).get('Roll') in ('nätägare', 'balansansvarig part')
                for i in ids_):
            continue
        if all(rader[i]['flik'] == 'Ediel provsteg' and (rader[i]['kolumner'] or {}).get('Roll') in ANNAN_ROLL
               and rader[i]['sakerhet'] not in SKYDDAD_NIVA for i in ids_):
            fynd0 = next((beslut_roll[i][0] for i in ids_ if i in beslut_roll), 'M11')
            for i in ids_:
                beslut_roll[i] = (fynd0, 'FLYTTA', 'provsteg för rollen %s (testaktör); hela provfallet %s flyttas'
                                  % (rader[i]['kolumner'].get('Roll'), v_), 'AVGRANSNING')
            annan_roll_provfall.add(v_)
    # Huvudrad och delrader delar utfall: behålls en rad i familjen, behålls alla (även delrader utanför fyndlistorna).
    familj = OrderedDict()
    for i in rader:
        familj.setdefault(grupp_id(i), []).append(i)
    for i, (fynd, utfall, skal, kalla_nyckel) in list(beslut_roll.items()):
        if utfall != 'FLYTTA':
            continue
        slakt = [j for j in familj[grupp_id(i)] if j != i]
        behallen = [j for j in slakt if (j not in beslut_roll or beslut_roll[j][1] != 'FLYTTA')]
        if behallen:
            beslut_roll[i] = (fynd, 'MOTTAG', 'samma familj som den behållna raden %s' % ', '.join(behallen[:3]), kalla_nyckel)
    for i, (fynd, utfall, skal, kalla_nyckel) in beslut_roll.items():
        if i in BEHALL_KRAV.get(fynd, ()):
            kräv(utfall != 'FLYTTA', '%s: %s ska behållas enligt granskningen' % (fynd, i))
        if utfall == 'FLYTTA':
            flyttas[i] = ([fynd], skal, kalla_nyckel)
            flytt_skal[i] = (fynd, skal)
        else:
            behall(fynd, i, utfall, skal, kalla_nyckel)
    for i in ('V49-U06-LUCKA', 'V49-U06-SVAR', 'V49-OBJ-F-L1-GRIDEX', 'V49-OBJ-F-D-LUCKA', 'V44-I04', 'V44-I08',
              'V49-OBJ-F-L2', 'V49-OBJ-F-K3', 'V48-AV-R07'):
        kräv(i not in flyttas, 'roll: %s ska behållas enligt omgranskningen' % i)
    # AGT-fall i v29 där elnätsföretaget är aktör under test (portalen är motpart). Alla steg gäller testaktören, som i
    # AT-fallen N9–N12 (R-PRODAT-X-090–093), som redan ligger i UTANFÖR. Fallen flyttas som helhet (granskningen av PR #1338).
    V29_AGT_NAT = OrderedDict([('V29-AGT-N9', 'R-PRODAT-X-090'), ('V29-AGT-N10', 'R-PRODAT-X-091'),
                               ('V29-AGT-N11', 'R-PRODAT-X-092'), ('V29-AGT-N12', 'R-PRODAT-X-093')])
    v54_utanfor_id = {u['id'] for u in v54_utanfor}
    for i, at in V29_AGT_NAT.items():
        p = rader[i]
        kräv(i not in flyttas and p['sakerhet'] not in SKYDDAD_NIVA and 'Aktör under test: elnätsföretag' in p['regel']
             and (p['kolumner'] or {}).get('Prov-ID') == i, 'roll: oväntad rad ' + i)
        kräv(at in v54_utanfor_id, 'roll: %s ligger inte i UTANFÖR' % at)
        skal = ('AGT-fall där elnätsföretaget är aktör under test; alla steg gäller testaktören, som i AT-fallen N9–N12 '
                '(R-PRODAT-X-090–093) som redan ligger i UTANFÖR')
        flyttas[i] = (['M11'], skal, 'AVGRANSNING')
        flytt_skal[i] = ('M11', skal)
        annan_roll_provfall.add(i)

    # ---------------- D35: kvittensens version under övergången ----------------
    d35_mall = OrderedDict((k, '') for k in v54[0].keys())
    d35_rader = [
        ('V55-D35-KVITTENS-CONTRL', 'CONTRL', 'UNH/S009', '', '', 'skickar', 'KÄLLA', 'D35_CONTRL',
         'CONTRL har alltid UNH/S009 = CONTRL:2:2:UN:EDIEL2 enligt T 24.A r7. Profilbytet för PRODAT 2027-04-01 (E2SE6A till E2SE7A) '
         'ändrar inte CONTRL. Ett CONTRL på ett original med E2SE6A eller E2SE7A, före, under eller efter övergången 2027-04-01–04-14, '
         'byggs likadant.',
         'Sänt CONTRL har UNH+…+CONTRL:2:2:UN:EDIEL2 oavsett originalets PRODAT-version och sändningsdag.',
         'Indata: PRODAT med E2SE6A mottaget 2027-04-10 och PRODAT med E2SE7A mottaget 2027-04-15; förväntat: båda CONTRL har '
         'CONTRL:2:2:UN:EDIEL2.'),
        ('V55-D35-KVITTENS-APERAK-SAND', 'APERAK', 'UNH/S009/0057', '2027-04-01', '', 'skickar', 'HÄRLEDD', 'D35_APERAK',
         'PRODAT-APERAK som sänds från och med 2027-04-01 har UNH/S009/0057 = E2SE7A, också när originalet har E2SE6A (mottaget '
         '2027-04-01–04-14 enligt tvåveckorsregeln) och när originalet togs emot före 2027-04-01. Grund: T §1.4 kräver aktuell '
         'version vid sändning och att den version som gäller när meddelandet skickas används vid omsändning; tvåveckorsregeln '
         'gäller hantering (mottagning) av föregående version. PRODAT-APERAK som sänds till och med 2027-03-31 har E2SE6A. '
         'Originalets version bevaras i ärendet (D9). Ett avvikande bilateralt avtal för omsändning hanteras per motpart. '
         'Förbehåll (granskare B): P27-AP-UNH0057 kräver att svarsversionen styrks i motpartsprov VD-02, och för UTILTS-APERAK '
         'gäller motsatt princip (U 25.A-5 s. 108: "Samma version som i det mottagna Ediel-meddelandet"). Utfallet för ett '
         'E2SE6A-original under 2027-04-01–04-14 är därför obestyrkt tills VD-02 är kört.',
         'APERAK som sänds 2027-04-01 eller senare har APERAK:D:96A:UN:E2SE7A; APERAK som sänds 2027-03-31 eller tidigare har '
         'APERAK:D:96A:UN:E2SE6A.',
         'Indata: Z03L med E2SE6A mottaget 2027-03-31 23:50 och kvitterat 2027-04-01 00:10; Z03L med E2SE6A mottaget 2027-04-14; '
         'förväntat: båda APERAK har E2SE7A. Indata: Z03L mottaget och kvitterat 2027-03-31; förväntat: E2SE6A.'),
        ('V55-D35-KVITTENS-MOTTAG', 'APERAK', 'UNH/S009/0057', '2027-04-01', '2027-04-14', 'tar emot', 'HÄRLEDD', 'D35_APERAK',
         'Under 2027-04-01–2027-04-14 hanteras både E2SE7A och närmast föregående E2SE6A vid mottagning av PRODAT och PRODAT-APERAK '
         '(tvåveckorsregeln). En sen APERAK med E2SE6A på ett eget original som sändes före 2027-04-01 tas emot och kopplas till '
         'originalet under samma period. Från 2027-04-15 hanteras E2SE6A inte längre (beslut D9: "E2SE6A tas emot 2027-04-14 men '
         'inte 2027-04-15").',
         'Mottagen PRODAT eller PRODAT-APERAK med E2SE6A 2027-04-01–2027-04-14 avvisas inte för versionen.',
         'Indata: APERAK med E2SE6A mottagen 2027-04-14; förväntat: tas emot och kopplas till originalet. Indata: samma 2027-04-15; '
         'förväntat: versionen hanteras inte (avvisning enligt versionsregeln, utfallet styrks i motpartsprov VD-02).'),
    ]
    d35_nya = []
    for nr, (i, medd, falt, fran, till, riktning, sak, kn, regel, fb, tf) in enumerate(d35_rader, start=1):
        r = OrderedDict(d35_mall)
        r.update({
            'id': i, 'sakerhet': sak,
            'sakerhet_grund': ('Omgång 20 (D35): kvittensens version under övergången 2027-04-01–04-14, avgjord ur källan. '
                               'Citaten är hämtade ur v54-raderna BD-01 (KÄLLA), N27-11 (KÄLLA), P27-AP-UNH0057 (KÄLLA), '
                               'FK-CONTRL-UNH-S009-0065 (KÄLLA) och beslut D9; källtexten är inte omläst i omgång 20. '
                               'Utfallet hos motparten är inte styrkt: det ska prövas i motpartsprov VD-02, som inte är kört '
                               '(granskare B, B-3).'),
            'lucka': [], 'typ': 'regel', 'flik': 'Ändringar v55', 'rad': nr, 'befintligt_id': i,
            'meddelande': medd, 'variant': '', 'falt': falt, 'giltig_fran': fran, 'giltig_till': till,
            'roll': 'Ej angiven (DDQ och DGI)', 'riktning': riktning, 'regel': regel, 'forvantat_beteende': fb,
            'testfall': tf, 'kalla_dokument': 'Generella tekniska regler T 24.A r7' + ('' if medd == 'CONTRL' else '; PRODAT/APERAK P 27.A r1'),
            'kalla_sida': K[kn][0] + ('; ' + K['D35_VD02'][0] if i == 'V55-D35-KVITTENS-APERAK-SAND' else ''),
            'kalla_citat': K[kn][1] + (' | ' + K['D35_VD02'][1] if i == 'V55-D35-KVITTENS-APERAK-SAND' else ''),
            'citat_typ': 'utdrag', 'provar_regel': '',
            'kolumner': OrderedDict([('Fynd', 'D35'), ('Övergång', '2027-04-01–2027-04-14')]),
            'utgava': '', 'ansvar': '', 'gridex_del': '', 'hantering': '', 'andringar_v55': ['D35'],
        })
        d35_nya.append(r)
        logg.poster.append(OrderedDict([
            ('rad_id', i), ('fynd_id', 'D35'), ('falt', '(ny rad)'), ('fore', None), ('efter', regel),
            ('motiv', 'D35: kvittensens version under övergången 2027-04-01–04-14 avgörs ur källan.'),
            ('kalla', K[kn][0]), ('citat', K[kn][1]),
        ]))

    # ---------------- Ägarbeslut 2026-12-07 ----------------
    # 1. Fält 260 i Z04A: kontrollen följer lagen och gäller från 2027-07-01. Raderna märks BESLUT med beslutet.
    beslut_260 = []
    for i in ('P27-PF-Z04A-260', 'P27-PF-Z04A-260-SVAR', 'P27-PF-Z04A-260-LUCKA', 'V32-S-01-LUCKA', 'Z04A-P27-ACK'):
        p = rader[i]
        kräv(p['giltig_fran'] == '2027-07-01', 'Ägarbeslut 260: %s gäller inte från 2027-07-01' % i)
        motiv = ('BESLUT 2026-12-07: ägaren har beslutat att kontrollen av fält 260 för anvisad leverantör och sistahandsleverantör följer '
                 'lagen och gäller från 2027-07-01. Raden märks BESLUT med beslutet; giltigheten från 2027-07-01 är oförändrad.')
        logg.andra(p, 'sakerhet', 'BESLUT', 'BESLUT-2026-12-07', motiv, 'AGARBESLUT_260')
        logg.andra(p, 'sakerhet_grund', 'Ägarbeslut 2026-12-07 (fält 260 från 2027-07-01, enligt lagen). ' + p['sakerhet_grund'],
                   'BESLUT-2026-12-07', motiv, 'AGARBESLUT_260')
        beslut_260.append(i)
    # 2. S/MIME för UTILTS-affärsmeddelanden: ny BESLUT-rad.
    smime = OrderedDict(d35_mall)
    smime_regel = ('UTILTS-affärsmeddelanden (E66, E31, E73, E74, S02, S03, S05, S07) sänds krypterade med S/MIME, och förbindelsen '
                   'använder TLS. Kvittenser (CONTRL, APERAK och UTILTS-ERR) sänds utan S/MIME men med TLS (TR-09). Källan tillåter '
                   'kryptering av andra meddelanden än PRODAT efter bilateral överenskommelse (T 24.A r7 §3.1 s. 20). Gridex kräver inte att '
                   'en sådan överenskommelse är registrerad innan UTILTS krypteras; ägaren ansvarar för att överenskommelserna finns, '
                   'utan att systemet kontrollerar det.')
    smime.update({
        'id': 'V55-BESLUT-UTILTS-SMIME', 'sakerhet': 'BESLUT',
        'sakerhet_grund': 'Ägarbeslut 2026-12-07 (S/MIME för UTILTS-affärsmeddelanden utan registrerad bilateral överenskommelse; TR-09).',
        'lucka': [], 'typ': 'regel', 'flik': 'Ändringar v55', 'rad': 200, 'befintligt_id': 'V55-BESLUT-UTILTS-SMIME',
        'meddelande': 'UTILTS', 'variant': '', 'falt': 'X', 'giltig_fran': '', 'giltig_till': '',
        'roll': 'Ej angiven (DDQ och DGI)', 'riktning': 'skickar', 'regel': smime_regel,
        'forvantat_beteende': 'Sänt UTILTS-affärsmeddelande är S/MIME-krypterat till mottagarens giltiga certifikat utan krav på en '
                              'registrerad bilateral överenskommelse; sänd UTILTS-ERR är inte krypterad.',
        'testfall': 'Indata: E66 till en motpart utan registrerad överenskommelse; förväntat: S/MIME-krypterat över TLS. Indata: UTILTS-ERR '
                    'till samma motpart; förväntat: utan S/MIME, över TLS.',
        'kalla_dokument': 'Ägarbeslut 2026-12-07; Generella tekniska regler T 24.A r7', 'kalla_sida': K['AGARBESLUT_SMIME'][0],
        'kalla_citat': K['AGARBESLUT_SMIME'][1], 'citat_typ': 'beslut', 'provar_regel': '',
        'kolumner': OrderedDict([('Beslut', 'Ägarbeslut 2026-12-07'), ('Relaterat', 'TR-09')]),
        'utgava': '', 'ansvar': '', 'gridex_del': '', 'hantering': '', 'andringar_v55': ['BESLUT-2026-12-07'],
    })
    beslut_nya = [smime]
    logg.poster.append(OrderedDict([
        ('rad_id', smime['id']), ('fynd_id', 'BESLUT-2026-12-07'), ('falt', '(ny rad)'), ('fore', None), ('efter', smime_regel),
        ('motiv', 'BESLUT 2026-12-07: ägaren har beslutat att UTILTS-affärsmeddelanden behåller S/MIME utan att systemet kontrollerar '
                  'att en bilateral överenskommelse finns. Källan tillåter kryptering efter bilateral överenskommelse; ägaren ansvarar för '
                  'överenskommelserna.'),
        ('kalla', K['AGARBESLUT_SMIME'][0]), ('citat', K['AGARBESLUT_SMIME'][1]),
    ]))

    # N27-11, som D35 bygger på: sändning med E2SE7A från 2027-04-01 utan slutdatum (mottagning av E2SE6A t.o.m. 04-14 står i texten).
    p = rader['N27-11']
    motiv = ('D35: N27-11 hade giltig_till 2027-04-14, vilket strider mot regeltexten "Från 2027-04-01 sänds PRODAT och PRODAT-APERAK '
             'med UNH-version E2SE7A". Raden gäller från 2027-04-01 utan slutdatum; mottagningen av E2SE6A till och med 2027-04-14 '
             'står i texten och i V55-D35-KVITTENS-MOTTAG.')
    logg.andra(p, 'giltig_fran', '2027-04-01', 'D35', motiv, 'T14')
    logg.andra(p, 'giltig_till', '', 'D35', motiv, 'T14')

    # ---------------- M8: helgflytt för de tredagarsfrister som gäller till och med 2026-12-30 ----------------
    HELG = (' Infaller sista dagen på en söndag, annan allmän helgdag, lördag, midsommarafton, julafton eller nyårsafton flyttas '
            'fristen till nästa vardag (lag (1930:173) 2 §).')
    for i, exempel in (('TF-10', ''), ('GT7-02-SVAR', ' En Z03L mottagen 2026-12-28, -29 eller -30 har därför frist 2027-01-04.'),
                       ('Z04L-Z04LK-CONFIRM-3D', ' En Z03L mottagen 2026-12-28, -29 eller -30 har därför frist 2027-01-04.')):
        p = rader[i]
        kräv(p['giltig_till'] == '2026-12-30', 'M8: oväntat datum i ' + i)
        motiv = ('M8: tredagarsfristen (EIFS 11 kap. 6 och 9 §§) saknade helgflytt. Enligt lag (1930:173) 2 § flyttas en frist som '
                 'slutar på en helgdag till nästa vardag.')
        logg.andra(p, 'regel', p['regel'].rstrip() + HELG + exempel, 'M8', motiv, 'HELGFLYTT')
        logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; lag (1930:173) 2 §', 'M8', motiv, 'HELGFLYTT')
        logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | Lag (1930:173) 2 §: "Infaller den tid … på en söndag, annan allmän '
                   'helgdag, lördag, midsommarafton, julafton eller nyårsafton, får åtgärden vidtas nästa vardag."', 'M8', motiv, 'HELGFLYTT')

    # ---------------- E2SE6A och S17 utan slutdatum (rader utan 26.A-ID) ----------------
    UNDANTAG_OVERGANG = re.compile(r'E2SE7A|\bS19\b|27\.A|27-A|övergång|2027-04|april 2027|1 april', re.I)
    # Flaggan "Direkt S19-exempel: False" säger att raden INTE är ett S19-exempel. Den ger inget undantag, så att syskonraderna
    # (R-Z15V-327-001/R-Z15V-X-002, R-Z18V-327-001/R-Z18V-X-002 m.fl.) behandlas lika (granskningen av PR #1338).
    EJ_S19_FLAGGA = re.compile(r'Direkt S19-exempel: False')

    def undantas_overgang(t):
        return bool(UNDANTAG_OVERGANG.search(EJ_S19_FLAGGA.sub('', t)))

    def kraver_e2se6a(p):
        return (p['sakerhet'] != 'INFO' and p['utgava'] != '26.A r4 + 27.A r1' and 'E2SE6A' in p['regel']
                and not undantas_overgang(p['regel']))

    def kraver_s17_energidelning(p):
        return (p['sakerhet'] != 'INFO' and re.search(r'\bS17\b', p['regel']) and re.search(r'energidelning', p['regel'], re.I)
                and not undantas_overgang(p['regel']) and not re.search(r'\bS17\b[^.]{0,40}\b(används ej|inte)\b', p['regel']))

    e2se6a_daterade = []
    e2se6a_delade = []
    for p in list(rader.values()):
        if p['id'] in flyttas or (p['giltig_till'] and p['giltig_till'] <= '2027-04-14'):
            continue
        s17 = kraver_s17_energidelning(p)
        if not (kraver_e2se6a(p) or s17):
            continue
        kräv(not p['giltig_fran'] or p['giltig_fran'] <= '2027-03-31', 'E2SE6A/S17: start efter 2027-03-31 i ' + p['id'])
        bas = ('N12 (samma fel utanför N12:s lista): raden kräver %s men har inget 26.A-ID och saknade slutdatum.'
               % ('S17 vid energidelning' if s17 else 'E2SE6A'))
        if s17:
            motiv = bas + ' S17 används vid energidelning bara januari–mars 2027 (P 26.A §2.3 not 1); därefter S19.'
            if not p['giltig_fran']:
                logg.andra(p, 'giltig_fran', '2027-01-01', 'N12', motiv, 'S17')
            logg.andra(p, 'giltig_till', '2027-03-31', 'N12', motiv, 'S17')
        elif p['riktning'] == 'skickar':
            motiv = bas + ' Sändning med E2SE6A sker till och med 2027-03-31.'
            logg.andra(p, 'giltig_till', '2027-03-31', 'N12', motiv, 'E2SE6A_SLUT')
        elif p['riktning'] == 'tar emot':
            motiv = bas + ' Mottagning av närmast föregående version E2SE6A sker till och med 2027-04-14 (T §1.4).'
            logg.andra(p, 'giltig_till', '2027-04-14', 'N12', motiv, 'E2SE6A_SLUT')
        else:
            # Båda riktningarna: delas per riktning och period, som N07. Raden gäller sändning och mottagning till och med
            # 2027-03-31; en ny rad gäller bara mottagning av E2SE6A 2027-04-01–2027-04-14.
            ny_id = p['id'] + '-MOTTAG-2027-04-14'
            motiv = (bas + ' Raden gäller både sändning och mottagning och delas per riktning och period: sändning och mottagning '
                     'till och med 2027-03-31 i denna rad; mottagning av E2SE6A 2027-04-01–2027-04-14 (T §1.4) i %s.' % ny_id)
            original = json.loads(json.dumps(p))
            logg.andra(p, 'giltig_till', '2027-03-31', 'N12', motiv, 'E2SE6A_SLUT')
            logg.andra(p, 'regel', 'Sändning och mottagning med E2SE6A till och med 2027-03-31 (26.A r4). ' + p['regel'],
                       'N12', motiv, 'E2SE6A_SLUT')
            ny = original
            ny['id'] = ny_id
            ny['befintligt_id'] = ny_id
            ny['giltig_fran'] = '2027-04-01'
            ny['giltig_till'] = '2027-04-14'
            ny['riktning'] = 'tar emot'
            forled = ('Mottagning av närmast föregående version E2SE6A 2027-04-01–2027-04-14 (T 24.A r7 §1.4); sändning sker från '
                      '2027-04-01 med E2SE7A. ')
            ny['regel'] = forled + ny['regel']
            ny['forvantat_beteende'] = 'Mottagning 2027-04-01–2027-04-14: ' + ny['forvantat_beteende']
            ny['testfall'] = 'Mottaget 2027-04-01–2027-04-14 med E2SE6A. ' + ny['testfall']
            ny['sakerhet_grund'] = 'Omgång 20 (N12): delad ur %s, mottagning under övergången. ' % p['id'] + ny['sakerhet_grund']
            ny['andringar_v55'] = ['N12']
            nya_efter.setdefault(p['id'], []).append(ny)
            e2se6a_delade.append(p['id'])
            logg.poster.append(OrderedDict([
                ('rad_id', ny_id), ('fynd_id', 'N12'), ('falt', '(ny rad)'), ('fore', None), ('efter', ny['regel']),
                ('motiv', 'N12: mottagningsdelen 2027-04-01–2027-04-14 av %s (giltig_fran 2027-04-01, giltig_till 2027-04-14, '
                          'riktning tar emot). Regel, förväntat beteende och testfall anger perioden.' % p['id']),
                ('kalla', K['E2SE6A_SLUT'][0]), ('citat', K['E2SE6A_SLUT'][1]),
            ]))
        e2se6a_daterade.append(p['id'])

    # ---------------- Granskare B (B-1, B-2, B-8): E2SE6A i kolumner och rader som delats ----------------
    # B-1: APERAK-versionens fältrader kräver E2SE6A utan slutdatum; P27-AP-UNH0057 täcker 27.A. Raderna delas som ovan.
    B1_DELA = ['FK-AP-PRODAT-UNH0057', 'AP-PRODAT-UNH0057']
    for i in B1_DELA:
        p = rader[i]
        kräv(not p['giltig_till'] and 'E2SE6A' in p['regel'], 'B-1: oväntad rad ' + i)
        ny_id = i + '-MOTTAG-2027-04-14'
        bas = ('N11 (granskare B, B-1): raden kräver APERAK-versionen E2SE6A men saknade slutdatum; från 2027-04-01 gäller '
               'P27-AP-UNH0057 (E2SE7A).')
        motiv = bas + (' Raden delas: sändning och mottagning till och med 2027-03-31 i denna rad; mottagning av E2SE6A '
                       '2027-04-01–2027-04-14 (T §1.4) i %s.' % ny_id)
        original = json.loads(json.dumps(p))
        logg.andra(p, 'giltig_till', '2027-03-31', 'N11', motiv, 'E2SE6A_SLUT')
        logg.andra(p, 'regel', 'Sändning och mottagning med E2SE6A till och med 2027-03-31 (26.A r4). ' + p['regel'],
                   'N11', motiv, 'E2SE6A_SLUT')
        ny = original
        ny.update({'id': ny_id, 'befintligt_id': ny_id, 'giltig_fran': '2027-04-01', 'giltig_till': '2027-04-14',
                   'riktning': 'tar emot', 'andringar_v55': ['N11']})
        ny['regel'] = ('Mottagning av närmast föregående version E2SE6A 2027-04-01–2027-04-14 (T 24.A r7 §1.4); sändning sker från '
                       '2027-04-01 med E2SE7A (P27-AP-UNH0057). ') + ny['regel']
        ny['forvantat_beteende'] = 'Mottagning 2027-04-01–2027-04-14: ' + ny['forvantat_beteende']
        ny['testfall'] = 'Mottaget 2027-04-01–2027-04-14 med E2SE6A. ' + ny['testfall']
        ny['sakerhet_grund'] = 'Omgång 20 (granskare B, B-1): delad ur %s, mottagning under övergången. ' % i + ny['sakerhet_grund']
        nya_efter.setdefault(i, []).append(ny)
        e2se6a_delade.append(i)
        e2se6a_daterade.append(i)
        logg.poster.append(OrderedDict([
            ('rad_id', ny_id), ('fynd_id', 'N11'), ('falt', '(ny rad)'), ('fore', None), ('efter', ny['regel']),
            ('motiv', 'N11 (granskare B, B-1): mottagningsdelen 2027-04-01–2027-04-14 av %s.' % i),
            ('kalla', K['E2SE6A_SLUT'][0]), ('citat', K['E2SE6A_SLUT'][1]),
        ]))
    # B-1 och B-2: rader där E2SE6A står i kolumnerna eller i en meddelandebeskrivning med versionsoberoende innehåll
    # (AB/NA, sekvensnummer, roller). Raderna gäller fortsatt; profilen anges för båda utgåvorna.
    B2_BADA = ['MSG-P-APERAK', 'V18-Z04L-K09', 'V20-Z05C-K01', 'V21-Z08-K10-SVAR', 'V24-Z09D-K05', 'V24-Z09D-K05-SVAR',
               'V28-UPPGIFT-K10', 'V28-UPPGIFT-K10-SVAR', 'V18-Z04L-K09-LUCKA', 'V19-Z05L-K01-LUCKA', 'V20-Z05C-K01-LUCKA',
               'V22-C-K10-LUCKA', 'V28-UPPGIFT-K10-LUCKA']
    BADA_TEXT = 'E2SE6A (till och med 2027-03-31; E2SE7A från 2027-04-01)'
    E6A_RX = r'E2SE6A(?! \(till och med| till och med)'
    b2_rattade = []
    for i in B2_BADA:
        p = rader[i]
        kräv(not p['giltig_till'] and i not in flyttas, 'B-2: oväntad rad ' + i)
        fynd = 'N11' if i == 'MSG-P-APERAK' else 'N12'
        motiv = ('%s (granskare B, %s): raden gäller efter 2027-04-14 och anger E2SE6A utan slutdatum. Innehållet i övrigt är '
                 'versionsoberoende, så raden gäller fortsatt och profilen anges för båda utgåvorna (P 27.A r1 §2.6 s. 42).'
                 % (fynd, 'B-1' if fynd == 'N11' else 'B-2'))
        antal = 0
        for f in TEXTFALT:
            if isinstance(p.get(f), str) and re.search(E6A_RX, p[f]):
                logg.andra(p, f, re.sub(E6A_RX, BADA_TEXT, p[f]), fynd, motiv, 'E2SE6A_SLUT')
                antal += 1
        for k_, v_ in list((p.get('kolumner') or {}).items()):
            if isinstance(v_, str) and re.search(E6A_RX, v_):
                logg.andra(p, 'kolumner.' + k_, re.sub(E6A_RX, BADA_TEXT, v_), fynd, motiv, 'E2SE6A_SLUT')
                antal += 1
        kräv(antal > 0, 'B-2: ingen E2SE6A i ' + i)
        b2_rattade.append(i)
    # B-8: T-02, BYGG-P-02 och P-21 slutar 2027-03-31 men innehåller också versionsoberoende byggregler. En ny rad gäller från
    # 2027-04-01 med E2SE7A; övrigt innehåll är oförändrat i 27.A r1 enligt jämförelsen i omgång 20.
    B8 = ['T-02', 'BYGG-P-02', 'P-21']
    PREFIX_SLUT = 'Sändning och mottagning med E2SE6A till och med 2027-03-31 (26.A r4). '
    for i in B8:
        p = rader[i]
        kräv(p['giltig_till'] == '2027-03-31' and p['regel'].startswith(PREFIX_SLUT), 'B-8: oväntad rad ' + i)
        ny_id = i + '-FRAN-2027-04-01'
        ny = json.loads(json.dumps(p))
        ny['regel'] = ny['regel'][len(PREFIX_SLUT):]
        for f in TEXTFALT:
            if isinstance(ny.get(f), str):
                ny[f] = ny[f].replace('E2SE6A', 'E2SE7A')
        for k_, v_ in list((ny.get('kolumner') or {}).items()):
            if isinstance(v_, str):
                ny['kolumner'][k_] = v_.replace('E2SE6A', 'E2SE7A')
        ny['regel'] = ('Från 2027-04-01 med profil E2SE7A (P 27.A r1 §2.6 s. 42); övrigt innehåll oförändrat i 27.A r1 enligt '
                       'jämförelsen i omgång 20 (PV-012). Källhänvisningarna avser P 26.A r4. ') + ny['regel']
        ny.update({'id': ny_id, 'befintligt_id': ny_id, 'giltig_fran': '2027-04-01', 'giltig_till': '',
                   'sakerhet': 'HÄRLEDD' if p['sakerhet'] == 'KÄLLA' else p['sakerhet'], 'andringar_v55': ['N12']})
        ny['sakerhet_grund'] = ('Omgång 20 (granskare B, B-8): delad ur %s; versionsoberoende byggregler gäller också från '
                                '2027-04-01. ' % i) + ny['sakerhet_grund']
        nya_efter.setdefault(i, []).append(ny)
        logg.poster.append(OrderedDict([
            ('rad_id', ny_id), ('fynd_id', 'N12'), ('falt', '(ny rad)'), ('fore', None), ('efter', ny['regel']),
            ('motiv', 'N12 (granskare B, B-8): %s slutar 2027-03-31; dess versionsoberoende byggregler gäller från 2027-04-01 med '
                      'E2SE7A i denna rad.' % i),
            ('kalla', K['E2SE6A_SLUT'][0]), ('citat', K['E2SE6A_SLUT'][1]),
        ]))

    # ---------------- Profil E2SE6A i rader som gäller efter övergången ----------------
    PROFIL_BADA = 'E2SE6A till och med 2027-03-31, E2SE7A från 2027-04-01'
    profil_rattade = []
    for p in list(rader.values()) + [ny for lista in nya_efter.values() for ny in lista]:
        if p['id'] in flyttas or (p['giltig_till'] and p['giltig_till'] <= '2027-04-14'):
            continue
        motiv = ('N12: raden gäller efter 2027-04-14 men angav bara profilen E2SE6A. Båda utgåvorna anges: ' + PROFIL_BADA + '.')
        andrad = False
        if (p.get('kolumner') or {}).get('Profil') == 'E2SE6A':
            if p['id'] in rader:
                logg.andra(p, 'kolumner.Profil', PROFIL_BADA, 'N12', motiv, 'E2SE6A_SLUT')
            else:
                p['kolumner']['Profil'] = PROFIL_BADA
            andrad = True
        for f in TEXTFALT:
            if re.search(r'Profil: E2SE6A(?! till)', p[f]):
                ny_v = re.sub(r'Profil: E2SE6A(?! till)', 'Profil: ' + PROFIL_BADA, p[f])
                if p['id'] in rader:
                    logg.andra(p, f, ny_v, 'N12', motiv, 'E2SE6A_SLUT')
                else:
                    p[f] = ny_v
                andrad = True
        if andrad:
            profil_rattade.append(p['id'])

    # ---------------- Täckning från 2027-04-01: lucka per kluster för 26.A-rader utan 27.A-motsvarighet ----------------
    luckrader = []
    kluster_27a = OrderedDict()
    for i in utan_motsvarighet:
        if i in flyttas or rader[i]['sakerhet'] in ('INFO', 'PROV'):
            continue
        kluster_27a.setdefault(rader[i]['flik'], []).append(i)
    LUCKNUMMER = {'Fält vid energidelning': 9}
    kräv(set(kluster_27a) <= set(LUCKNUMMER), 'täckning: oväntat kluster utan 27.A-motsvarighet: %s'
         % sorted(set(kluster_27a) - set(LUCKNUMMER)))
    LUCKSKAL = {
        'Z06 el produktkoder': ('Kodtabellen i P 27.A r1 §2.6 s. 71–72 har samma produktkoder som 26.A enligt textjämförelsen, men '
                                'tidsserieproduktlistan (Tidsserieprodukter 2026-09-28) är en egen källa som kan ändras oberoende av '
                                'anvisningen. Kopplingen är inte prövad.'),
        'Fält vid energidelning': ('27.A ersätter S17 med S19 vid energidelning (P 27.A r1 s. 15: "S Start eller slut av energidelning '
                                   'S19"). De motsvarande 27.A-raderna (Marknadsfält energidelning, Z13S/Z14S/Z15S/Z18S-F-*) har andra '
                                   'ID, och kopplingen rad för rad är inte prövad.'),
    }
    for flik, ids in kluster_27a.items():
        nr = LUCKNUMMER[flik]
        lucka_id = 'L-V55-27A-%02d' % nr
        rad_id = 'V55-LUCKA-27A-%02d' % nr
        motiv = ('N12: 26.A-raden har slutdatum 2027-03-31 men ingen 27.A-rad med samma ID-mönster. Täckningen från 2027-04-01 är '
                 'inte prövad mot P 27.A r1; luckan %s (rad %s) gäller tills den är prövad.' % (lucka_id, rad_id))
        for i in ids:
            p = rader[i]
            logg.andra(p, 'lucka', list(p['lucka']) + [lucka_id], 'N12', motiv, 'TACKNING_27A')
        regel = ('Från 2027-04-01 saknas 27.A-rader med samma ID-mönster för klustret "%s" (%d rader ur 26.A med slutdatum '
                 '2027-03-31, till exempel %s). %s Luckan är öppen och prövas i steg 7. Inget tillfälligt val anges, eftersom källan '
                 'inte stöder något.' % (flik, len(ids), ', '.join(ids[:3]), LUCKSKAL[flik]))
        r = OrderedDict(d35_mall)
        r.update({
            'id': rad_id, 'sakerhet': 'LUCKA',
            'sakerhet_grund': ('Omgång 20 (granskning av PR #1338): ingen regel får tyst sakna rad från 2027-04-01. Källan för 27.A är inte '
                               'prövad för klustret; luckan %s är öppen och pekar på steg 7.' % lucka_id),
            'lucka': [lucka_id], 'typ': 'regel', 'flik': 'Ändringar v55', 'rad': 100 + nr, 'befintligt_id': rad_id,
            'meddelande': 'PRODAT', 'variant': '', 'falt': 'X', 'giltig_fran': '2027-04-01', 'giltig_till': '',
            'roll': 'Ej angiven (DDQ och DGI)', 'riktning': 'ej angiven', 'regel': regel,
            'forvantat_beteende': 'Luckan för klustret "%s" är öppen från 2027-04-01 tills 27.A-raderna är prövade (steg 7).' % flik,
            'testfall': 'Prövas i steg 7 mot P 27.A r1 för klustret "%s".' % flik,
            'kalla_dokument': 'PRODAT/APERAK P 27.A r1', 'kalla_sida': K['TACKNING_27A'][0], 'kalla_citat': K['TACKNING_27A'][1],
            'citat_typ': 'utdrag', 'provar_regel': '',
            'kolumner': OrderedDict([('Kluster', flik), ('Antal 26.A-rader', str(len(ids))), ('Lucka', lucka_id)]),
            'utgava': '27.A r1', 'ansvar': '', 'gridex_del': '', 'hantering': '', 'andringar_v55': ['N12'],
        })
        r['rad'] = 100 + nr
        luckrader.append(r)
        logg.poster.append(OrderedDict([
            ('rad_id', rad_id), ('fynd_id', 'N12'), ('falt', '(ny rad)'), ('fore', None), ('efter', regel),
            ('motiv', 'N12: täckningslucka från 2027-04-01 för klustret "%s" (%d rader utan 27.A-motsvarighet).' % (flik, len(ids))),
            ('kalla', K['TACKNING_27A'][0]), ('citat', K['TACKNING_27A'][1]),
        ]))

    # ---------------- Hänvisningar till flyttade rader ----------------
    flyttade = set(flyttas)
    SUFFIX = ('-GRIDEX', '-LUCKA', '-SVAR', '-SVAR2', '-EDIEL')
    id_rx = re.compile(r'(?<![\w-])(' + '|'.join(re.escape(i) for i in sorted(flyttade, key=len, reverse=True)) + r')(?![\w-])')

    INTERVALL_RX = re.compile(r'(?<![\w-])([A-Z][A-Z0-9]*-)(\d+)\s*[–-]\s*(?:\1)?(\d+)(?![\w-])')

    def hanvisningar(p):
        ref = set()
        for s in SUFFIX:
            if p['id'].endswith(s) and p['id'][:-len(s)] in flyttade:
                ref.add(p['id'][:-len(s)])
        texter = [p['regel'], p['forvantat_beteende'], p['testfall'], p['provar_regel'], p['befintligt_id']]
        texter += [str(v) for k, v in (p.get('kolumner') or {}).items() if k not in ('Prov-ID', 'Regel-ID', 'Rad-ID', 'Kontroll-ID')
                   or str(v) != p['id']]
        for t in texter:
            for m in id_rx.finditer(t):
                if m.group(1) != p['id']:
                    ref.add(m.group(1))
            # Granskare B (B-10): intervall som "WD-10–WD-17" och "ST-10–11" omfattar alla id i intervallet.
            for m in INTERVALL_RX.finditer(t):
                pre, a, b = m.group(1), int(m.group(2)), int(m.group(3))
                for n_ in range(a, b + 1):
                    for kand in (pre + str(n_), pre + '%02d' % n_):
                        if kand in flyttade and kand != p['id']:
                            ref.add(kand)
        return sorted(ref)

    hanvisande = OrderedDict()
    alla_kvar = [p for p in rader.values()] + [ny for lista in nya_efter.values() for ny in lista]
    for p in alla_kvar:
        if p['id'] in flyttade:
            continue
        ref = hanvisningar(p)
        if not ref:
            continue
        hanvisande[p['id']] = ref
        fynd = flyttas[ref[0]][0][0]
        motiv = ('%s: raden hänvisar till %s, som är flyttad till UTANFÖR i omgång 20. Hänvisningen märks i sakerhet_grund.'
                 % (fynd, ', '.join(ref)))
        logg.andra(p, 'sakerhet_grund', p['sakerhet_grund'] + ' Omgång 20: hänvisade rader flyttade till UTANFÖR: %s '
                   '(regler_v55_utanfor.jsonl.gz).' % ', '.join(ref), fynd, motiv, 'HANVISNING')
        if p['sakerhet'] == 'PROV' and p['provar_regel'] in flyttade:
            logg.andra(p, 'provar_regel', 'okopplad', fynd,
                       'Provet pekade på %s, som flyttats till UTANFÖR. Provet blir okopplat.' % p['provar_regel'], 'HANVISNING')

    # ---------------- Granskare B (B-9, B-10): citat och 27.A-startdatum ----------------
    p = rader['V33-AK-E73-OK']
    motiv = ('Granskare B (B-9): citatet styrkte bara A503; BGM 312 och ERC 100 i positivt UTILTS-APERAK läggs till ur U 25.A-5 '
             's. 109, 113 och 117 (citat ur raderna U-APERAK-01, U35-0015 och U-DE-117-10).')
    logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + K['UTILTS_POS_APERAK'][1], 'GRANSKNING-B', motiv, 'UTILTS_POS_APERAK')
    logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; ' + K['UTILTS_POS_APERAK'][0], 'GRANSKNING-B', motiv, 'UTILTS_POS_APERAK')
    p27_utan_start = [i for i, r_ in rader.items() if i not in flyttas and r_['utgava'] == '27.A r1' and not r_['giltig_fran']]
    for i in p27_utan_start:
        logg.andra(rader[i], 'giltig_fran', '2027-04-01', 'N12',
                   'N12 (granskare B, B-10): raden är ur P 27.A r1 (kolumnen utgava) men saknade startdatum. P 27.A r1 gäller från 2027-04-01.',
                   'E2SE6A_SLUT')

    # ---------------- Bygg utdata ----------------
    ut = []
    utanfor_nya = []
    for i, p in rader.items():
        if i in flyttas:
            fynd, skal, kn = flyttas[i]
            motiv = '%s: %s. Raden flyttas till arkivet (UTANFÖR).' % ('/'.join(fynd), skal)
            if fp_skal.get(i):
                motiv += ' Jämförelsen: ' + fp_skal[i]
            fore = p['sakerhet']
            logg.poster.append(OrderedDict([
                ('rad_id', i), ('fynd_id', ';'.join(fynd)), ('falt', 'sakerhet'), ('fore', fore), ('efter', 'UTANFÖR'),
                ('motiv', motiv), ('kalla', K[kn][0]), ('citat', K[kn][1]),
            ]))
            u = OrderedDict(p)
            u['sakerhet'] = 'UTANFÖR'
            u['sakerhet_omg10'] = ''
            u['skal'] = skal
            u['sakerhet_fore'] = fore
            u['omgang'] = OMGANG
            for f in fynd:
                if f not in u['andringar_v55']:
                    u['andringar_v55'].append(f)
            utanfor_nya.append(u)
            continue
        ut.append(p)
        for ny in nya_efter.get(i, []):
            ut.append(ny)
    ut.extend(d35_nya)
    ut.extend(beslut_nya)
    ut.extend(luckrader)

    utanfor = []
    for u in v54_utanfor:
        u = OrderedDict(u)
        for f in NYA_FALT:
            u.setdefault(f, [] if f == 'andringar_v55' else '')
        u['kallkategori'] = ''
        u['utgava'] = utgava_for(u)
        if u.get('giltig_till') is None:
            u['giltig_till'] = ''
        utanfor.append(u)
    utanfor.extend(utanfor_nya)

    # Fält i stabil ordning; kallkategori härleds sist ur radens slutliga källfält
    for p in ut + utanfor:
        p['kallkategori'] = kallkategori_for(p)
    nyckelordning = list(v54[0].keys()) + [f for f in NYA_FALT if f not in v54[0]]
    nyckelordning = [k for k in nyckelordning if k != 'kallkategori']
    nyckelordning.insert(nyckelordning.index('andringar_v55'), 'kallkategori')
    ut = [OrderedDict((k, p[k]) for k in nyckelordning) for p in ut]
    u_ordning = nyckelordning + ['sakerhet_omg10', 'skal', 'sakerhet_fore', 'omgang']
    utanfor = [OrderedDict((k, u.get(k, '')) for k in u_ordning) for u in utanfor]

    return dict(locals())
