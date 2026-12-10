#!/usr/bin/env python3
"""Bygger regelmatris v56 (omgång 21) ur regelmatris v55.

Omgång 21 rättar granskare A:s fynd A-1–A-10 mot v55 (granskningen av omgång 20).
A-11 och A-12 är noteringar och ingår inte.

Skriptet är deterministiskt: samma indata ger samma utdata, byte för byte
(gzip utan tidsstämpel och filnamn, fast datum, stabil ordning). Indatafilernas
sha256 kontrolleras innan något skrivs. Utdata skrivs först till en temporär
katalog och flyttas in bara när alla kontroller är OK; vid FEL skrivs ingenting.

Körning från repots rot:

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py

Exporten märks låst (last: true) bara med --last, efter merge och godkänd granskning.
"""
import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict, defaultdict

sys.dont_write_bytecode = True

VERSION = 'regelmatris v56, omgång 21'
DATUM = '2026-12-10'
HAR = os.path.dirname(os.path.abspath(__file__))
GRANSKNING = os.path.dirname(HAR)

INDATA = OrderedDict([
    ('v55', ('regelmatris-v55/regler_v55.jsonl.gz',
             'c1573cff2caa317edfe953dec3e7f4ccbaeaae3346aae975893228563be1de76')),
    ('v55_utanfor', ('regelmatris-v55/regler_v55_utanfor.jsonl.gz',
                     '65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630')),
])

FYND = ['A-%d' % n for n in range(1, 11)]
FYND_TEXT = OrderedDict([
    ('A-1', 'M1: fem rader med fält 217 har kvar ERC 41 utan förbehållet att syntaxfelet i 7111 ger negativt CONTRL för hela utbytet.'),
    ('A-2', 'M1: definitionsraden V16-VÄRDE-04 säger att {felposition_i_7111} prövas efter godkänd syntax, tvärtemot M1.'),
    ('A-3', 'M2: fält 316 i Z14/Z15 har kvar "Ingen kontroll, varken om fältet finns eller saknas" i 18 rader.'),
    ('A-4', 'FK-U-F-057-1-05/E66 och U-F-057-1-05/E66: "ensamt referensfel" utan negativ APERAK mot A902=41/42 i samma rad.'),
    ('A-5', 'P-F-003/Z01–Z18: gäller från 2027-04-01 men anger E2SE6A som aktuell profil för fält 312.'),
    ('A-6', 'Rader med bara 26.A som källa saknar slutdatum och gäller därför parallellt med 27.A.'),
    ('A-7', 'Rader med utgåvan "26.A r4 + 27.A r1" saknar belägg i 27.A för fält 217, 223, Z04D/Z10M-fälten och APERAK-fälten.'),
    ('A-8', 'S19-raderna (Z13S–Z18S med flera) saknar giltig_fran 2027-04-01.'),
    ('A-9', 'P27-PF-Z04A-260 började 2027-07-01 och lämnade fält 260 i 27.A utan rad 2027-04-01–06-30.'),
    ('A-10', 'FK-P27-PF-Z04A-260 och Z04AZ25-K-F260-CONTENT skiljer inte rollbrist från okänt eller ogiltigt områdes-id.'),
])

# Citat som redan finns i matrisen (radernas kalla_citat eller ändringsposter i v55).
K = {
    'SYNTAX': ('T 24.A r7 §2.1 s. 12 och §2.1.2 s. 12–13; P 26.A r4 s. 87',
               'P 26.A r4 s. 87: "Ett PRODAT-meddelande kontrolleras först i mottagande EDI-system, där eventuella EDIFACT '
               'syntaxfel upptäcks (vid syntax-fel sänds ett negativt CONTRL-meddelande)"; T 24.A r7 s. 12: "CONTRL-meddelandet är '
               'en kvittens på om EDIFACT-formatet (syntaxen) i avsänt Ediel-meddelande (från UNA- till UNZ-segmentet) är godkänt '
               'eller inte av mottagarens EDI-system".'),
    'BIL4': ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 121',
             '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)."'),
    'E66': ('U 25.A-5 s. 57 och §3.9 s. 86',
            '"226 Transaction reference Referens till PRODAT- ärendereferens … D … Fylls i när transaktionen hör ihop med ett '
            'PRODAT-ärende för icke dygnsavräknade anläggningar." (radens eget citat; U §3.6.12 finns inte i repot).'),
    'P27_312': ('P 27.A r1 ändringslogg s. 8 och s. 42',
                'P 27.A r1 ändringslogg s. 8: "Anvisningen tas i bruk 2027-04-01 för elbranschen. Då anges ny version i '
                'UNH-segmentet (E2SE7A)."; s. 42: "Version, fält 312: E2SE6B (naturgasmarknaden) eller E2SE7A (elmarknaden)".'),
    'GILTIG': ('P 26.A r4 s. 1 och P 27.A r1 s. 1',
               'P 26.A r4: "giltig fr o m 1 april 2026"; P 27.A r1: "giltig fr o m 1 april 2027".'),
    'S19': ('P 27.A r1 s. 8, 15 och 17 (citerat i V48-B13 och V55-LUCKA-27A-09)',
            'P 27.A r1 s. 15: "S Start eller slut av energidelning S19"; V48-B13: "Transaktionstypen S19 (start eller slut av '
            'energidelning) införs i 27.A, som gäller från 2027-04-01."'),
    'Z04A_260': ('P 27.A r1 Bilaga 4 s. 125 och §2.1 s. 15; SFS 2026:1282 1 §; Svk5 (Beslut 2026-12-05)',
                 'P 27.A r1 s. 125: "Z04A - giltigt omr.id där leverantören är anvisad leverantör / sistahandsleverantör"; '
                 'P 27.A §2.1 s. 15: "bör avvisas"; "Elmarknadslagen (2026:1281) träder i kraft den 1 juli 2027 i fråga om '
                 '11 kap. 26-33 §§ och 12 kap. 4-6 §§ och i övrigt den 1 januari 2027."'),
}

SENT_A1 = 'Syntaxfelet avvisar hela utbytet med negativt CONTRL, så övriga fältavsteg i raden leder inte till APERAK.'
GAMMAL_316 = 'Ingen kontroll, varken om fältet finns eller saknas (Bil. 4 s. 121).'
NY_316 = ('Kontroll frivillig (Bil. 4 s. 121: gråmarkerat fält behöver inte kontrolleras, oavsett om det finns med eller inte). '
          'Saknat fält 316 får ge ERC 41 med A904 316; positiv APERAK är också tillåten.')
DUBBEL_PREFIX = 'Gäller i 26.A r4 och oförändrat i 27.A r1 (från 2027-04-01 med profil E2SE7A): '
PROFIL_DUBBEL = 'E2SE6A till och med 2027-03-31, E2SE7A från 2027-04-01'
KALLA_26 = re.compile(r'26\.A|P26|PRODAT 26')
KALLA_27 = re.compile(r'27\.A|P27|PRODAT 27')
KALLA_ANNAN = re.compile(r'T 24|U 25|H 26|EIFS|SFS|TGT|AGT|Handbok|lag|EU ')
TEXT_27 = re.compile(r'27\.A|E2SE7A|2027-0[4-9]-\d\d|2027-1[0-2]-\d\d|1 april 2027|1 juli 2027')


class Fel(Exception):
    pass


def kräv(villkor, text):
    if not villkor:
        raise Fel(text)


def sha256_fil(sokvag):
    h = hashlib.sha256()
    with open(sokvag, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def las_jsonl_gz(sokvag):
    with gzip.open(sokvag, 'rt', encoding='utf-8') as f:
        return [json.loads(rad, object_pairs_hook=OrderedDict) for rad in f]


def skriv_jsonl_gz(sokvag, poster):
    buf = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=buf, mtime=0, compresslevel=9) as gz:
        for p in poster:
            gz.write((json.dumps(p, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8'))
    with open(sokvag, 'wb') as f:
        f.write(buf.getvalue())


def skriv_text(sokvag, text):
    with open(sokvag, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def hamta(rad, falt):
    if falt.startswith('kolumner.'):
        return (rad.get('kolumner') or {}).get(falt[9:])
    return rad.get(falt)


def satt(rad, falt, varde):
    if falt.startswith('kolumner.'):
        rad['kolumner'][falt[9:]] = varde
    else:
        rad[falt] = varde


def textfalt(rad):
    f = ['regel', 'forvantat_beteende', 'testfall']
    f += ['kolumner.' + k for k, v in (rad.get('kolumner') or {}).items() if isinstance(v, str)]
    return f


def radtext(rad):
    return ' ¦ '.join(str(hamta(rad, f) or '') for f in textfalt(rad))


class Logg:
    """En ändringspost per (rad, fält)."""

    def __init__(self):
        self.poster = []

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel):
        gammalt = hamta(rad, falt)
        if gammalt == nytt:
            return False
        kalla, citat = K[kalla_nyckel]
        self.poster.append(OrderedDict([
            ('rad_id', rad['id']), ('fynd_id', fynd), ('falt', falt), ('fore', gammalt), ('efter', nytt),
            ('motiv', motiv), ('kalla', kalla), ('citat', citat)]))
        satt(rad, falt, nytt)
        if fynd not in rad['andringar_v56']:
            rad['andringar_v56'].append(fynd)
        return True

    def ny_rad(self, rad, fynd, motiv, kalla_nyckel, kalla=None, citat=None):
        k, c = K[kalla_nyckel]
        self.poster.append(OrderedDict([
            ('rad_id', rad['id']), ('fynd_id', fynd), ('falt', 'ny rad'), ('fore', None), ('efter', rad['id']),
            ('motiv', motiv), ('kalla', kalla or k), ('citat', citat or c)]))
        if fynd not in rad['andringar_v56']:
            rad['andringar_v56'].append(fynd)

    def ersatt(self, rad, gammal, ny, fynd, motiv, kalla_nyckel, falt=None):
        antal = 0
        for f in (falt or textfalt(rad)):
            v = hamta(rad, f)
            if isinstance(v, str) and gammal in v:
                antal += self.andra(rad, f, v.replace(gammal, ny), fynd, motiv, kalla_nyckel)
        return antal


def huvudtyp(rad):
    m = re.search(r'Z\d\d|APERAK|CONTRL|UTILTS', ' '.join([rad.get('meddelande') or '', rad.get('variant') or '',
                                                            (rad.get('kolumner') or {}).get('Variant') or '',
                                                            (rad.get('kolumner') or {}).get('Undertyp') or '', rad['id']]))
    return m.group(0) if m else ''


# ---------------------------------------------------------------------------
# Rättelserna
# ---------------------------------------------------------------------------

def a1(rader, logg):
    motiv = ('A-1: raden har formatfelet 242_I_7111_FORMATFEL och samtidigt ERC 41 för fält 217. Syntaxfelet ger negativt CONTRL '
             'för hela utbytet, så APERAK-utfallet nås inte; samma förbehåll som i övriga M1-rader.')
    traffade = []
    for p in rader:
        if 'M1' not in p.get('andringar_v55', []):
            continue
        andrad = False
        for f in ['regel', 'forvantat_beteende', 'testfall', 'kolumner.Fältavsteg och felkod']:
            v = hamta(p, f)
            if isinstance(v, str) and 'negativt CONTRL' in v and re.search(r'ERC 4[12]', v) and SENT_A1 not in v \
                    and 'nås därför inte' not in v:
                andrad |= logg.andra(p, f, v.rstrip() + ' ' + SENT_A1, 'A-1', motiv, 'SYNTAX')
        if andrad:
            traffade.append(p['id'])
    kräv(len(traffade) == 5, 'A-1: väntade 5 rader, fick %d' % len(traffade))
    return traffade


def a2(idx, logg):
    p = idx['V16-VÄRDE-04']
    gammal = p['kolumner'].get('När och hur', '')
    kräv('Prövas endast om format/syntax godkänts' in gammal, 'A-2: oväntad text i V16-VÄRDE-04')
    ny = ('242-värde i 7111 (an..3). Produktkoderna har 4–5 tecken och ryms inte i 7111, så värdet är ett formatfel i '
          'dataelementet: negativt CONTRL (UCI/0083 = 4) för hela utbytet, ingen APERAK (T 24.A r7 §2.1.2; P 26.A r4 s. 87). '
          'Se kombinationsraderna med 242_I_7111_FORMATFEL.')
    logg.andra(p, 'kolumner.När och hur', ny, 'A-2',
               'A-2: definitionen av {felposition_i_7111} sa att värdet prövas efter godkänd syntax, medan M1 (omgång 20) gör det '
               'till ett syntaxfel med negativt CONTRL. Definitionen följer nu M1.', 'SYNTAX')
    return [p['id']]


def a3(rader, logg):
    motiv = ('A-3: fält 316 är gråmarkerat i Bilaga 4. "Behöver inte kontrolleras" gör kontrollen frivillig men förbjuder den '
             'inte; samma rättelse som M2/N02 gjorde i 26.A-raderna för Z14/Z15.')
    traffade = []
    for p in rader:
        if str(p['falt']) != '316' or p['sakerhet'] == 'INFO' or not re.search(r'Z1[45](V|VH|C)\b', p['id']):
            continue
        if GAMMAL_316 in radtext(p) and logg.ersatt(p, GAMMAL_316, NY_316, 'A-3', motiv, 'BIL4'):
            traffade.append(p['id'])
    kräv(len(traffade) == 18, 'A-3: väntade 18 rader, fick %d' % len(traffade))
    return traffade


def a4(idx, logg):
    motiv = ('A-4: "Ensamt referensfel" stod mot A902=41/42 i samma rad. Läsningen som gör raden samstämmig: ett omatchat men '
             'formellt korrekt referensvärde ger ingen avvisning; saknat fält när villkoret är uppfyllt ger 41, och innehåll som '
             'hindrar inläsning ger 42. Läsningen är granskarens; U §3.6.12 finns inte i repot.')
    gammal = 'Ensamt referensfel utlöser ingen negativ APERAK eller UTILTS-ERR.'
    ny = ('Ett referensvärde som finns och har rätt format men inte kan matchas mot ett känt PRODAT-ärende (referensfel) utlöser '
          'ensamt ingen negativ APERAK eller UTILTS-ERR. Saknas fältet trots att villkoret är uppfyllt ger anvisningskontrollen '
          'A902=41, A904 226, och innehåll som hindrar inläsning ger A902=42, A904 226.')
    ut = []
    for rid in ['FK-U-F-057-1-05/E66', 'U-F-057-1-05/E66']:
        p = idx[rid]
        n = logg.ersatt(p, gammal, ny, 'A-4', motiv, 'E66')
        v = p['testfall']
        if 'Ensamt referensfel utlöser ingen negativ APER…' in v:
            n += logg.andra(p, 'testfall', v.replace('Ensamt referensfel utlöser ingen negativ APER…', ny), 'A-4', motiv, 'E66')
        v = p['testfall']
        if 'UTILTS E66 med otillåtet värde i fält 226;' in v:
            n += logg.andra(p, 'testfall', v.replace(
                'UTILTS E66 med otillåtet värde i fält 226;',
                'UTILTS E66 med innehåll i fält 226 som hindrar inläsning (inte ett omatchat referensvärde);'), 'A-4', motiv, 'E66')
        kräv(n > 0, 'A-4: ingen ändring i ' + rid)
        ut.append(rid)
    return ut


def a5(idx, logg):
    motiv = ('A-5: raden gäller från 2027-04-01 men angav E2SE6A som aktuell profil. Från 2027-04-01 är profilen E2SE7A; '
             'mottagning av E2SE6A till och med 2027-04-14 styrs av BD-01, N27-11 och V55-D35-KVITTENS-MOTTAG.')
    ut = []
    for h in ['01', '02', '03', '04', '05', '06', '08', '09', '10', '13', '14', '15', '18']:
        p = idx['P-F-003/Z' + h]
        kräv(p['giltig_fran'] == '2027-04-01' and p['forvantat_beteende'].endswith('Aktuell svensk elprofil E2SE6A.'),
             'A-5: oväntat innehåll i ' + p['id'])
        logg.andra(p, 'forvantat_beteende', p['forvantat_beteende'].replace('E2SE6A.', 'E2SE7A.'), 'A-5', motiv, 'P27_312')
        logg.andra(p, 'testfall', p['testfall'].replace('Aktuell svensk elprofil E2SE6A.', 'Aktuell svensk elprofil E2SE7A.'),
                   'A-5', motiv, 'P27_312')
        logg.andra(p, 'kolumner.Profil', 'PRODAT 27.A r1', 'A-5', motiv, 'P27_312')
        logg.andra(p, 'kolumner.Tillämpning eller byggregel',
                   'Aktuell svensk elprofil E2SE7A från 2027-04-01 (P 27.A r1 s. 8 och 42). Mottagning av närmast föregående '
                   'version (E2SE6A) till och med 2027-04-14 enligt BD-01, N27-11 och V55-D35-KVITTENS-MOTTAG. Samverkar med '
                   'S009/0065=PRODAT, 0052=D, 0054=97A, 0051=UN.', 'A-5', motiv, 'P27_312')
        logg.andra(p, 'kalla_dokument', 'P 27.A r1; ' + p['kalla_dokument'], 'A-5', motiv, 'P27_312')
        logg.andra(p, 'kalla_sida', 'P 27.A r1 s. 8 och s. 42; ' + p['kalla_sida'], 'A-5', motiv, 'P27_312')
        logg.andra(p, 'kalla_citat', K['P27_312'][1] + ' | ' + p['kalla_citat'], 'A-5', motiv, 'P27_312')
        logg.andra(p, 'utgava', '27.A r1', 'A-5', motiv, 'P27_312')
        ut.append(p['id'])
    return ut


def tackningsindex(rader):
    """27.A-rader som gäller från 2027-04-01 utan slutdatum, per (huvudtyp, fält)."""
    idx27 = defaultdict(list)
    for p in rader:
        if p['sakerhet'] in ('INFO', 'PROV') or p['giltig_till'] or str(p['falt']) in ('X', ''):
            continue
        if (p['giltig_fran'] or '') >= '2027-04-01' or '27.A' in p['utgava']:
            idx27[(huvudtyp(p), str(p['falt']))].append(p['id'])
    return idx27


def a6_urval(rader):
    urval, undantag = [], []
    for p in rader:
        if p['sakerhet'] not in ('KÄLLA', 'HÄRLEDD') or p['utgava'] or p['giltig_till'] or p.get('andringar_v56'):
            continue
        if (p['giltig_fran'] or '0') >= '2027-04-01':
            continue
        kalla = (p['kalla_sida'] or '') + ' ' + (p['kalla_dokument'] or '')
        if not KALLA_26.search(kalla) or KALLA_27.search(kalla) or KALLA_ANNAN.search(kalla):
            continue
        if TEXT_27.search(p['regel'] + p['forvantat_beteende'] + p['testfall']):
            undantag.append(p['id'])
        else:
            urval.append(p)
    return urval, undantag


def a6(rader, logg, luckor):
    urval, undantag = a6_urval(rader)
    idx27 = tackningsindex(rader)
    tackta, otackta = 0, defaultdict(list)
    for p in urval:
        motpart = idx27.get((huvudtyp(p), str(p['falt'])))
        if motpart:
            motiv = ('A-6: raden har bara 26.A som källa och saknade slutdatum, så den gällde parallellt med 27.A. 26.A gäller till '
                     'och med 2027-03-31. Fältet täcks från 2027-04-01 av 27.A-raden %s.' % motpart[0])
            tackta += 1
        else:
            motiv = ('A-6: raden har bara 26.A som källa och saknade slutdatum, så den gällde parallellt med 27.A. 26.A gäller till '
                     'och med 2027-03-31. Ingen 27.A-rad för samma huvudtyp och fält finns; täckningen från 2027-04-01 står som lucka '
                     'för fliken "%s".' % p['flik'])
            otackta[p['flik']].append(p)
        logg.andra(p, 'giltig_till', '2027-03-31', 'A-6', motiv, 'GILTIG')
        logg.andra(p, 'utgava', '26.A r4', 'A-6', motiv, 'GILTIG')
    for flik, ps in sorted(otackta.items(), key=lambda x: (-len(x[1]), x[0])):
        luckor.setdefault(flik, []).extend(ps)
    return [p['id'] for p in urval], undantag, tackta


def jamfor_pf(idx, variant, falt):
    """Jämför matrisens egna 26.A- och 27.A-rader för samma variant och fält (status, sändkrav och format)."""
    a, b = idx.get('PF-%s-%s' % (variant, falt)), idx.get('P27-PF-%s-%s' % (variant, falt))
    if not a or not b:
        return None
    norm = lambda s: re.sub(r'\s+', ' ', (s or '').strip().lower())
    par = [('Tryckt status för huvudtyp', 'Tryckt kravstatus huvudtyp'), ('Sändkrav för varianten', 'Sändkrav för varianten'),
           ('Format', 'Format')]
    for ka, kb in par:
        if norm(a['kolumner'].get(ka)) != norm(b['kolumner'].get(kb)):
            return False
    return b


def jamfor_ap(idx, kod):
    a, b = idx.get('AP-PRODAT-' + kod), idx.get('P27-AP-' + kod)
    if not a or not b:
        return None
    norm = lambda s: re.sub(r'\s+', ' ', re.sub(r'P 26\.A r4 |P27 |^P ', '', (s or '').strip())).lower()
    ka, kb = a['kolumner'], b['kolumner']
    lika = (norm(ka.get('Format')) == norm(kb.get('Format')) and norm(ka.get('Källställe')) == norm(kb.get('Källställe'))
            and norm(ka.get('Segment / EDIFACT')) == norm(kb.get('Fältväg')))
    return b if lika else False


def a7(rader, idx, logg, luckor):
    belagda, aterstallda = [], []
    cache = {}

    def belagg(variant, falt):
        if (variant, falt) not in cache:
            cache[(variant, falt)] = jamfor_pf(idx, variant, falt)
        return cache[(variant, falt)]

    for p in rader:
        if p['utgava'] != '26.A r4 + 27.A r1':
            continue
        if p['flik'] == 'Z06 el fältkombinationer':
            v = p['kolumner'].get('Undertyp')
            krav = [(v, '217'), (v, '223')]
        elif p['flik'] in ('Z04D och Z10M fält', 'Z04D Z10M förväntade kontroller'):
            v = p['kolumner'].get('Meddelande') or p['meddelande']
            krav = [(v, str(p['falt']))]
        elif p['id'].startswith('FK-AP-PRODAT-') and not KALLA_27.search(p['kalla_sida'] + p['kalla_citat']):
            krav = [('AP', p['id'][len('FK-AP-PRODAT-'):])]
        else:
            continue
        motparter = []
        for v, f in krav:
            b = jamfor_ap(idx, f) if v == 'AP' else belagg(v, f)
            motparter.append((v, f, b))
        if all(b for _, _, b in motparter):
            sida = '; '.join('P 27.A r1 enligt %s' % b['id'] for _, _, b in motparter)
            citat = ' | '.join('P 27.A r1 (%s): %s Jämförelse i omgång 21: %s.' % (
                b['id'], b['kalla_citat'][:400].rstrip(),
                ('format, fältväg och källställe för %s är lika i %s och %s' % (f, 'AP-PRODAT-' + f, b['id'])) if v == 'AP' else
                ('tryckt status, sändkrav och format för fält %s i %s är lika i PF-%s-%s och %s' % (f, v, v, f, b['id'])))
                for v, f, b in motparter)
            motiv = ('A-7: utgåvan "26.A r4 + 27.A r1" saknade belägg i 27.A för %s. Matrisens egna 26.A- och 27.A-rader för samma '
                     'fält jämförda; de är lika, och 27.A-citatet läggs till.' % ', '.join('fält %s i %s' % (f, v) for v, f, _ in motparter))
            if 'P 27.A r1 enligt' not in p['kalla_sida']:
                logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; ' + sida, 'A-7', motiv, 'GILTIG')
                logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + citat, 'A-7', motiv, 'GILTIG')
            belagda.append(p['id'])
        else:
            saknas = ', '.join('fält %s i %s (%s)' % (f, v, 'ingen 27.A-rad' if b is None else 'skiljer sig')
                               for v, f, b in motparter if not b)
            motiv = ('A-7: utgåvan "26.A r4 + 27.A r1" kunde inte beläggas för %s. Raden gäller bara 26.A, till och med 2027-03-31, '
                     'och täckningen från 2027-04-01 står som lucka.' % saknas)
            logg.andra(p, 'utgava', '26.A r4', 'A-7', motiv, 'GILTIG')
            logg.andra(p, 'giltig_till', '2027-03-31', 'A-7', motiv, 'GILTIG')
            if p['regel'].startswith(DUBBEL_PREFIX):
                logg.andra(p, 'regel', p['regel'][len(DUBBEL_PREFIX):], 'A-7', motiv, 'GILTIG')
            if p['kolumner'].get('Profil') == PROFIL_DUBBEL:
                logg.andra(p, 'kolumner.Profil', 'E2SE6A', 'A-7', motiv, 'GILTIG')
            luckor.setdefault(p['flik'], []).append(p)
            aterstallda.append(p['id'])
    return belagda, aterstallda


def a8(rader, logg):
    motiv = ('A-8: raden gäller S19 (energidelning i 27.A) men saknade giltig_fran. S19 införs i 27.A, som gäller från 2027-04-01; '
             'odaterad sa raden emot S17-fönstret 2027-01-01–2027-03-31.')
    ut = []
    for p in rader:
        sflik = (p['flik'] == 'Marknadsfält energidelning' and p['sakerhet'] in ('KÄLLA', 'HÄRLEDD') and not p['giltig_fran'])
        if sflik or p['id'] in ('ENERGI-Z14S', 'V48-B09', 'V48-B09-SVAR'):
            kräv(not p['giltig_fran'], 'A-8: %s har redan giltig_fran' % p['id'])
            logg.andra(p, 'giltig_fran', '2027-04-01', 'A-8', motiv, 'S19')
            logg.andra(p, 'utgava', '27.A r1', 'A-8', motiv, 'S19')
            ut.append(p['id'])
    kräv(len(ut) == 41, 'A-8: väntade 41 rader, fick %d' % len(ut))
    return ut


def a9(rader, idx, logg):
    bas = idx['P27-PF-Z04A-260']
    kräv(bas['giltig_fran'] == '2027-07-01' and not bas['giltig_till'], 'A-9: oväntat intervall i P27-PF-Z04A-260')
    ny = json.loads(json.dumps(bas), object_pairs_hook=OrderedDict)
    ny_id = 'P27-PF-Z04A-260-FRAN-2027-07-01'
    kräv(ny_id not in idx, 'A-9: ' + ny_id + ' finns redan')
    prefix_ny = 'Period från 2027-07-01 (sistahand, elmarknadslagen 11 kap. 26–33 §§): '
    ny['id'] = ny_id
    ny['befintligt_id'] = ny_id
    ny['kolumner']['Regel-ID'] = ny_id
    for f in ('regel', 'forvantat_beteende'):
        ny[f] = prefix_ny + ny[f] if f == 'regel' else ny[f].replace('PRODAT fält 260: ', 'PRODAT fält 260: ' + prefix_ny)
    ny['testfall'] = ny['testfall'].replace('förväntat: ', 'förväntat: ' + prefix_ny, 1)
    ny['andringar_v55'] = []
    ny['andringar_v56'] = []
    motiv = ('A-9: P27-PF-Z04A-260 började 2027-07-01 (N14), men grundkravet på fält 260 gäller 27.A från 2027-04-01. Raden delas: '
             'grundkravet och mottagningen enligt Svk5 2027-04-01–2027-06-30, sistahandsprövningen i den nya raden från 2027-07-01.')
    logg.ny_rad(ny, 'A-9', motiv, 'Z04A_260')

    grund = ('Period 2027-04-01–2027-06-30 (anvisning): Status R i Z04 (s.22), väg SG16/RFF+Z05/1154 "Nätområdesid, 3ställig '
             'nätområdeskod, fält 260" (s.79) och villkoret giltigt område för anvisad leverantör (Bilaga 4 s.125).')
    beslut = ('Pröva relation, område, rätt aktör och tillämpliga krav innan någon affärseffekt. Till och med 2027-06-30 tas Z04A '
              'alltid emot och behandlas; saknade förutsättningar hos mottagaren och rollbrist i fält 260 (området tillhör annan '
              'anvisad leverantör eller sistahandsleverantör) ger ingen avvisning (daterad regel med källa, Svk5, se Beslut '
              '2026-12-05). Saknat fält 260 ger ERC 41 med A904 260 och ett okänt eller ogiltigt områdes-id ERC 42 med A904 260 '
              '(P 27.A r1 §3.3 s. 93–96). Sistahandsprövningen från 2027-07-01 står i P27-PF-Z04A-260-FRAN-2027-07-01.')
    logg.andra(bas, 'giltig_fran', '2027-04-01', 'A-9', motiv, 'Z04A_260')
    logg.andra(bas, 'giltig_till', '2027-06-30', 'A-9', motiv, 'Z04A_260')
    logg.andra(bas, 'regel', grund, 'A-9', motiv, 'Z04A_260')
    logg.andra(bas, 'forvantat_beteende', 'PRODAT fält 260: ' + grund, 'A-9', motiv, 'Z04A_260')
    logg.andra(bas, 'testfall', 'Indata: PRODAT fält 260 enligt PRODAT 27A per undertyp rad 806; förväntat: ' + grund,
               'A-9', motiv, 'Z04A_260')
    logg.andra(bas, 'kolumner.Beslut vid mottagning', beslut, 'A-9', motiv, 'Z04A_260')
    i = rader.index(bas)
    rader.insert(i + 1, ny)
    idx[ny_id] = ny
    return [bas['id'], ny_id]


def a10(idx, logg):
    motiv = ('A-10: raden skilde inte rollbrist (prövas först från 2027-07-01) från saknat fält eller okänt/ogiltigt områdes-id '
             '(ERC 41/42 med A904 260 enligt §3.3). "Tas alltid emot" gäller saknade förutsättningar och rollbrist, inte fältfel.')
    p = idx['FK-P27-PF-Z04A-260']
    gammal = 'Tillfälligt val: Z04A tas alltid emot till och med 2027-06-30; från 2027-07-01 kontrolleras fält 260'
    ny = ('Tillfälligt val: till och med 2027-06-30 tas Z04A alltid emot vid saknade förutsättningar hos mottagaren, och rollbrist '
          'i fält 260 (området tillhör annan anvisad leverantör eller sistahandsleverantör) ger ingen avvisning; saknat fält 260 '
          'och okänt eller ogiltigt områdes-id ger ändå ERC 41 respektive ERC 42 med A904 260 enligt kolumnen Felkod. Från '
          '2027-07-01 kontrolleras fält 260')
    kräv(logg.ersatt(p, gammal, ny, 'A-10', motiv, 'Z04A_260', falt=['kolumner.Kontroll vid mottagning']) == 1,
         'A-10: texten saknas i FK-P27-PF-Z04A-260')
    q = idx['Z04AZ25-K-F260-CONTENT']
    kräv('Z04AZ25-K-F260-A-ROLE-FRAN-2027-07-01' in idx, 'A-10: FRAN-raden för A-ROLE saknas')
    gammal = 'ERC 42/A904 260 om ett eget fältfel är fastställt.'
    ny = ('ERC 42/A904 260 om ett eget fältfel är fastställt (okänt eller ogiltigt områdes-id). Rollbrist (området tillhör annan '
          'anvisad leverantör eller sistahandsleverantör) är inget fältfel: till och med 2027-06-30 ingen avvisning '
          '(Z04AZ25-K-F260-A-ROLE), från 2027-07-01 ERC 42/A904 260 (Z04AZ25-K-F260-A-ROLE-FRAN-2027-07-01).')
    kräv(logg.ersatt(q, gammal, ny, 'A-10', motiv, 'Z04A_260') >= 3, 'A-10: texten saknas i Z04AZ25-K-F260-CONTENT')
    return [p['id'], q['id']]


MIN_PER_FLIK = 5


def skapa_luckor(rader, logg, luckor):
    """En lucka per flik med minst MIN_PER_FLIK rader; mindre flikar samlas i en gemensam lucka."""
    nya = []
    grupper = [(f, ps) for f, ps in sorted(luckor.items(), key=lambda x: (-len(x[1]), x[0])) if len(ps) >= MIN_PER_FLIK]
    sma = [(f, ps) for f, ps in sorted(luckor.items()) if len(ps) < MIN_PER_FLIK]
    if sma:
        grupper.append(('övriga flikar (%s)' % '; '.join('%s: %d' % (f, len(ps)) for f, ps in sma), [p for _, ps in sma for p in ps]))
    for nr, (flik, ps) in enumerate(grupper, start=1):
        kod = 'L-V56-27A-%02d' % nr
        rid = 'V56-LUCKA-27A-%02d' % nr
        fynd = sorted({f for p in ps for f in p['andringar_v56'] if f in ('A-6', 'A-7')})
        exempel = ', '.join(p['id'] for p in ps[:3])
        rad = OrderedDict([
            ('id', rid), ('sakerhet', 'LUCKA'), ('sakerhet_grund', 'Omgång 21 (%s): täckningslucka från 2027-04-01.' % ', '.join(fynd)),
            ('lucka', [kod]), ('typ', 'regel'), ('flik', 'Ändringar v56'), ('rad', nr), ('befintligt_id', rid),
            ('meddelande', 'PRODAT'), ('variant', ''), ('falt', 'X'), ('giltig_fran', '2027-04-01'), ('giltig_till', ''),
            ('roll', 'Ej angiven (DDQ och DGI)'), ('riktning', 'ej angiven'),
            ('regel', 'Från 2027-04-01 saknas 27.A-rader för samma huvudtyp och fält för %d rader i fliken "%s" som bara har 26.A '
                      'som källa och därför slutar 2027-03-31 (till exempel %s). Luckan är öppen och prövas i steg 7 mot P 27.A r1. '
                      'Inget tillfälligt val anges, eftersom källan i repot inte stöder något.' % (len(ps), flik, exempel)),
            ('forvantat_beteende', 'Luckan för fliken "%s" är öppen från 2027-04-01 tills raderna är prövade mot P 27.A r1 (steg 7).' % flik),
            ('testfall', 'Prövas i steg 7 mot P 27.A r1 för fliken "%s".' % flik),
            ('kalla_dokument', 'PRODAT/APERAK P 27.A r1'), ('kalla_sida', 'P 27.A r1 s. 1'),
            ('kalla_citat', 'P 27.A r1: "giltig fr o m 1 april 2027".'), ('citat_typ', 'utdrag'), ('provar_regel', ''),
            ('kolumner', OrderedDict([('Kluster', flik), ('Antal 26.A-rader', str(len(ps))), ('Lucka', kod)])),
            ('utgava', '27.A r1'), ('ansvar', ''), ('gridex_del', ''), ('hantering', ''), ('kallkategori', 'lucka'),
            ('andringar_v55', []), ('andringar_v56', []),
        ])
        for f in fynd:
            logg.ny_rad(rad, f, '%s: täckningslucka från 2027-04-01 för fliken "%s" (%d rader slutar 2027-03-31).' % (f, flik, len(ps)),
                        'GILTIG')
        for p in ps:
            logg.andra(p, 'lucka', list(p['lucka']) + [kod], p['andringar_v56'][-1],
                       '%s: raden slutar 2027-03-31 utan 27.A-motsvarighet; täckningen står i %s.' % (p['andringar_v56'][-1], rid),
                       'GILTIG')
        nya.append(rad)
    rader.extend(nya)
    return nya


# ---------------------------------------------------------------------------
# Kontroller
# ---------------------------------------------------------------------------

def kontroller(rader, utanfor, logg, v55_antal, nya_luckor, a6_undantag):
    K_ = OrderedDict()
    alla_id = [p['id'] for p in rader] + [p['id'] for p in utanfor]
    K_['unika_id'] = ('samma id förekommer mer än en gång i v56 och arkivet', [i for i, n in Counter(alla_id).items() if n > 1])
    K_['inga_omojliga_intervall'] = ('giltig_fran > giltig_till', [p['id'] for p in rader if p['giltig_fran'] and p['giltig_till']
                                                                   and p['giltig_fran'] > p['giltig_till']])
    K_['giltig_ej_null'] = ('giltig_fran eller giltig_till är null', [p['id'] for p in rader if p['giltig_fran'] is None or p['giltig_till'] is None])
    K_['inga_26A_utan_slutdatum'] = ('utgava "26.A r4" och giltig_till inte 2027-03-31 eller tidigare',
                                     [p['id'] for p in rader if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    traff = []
    for p in rader:
        for f in ['regel', 'forvantat_beteende', 'testfall', 'kolumner.Fältavsteg och felkod']:
            v = hamta(p, f)
            if isinstance(v, str) and '242_I_7111_FORMATFEL' in v and re.search(r'ERC 4[12]', v) and SENT_A1 not in v and 'nås därför inte' not in v:
                traff.append(p['id'])
                break
    K_['a1_formatfel_utan_forbehall'] = ('formatfelet i 7111 och ERC 41/42 i samma fält utan förbehållet om negativt CONTRL', traff)
    K_['a2_felposition_efter_syntax'] = ('definitionen av {felposition_i_7111} säger att värdet prövas efter godkänd syntax',
                                         [p['id'] for p in rader if 'felposition_i_7111' in radtext(p) and 'Prövas endast om format/syntax godkänts' in radtext(p)])
    K_['a3_316_ingen_kontroll_z14_z15'] = ('fält 316 i Z14/Z15 (inte INFO) med "Ingen kontroll, varken …"',
                                           [p['id'] for p in rader if str(p['falt']) == '316' and p['sakerhet'] != 'INFO'
                                            and re.search(r'Z1[45](V|VH|C)\b', p['id']) and GAMMAL_316 in radtext(p)])
    K_['a4_ensamt_referensfel'] = ('E66 fält 226 med den gamla meningen om ensamt referensfel',
                                   [p['id'] for p in rader if 'Ensamt referensfel utlöser' in radtext(p)])
    K_['a5_e2se6a_aktuell_efter_overgang'] = (
        'regelrad som gäller efter 2027-04-14 och anger E2SE6A som aktuell profil utan E2SE7A',
        [p['id'] for p in rader if p['sakerhet'] not in ('INFO', 'PROV') and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')
         and (p['giltig_fran'] or '') >= '2027-04-01' and re.search(r'[Aa]ktuell[^.;]{0,30}E2SE6A', p['regel'] + ' ' + p['forvantat_beteende'])
         and 'E2SE7A' not in p['regel'] + ' ' + p['forvantat_beteende']])
    urval, undantag = a6_urval(rader)
    K_['a6_bara_26A_utan_slutdatum'] = ('KÄLLA/HÄRLEDD med bara 26.A som källa, utan utgåva och slutdatum (undantag: %d rader vars text '
                                        'själv anger 27.A-perioden)' % len(undantag), [p['id'] for p in urval])
    traff = []
    for p in rader:
        if p['utgava'] != '26.A r4 + 27.A r1':
            continue
        if not KALLA_27.search(p['kalla_sida'] + ' ' + p['kalla_citat']):
            traff.append(p['id'])
        elif p['flik'] in ('Z06 el fältkombinationer', 'Z04D och Z10M fält', 'Z04D Z10M förväntade kontroller') \
                and 'Jämförelse i omgång 21' not in p['kalla_citat']:
            traff.append(p['id'])
    K_['a7_dubbel_utgava_utan_belagg'] = ('rad med utgåvan "26.A r4 + 27.A r1" utan 27.A-hänvisning, eller i de prövade flikarna utan '
                                          'jämförelse i omgång 21', traff)
    K_['a8_s19_utan_startdatum'] = ('regelrad i "Marknadsfält energidelning" (KÄLLA/HÄRLEDD) eller ENERGI-Z14S/V48-B09/V48-B09-SVAR utan giltig_fran',
                                    [p['id'] for p in rader if not p['giltig_fran'] and (
                                        (p['flik'] == 'Marknadsfält energidelning' and p['sakerhet'] in ('KÄLLA', 'HÄRLEDD'))
                                        or p['id'] in ('ENERGI-Z14S', 'V48-B09', 'V48-B09-SVAR'))])
    idx = {p['id']: p for p in rader}
    b, n = idx.get('P27-PF-Z04A-260'), idx.get('P27-PF-Z04A-260-FRAN-2027-07-01')
    ok9 = b and n and b['giltig_fran'] == '2027-04-01' and b['giltig_till'] == '2027-06-30' and n['giltig_fran'] == '2027-07-01' \
        and not n['giltig_till'] and 'sistahandsleverantör' not in b['regel']
    K_['a9_z04a_260_tackning'] = ('fält 260 i Z04A (27.A) saknar rad 2027-04-01–06-30, eller paret ansluter inte', [] if ok9 else ['P27-PF-Z04A-260'])
    t10 = []
    if 'Z04A tas alltid emot till och med 2027-06-30;' in radtext(idx['FK-P27-PF-Z04A-260']) or 'rollbrist' not in radtext(idx['FK-P27-PF-Z04A-260']):
        t10.append('FK-P27-PF-Z04A-260')
    if 'Rollbrist' not in idx['Z04AZ25-K-F260-CONTENT']['regel']:
        t10.append('Z04AZ25-K-F260-CONTENT')
    K_['a10_rollbrist_skild_fran_faltfel'] = ('fält 260-raderna skiljer inte rollbrist från okänt eller ogiltigt områdes-id', t10)
    koder = {k for p in rader for k in p['lucka'] if k.startswith('L-V56-')}
    finns = {k for p in rader if p['sakerhet'] == 'LUCKA' for k in p['lucka']}
    K_['luckor_har_rad'] = ('lucka L-V56-* utan luckrad', sorted(koder - finns))
    med_post = {post['rad_id'] for post in logg.poster}
    K_['varje_andring_har_post'] = ('rad med andringar_v56 utan ändringspost', [p['id'] for p in rader if p['andringar_v56'] and p['id'] not in med_post])
    K_['varje_post_har_kalla'] = ('ändringspost utan källa, citat, motiv eller fynd', [post['rad_id'] for post in logg.poster
                                                                                    if not (post['kalla'] and post['citat'] and post['motiv'] and post['fynd_id'])])
    K_['radantal'] = ('v56 = v55 + nya rader', [] if len(rader) == v55_antal + 1 + len(nya_luckor) else ['%d' % len(rader)])
    return K_


# ---------------------------------------------------------------------------
# Huvudprogram
# ---------------------------------------------------------------------------

def tsv(v):
    if v is None:
        v = 'null'
    elif not isinstance(v, str):
        v = json.dumps(v, ensure_ascii=False)
    return v.replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--kalla', default=GRANSKNING)
    ap.add_argument('--ut', default=HAR)
    ap.add_argument('--last', action='store_true')
    args = ap.parse_args()

    indata = OrderedDict()
    for namn, (rel, forvantad) in INDATA.items():
        sokvag = os.path.join(args.kalla, rel)
        kräv(os.path.exists(sokvag), 'indata saknas: ' + rel)
        faktisk = sha256_fil(sokvag)
        kräv(faktisk == forvantad, 'fel sha256 för %s: %s' % (rel, faktisk))
        indata[namn] = (rel, sokvag, faktisk)

    rader = las_jsonl_gz(indata['v55'][1])
    utanfor = las_jsonl_gz(indata['v55_utanfor'][1])
    v55_antal = len(rader)
    fore_status = Counter(p['sakerhet'] for p in rader)
    for p in rader:
        p['andringar_v56'] = []
    idx = {p['id']: p for p in rader}
    kräv(len(idx) == len(rader), 'dubbletter i v55')

    logg = Logg()
    luckor = OrderedDict()
    res = OrderedDict()
    res['A-1'] = a1(rader, logg)
    res['A-2'] = a2(idx, logg)
    res['A-3'] = a3(rader, logg)
    res['A-4'] = a4(idx, logg)
    res['A-5'] = a5(idx, logg)
    res['A-8'] = a8(rader, logg)
    res['A-9'] = a9(rader, idx, logg)
    res['A-10'] = a10(idx, logg)
    a7_belagda, a7_aterstallda = a7(rader, idx, logg, luckor)
    res['A-7'] = a7_belagda + a7_aterstallda
    a6_ids, a6_undantag, a6_tackta = a6(rader, logg, luckor)
    res['A-6'] = a6_ids
    nya_luckor = skapa_luckor(rader, logg, luckor)

    kontr = kontroller(rader, utanfor, logg, v55_antal, nya_luckor, a6_undantag)
    alla_ok = all(not t for _, t in kontr.values())
    for namn, (_, t) in kontr.items():
        print('kontroll', namn, 'OK' if not t else 'FEL %d: %s' % (len(t), ', '.join(t[:5])))
    if not alla_ok:
        print('minst en kontroll FEL; ingenting skrivs')
        return 1

    ut_katalog = os.path.abspath(args.ut)
    tmp = tempfile.mkdtemp(prefix='.bygg_v56_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_alla(tmp, args, rader, utanfor, logg, indata, kontr, fore_status, res, a7_belagda, a7_aterstallda,
                   a6_tackta, a6_undantag, nya_luckor)
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    with open(os.path.join(ut_katalog, 'EXPORT_v56.json'), encoding='utf-8') as f:
        print('versions_id:', json.load(f)['versions_id'])
    print('rader v56:', len(rader), '| utanför:', len(utanfor), '| ändringsposter:', len(logg.poster))
    return 0


def skriv_alla(tmp, args, rader, utanfor, logg, indata, kontr, fore_status, res, a7_belagda, a7_aterstallda,
               a6_tackta, a6_undantag, nya_luckor):
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v56.jsonl.gz'), rader)
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v56_utanfor.jsonl.gz'), utanfor)
    rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
    rad_tsv = ['\t'.join(rubrik)]
    for nr, post in enumerate(logg.poster, start=1):
        rad_tsv.append('\t'.join([str(nr)] + [tsv(post[k]) for k in rubrik[1:]]))
    skriv_text(os.path.join(tmp, 'ANDRINGAR_v56.tsv'), '\n'.join(rad_tsv) + '\n')

    efter_status = Counter(p['sakerhet'] for p in rader)
    per_rader, per_poster = OrderedDict((f, set()) for f in FYND), Counter()
    for post in logg.poster:
        per_rader[post['fynd_id']].add(post['rad_id'])
        per_poster[post['fynd_id']] += 1

    meta = OrderedDict([
        ('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v55, omgång 20'), ('antal', len(rader)),
        ('fil', 'regler_v56.jsonl.gz'), ('format', 'gzip, JSON Lines: en post per rad (samma som v55 plus andringar_v56)'),
        ('nya_falt', OrderedDict([('andringar_v56', 'Fynd-id (A-1–A-10) som ändrat raden i omgång 21; detaljer i ANDRINGAR_v56.tsv.')])),
        ('sakerhet', OrderedDict((k, efter_status[k]) for k in sorted(efter_status))),
        ('sakerhet_v55', OrderedDict((k, fore_status[k]) for k in sorted(fore_status))),
        ('utanfor', OrderedDict([('antal', len(utanfor)), ('fil', 'regler_v56_utanfor.jsonl.gz'), ('andrat', 'nej')])),
        ('giltighet', 'Som i v55. Rader med bara 26.A som källa har nu slutdatum 2027-03-31; täckningen från 2027-04-01 står i 27.A-raderna '
                      'eller i luckorna V56-LUCKA-27A-*.'),
        ('andringsposter', len(logg.poster)),
    ])
    skriv_text(os.path.join(tmp, 'regler_v56_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')

    k = ['# Kontroll av regelmatris v56 (omgång 21)\n',
         'Rapporten skrivs av `bygg_v56.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.\n',
         '## Indata\n', '| Fil | sha256 |\n|---|---|']
    for _, (rel, _, sha) in indata.items():
        k.append('| `%s` | `%s` |' % (rel, sha))
    k.append('\n## Automatiska kontroller\n')
    k.append('| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|')
    for namn, (besk, t) in kontr.items():
        k.append('| `%s` | %s | %d | %s |' % (namn, besk, len(t), 'OK' if not t else 'FEL'))
    k.append('\nSamlat utfall: **alla kontroller OK**.\n')
    k.append('## Räknetal\n')
    k.append('| Säkerhet | v55 | v56 | Skillnad |\n|---|---|---|---|')
    for s in sorted(set(fore_status) | set(efter_status)):
        k.append('| %s | %d | %d | %+d |' % (s, fore_status[s], efter_status[s], efter_status[s] - fore_status[s]))
    k.append('| **Summa** | **%d** | **%d** | **%+d** |\n' % (sum(fore_status.values()), len(rader), len(rader) - sum(fore_status.values())))
    k.append('## Ändrade rader per fynd\n')
    k.append('| Fynd | Rader | Poster |\n|---|---|---|')
    for f in FYND:
        k.append('| %s | %d | %d |' % (f, len(per_rader[f]), per_poster[f]))
    k.append('| **Unika rader** | **%d** | **%d** |\n' % (len({p['rad_id'] for p in logg.poster}), len(logg.poster)))
    k.append('## Utfall per fynd\n')
    k.append('| Fynd | Utfall |\n|---|---|')
    k.append('| A-6 | %d rader fick slutdatum 2027-03-31; %d har 27.A-rad för samma huvudtyp och fält, övriga står i luckor. %d rader vars '
             'text själv anger 27.A-perioden är inte ändrade. |' % (len(res['A-6']), a6_tackta, len(a6_undantag)))
    k.append('| A-7 | %d rader belagda med jämförelse mot 27.A-raderna; %d rader återställda till 26.A r4 med slutdatum. |'
             % (len(a7_belagda), len(a7_aterstallda)))
    k.append('| Luckor | %d luckrader: %s |\n' % (len(nya_luckor), ', '.join('%s (%s, %s rader)' % (
        r['id'], r['kolumner']['Kluster'], r['kolumner']['Antal 26.A-rader']) for r in nya_luckor)))
    k.append('## Undantag i A-6\n')
    k.append('Raderna har bara 26.A som källa men anger själva vad som gäller från 27.A (2027-04-01). De delas inte i denna omgång: '
             + ', '.join('`%s`' % i for i in a6_undantag) + '.\n')
    skriv_text(os.path.join(tmp, 'KONTROLL_v56.md'), '\n'.join(k))

    shutil.copyfile(os.path.join(HAR, 'README.md'), os.path.join(tmp, 'README.md'))
    shutil.copyfile(os.path.abspath(__file__), os.path.join(tmp, 'bygg_v56.py'))

    filer = OrderedDict()
    for namn, antal in [('regler_v56.jsonl.gz', len(rader)), ('regler_v56_utanfor.jsonl.gz', len(utanfor)),
                        ('regler_v56_meta.json', None), ('ANDRINGAR_v56.tsv', len(logg.poster)), ('KONTROLL_v56.md', None),
                        ('README.md', None), ('bygg_v56.py', None)]:
        sok = os.path.join(tmp, namn)
        e = OrderedDict([('sha256', sha256_fil(sok)), ('byte', os.path.getsize(sok))])
        if antal is not None:
            e['rader'] = antal
        filer[namn] = e
    export = OrderedDict([
        ('versions_id', 'regelmatris-v56-omg21-' + filer['regler_v56.jsonl.gz']['sha256'][:12]),
        ('version', VERSION), ('skapad', DATUM), ('last', bool(args.last)),
        ('status', 'låst' if args.last else 'väntar på granskning'),
        ('kalla', OrderedDict([
            ('bas', 'regelmatris v55, omgång 20'),
            ('fynd', ['granskare A av v55 (omgång 20): A-1–A-10']),
            ('indata', OrderedDict((n, OrderedDict([('fil', rel), ('sha256', sha)])) for n, (rel, _, sha) in indata.items())),
            ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py [--last]')])),
        ('filer', filer),
        ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontr.items())),
        ('kontroller_ok', True),
        ('facit', OrderedDict([
            ('fil', 'regler_v56.jsonl.gz'), ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
            ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
            ('regel', 'Som i v55: generatorn läser bara filerna ovan, kontrollerar sha256 och kräver last: true.')])),
    ])
    skriv_text(os.path.join(tmp, 'EXPORT_v56.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e)
        sys.exit(1)
