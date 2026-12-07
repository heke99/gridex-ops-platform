#!/usr/bin/env python3
"""Bygger regelmatris v55 (omgång 20) ur regelmatris v54.

Omgång 20 rättar matrisfynden M1–M11 (jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md)
och N01–N22 (granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md), och lägger till
kvittensversionen under övergången 2027-04-01–04-14 (dokumentfel D35).

Skriptet är deterministiskt: samma indata ger samma utdata, byte för byte
(gzip utan tidsstämpel och filnamn, fast datum, stabil ordning). Indatafilernas
sha256 kontrolleras innan något skrivs.

Körning från repots rot (<REPO>):

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py

Indata läses från granskningskatalogen (föräldern till denna katalog). Om indata
inte finns där, till exempel på en gren där v54 inte är incheckad, kan en annan
katalog med samma struktur anges med --kalla <katalog>. Indata finns incheckade i
commit KALLCOMMIT nedan.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
import sys
from collections import Counter, OrderedDict

VERSION = 'regelmatris v55, omgång 20'
DATUM = '2026-12-07'
OMGANG = 20
KALLCOMMIT = 'a8d40108269f51f084ebc171194bb00995527540'

HAR = os.path.dirname(os.path.abspath(__file__))
GRANSKNING = os.path.dirname(HAR)

INDATA = OrderedDict([
    ('v54', ('regelmatris-v54/regler_v54.jsonl.gz',
             '5056e908fa4f549d7490986941d09c31bbc6746329ee37dc0cb96cf7105bb9aa')),
    ('v54_utanfor', ('regelmatris-v54/regler_v54_utanfor.jsonl.gz',
                     '9b3e30f0552de30c4506e3683c4deaa5f442e42f19e1ea15d591c184f78afad6')),
    ('n_listor', ('granskning-main-f7d0e58/underlag/matris_id_listor.tsv',
                  '05a04f4862d188daf6d5d0cdec72924bc4becb0bbb239ac489f1bbdba38e5821')),
    ('jamforelse', ('jamforelse-main-2137cb87/JAMFORELSE_v54_mot_main.jsonl.gz',
                    'a9ea4a78dc0b02889178d07a66637635d0e114fd84ea31fccd2b15b83180dfcc')),
])

NYA_FALT = ['utgava', 'ansvar', 'gridex_del', 'hantering', 'andringar_v55']

# ---------------------------------------------------------------------------
# Källor med citat. Citaten är ordagranna utdrag som redan är kontrollerade mot
# källan i v54 (radernas kalla_citat) eller i granskning 2 (matris_fynd.tsv).
# ---------------------------------------------------------------------------
K = {
    'BIL4': ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 121',
             '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)."'),
    'BIL4_DATUM': ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 121',
                   '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)." '
                   '"Samtliga datum bör kontrolleras att de har rätt format (även om de är gråmarkerade i listan)."'),
    'BIL4_D': ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 121',
               '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)." '
               'Bara när villkoret för "X" eller "D" inte är uppfyllt gäller att medskickad information "inte ska avvisas med negativt APERAK".'),
    'BIL4_316': ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 121; P 26.A r4 §2.2 s. 23',
                 '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)." '
                 '§2.2 s. 23, fält 316: "End user Country Land-elanvändare R R R R R D R D - R R R R".'),
    'M3': ('P 26.A r4 Bilaga 4 s. 121 och s. 125',
           '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)." (s. 121); fält 225 är gråmarkerat på s. 125.'),
    'T75': ('T 24.A r7 §7.5 s. 37',
            '"skall meddelanden accepteras som har med extra information i dataelement och segment vilka … är klassificerade som … används ej (X eller -) … '
            'Skulle man läsa in informationen och den visar sig vara felaktig så får detta inte resultera i negativt APERAK."'),
    'CONTRL_FORMAT': ('T 24.A r7 §2.1 s. 12 och §2.1.2 s. 12–13; P 26.A r4 s. 87',
                      'P 26.A r4 s. 87: "Ett PRODAT-meddelande kontrolleras först i mottagande EDI-system, där eventuella EDIFACT syntaxfel upptäcks '
                      '(vid syntax-fel sänds ett negativt CONTRL-meddelande)"; T 24.A r7 s. 12: "CONTRL-meddelandet är en kvittens på om EDIFACT-formatet '
                      '(syntaxen) i avsänt Ediel-meddelande (från UNA- till UNZ-segmentet) är godkänt eller inte av mottagarens EDI-system".'),
    'BLANK': ('T 24.A r7 §2.1.1 s. 12',
              '"I övrigt följs de internationella syntaxreglerna … T.ex. är det inte tillåtet med avslutande blanktecken i dataelement"'),
    'SFS1282': ('SFS 2026:1282 1 §',
                '"Elmarknadslagen (2026:1281) träder i kraft den 1 juli 2027 i fråga om 11 kap. 26-33 §§ och 12 kap. 4-6 §§ och i övrigt den 1 januari 2027."'),
    'SFS1522': ('SFS 2026:1282 1 §; SFS 2026:1522 övergångsbestämmelser p. 1',
                '"Elmarknadslagen (2026:1281) träder i kraft den 1 juli 2027 i fråga om 11 kap. 26-33 §§ och 12 kap. 4-6 §§ och i övrigt den 1 januari 2027." '
                'SFS 2026:1522: "träder i kraft den 1 juli 2027 i fråga om 11 kap. 2 § och 12 kap. 1 § och i övrigt den 1 januari 2027".'),
    'SISTAHAND': ('SFS 2026:1282 1 §; P 27.A r1 §2.1 s. 15',
                  '"Elmarknadslagen (2026:1281) träder i kraft den 1 juli 2027 i fråga om 11 kap. 26-33 §§ och 12 kap. 4-6 §§ och i övrigt den 1 januari 2027."; '
                  'P 27.A §2.1 s. 15: "bör avvisas".'),
    'P27': ('P 27.A r1 s. 1 och §2.6 s. 42',
            '"Version 27.A … giltig fr o m 1 april 2027"; "Version, fält 312: … E2SE7A (elmarknaden)".'),
    'P26_312': ('P 26.A r4 s. 1 och §2.6 s. 43; T 24.A r7 versionstabell s. 19',
                '"giltig fr o m 1 april 2026"; "Version, fält 312: E2SE6B … eller E2SE6A (elmarknaden)"; i T s. 19 följs PRODAT E2SE6A av E2SE7A.'),
    'P26_SLUT': ('P 26.A r4 s. 1; P 27.A r1 s. 1',
                 'P 26.A r4: "giltig fr o m 1 april 2026"; P 27.A r1: "giltig fr o m 1 april 2027". 27.A ersätter 26.A från 2027-04-01.'),
    'T14': ('T 24.A r7 §1.4 s. 4',
            '"... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, två veckor från och med '
            'att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar gäller grundregeln, om inget '
            'annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas."'),
    'S17': ('P 26.A r4 §2.3 s. 36 med fotnot 1; P 27.A r1 ändringslogg 27.A.0',
            '"Transaktionstyp S18 … används ej vid energidelning" med fotnot 1: "En transaktionstyp för ’energidelning’ planeras att införas i en kommande '
            'version … och kommer då ersätta S17"; P 27.A: "En ny transaktionstyp införs, S19".'),
    'DATAFORMAT': ('regler_v54_meta.json; JAMFORELSE_INSTRUKTION §2',
                   '"Tomt betyder att raden inte anger något datum."'),
    'Z14N': ('P 26.A r4 och P 27.A r1 §2.2 s. 23–24',
             '"Anläggningsadressen anges även i Z14 (utom … Z14N), när den då skickas ska fält 233 och 234 vara med."; fältkatalogen (FK-PF-Z14N-316): '
             'fältet används inte i Z14N.'),
    'AVGRANSNING': ('regler_v54_meta.json, nivån UTANFÖR; JAMFORELSE_INSTRUKTION §3',
                    '"UTANFÖR: raden ligger utanför avgränsningen DDQ/DGI och är flyttad till arkivet"'),
    'EIFS_NAT': ('EIFS 2025:1 7 kap. 5 §, 11 kap. 1 § och 12 kap. 11 §',
                 '11 kap. 1 §: "Nätföretaget ska vid mottagande av anmälan enligt 10 kap. 1 och 2 §§ kontrollera att …"; 12 kap. 11 §: '
                 '"Nätföretaget ska tillgängliggöra registret …"; 7 kap. 5 §: "… ska nätföretaget inom en vardag …".'),
    'EIFS_NAT_INNEHALL': ('EIFS 2025:1 11 kap. 6, 9 och 11–13 §§',
                          '"Nätföretaget ska … meddela elleverantören om följande: …"'),
    'ESETT_GAS': ('NBS Handbook §3.5.9; verksamhetsbeslut 2026-12-05 punkt 4',
                  '"eSett register the new RE … The BRP is required to enter the information at least 5 days prior"; "Gas tas med i en senare etapp."'),
    'E74S07': ('U 25.A-5 (E74 och S07 sänds efter bilateral överenskommelse); beslut AP-B6; ägarbeslut 2026-12-07',
               'Jämförelsen (F-E74, F-S07): "Bilateralt meddelande (efter överenskommelse) som medvetet inte är infört (manual_review)." '
               'Ägarbeslut 2026-12-07: "E74 och S07 kräver manuellt beslut."'),
    'NATFRIST': ('EIFS 2025:1 11 kap. 6 och 9 §§; EU 2026/855 art. 3',
                 'EIFS 11 kap. 6 §: nätföretaget meddelar den nya elleverantören "senast tredje dagen efter mottagen fullständig anmälan"; '
                 'EU 2026/855: steg 1.13–1.19 "ska senast 2026 kunna slutföras inom 24 timmar".'),
    'REGKOD': ('U 25.A-5 och P 26.A r4 (räkneverkskoden anges av avsändaren, nätföretaget)',
               'Jämförelsen (F-REGKOD): "Kodvalet för räkneverk görs av avsändaren (nätet). Mottagarens E62-kontroll finns."'),
    'NAT_PROCESS': ('Radernas kolumn Ansvar (P 26.A r4, Elmarknadshandboken 26B)',
                    'Till exempel Z03-LK-RELATIVE-INFLOW: "Nätföretaget jämför uppgivet 210 med reg…"'),
    'D35_CONTRL': ('T 24.A r7 §2.1.3 s. 15 och §1.4 s. 4',
                   'T s. 15, exempel: "UNH+1+CONTRL:2:2:UN:EDIEL2\'"; §1.4 s. 4: "alltid använda aktuell version av en Ediel-anvisning".'),
    'D35_APERAK': ('T 24.A r7 §1.4 s. 4; P 27.A r1 §3.5 s. 99',
                   'T §1.4 s. 4: "... ska alla aktörer ... alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en övergångsperiod, '
                   'två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen. Vid omsändningar '
                   'gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet skickas ska användas."; '
                   'P 27.A r1 s. 99, DE 0057 i APERAK-profilen: E2SE7A (elmarknaden).'),
}

# ---------------------------------------------------------------------------
# Hjälpfunktioner
# ---------------------------------------------------------------------------


def sha256_fil(sokvag):
    h = hashlib.sha256()
    with open(sokvag, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def las_jsonl_gz(sokvag):
    with gzip.open(sokvag, 'rt', encoding='utf-8') as f:
        return [json.loads(rad) for rad in f]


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


def utgava_for(rad):
    """Härledd utgåva (ny kolumn i v55): ur kolumnen Giltighet i fältkatalogen, annars ur ID-schemat."""
    rad_id = rad['id']
    if rad_id.startswith('FK-'):
        g = (rad.get('kolumner') or {}).get('Giltighet', '')
        har26 = '26.A' in g or 'E2SE6A' in g
        har27 = '27.A' in g or 'E2SE7A' in g
        if har26 and har27:
            return '26.A r4 + 27.A r1'
        if har27:
            return '27.A r1'
        if har26:
            return '26.A r4'
        return ''
    if rad_id.startswith('P26P27-'):
        return '26.A r4 + 27.A r1'
    if rad_id.startswith(('P26-', 'PF-')):
        return '26.A r4'
    if rad_id.startswith('P27-'):
        return '27.A r1'
    return ''


NEGATION = re.compile(r'(utan|inte|ingen|aldrig|ej|förbjud)[^.;|]{0,40}$', re.I)


def positiv_41_42(text):
    """Sant om texten kräver ERC 41/42 (en träff som inte föregås av en negation)."""
    for m in re.finditer(r'ERC\s*(?:=\s*)?4[12]\b|\b4[12]/(?:\d{3}|<)', text):
        if not NEGATION.search(text[max(0, m.start() - 60):m.start()]):
            return True
    return False


def radtext(rad):
    return ' '.join([rad['regel'], rad['forvantat_beteende'], rad['testfall']]
                    + [str(v) for v in (rad.get('kolumner') or {}).values()])


def hamta(rad, falt):
    if falt.startswith('kolumner.'):
        return (rad.get('kolumner') or {}).get(falt[len('kolumner.'):])
    return rad.get(falt)


def satt(rad, falt, varde):
    if falt.startswith('kolumner.'):
        rad['kolumner'][falt[len('kolumner.'):]] = varde
    else:
        rad[falt] = varde


TEXTFALT = ('regel', 'forvantat_beteende', 'testfall')


def textfalt(rad):
    falt = list(TEXTFALT)
    for k, v in (rad.get('kolumner') or {}).items():
        if isinstance(v, str):
            falt.append('kolumner.' + k)
    return falt


class Logg:
    """Ändringsposter: en post per (rad, fält). Samma resultat från flera fynd slås ihop."""

    def __init__(self):
        self.poster = []
        self.index = {}

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel):
        gammalt = hamta(rad, falt)
        nyckel = (rad['id'], falt)
        if gammalt == nytt:
            post = self.index.get(nyckel)
            if post is not None and post['efter'] == nytt and fynd not in post['fynd_id'].split(';'):
                post['fynd_id'] += ';' + fynd
                if fynd not in rad['andringar_v55']:
                    rad['andringar_v55'].append(fynd)
            return False
        kalla, citat = K[kalla_nyckel]
        post = OrderedDict([
            ('rad_id', rad['id']), ('fynd_id', fynd), ('falt', falt),
            ('fore', '' if gammalt is None else gammalt), ('efter', nytt),
            ('motiv', motiv), ('kalla', kalla), ('citat', citat),
        ])
        satt(rad, falt, nytt)
        self.poster.append(post)
        self.index[nyckel] = post
        if fynd not in rad['andringar_v55']:
            rad['andringar_v55'].append(fynd)
        return True

    def ersatt(self, rad, monster, ersattning, fynd, motiv, kalla_nyckel, falt=None, flaggor=0):
        """Regex-ersättning i radens textfält. Returnerar antal ändrade fält."""
        rx = re.compile(monster, flaggor)
        antal = 0
        for f in (falt or textfalt(rad)):
            v = hamta(rad, f)
            if not isinstance(v, str):
                continue
            nytt = rx.sub(ersattning, v)
            if nytt != v:
                self.andra(rad, f, nytt, fynd, motiv, kalla_nyckel)
                antal += 1
        return antal


class Fel(Exception):
    pass


def kräv(villkor, text):
    if not villkor:
        raise Fel(text)


# ---------------------------------------------------------------------------
# Huvudprogram
# ---------------------------------------------------------------------------


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--kalla', default=GRANSKNING,
                    help='katalog med indata (struktur som ediel-regelgranskning-2026-12-03)')
    ap.add_argument('--ut', default=HAR, help='katalog för utdata')
    args = ap.parse_args()

    indata = OrderedDict()
    for namn, (rel, forvantad) in INDATA.items():
        sokvag = os.path.join(args.kalla, rel)
        kräv(os.path.exists(sokvag), 'indata saknas: %s (ange --kalla, se KALLCOMMIT)' % rel)
        faktisk = sha256_fil(sokvag)
        kräv(faktisk == forvantad, 'fel sha256 för %s: %s' % (rel, faktisk))
        indata[namn] = (rel, sokvag, faktisk)

    v54 = las_jsonl_gz(indata['v54'][1])
    v54_utanfor = las_jsonl_gz(indata['v54_utanfor'][1])
    jamf = las_jsonl_gz(indata['jamforelse'][1])
    with open(indata['n_listor'][1], encoding='utf-8') as f:
        n_listor = list(csv.DictReader(f, delimiter='\t'))

    kräv(len(v54) == 50295, 'v54 ska ha 50 295 rader')
    rader = OrderedDict()
    for p in v54:
        kräv(p['id'] not in rader, 'dubblett i v54: ' + p['id'])
        if p['giltig_fran'] is None:
            p['giltig_fran'] = ''
        p['utgava'] = utgava_for(p)
        p['ansvar'] = ''
        p['gridex_del'] = ''
        p['hantering'] = ''
        p['andringar_v55'] = []
        rader[p['id']] = p
    fore_status = Counter(p['sakerhet'] for p in v54)
    fore_utanfor = len(v54_utanfor)

    # ID-listor
    N = OrderedDict()
    for x in n_listor:
        N.setdefault(x['nr'], []).append(x['rad_id'])
    kluster = {}
    slutgr = []
    for r in jamf:
        if r.get('fp_skal'):
            kluster.setdefault(r['kluster'], []).append(r)
        if (r.get('slutgranskning') or '').startswith('Slutgranskning: raden gäller nätägarens eller BRP:s roll'):
            slutgr.append(r)

    def M(*namn):
        ids = []
        for n in namn:
            ids += [r['id'] for r in kluster.get(n, [])]
        return ids

    M_LISTOR = OrderedDict([
        ('M1', M('C2-7111-CONTRL')),
        ('M2', M('V2-316')),
        ('M3', ['P26-R4-10-NO-OLD-METER']),
        ('M4', M('E-ALLMAN-APERAK-05B')),
        ('M5', M('E-AI-NATFALT', 'E-BI-D06')),
        ('M6', M('F-E74', 'F-S07')),
        ('M7', M('F-REGKOD')),
        ('M8', M('C1-24H-NAT', 'C2-Z04AD-FRIST', 'G-Z04L-24H')),
        ('M9', M('V2-ED-UTANFOR')),
        ('M10', []),
        ('M11', [r['id'] for r in slutgr]),
    ])
    forvantat_antal = {'M1': 70, 'M2': 11, 'M3': 1, 'M4': 123, 'M5': 20, 'M6': 579, 'M7': 140,
                       'M8': 37, 'M9': 44, 'M10': 0, 'M11': 306}
    for m, ids in M_LISTOR.items():
        kräv(len(ids) == forvantat_antal[m], '%s: %d rader, väntat %d' % (m, len(ids), forvantat_antal[m]))
        for i in ids:
            kräv(i in rader, '%s: okänt id %s' % (m, i))
    fp_skal = {r['id']: (r.get('fp_skal') or r.get('slutgranskning') or '') for r in jamf}

    logg = Logg()
    flyttas = OrderedDict()   # id -> (fynd, skal)
    nya_efter = OrderedDict()  # id -> [nya rader]
    ej_rattade = []  # (fynd, id, skäl)

    # ---------------- M1: formatfel i 7111 ger negativt CONTRL ----------------
    for i in M_LISTOR['M1']:
        p = rader[i]
        kol = 'kolumner.Fältavsteg och felkod'
        gammal = hamta(p, kol)
        kräv(gammal and 'ERC 41' in gammal, 'M1: ERC 41 saknas i ' + i)
        ny = ('242_I_7111_FORMATFEL · fält 242 · negativt CONTRL (UCI/0083 = 4), ingen APERAK · '
              'Produktkoden (4–5 tecken) ryms inte i C889/7111 (an..3). Formatfelet är ett syntaxfel som '
              'upptäcks i syntaxkontrollen (T 24.A r7 §2.1.2; P 26.A r4 s. 87).')
        motiv = 'M1: formatfel i dataelement (7111 an..3) är ett syntaxfel och ger negativt CONTRL, inte APERAK 41/242.'
        for f in TEXTFALT:
            v = p[f]
            if gammal in v:
                logg.andra(p, f, v.replace(gammal, ny), 'M1', motiv, 'CONTRL_FORMAT')
        logg.andra(p, kol, ny, 'M1', motiv, 'CONTRL_FORMAT')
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
        if f == '249':
            ny += ' Datumformatet bör kontrolleras (Bil. 4 s. 121).'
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
            ('rad_id', ny['id']), ('fynd_id', 'N06'), ('falt', '(ny rad)'), ('fore', ''), ('efter', ny['regel']),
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
    for i in N['N07']:
        p = rader[i]
        kräv(p['giltig_fran'] == '2027-07-01' and p['giltig_till'] == '2027-06-30', 'N07: oväntade datum i ' + i)
        original = json.loads(json.dumps(p))
        motiv = ('N07: giltig_fran 2027-07-01 låg efter giltig_till 2027-06-30, så raden gällde aldrig. Raden delas: '
                 'denna del gäller till och med 2027-06-30 (anvisning); delen från 2027-07-01 (sistahand) får ID %s-FRAN-2027-07-01.' % i)
        logg.andra(p, 'giltig_fran', '', 'N07', motiv, 'SISTAHAND')
        logg.andra(p, 'regel', 'Period till och med 2027-06-30 (anvisning; textens del för tiden från 2027-07-01 gäller inte här): '
                   + p['regel'], 'N07', motiv, 'SISTAHAND')
        ny = original
        ny['id'] = i + '-FRAN-2027-07-01'
        ny['befintligt_id'] = ny['id']
        ny['giltig_fran'] = '2027-07-01'
        ny['giltig_till'] = ''
        ny['regel'] = ('Period från 2027-07-01 (sistahand, elmarknadslagen 11 kap. 26–33 §§; textens del för tiden till och med '
                       '2027-06-30 gäller inte här): ' + ny['regel'])
        ny['sakerhet_grund'] = 'Omgång 20 (N07): delad ur %s, perioden från 2027-07-01. ' % i + ny['sakerhet_grund']
        ny['andringar_v55'] = ['N07']
        nya_efter.setdefault(i, []).append(ny)
        logg.poster.append(OrderedDict([
            ('rad_id', ny['id']), ('fynd_id', 'N07'), ('falt', '(ny rad)'), ('fore', ''), ('efter', ny['regel']),
            ('motiv', 'N07: delen från 2027-07-01 av den delade raden %s (giltig_fran 2027-07-01, giltig_till tom).' % i),
            ('kalla', K['SISTAHAND'][0]), ('citat', K['SISTAHAND'][1]),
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

    # ---------------- N11 ----------------
    for i in N['N11']:
        p = rader[i]
        motiv = ('N11: E2SE6A-kravet för fält 312 saknade slutdatum och gällde parallellt med E2SE7A från 2027-04-01. '
                 'Slutdatum 2027-03-31; mottagning av E2SE6A till och med 2027-04-14 följer BD-01 och V55-D35-KVITTENS-MOTTAG.')
        if p['giltig_fran'] == '':
            logg.andra(p, 'giltig_fran', '2026-04-01', 'N11', motiv, 'P26_312')
        logg.andra(p, 'giltig_till', '2027-03-31', 'N11', motiv, 'P26_312')

    # ---------------- N12: alla 26.A-rader får slutdatum ----------------
    n12 = set(N['N12'])
    p27_ids = {i for i in rader if i.startswith('P27-')}

    def motsvarighet(i):
        kand = []
        if i.startswith('P26-R4-'):
            kand += ['P27-R1-' + i[7:], 'P27-' + i[7:]]
        if i.startswith('P26-'):
            kand.append('P27-' + i[4:].replace('E2SE6A', 'E2SE7A'))
        if i.startswith('PF-'):
            kand.append('P27-PF-' + i[3:])
        for k in kand:
            if k in p27_ids:
                return k
        return ''

    utan_motsvarighet = []
    for p in list(rader.values()):
        i = p['id']
        if p['utgava'] == '26.A r4 + 27.A r1':
            if i in n12 and p['giltig_fran'] == '':
                logg.andra(p, 'giltig_fran', '2026-04-01', 'N12',
                           'N12: raden gäller oförändrat i 26.A och 27.A (kolumnen utgava = 26.A r4 + 27.A r1). Startdatum 2026-04-01, inget slutdatum.',
                           'P26_SLUT')
            continue
        if p['utgava'] != '26.A r4' or i.startswith('FK-'):
            continue
        if p['giltig_till'] == '2027-03-31' and p['giltig_fran'] != '':
            continue
        mot = motsvarighet(i)
        if not mot:
            utan_motsvarighet.append(i)
        bas = 'N12' if i in n12 else 'N12 (26.A-rad utanför N12:s lista, samma fel)'
        motiv = ('%s: 26.A-regel utan slutdatum gällde parallellt med 27.A efter 2027-04-01. 27.A-motsvarighet: %s.'
                 % (bas, mot or 'saknas med samma ID-mönster; täckningen för 27.A prövas i steg 7'))
        if p['giltig_fran'] == '':
            logg.andra(p, 'giltig_fran', '2026-04-01', 'N12', motiv, 'P26_SLUT')
        kräv(p['giltig_fran'] <= '2027-03-31', 'N12: giltig_fran efter 2027-03-31 i ' + i)
        logg.andra(p, 'giltig_till', '2027-03-31', 'N12', motiv, 'P26_SLUT')

    # ---------------- N13: S17 januari–mars, S19 från 2027-04-01 ----------------
    p = rader['PV-004']
    logg.andra(p, 'giltig_fran', '2027-04-01', 'N13',
               'N13: S19 finns först i 27.A. Januari–mars 2027 gäller 26.A med S17 (MSG-P-DELNING-26, N27-05).', 'S17')
    for i in ('MSG-P-DELNING-26', 'N27-05'):
        p = rader[i]
        motiv = 'N13: raden anger själv fönstret 2027-01-01–2027-03-31 (S17 och E2SE6A) men datumfälten var tomma.'
        logg.andra(p, 'giltig_fran', '2027-01-01', 'N13', motiv, 'S17')
        logg.andra(p, 'giltig_till', '2027-03-31', 'N13', motiv, 'S17')

    # ---------------- N14: sistahand från 2027-07-01 ----------------
    for i in N['N14']:
        p = rader[i]
        motiv = ('N14: sistahandsavvisning gällde 2027-04-01–06-30, före lagens 2027-07-01, och motsade Z04AZ25-K-F260-A-ROLE. '
                 'Gäller från 2027-07-01.')
        logg.andra(p, 'giltig_fran', '2027-07-01', 'N14', motiv, 'SISTAHAND')
        logg.andra(p, 'giltig_till', '', 'N14', motiv, 'SISTAHAND')
    # Samma fel i ägarbeslutsraden för fält 260 (BESLUT, daterad 2027-04-01). Källan vinner: lagens datum gäller.
    p = rader['P27-PF-Z04A-260-LUCKA']
    kräv(p['giltig_fran'] == '2027-04-01' and p['regel'].startswith('Från 2027-04-01: ett Z04A'), 'N14: oväntad text i -LUCKA-raden')
    motiv = ('N14 (samma fel i BESLUT-raden utanför listan): sistahandsavvisningen var daterad 2027-04-01, före lagens 2027-07-01. '
             'Datumet följer lagen; ägarbeslutets felkod (ERC 42, A904 260) står kvar.')
    logg.andra(p, 'giltig_fran', '2027-07-01', 'N14', motiv, 'SISTAHAND')
    logg.ersatt(p, r'^Från 2027-04-01: ett Z04A', 'Från 2027-07-01: ett Z04A', 'N14', motiv, 'SISTAHAND',
                falt=list(TEXTFALT), flaggor=re.M)
    logg.ersatt(p, r'förväntat: Från 2027-04-01: ett Z04A', 'förväntat: Från 2027-07-01: ett Z04A', 'N14', motiv, 'SISTAHAND',
                falt=['testfall'])
    logg.ersatt(p, r'PRODAT fält 260: Från 2027-04-01: ett Z04A', 'PRODAT fält 260: Från 2027-07-01: ett Z04A', 'N14', motiv,
                'SISTAHAND', falt=['forvantat_beteende'])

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
        'SF-18', 'SF-19', 'SF-23', 'SF-23-GRIDEX', 'SF-24', 'SF-24-LUCKA', 'SF-24-SVAR', 'GS7-09', 'VE-02', 'KRAV-D7FF4A9',
        'R-PRODAT-X-002', 'VT-24', 'VT-26', 'GT7-03-LUCKA', 'GT7-09', 'GT7-09-SVAR', 'Z09FG-METERING-2027',
        'Z09B-LOSS-NOTICE-CHAIN', 'Z09B-LOSS-NOTICE-CHAIN-GRIDEX', 'V46-SE-R-TIMELINE', 'V46-SE-R-AGREEMENT-ORDER-LUCKA',
        'AGG-2027-LEGAL', 'ENERGI-DEBIT', 'V48-AV-F04', 'V48-AV-F04-LUCKA', 'V48-AV-F06-SVAR', 'V48-SE-R-EU-METER-DATA-SVAR',
        'V48-SE-R-DELEGATION', 'V48-PRO-ORGANISATOR', 'V48-PRO-ORGANISATOR-SVAR', 'V48-AV-R02', 'V48-AV-R03-SVAR', 'V48-AV-R06',
        'V49-SE-R-AGENT', 'V49-SE-R-AGENT-SVAR', 'V49-SE-R-COST', 'V49-SE-R-SHARING-BOUNDARY', 'ED-ANM-02', 'ED-ANM-03',
        'ED-ANM-04', 'N27-07', 'V48-B05', 'V48-U05', 'V48-U07', 'V48-K13',
    ]
    N16_EJ = OrderedDict([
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
    for fynd, ids, ansvar, gridex_del, kalla_nyckel, motiv in MARK:
        for i in ids:
            p = rader[i]
            logg.andra(p, 'ansvar', ansvar, fynd, motiv, kalla_nyckel)
            logg.andra(p, 'gridex_del', gridex_del, fynd, motiv, kalla_nyckel)

    # ---------------- M6: E74 och S07, manuell hantering ----------------
    for i in M_LISTOR['M6']:
        p = rader[i]
        logg.andra(p, 'hantering',
                   'manuell: bilateralt meddelande (E74/S07) som avgörs manuellt i varje fall (ägarbeslut 2026-12-07; beslut AP-B6)',
                   'M6', 'M6: E74 och S07 ingår i rollen men är bilaterala. Ägaren har beslutat manuell hantering.', 'E74S07')

    # ---------------- Flytt till UTANFÖR (M4, M5, M9, M11, N17, N20) ----------------
    FLYTT = [
        ('M4', M_LISTOR['M4'], 'AVGRANSNING', 'Allmän APERAK 05.B för DELFOR/MSCONS ligger utanför rollerna DDQ och DGI'),
        ('M5', M_LISTOR['M5'], 'AVGRANSNING', 'Nätföretagets sändkrav (AI-detalj 12–17, BI-detalj 6); ingen kontroll hos Gridex'),
        ('M9', M_LISTOR['M9'], 'AVGRANSNING', 'Energidelning: överlåtarens, organisatörens och nätets skyldigheter'),
        ('M11', M_LISTOR['M11'], 'AVGRANSNING', 'Nätägarens eller BRP:s roll, eller nätets skyldighet'),
        ('N17', N['N17'], 'EIFS_NAT', 'Nätföretagets skyldighet ("Nätföretaget ska …")'),
        ('N20', N['N20'], 'ESETT_GAS', 'eSett-, BRP- eller gaskrav (gas ligger utanför första etappen)'),
    ]
    for fynd, ids, kalla_nyckel, skal in FLYTT:
        for i in ids:
            if i in flyttas:
                flyttas[i][0].append(fynd)
                continue
            flyttas[i] = ([fynd], skal, kalla_nyckel)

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
         'Originalets version bevaras i ärendet (D9). Ett avvikande bilateralt avtal för omsändning hanteras per motpart.',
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
                               'Motpartsprov VD-02 styrker utfallet hos motparten.'),
            'lucka': [], 'typ': 'regel', 'flik': 'Ändringar v55', 'rad': nr, 'befintligt_id': i,
            'meddelande': medd, 'variant': '', 'falt': falt, 'giltig_fran': fran, 'giltig_till': till,
            'roll': 'Ej angiven (DDQ och DGI)', 'riktning': riktning, 'regel': regel, 'forvantat_beteende': fb,
            'testfall': tf, 'kalla_dokument': 'Generella tekniska regler T 24.A r7' + ('' if medd == 'CONTRL' else '; PRODAT/APERAK P 27.A r1'),
            'kalla_sida': K[kn][0], 'kalla_citat': K[kn][1], 'citat_typ': 'utdrag', 'provar_regel': '',
            'kolumner': OrderedDict([('Fynd', 'D35'), ('Övergång', '2027-04-01–2027-04-14')]),
            'utgava': '', 'ansvar': '', 'gridex_del': '', 'hantering': '', 'andringar_v55': ['D35'],
        })
        d35_nya.append(r)
        logg.poster.append(OrderedDict([
            ('rad_id', i), ('fynd_id', 'D35'), ('falt', '(ny rad)'), ('fore', ''), ('efter', regel),
            ('motiv', 'D35: kvittensens version under övergången 2027-04-01–04-14 avgörs ur källan.'),
            ('kalla', K[kn][0]), ('citat', K[kn][1]),
        ]))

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

    # provar_regel som pekar på flyttade rader
    flyttade = set(flyttas)
    for p in ut:
        if p['sakerhet'] == 'PROV' and p['provar_regel'] in flyttade:
            gammal = p['provar_regel']
            logg.andra(p, 'provar_regel', 'okopplad', flyttas[gammal][0][0],
                       'Provet pekade på %s, som flyttats till UTANFÖR. Provet blir okopplat.' % gammal, flyttas[gammal][2])

    utanfor = []
    for u in v54_utanfor:
        u = OrderedDict(u)
        for f in NYA_FALT:
            u.setdefault(f, [] if f == 'andringar_v55' else '')
        u['utgava'] = utgava_for(u)
        if u.get('giltig_till') is None:
            u['giltig_till'] = ''
        utanfor.append(u)
    utanfor.extend(utanfor_nya)

    # Fält i stabil ordning
    nyckelordning = list(v54[0].keys()) + [f for f in NYA_FALT if f not in v54[0]]
    ut = [OrderedDict((k, p[k]) for k in nyckelordning) for p in ut]
    u_ordning = nyckelordning + ['sakerhet_omg10', 'skal', 'sakerhet_fore', 'omgang']
    utanfor = [OrderedDict((k, u.get(k, '')) for k in u_ordning) for u in utanfor]

    # ---------------- Kontroller ----------------
    kontroller = OrderedDict()

    def kontroll(namn, beskrivning, traffar):
        kontroller[namn] = (beskrivning, traffar)

    kontroll('inga_omojliga_intervall', 'giltig_fran och giltig_till är ifyllda och giltig_fran > giltig_till',
             [p['id'] for p in ut if p['giltig_fran'] and p['giltig_till'] and p['giltig_fran'] > p['giltig_till']])
    kontroll('inga_26A_utan_slutdatum', 'utgava = "26.A r4" och giltig_till är inte 2027-03-31 eller tidigare',
             [p['id'] for p in ut if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    def ingen_kontroll(p):
        t = radtext(p)
        return bool(re.search(r'ingen kontroll', t, re.I)) and positiv_41_42(t)

    kontroll('ingen_kontroll_och_erc_41_42', 'raden säger "ingen kontroll" och kräver samtidigt ERC 41/42 (inte negerat)',
             [p['id'] for p in ut if ingen_kontroll(p)])
    raknare = Counter(p['id'] for p in ut) + Counter(u['id'] for u in utanfor)
    kontroll('unika_id', 'samma id förekommer mer än en gång i regler_v55 och arkivet tillsammans',
             sorted(i for i, n in raknare.items() if n > 1))

    def har_kalla(p):
        if p['sakerhet'] in ('KÄLLA', 'HÄRLEDD'):
            return all(str(p[f]).strip() for f in ('kalla_dokument', 'kalla_sida', 'kalla_citat'))
        return any(str(p[f]).strip() for f in ('kalla_dokument', 'kalla_sida', 'kalla_citat', 'sakerhet_grund'))

    kontroll('varje_rad_har_kalla', 'KÄLLA/HÄRLEDD utan dokument, sida och citat, eller annan nivå utan källa och grund',
             [p['id'] for p in ut if not har_kalla(p)])
    kontroll('giltig_till_ej_null', 'giltig_fran eller giltig_till är null (ska vara tom sträng)',
             [p['id'] for p in ut if p['giltig_fran'] is None or p['giltig_till'] is None])
    kontroll('inga_utanfor_i_exporten', 'rad med sakerhet UTANFÖR i regler_v55',
             [p['id'] for p in ut if p['sakerhet'] == 'UTANFÖR'])
    andrade = {post['rad_id'] for post in logg.poster}
    kontroll('varje_andring_har_post', 'rad med andringar_v55 men utan ändringspost',
             [p['id'] for p in ut + utanfor if p['andringar_v55'] and p['id'] not in andrade])
    kontroll('varje_post_har_kalla_och_fynd', 'ändringspost utan källa, citat, motiv eller fynd-id',
             [post['rad_id'] for post in logg.poster if not all(post[f] for f in ('kalla', 'citat', 'motiv', 'fynd_id'))])
    kontroll('sistahand_fore_2027_07_01', 'rad med utgava 27.A r1 som avvisar för sistahand och gäller före 2027-07-01',
             [p['id'] for p in ut if p['id'].startswith('P27-PF-Z04A-260') and p['giltig_fran'] < '2027-07-01'])
    kontroll('s19_fore_2027_04_01', 'rad som kräver S19 och gäller före 2027-04-01 (S17 gäller januari–mars)',
             [p['id'] for p in ut if re.search(r'CAV\+S19', p['regel']) and p['giltig_fran'] and p['giltig_fran'] < '2027-04-01'])

    # Diagnostik (inte krav): 26.A-citerade rader utan ID-utgåva och utan slutdatum
    diag_26a = [p['id'] for p in ut if p['utgava'] == '' and p['sakerhet'] not in ('INFO', 'PROV') and not p['giltig_till']
                and re.search(r'26[.-]A|E2SE6A', p['kalla_dokument'] + ' ' + p['kalla_sida'])
                and not re.search(r'27[.-]A|E2SE7A', p['kalla_dokument'] + ' ' + p['kalla_sida'] + ' ' + p['regel'])]

    alla_ok = all(not t for _, t in kontroller.values())

    # ---------------- Skriv ----------------
    os.makedirs(args.ut, exist_ok=True)
    f_regler = os.path.join(args.ut, 'regler_v55.jsonl.gz')
    f_utanfor = os.path.join(args.ut, 'regler_v55_utanfor.jsonl.gz')
    skriv_jsonl_gz(f_regler, ut)
    skriv_jsonl_gz(f_utanfor, utanfor)

    # Ändringar
    def tsv(v):
        return str(v).replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')

    rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
    rader_tsv = ['\t'.join(rubrik)]
    for nr, post in enumerate(logg.poster, start=1):
        rader_tsv.append('\t'.join([str(nr)] + [tsv(post[k]) for k in rubrik[1:]]))
    skriv_text(os.path.join(args.ut, 'ANDRINGAR_v55.tsv'), '\n'.join(rader_tsv) + '\n')

    efter_status = Counter(p['sakerhet'] for p in ut)
    alla_status = sorted(set(fore_status) | set(efter_status))
    per_fynd_rader = OrderedDict()
    per_fynd_poster = Counter()
    ordning = ['M%d' % n for n in range(1, 12)] + ['N%02d' % n for n in range(1, 23)] + ['D35']
    for f in ordning:
        per_fynd_rader[f] = set()
    for post in logg.poster:
        for f in post['fynd_id'].split(';'):
            per_fynd_rader.setdefault(f, set()).add(post['rad_id'])
            per_fynd_poster[f] += 1

    meta = OrderedDict([
        ('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v54, omgång 19b'),
        ('kallcommit', KALLCOMMIT), ('antal', len(ut)), ('fil', 'regler_v55.jsonl.gz'),
        ('format', 'gzip, JSON Lines: en post per rad (samma som v54, plus fälten nedan)'),
        ('falt', nyckelordning),
        ('nya_falt', OrderedDict([
            ('utgava', 'Härledd ur ID: "26.A r4" (P26-, PF-, FK-PF-), "27.A r1" (P27-, FK-P27-), "26.A r4 + 27.A r1" (P26P27-), annars tom. '
                       'En rad med utgava "26.A r4" har alltid giltig_till 2027-03-31 eller tidigare.'),
            ('ansvar', 'Tom, eller den roll som kravet egentligen gäller när raden står kvar för Gridex del (M7, M8, N18, N19).'),
            ('gridex_del', 'Gridex del av ett krav som ägs av någon annan (bevakning, mottagningskontroll, förväntat innehåll).'),
            ('hantering', 'Tom, eller "manuell: …" för rader som avgörs manuellt (M6: E74 och S07).'),
            ('andringar_v55', 'Fynd-id (M, N, D) som ändrat raden i omgång 20; detaljer i ANDRINGAR_v55.tsv.'),
        ])),
        ('sakerhet', OrderedDict((k, efter_status[k]) for k in sorted(efter_status))),
        ('sakerhet_v54', OrderedDict((k, fore_status[k]) for k in sorted(fore_status))),
        ('utanfor', OrderedDict([('antal', len(utanfor)), ('fil', 'regler_v55_utanfor.jsonl.gz'),
                                  ('antal_omg20', len(utanfor_nya))])),
        ('giltighet', 'Tomt betyder att raden inte anger datum. PRODAT 26.A r4 gäller till och med 2027-03-31 och 27.A r1 från 2027-04-01. '
                      'Mottagning av närmast föregående version till och med 2027-04-14 styrs av BD-01, N27-11 och V55-D35-KVITTENS-MOTTAG, '
                      'inte av radernas giltig_till.'),
        ('andringsposter', len(logg.poster)),
    ])
    skriv_text(os.path.join(args.ut, 'regler_v55_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')

    # Kontrollrapport
    k = []
    k.append('# Kontroll av regelmatris v55 (omgång 20)\n')
    k.append('Rapporten skrivs av `bygg_v55.py`. Den ändras inte för hand.\n')
    k.append('## Indata\n')
    k.append('| Fil | sha256 |\n|---|---|')
    for namn, (rel, _, sha) in indata.items():
        k.append('| `%s` | `%s` |' % (rel, sha))
    k.append('\nIndata är incheckade i commit `%s`. Skriptet stoppar om någon sha256 avviker.\n' % KALLCOMMIT)
    k.append('## Automatiska kontroller\n')
    k.append('| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|')
    for namn, (besk, traff) in kontroller.items():
        k.append('| `%s` | %s | %d | %s |' % (namn, besk, len(traff), 'OK' if not traff else 'FEL'))
    k.append('\nSamlat utfall: **%s**.\n' % ('alla kontroller OK' if alla_ok else 'minst en kontroll FEL'))
    for namn, (besk, traff) in kontroller.items():
        if traff:
            k.append('### %s\n' % namn)
            k.append('\n'.join('- `%s`' % t for t in traff[:200]) + '\n')
    k.append('## Räknetal\n')
    k.append('| Säkerhet | v54 | v55 | Skillnad |\n|---|---|---|---|')
    for s in alla_status:
        k.append('| %s | %d | %d | %+d |' % (s, fore_status[s], efter_status[s], efter_status[s] - fore_status[s]))
    k.append('| **Summa** | **%d** | **%d** | **%+d** |' % (sum(fore_status.values()), len(ut), len(ut) - sum(fore_status.values())))
    k.append('| UTANFÖR (arkivet) | %d | %d | %+d |\n' % (fore_utanfor, len(utanfor), len(utanfor) - fore_utanfor))
    k.append('## Ändrade rader per fynd\n')
    k.append('En rad kan ändras av flera fynd. "Poster" är antalet ändringsposter (en per rad och fält).\n')
    k.append('| Fynd | Rader | Poster |\n|---|---|---|')
    for f, ids in per_fynd_rader.items():
        k.append('| %s | %d | %d |' % (f, len(ids), per_fynd_poster[f]))
    k.append('| **Unika rader** | **%d** | **%d** |\n' % (len({p['rad_id'] for p in logg.poster}), len(logg.poster)))
    k.append('## Diagnostik (inte krav)\n')
    k.append('- N01-mönstret i sändrader utanför N01:s lista, rättade med samma text: %d rader.' % len(n01_extra))
    k.append('- Samma motsägelse ("Ingen kontroll" och ERC 41/42 i samma rad) utanför listorna, rättad som variant av N01–N04: '
             '%d rader (%s).' % (len(variant_n01), ', '.join('`%s`' % i for i in variant_n01[:30])))
    k.append('- 26.A-rader (ID) utan 27.A-motsvarighet med samma ID-mönster: %d rader. De får slutdatum 2027-03-31 som övriga; '
             'täckningen för 27.A prövas i steg 7.' % len(utan_motsvarighet))
    k.append('- Rader utan 26.A-ID som bara citerar 26.A och saknar slutdatum (KÄLLA/HÄRLEDD/BESLUT/GRIDEX/LUCKA): %d. De ingår inte '
             'i N12 och är inte ändrade; de kräver radvis bedömning om regeln också gäller i 27.A.' % len(diag_26a))
    k.append('- PROV som pekade på en flyttad rad och blev okopplade: %d.' % sum(
        1 for post in logg.poster if post['falt'] == 'provar_regel'))
    k.append('')
    skriv_text(os.path.join(args.ut, 'KONTROLL_v55.md'), '\n'.join(k) + '\n')

    # Låst export
    filer = OrderedDict()
    for namn in ('regler_v55.jsonl.gz', 'regler_v55_utanfor.jsonl.gz', 'regler_v55_meta.json', 'ANDRINGAR_v55.tsv',
                 'KONTROLL_v55.md', 'bygg_v55.py'):
        sokvag = os.path.join(args.ut, namn) if namn != 'bygg_v55.py' else os.path.abspath(__file__)
        filer[namn] = OrderedDict([('sha256', sha256_fil(sokvag)), ('byte', os.path.getsize(sokvag))])
    filer['regler_v55.jsonl.gz']['rader'] = len(ut)
    filer['regler_v55_utanfor.jsonl.gz']['rader'] = len(utanfor)
    filer['ANDRINGAR_v55.tsv']['rader'] = len(logg.poster)
    versions_id = 'regelmatris-v55-omg20-' + filer['regler_v55.jsonl.gz']['sha256'][:12]
    export = OrderedDict([
        ('versions_id', versions_id), ('version', VERSION), ('skapad', DATUM), ('last', True),
        ('kalla', OrderedDict([
            ('bas', 'regelmatris v54, omgång 19b'),
            ('kallcommit', KALLCOMMIT),
            ('fynd', ['jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md (M1–M11)',
                      'granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md (N01–N22, D35)']),
            ('indata', OrderedDict((namn, OrderedDict([('fil', rel), ('sha256', sha)])) for namn, (rel, _, sha) in indata.items())),
            ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py [--kalla <katalog>]'),
        ])),
        ('filer', filer),
        ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontroller.items())),
        ('kontroller_ok', alla_ok),
        ('facit', OrderedDict([
            ('fil', 'regler_v55.jsonl.gz'),
            ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
            ('ta_inte_med', ['INFO', 'PROV (prov är testfall, inte regler)', 'UTANFÖR (finns bara i regler_v55_utanfor.jsonl.gz)']),
            ('regel', 'Generatorn i steg 6 läser bara filerna ovan och kontrollerar sha256 före läsning. '
                      'Avvikelser från facit läggs i granskade overrides med ID och motivering, aldrig i exporten.'),
        ])),
    ])
    skriv_text(os.path.join(args.ut, 'EXPORT_v55.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')

    # README
    r = []
    r.append('# Regelmatris v55 (omgång 20)\n')
    r.append('Omgång 20 är steg 5 i rättningsplanen (`../rattningsplan-2026-12-07/RATTNINGSPLAN.md`). Den rättar matrisfynden '
             'M1–M11 (`../jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md`) och N01–N22 (`../granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md`) '
             'i byggmatris v54, och avgör kvittensens version under övergången 2027-04-01–04-14 (D35). Allt är dokumentarbete: '
             'ingen produktionskod och ingen sändning.\n')
    r.append('Versions-id: `%s`. Alla automatiska kontroller: **%s** (se `KONTROLL_v55.md`).\n' % (versions_id, 'OK' if alla_ok else 'FEL'))
    r.append('## Filer\n')
    r.append('| Fil | Innehåll |\n|---|---|')
    r.append('| `regler_v55.jsonl.gz` | Matrisen, en post per rad (%d rader). Samma fält som v54 plus `utgava`, `ansvar`, `gridex_del`, `hantering` och `andringar_v55`. |' % len(ut))
    r.append('| `regler_v55_utanfor.jsonl.gz` | Arkivet UTANFÖR (%d rader, varav %d flyttade i omgång 20). |' % (len(utanfor), len(utanfor_nya)))
    r.append('| `regler_v55_meta.json` | Metadata och fältbeskrivning. |')
    r.append('| `ANDRINGAR_v55.tsv` | En ändringspost per rad och fält: rad-id, fynd-id, fält, före, efter, motiv, källa och citat (%d poster). |' % len(logg.poster))
    r.append('| `KONTROLL_v55.md` | De automatiska kontrollerna och räknetalen. |')
    r.append('| `EXPORT_v55.json` | Låst export: versions-id, källa och sha256 per fil. Facit för generatorn i steg 6. |')
    r.append('| `bygg_v55.py` | Bygget. Samma indata ger samma utdata och sha256. |\n')
    r.append('Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py`. '
             'Indata (v54, ID-listorna och jämförelsen) finns i commit `%s` på grenen `claude/tender-hopper-zbpipx` och ännu inte på main; '
             'finns de inte i arbetskatalogen anges en utcheckning av den commiten med `--kalla <katalog>`. Skriptet stoppar om indatas '
             'sha256 avviker.\n' % KALLCOMMIT[:9])
    r.append('## Räknetal per status\n')
    r.append('| Säkerhet | v54 | v55 | Skillnad |\n|---|---|---|---|')
    for s in alla_status:
        r.append('| %s | %d | %d | %+d |' % (s, fore_status[s], efter_status[s], efter_status[s] - fore_status[s]))
    r.append('| **Summa** | **%d** | **%d** | **%+d** |' % (sum(fore_status.values()), len(ut), len(ut) - sum(fore_status.values())))
    r.append('| UTANFÖR (arkivet) | %d | %d | %+d |\n' % (fore_utanfor, len(utanfor), len(utanfor) - fore_utanfor))
    r.append('## Ändrade rader per fynd\n')
    r.append('| Fynd | Rader | Åtgärd |\n|---|---|---|')
    atgard = {
        'M1': 'Formatfel i 7111 ger negativt CONTRL, inte APERAK 41/242.',
        'M2': 'Fält 316: kontroll frivillig, 41/316 tillåtet.',
        'M3': 'Kolumnerna Förväntat källutfall och ERC samma som regeln (41/225 tillåtet).',
        'M4': 'Flyttade till UTANFÖR.', 'M5': 'Flyttade till UTANFÖR.',
        'M6': 'Märkta `hantering` = manuell (E74/S07, ägarbeslut).',
        'M7': 'Märkta `ansvar` = nätet; mottagarregeln står kvar.',
        'M8': 'Nätets frist skild från Gridex bevakning (`ansvar`, `gridex_del`).',
        'M9': 'Flyttade till UTANFÖR.', 'M10': 'Ingen matrisändring (namnrymd `mp:` i registret, steg 6).',
        'M11': 'Flyttade till UTANFÖR.',
        'N01': 'Kontroll frivillig i fältkatalogen; båda utfallen tillåtna (inklusive samma mönster i sändrader).',
        'N02': 'Som M2.', 'N03': 'Grå O-fält: saknat ger aldrig avvisning, felaktigt får ge 42.',
        'N04': 'Grå D-fält: villkoret delat.', 'N05': 'Fält som inte används ger aldrig 42 eller negativt APERAK.',
        'N06': 'Avslutande blank ger negativt CONTRL; nytt prov för ledande blank.',
        'N07': 'Omöjliga intervall delade i två perioder (ny rad -FRAN-2027-07-01).',
        'N08': 'Slutdatum borttaget.', 'N09': 'null blev tom sträng.', 'N10': '2026-04-01–2027-03-31.',
        'N11': 'Slutdatum 2027-03-31 för E2SE6A.', 'N12': 'Alla 26.A-rader har slutdatum 2027-03-31; P26P27 märkta som båda utgåvorna.',
        'N13': 'S17 januari–mars, S19 från 2027-04-01.', 'N14': 'Sistahand från 2027-07-01.', 'N15': 'Lagdatum satta.',
        'N16': 'Lagdatum 2027-01-01 efter radvis kontroll (%d av %d).' % (len(N16_2027), len(N['N16'])),
        'N17': 'Flyttade till UTANFÖR.', 'N18': 'Märkta som nätets sändinnehåll med Gridex del.',
        'N19': 'Märkta som nätets krav med Gridex del.', 'N20': 'Flyttade till UTANFÖR.',
        'N21': 'Regeltexten säger Z14N: – (utelämna).', 'N22': 'giltig_fran 2027-01-01 (via N16).',
        'D35': 'Tre nya regler för kvittensens version under övergången.',
    }
    for f, ids in per_fynd_rader.items():
        r.append('| %s | %d | %s |' % (f, len(ids), atgard.get(f, '')))
    r.append('')
    r.append('## D35: kvittensens version 2027-04-01–04-14\n')
    r.append('Avgjort ur källan (T 24.A r7 §1.4 s. 4: "alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en '
             'övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga '
             'anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet '
             'skickas ska användas."):\n')
    r.append('- **CONTRL** har alltid `CONTRL:2:2:UN:EDIEL2` (T 24.A r7 s. 15) och påverkas inte av profilbytet (`V55-D35-KVITTENS-CONTRL`).')
    r.append('- **PRODAT-APERAK som sänds från 2027-04-01** har `E2SE7A`, också på original med `E2SE6A` och på original mottagna före 04-01. '
             'APERAK som sänds till och med 2027-03-31 har `E2SE6A` (`V55-D35-KVITTENS-APERAK-SAND`, HÄRLEDD).')
    r.append('- **Mottagning 2027-04-01–04-14**: `E2SE6A` hanteras i PRODAT och PRODAT-APERAK; från 2027-04-15 inte (`V55-D35-KVITTENS-MOTTAG`, HÄRLEDD).')
    r.append('- Källan säger inte uttryckligen vilken version en kvittens på ett `E2SE6A`-original ska ha. Slutsatsen vilar på att kvittensen '
             'är ett nytt meddelande som sänds i aktuell version. Den ska styrkas i motpartsprov VD-02.\n')
    r.append('## Inte rättat eller kräver ägarbeslut\n')
    r.append('- **N16, %d rader utan datum.** De bygger på regler som redan gäller (ellagen 1997:857, EIFS 2025:1, handboken) eller blandar '
             'perioder. De behöver radvis kontroll mot gällande rätt: %s.' % (len(N16_EJ), ', '.join('`%s`' % i for i in N16_EJ)))
    r.append('- **Gridex val för grå fält (N01–N04, M2, M3).** Källan gör kontrollen frivillig. Matrisen anger nu båda utfallen som tillåtna. '
             'Vilket utfall Gridex väljer per fält är ett designval (GRIDEX) som ägaren eller steg 6 bestämmer; tills dess behåller koden sitt nuvarande utfall.')
    r.append('- **N12, %d rader utan 27.A-motsvarighet med samma ID.** De har fått slutdatum 2027-03-31. Om regeln ska gälla även i 27.A '
             'prövas i steg 7 (Z06-kombinationer, Z04D/Z10M och fälten vid energidelning).' % len(utan_motsvarighet))
    r.append('- **%d rader utan 26.A-ID som bara citerar 26.A och saknar slutdatum.** De ingår inte i N12 och är inte ändrade. '
             'Många gäller oförändrat i 27.A; det behöver bedömas radvis.' % len(diag_26a))
    r.append('- **N18 och N19 (TROLIG).** Märkta som nätets krav i stället för flyttade, eftersom de beskriver vad Gridex tar emot. '
             'Flytt till UTANFÖR kräver radvis bedömning.')
    r.append('- **N06 (TROLIG).** Provet för avslutande blank ger nu negativt CONTRL. Utfallet ska styrkas i motpartsprov.')
    r.append('- **M10.** Ingen ändring i matrisen; namnrymden `mp:` för masterplanens ID införs i registret i steg 6.')
    r.append('- **Två oberoende granskare** (en för regel och källa, en för format och kontroller) återstår innan exporten kan låsas på main.\n')
    r.append('## Ägarbeslut mot källan\n')
    r.append('Källan vinner. Ingen källrad är ändrad för att följa ett ägarbeslut; där en beslutsrad strider mot källan följer raden källan.\n')
    r.append('| Beslut | Bedömning |\n|---|---|')
    r.append('| TR-09: kvittenser (CONTRL, APERAK, UTILTS-ERR) utan S/MIME men med TLS; PRODAT krypteras | Stämmer med T 24.A r7 §3.1 s. 20 '
             '("krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser") och CONTRL-TRANSPORT. |')
    r.append('| TR-09: UTILTS-affärsmeddelanden behåller S/MIME | **Konflikt att flagga.** Enligt T §3.1 krypteras bara PRODAT; andra meddelanden '
             'krypteras bara efter bilateral överenskommelse (bygghandboken 00_kuvert_och_transport: "Andra meddelanden (t.ex. UTILTS) bara efter '
             'bilateral överenskommelse"). S/MIME för UTILTS kräver därför ett avtal per motpart; utan avtal ska UTILTS sändas utan S/MIME men med TLS. '
             'Matrisen är inte ändrad. |')
    r.append('| Z14: påminnelse efter 24 h är intern och stängs när Z14 kommer | Ingen konflikt. Gridex interna design (GRIDEX); ingen rad gör 24 h till avvisning. |')
    r.append('| Z04L: 24 h från 2026-12-31, bara för Z03L; 3 kalenderdagar för Z03L mottagen till och med 2026-12-30 | I sak förenligt (EIFS 11 kap. 6 §, '
             'EU 2026/855 art. 3). **Att bekräfta:** EIFS-fristen "senast tredje dagen" flyttas enligt lag (1930:173) 2 § när sista dagen är en helgdag, '
             'så en Z03L mottagen 2026-12-28–30 har frist 2027-01-04 (rättningsplanen steg 2). "3 kalenderdagar" utan helgflytt vore strängare än källan. '
             'Bevakningen är Gridex egen (M8). |')
    r.append('| Energidelning som elhandlare manuellt från 2027-01-01; avdrag enligt 14 kap. 6 § utom i undantagsfallen | Ingen konflikt. '
             'Raderna för avdrag (SF-24, V48-AV-*, ED-ANM-*) gäller nu från 2027-01-01; S17 gäller i PRODAT januari–mars (N13). |')
    r.append('| Beslutsraden `P27-PF-Z04A-260-LUCKA` (BESLUT): Z04A för sistahand avvisas med ERC 42/A904 260 från 2027-04-01 | '
             '**Konflikt, rättad efter källan.** Sistahandsrollen gäller först från 2027-07-01 (SFS 2026:1282 1 §: 11 kap. 26–33 §§). '
             'Raden gäller nu från 2027-07-01; ägarens val av felkod står kvar (N14). |')
    r.append('| DGI förbereds men startar först efter verifiering | Ingen konflikt (beslut 1a1). |')
    r.append('| E74 och S07 kräver manuellt beslut | Ingen konflikt; källan gör dem bilaterala. Märkta i M6. |')
    r.append('')
    skriv_text(os.path.join(args.ut, 'README.md'), '\n'.join(r) + '\n')

    print('rader v55:', len(ut), '| utanför:', len(utanfor), '| ändringsposter:', len(logg.poster))
    for namn, (_, traff) in kontroller.items():
        print('kontroll', namn, 'OK' if not traff else 'FEL %d' % len(traff))
    print('versions_id:', versions_id)
    return 0 if alla_ok else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e, file=sys.stderr)
        sys.exit(2)
