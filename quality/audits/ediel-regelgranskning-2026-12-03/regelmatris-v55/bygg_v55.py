#!/usr/bin/env python3
"""Bygger regelmatris v55 (omgång 20) ur regelmatris v54.

Omgång 20 rättar matrisfynden M1–M11 (jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md)
och N01–N22 (granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md), och lägger till
kvittensversionen under övergången 2027-04-01–04-14 (dokumentfel D35).

Skriptet är deterministiskt: samma indata ger samma utdata, byte för byte
(gzip utan tidsstämpel och filnamn, fast datum, stabil ordning). Indatafilernas
sha256 kontrolleras innan något skrivs. Utdata skrivs först till en temporär
katalog bredvid utdatakatalogen och flyttas in bara när alla kontroller är OK;
vid FEL skrivs ingenting.

Körning från repots rot (<REPO>):

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py

Indata läses från granskningskatalogen (föräldern till denna katalog). Om indata
inte finns där kan en utcheckning av commit KALLCOMMIT nedan anges med
--kalla <katalog>. Exporten märks låst (last: true) bara med --last, efter merge.
"""
import argparse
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

NYA_FALT = ['utgava', 'ansvar', 'gridex_del', 'hantering', 'kallkategori', 'andringar_v55']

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
    'E74S07': ('Rättningsplanen 2026-12-07 (RATTNINGSPLAN.md, Ägarbeslut); beslut AP-B6',
               'RATTNINGSPLAN.md, Ägarbeslut: "E74 och S07 avgörs manuellt."'),
    'NATFRIST': ('EIFS 2025:1 s. 21 (11 kap. 6 §); EU 2026/855 bilagan',
                 'EIFS 11 kap. 6 §: "Nätföretaget ska senast tredje dagen efter mottagande av fullständig anmälan om påbörjande eller övertagande '
                 'av en elleverans …"; EU 2026/855 bilagan: "omfattar förfarandestegen 1.13–1.19 … ska senast 2026 kunna slutföras inom 24 timmar".'),
    'HELGFLYTT': ('Lag (1930:173) om beräkning av lagstadgad tid 2 §; EIFS 2025:1 s. 21 (11 kap. 6 §)',
                  'Lag (1930:173) 2 §: "Infaller den tid … på en söndag, annan allmän helgdag, lördag, midsommarafton, julafton eller nyårsafton, '
                  'får åtgärden vidtas nästa vardag."; EIFS 11 kap. 6 §: "Nätföretaget ska senast tredje dagen efter mottagande av fullständig anmälan …"'),
    'BIL4_260': ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 125; P 27.A r1 §2.1 s. 15; SFS 2026:1282 1 §',
                 'P 26.A r4 Bilaga 4 s. 125, fält 260: "Z04A - giltigt omr.id där leverantören är anvisad leverantör"; P 27.A r1 s. 125: '
                 '"Z04A - giltigt omr.id där leverantören är anvisad leverantör / sistahandsleverantör"; P 27.A §2.1 s. 15: "Ett PRODAT Z04A gällande '
                 'sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda."; SFS 2026:1282 1 §: "träder i kraft '
                 'den 1 juli 2027 i fråga om 11 kap. 26-33 §§".'),
    'E2SE6A_SLUT': ('P 26.A r4 s. 1; P 27.A r1 s. 1 och §2.6 s. 42; T 24.A r7 §1.4 s. 4',
                    'P 27.A r1: "giltig fr o m 1 april 2027"; "Version, fält 312: … E2SE7A (elmarknaden)"; T §1.4 s. 4: "… två veckor från och med '
                    'att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga anvisningen."'),
    'TACKNING_27A': ('P 27.A r1 s. 1; FK-P27-PF-* (fältkatalogen för 27.A)',
                     'P 27.A r1: "giltig fr o m 1 april 2027". Fältkatalogen för 27.A: "Fältnärvaro och affärsvillkor från oförändrad basregel." '
                     '(fältnivå; kombinations- och villkorstabellerna är inte prövade mot 27.A).'),
    'P27_OFORANDRAD': ('P 27.A r1 §2.2 s. 19–21, §2.6 s. 66 och 71–72, Bilaga 4 s. 122–125 (jämfört med P 26.A r4 i omgång 20)',
                       'P 27.A r1 s. 21: "Obligatorisk i Z06F 242 Product code Produktkod - - - R - D - - D - - - - (transaktionstyp=E64) och '
                       'Z06G (transaktionstyp=E32)." och "254 Method for balance Avräkningsmetod - - - R - D - - D - - - - Anger om '
                       'dygnsavräkning (balansavräkning) eller månadsavräkning skall användas."; s. 66: "E58 Update of masterdata, meter (Z10M)"; s. 71: "DE 7110: Produktkod I elmarknaden skickas någon av följande '
                       'tidsserieprodukter"; s. 122: "Z04A, Z04D - ej blankt". Textjämförelsen mot P 26.A r4 visar samma innehåll utom '
                       'profil, datum i exemplen och sidhuvuden.'),
    'AGARBESLUT_260': ('Ägarbeslut 2026-12-07',
                       'Ägarbeslut 2026-12-07: kontrollen av fält 260 för anvisad leverantör och sistahandsleverantör i Z04A följer lagen och '
                       'gäller från 2027-07-01, inte från 2027-04-01 (SFS 2026:1282 1 §: "träder i kraft den 1 juli 2027 i fråga om 11 kap. '
                       '26-33 §§").'),
    'AGARBESLUT_SMIME': ('Ägarbeslut 2026-12-07; T 24.A r7 §3.1 s. 20',
                         'Ägarbeslut 2026-12-07: UTILTS-affärsmeddelanden behåller S/MIME; Gridex kräver inte att en bilateral överenskommelse '
                         'är registrerad, och ägaren ansvarar för att överenskommelserna finns. T 24.A r7 §3.1 s. 20: "krypteras samtliga typer '
                         'av PRODAT-meddelanden. Däremot inte tillhörande kvittenser. Aktörer kan överenskomma bilateralt …"'),
    'HANVISNING': ('regler_v55_utanfor.jsonl.gz (arkivet)',
                   'Den hänvisade raden har nivån UTANFÖR i omgång 20 och finns bara i arkivet.'),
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


def kallkategori_for(rad):
    """Källkategori per rad: extern (dokument och citat), beslut, lucka eller gridex (Gridex egen grund i sakerhet_grund)."""
    if str(rad.get('kalla_dokument', '')).strip() and str(rad.get('kalla_citat', '')).strip():
        return 'extern'
    return {'BESLUT': 'beslut', 'LUCKA': 'lucka'}.get(rad.get('sakerhet'), 'gridex')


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
            ('fore', gammalt), ('efter', nytt),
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
    ap.add_argument('--last', action='store_true', help='märk exporten last: true (bara efter merge och godkänd granskning)')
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
                        'Z10M villkor för 242 och 254', 'Z04D Z10M förväntade kontroller'}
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
            motiv = ('N12: raden jämförd mot P 27.A r1 (omgång 20). Avsnittet är oförändrat utom profil (E2SE7A), datum i exemplen och '
                     'sidhuvuden, så raden gäller i både 26.A r4 och 27.A r1 utan slutdatum; v54/bygghandbok/99_andringar_2027.md §4 '
                     '(PV-012): "Övriga fält och APERAK-koder: Oförändrade".')
            logg.andra(p, 'utgava', '26.A r4 + 27.A r1', 'N12', motiv, 'P27_OFORANDRAD')
            if p['giltig_fran'] == '':
                logg.andra(p, 'giltig_fran', '2026-04-01', 'N12', motiv, 'P27_OFORANDRAD')
            logg.andra(p, 'giltig_till', '', 'N12', motiv, 'P27_OFORANDRAD')
            logg.andra(p, 'regel', JAMFORELSE_PREFIX + p['regel'], 'N12', motiv, 'P27_OFORANDRAD')
            logg.andra(p, 'kalla_sida', p['kalla_sida'] + '; ' + K['P27_OFORANDRAD'][0], 'N12', motiv, 'P27_OFORANDRAD')
            logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + K['P27_OFORANDRAD'][1], 'N12', motiv, 'P27_OFORANDRAD')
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
        'N20': {'OM-01', 'Z09B-ESETT-DAILY-14-HANDBOOK'},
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

    beslut_roll = OrderedDict()   # id -> (fynd, utfall, skäl, kalla_nyckel)
    for fynd, ids, kalla_nyckel, satt_sätt in ROLLFYND:
        for i in ids:
            if i in beslut_roll:
                continue
            p = rader[i]
            if p['sakerhet'] in SKYDDAD_NIVA:
                beslut_roll[i] = (fynd, 'GRIDEX', 'nivån %s flyttas aldrig' % p['sakerhet'], kalla_nyckel)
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
    # Huvudrad och delrader delar utfall: behålls en rad i familjen, behålls alla (även delrader utanför fyndlistorna).
    familj = OrderedDict()
    for i in rader:
        familj.setdefault(huvud_id(i), []).append(i)
    for i, (fynd, utfall, skal, kalla_nyckel) in list(beslut_roll.items()):
        if utfall != 'FLYTTA':
            continue
        slakt = [j for j in familj[huvud_id(i)] if j != i]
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

    def kraver_e2se6a(p):
        return (p['sakerhet'] != 'INFO' and p['utgava'] != '26.A r4 + 27.A r1' and 'E2SE6A' in p['regel']
                and not UNDANTAG_OVERGANG.search(p['regel']))

    def kraver_s17_energidelning(p):
        return (p['sakerhet'] != 'INFO' and re.search(r'\bS17\b', p['regel']) and re.search(r'energidelning', p['regel'], re.I)
                and not UNDANTAG_OVERGANG.search(p['regel']) and not re.search(r'\bS17\b[^.]{0,40}\b(används ej|inte)\b', p['regel']))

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

    # ---------------- Täckning från 2027-04-01: lucka per kluster för 26.A-rader utan 27.A-motsvarighet ----------------
    luckrader = []
    kluster_27a = OrderedDict()
    for i in utan_motsvarighet:
        if i in flyttas or rader[i]['sakerhet'] in ('INFO', 'PROV'):
            continue
        kluster_27a.setdefault(rader[i]['flik'], []).append(i)
    LUCKNUMMER = {'Z06 el produktkoder': 8, 'Fält vid energidelning': 9}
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

    # ---------------- Kontroller ----------------
    kontroller = OrderedDict()

    def kontroll(namn, beskrivning, traffar):
        kontroller[namn] = (beskrivning, traffar)

    per_id = {p['id']: p for p in ut}

    kontroll('inga_omojliga_intervall', 'giltig_fran och giltig_till är ifyllda och giltig_fran > giltig_till',
             [p['id'] for p in ut if p['giltig_fran'] and p['giltig_till'] and p['giltig_fran'] > p['giltig_till']])
    kontroll('inga_26A_utan_slutdatum', 'utgava = "26.A r4" och giltig_till är inte 2027-03-31 eller tidigare',
             [p['id'] for p in ut if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    kontroll('e2se6a_och_s17_utan_slutdatum',
             'regeltexten kräver E2SE6A, eller S17 vid energidelning, utan att nämna övergången, och giltig_till är inte 2027-04-14 eller tidigare',
             [p['id'] for p in ut if (kraver_e2se6a(p) or kraver_s17_energidelning(p))
              and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')])
    kontroll('radens_eget_fonster', 'radens gren eller situation anger 2027-01-01–2027-03-31 men datumfälten säger något annat',
             [p['id'] for p in ut if eget_fonster(p) and (p['giltig_fran'], p['giltig_till']) != eget_fonster(p)])

    def ingen_kontroll(p):
        t = radtext(p)
        return bool(re.search(r'ingen kontroll', t, re.I)) and positiv_41_42(t)

    kontroll('ingen_kontroll_och_erc_41_42', 'raden säger "ingen kontroll" och kräver samtidigt ERC 41/42 (inte negerat)',
             [p['id'] for p in ut if ingen_kontroll(p)])

    def meningar(t):
        return {' '.join(s.split()) for s in re.split(r'(?<=[.!?])\s+|\n', t or '') if len(s.strip()) >= 25}

    motsagelser = set()
    for post in logg.poster:
        if not post['falt'].startswith('kolumner.') or not isinstance(post['fore'], str) or post['rad_id'] not in per_id:
            continue
        borttagna = meningar(post['fore']) - meningar(post['efter'])
        p = per_id[post['rad_id']]
        regeltext = ' '.join(' '.join(p[f].split()) for f in TEXTFALT)
        if any(s in regeltext for s in borttagna):
            motsagelser.add(p['id'])
    for p in ut:
        alla = radtext(p)
        if '{felposition_i_7111}' in alla and '242_SAKNAS_I_FÖRSTA_7110' in alla:
            motsagelser.add(p['id'])
    kontroll('kolumn_och_regel_samstammiga', 'ett utfall som rättats i en kolumn står kvar i regel, förväntat beteende eller testfall',
             sorted(motsagelser))
    raknare = Counter(p['id'] for p in ut) + Counter(u['id'] for u in utanfor)
    kontroll('unika_id', 'samma id förekommer mer än en gång i regler_v55 och arkivet tillsammans',
             sorted(i for i, n in raknare.items() if n > 1))

    kalla_kategori = Counter()
    endast_grund = []

    def har_kalla(p):
        dok, sida, cit, grund = (str(p[f]).strip() for f in ('kalla_dokument', 'kalla_sida', 'kalla_citat', 'sakerhet_grund'))
        kat = p['kallkategori']
        kalla_kategori[(p['sakerhet'], kat)] += 1
        if kat == 'gridex' and not dok and p['sakerhet'] not in ('INFO', 'PROV'):
            endast_grund.append(p['id'])
        if p['sakerhet'] in ('KÄLLA', 'HÄRLEDD'):
            return bool(dok and sida and cit) and kat == 'extern'
        if kat not in ('extern', 'gridex', 'beslut', 'lucka'):
            return False
        return kat == 'extern' or bool(grund)

    kontroll('varje_rad_har_kalla', 'KÄLLA/HÄRLEDD utan dokument, sida och citat; rad utan kallkategori; eller rad utan både extern '
             'källa (dokument och citat) och sakerhet_grund. Rader med bara sakerhet_grund ingår och har kategorin gridex, beslut eller lucka',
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

    # Sistahand och S19: alla regelrader (INFO och PROV undantagna, prov använder medvetet fel kod) och all text utom källhänvisningar.
    ID_ELLER_KALLA = re.compile(r'^(Käll|Officiell|Kompletterande|Återanvänd|.*-ID$|.*ID$)', re.I)
    NEG = re.compile(r'\b(ingen|inte|ej|aldrig|utan|fel)\b', re.I)
    SH_KRAV = re.compile(r'sistahand\w*[^.]{0,60}\b(bör|ska) avvisa|\bavvisa\w*[^.]{0,60}sistahand', re.I)
    SH_DATUM = re.compile(r'2027-07-01|1 juli|juli 2027|efter juni|från juli', re.I)
    S19_KRAV = re.compile(r'(använd\w*|ange\w*|sänd\w*|bygg\w*|kräver|ska vara|CAV\+)\s*[^.]{0,30}\bS19\b'
                          r'|\bS19\b[^.]{0,30}\b(används|krävs|ska användas)\b', re.I)
    S19_DATUM = re.compile(r'2027-04-01|1 april|april 2027|27\.A|27-A|P27|från april|E2SE7A|aprilgränsen', re.I)

    def satser(p):
        texter = [p['regel'], p['forvantat_beteende'], p['testfall']]
        texter += [str(v) for k, v in (p.get('kolumner') or {}).items() if not ID_ELLER_KALLA.match(k)]
        for t in texter:
            for s in re.split(r'(?<=[.;!?])\s+|\n| · | \| | ⇒ ', t):
                yield s

    def bryter(p, krav, datum, grans):
        if p['sakerhet'] in ('INFO', 'PROV') or (p['giltig_fran'] and p['giltig_fran'] >= grans):
            return False
        return any(krav.search(s) and not datum.search(s) and not NEG.search(s) for s in satser(p))

    kontroll('sistahand_fore_2027_07_01', 'regelrad som kräver sistahandsavvisning (i någon text) och gäller före 2027-07-01',
             [p['id'] for p in ut if bryter(p, SH_KRAV, SH_DATUM, '2027-07-01')])
    kontroll('s19_fore_2027_04_01', 'regelrad som kräver S19 (i någon text) och gäller före 2027-04-01',
             [p['id'] for p in ut if bryter(p, S19_KRAV, S19_DATUM, '2027-04-01')])
    flyttade_ids = {u['id'] for u in utanfor}
    id_rx_alla = re.compile(r'(?<![\w-])(' + '|'.join(re.escape(i) for i in sorted(flyttade, key=len, reverse=True)) + r')(?![\w-])')

    def omarkerad_hanvisning(p):
        ref = set()
        for s in SUFFIX:
            if p['id'].endswith(s) and p['id'][:-len(s)] in flyttade:
                ref.add(p['id'][:-len(s)])
        texter = [p['regel'], p['forvantat_beteende'], p['testfall'], p['provar_regel'], p['befintligt_id']]
        texter += [str(v) for v in (p.get('kolumner') or {}).values()]
        for t in texter:
            for m in id_rx_alla.finditer(t):
                if m.group(1) != p['id']:
                    ref.add(m.group(1))
        return [r for r in ref if r not in p['sakerhet_grund']] or (p['provar_regel'] in flyttade_ids)

    kontroll('hanvisning_till_flyttad_rad', 'rad hänvisar till en rad i UTANFÖR utan att hänvisningen är märkt, eller prov kopplat till en sådan rad',
             [p['id'] for p in ut if omarkerad_hanvisning(p)])
    def blandad_period(rad_id, period):
        """Sant om en delad rad beskriver den andra perioden i något fält, eller om utfallskolumnerna motsäger texten."""
        p = per_id[rad_id]
        texter = [p['regel'], p['forvantat_beteende'], p['testfall']]
        texter += [str(v) for k, v in p['kolumner'].items() if 'kolumner.' + k not in N07_REFKOLUMNER]
        alla = ' '.join(texter)
        kol = p['kolumner']
        if period == 'A':
            if re.search(r'från 2027-07-01|bör avvisas|prövas mot fält 260|ERC 42 med A904 260', alla):
                return True
            return 'ERC' in kol and kol['ERC'] != '100'
        if re.search(r'till och med 2027-06-30|tas alltid emot och behandlas;|A904 223|Gällande 26\.A r4|E2SE6A', alla):
            return True
        if 'ERC' in kol and kol['ERC'] != '42':
            return True
        if 'Guideutgåva' in kol and kol['Guideutgåva'] not in ('P27', 'HB'):
            return True
        return bool(re.search(r'ERC 42', alla)) and 'ERC' in kol and kol['ERC'] == '100'

    delade = []
    for i, (typ, ny) in n07_delade.items():
        if typ == 'A':
            delade += [(i, 'A'), (ny['id'], 'B')]
        else:
            delade.append((i, 'B'))
    delade += [(i, 'B') for i in n14_bara_juli]
    kontroll('n07_en_period_per_rad', 'en delad N07-rad, Svk5 eller en N14-rad från 2027-07-01 beskriver den andra perioden i något fält, '
             'eller utfallskolumnerna (ERC, guideutgåva) motsäger texten (källhänvisningar undantagna)',
             [i for i, period in delade if blandad_period(i, period)])
    kontroll('a904_260_enhetlig', 'rad med det tillfälliga valet A904 223 för kontrollen av fält 260 (ska vara A904 260 enligt Svk5)',
             [p['id'] for p in ut if 'A904 223 (härledd' in json.dumps(p, ensure_ascii=False)])
    kvar_familj = {huvud_id(p['id']) for p in ut}

    def oskyddad_flytt(u):
        if u['sakerhet_fore'] in SKYDDAD_NIVA:
            return True
        if SKYDDSTERM.search(rolltext(u)):
            return True
        return huvud_id(u['id']) in kvar_familj

    kontroll('flytt_skydd', 'rad flyttad i omgång 20 trots skyddad nivå (GRIDEX, BESLUT, LUCKA), skyddsterm (tillstånd, Z15, Z18, F327, '
             'DGI) eller en behållen rad i samma familj (huvudrad och delrader)',
             [u['id'] for u in utanfor_nya if oskyddad_flytt(u)])
    kontroll('tackning_fran_2027_04_01', 'regelrad ur 26.A (slutdatum 2027-03-31) utan 27.A-motsvarighet och utan täckningslucka L-V55-27A-*',
             [p['id'] for p in ut if p['utgava'] == '26.A r4' and p['sakerhet'] not in ('INFO', 'PROV') and not motsvarighet(p['id'])
              and not any(str(x).startswith('L-V55-27A-') for x in p['lucka'])])

    # Diagnostik (inte krav): 26.A-citerade rader utan ID-utgåva och utan slutdatum
    diag_26a = [p['id'] for p in ut if p['utgava'] == '' and p['sakerhet'] not in ('INFO', 'PROV') and not p['giltig_till']
                and re.search(r'26[.-]A|E2SE6A', p['kalla_dokument'] + ' ' + p['kalla_sida'])
                and not re.search(r'27[.-]A|E2SE7A', p['kalla_dokument'] + ' ' + p['kalla_sida'] + ' ' + p['regel'])]

    alla_ok = all(not t for _, t in kontroller.values())
    if not alla_ok:
        for namn, (_, traff) in kontroller.items():
            print('kontroll', namn, 'OK' if not traff else 'FEL %d: %s' % (len(traff), ', '.join(traff[:15])))
        print('FEL: minst en kontroll misslyckades. Ingenting har skrivits.', file=sys.stderr)
        return 1

    # ---------------- Skriv (till temporär katalog, flyttas in när allt är skrivet) ----------------
    ut_katalog = os.path.abspath(args.ut)
    os.makedirs(ut_katalog, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='.bygg_v55_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_alla(tmp, args, ut, utanfor, utanfor_nya, logg, indata, kontroller, alla_ok, fore_status, fore_utanfor,
                   nyckelordning, N, N16_2027, N16_EJ, n01_extra, variant_n01, utan_motsvarighet, diag_26a, kalla_kategori,
                   endast_grund, flytt_skal, behallna, hanvisande, e2se6a_daterade, luckrader, kluster_27a, n07_delade,
                   jamforda, a904_enhetliga, e2se6a_delade)
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    for namn, (_, traff) in kontroller.items():
        print('kontroll', namn, 'OK' if not traff else 'FEL %d' % len(traff))
    with open(os.path.join(ut_katalog, 'EXPORT_v55.json'), encoding='utf-8') as f:
        print('versions_id:', json.load(f)['versions_id'])
    print('rader v55:', len(ut), '| utanför:', len(utanfor), '| ändringsposter:', len(logg.poster))
    return 0


def tsv(v):
    if v is None:
        v = 'null'
    elif not isinstance(v, str):
        v = json.dumps(v, ensure_ascii=False)
    return v.replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')


def skriv_alla(tmp, args, ut, utanfor, utanfor_nya, logg, indata, kontroller, alla_ok, fore_status, fore_utanfor,
               nyckelordning, N, N16_2027, N16_EJ, n01_extra, variant_n01, utan_motsvarighet, diag_26a, kalla_kategori,
               endast_grund, flytt_skal, behallna, hanvisande, e2se6a_daterade, luckrader, kluster_27a, n07_delade,
                   jamforda, a904_enhetliga, e2se6a_delade):
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v55.jsonl.gz'), ut)
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v55_utanfor.jsonl.gz'), utanfor)

    rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
    rader_tsv = ['\t'.join(rubrik)]
    for nr, post in enumerate(logg.poster, start=1):
        rader_tsv.append('\t'.join([str(nr)] + [tsv(post[k]) for k in rubrik[1:]]))
    skriv_text(os.path.join(tmp, 'ANDRINGAR_v55.tsv'), '\n'.join(rader_tsv) + '\n')

    efter_status = Counter(p['sakerhet'] for p in ut)
    alla_status = sorted(set(fore_status) | set(efter_status))
    per_fynd_rader = OrderedDict()
    per_fynd_poster = Counter()
    for f in ['M%d' % n for n in range(1, 12)] + ['N%02d' % n for n in range(1, 23)] + ['D35', 'BESLUT-2026-12-07']:
        per_fynd_rader[f] = set()
    for post in logg.poster:
        for f in post['fynd_id'].split(';'):
            per_fynd_rader.setdefault(f, set()).add(post['rad_id'])
            per_fynd_poster[f] += 1

    UTGAVA_BESKRIVNING = ('Härledd utgåva. Fältkatalogens rader (FK-*): ur kolumnen Giltighet ("26.A r4" om den bara nämner 26.A eller '
                          'E2SE6A, "27.A r1" om den bara nämner 27.A eller E2SE7A, "26.A r4 + 27.A r1" om båda). Övriga rader: ur ID '
                          '("26.A r4" för P26- och PF-, "27.A r1" för P27-, "26.A r4 + 27.A r1" för P26P27-). Rader i avsnitt som jämförts mot '
                          'P 27.A r1 och är oförändrade (Z06-kombinationer, Z04D/Z10M samt fält 240 och 320, utom fält 312) har '
                          '"26.A r4 + 27.A r1" utan slutdatum. Täckningsluckorna V55-LUCKA-27A-* har "27.A r1". Annars tom. En rad med '
                          '"26.A r4" har alltid giltig_till 2027-03-31 eller tidigare.')
    meta = OrderedDict([
        ('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v54, omgång 19b'),
        ('kallcommit', KALLCOMMIT), ('antal', len(ut)), ('fil', 'regler_v55.jsonl.gz'),
        ('format', 'gzip, JSON Lines: en post per rad (samma som v54, plus fälten nedan)'),
        ('falt', nyckelordning),
        ('nya_falt', OrderedDict([
            ('utgava', UTGAVA_BESKRIVNING),
            ('ansvar', 'Tom, eller den roll som kravet egentligen gäller när raden står kvar för Gridex del (M4, M5, M7–M9, M11, N17–N20).'),
            ('gridex_del', 'Gridex del av ett krav som ägs av någon annan (bevakning, mottagning, kontroll, förväntat innehåll).'),
            ('hantering', 'Tom, eller "manuell: …" för rader som avgörs manuellt (M6: E74 och S07).'),
            ('kallkategori', 'extern (kalla_dokument och kalla_citat ifyllda), beslut (BESLUT utan externt citat), lucka (LUCKA utan '
                             'externt citat) eller gridex (Gridex egen grund i sakerhet_grund). Tom för arkivets rader före omgång 20.'),
            ('andringar_v55', 'Fynd-id (M, N, D) som ändrat raden i omgång 20; detaljer i ANDRINGAR_v55.tsv.'),
        ])),
        ('sakerhet', OrderedDict((k, efter_status[k]) for k in sorted(efter_status))),
        ('sakerhet_v54', OrderedDict((k, fore_status[k]) for k in sorted(fore_status))),
        ('utanfor', OrderedDict([('antal', len(utanfor)), ('fil', 'regler_v55_utanfor.jsonl.gz'),
                                  ('antal_omg20', len(utanfor_nya))])),
        ('giltighet', 'Tomt betyder att raden inte anger datum. PRODAT 26.A r4 gäller till och med 2027-03-31 och 27.A r1 från 2027-04-01. '
                      'Mottagning av närmast föregående version till och med 2027-04-14 styrs av BD-01, N27-11 och V55-D35-KVITTENS-MOTTAG; '
                      'rader som bara kräver E2SE6A och gäller både sändning och mottagning har giltig_till 2027-04-14 och anger sändningens slut i regeltexten.'),
        ('andringsposter', len(logg.poster)),
    ])
    skriv_text(os.path.join(tmp, 'regler_v55_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')

    # Granskningspunkter (PR #1338)
    def rader_med(fynd, villkor=lambda post: True):
        return {post['rad_id'] for post in logg.poster if fynd in post['fynd_id'].split(';') and villkor(post)}

    fonster = [p['id'] for p in ut if p['giltig_fran'] == '2027-01-01' and p['giltig_till'] == '2027-03-31']
    behall_per = Counter((v[0], v[1]) for v in behallna.values())
    gp = [
        ('1 N07, delning per period i alla fält', '%d rader (%d delade par, %d rad bara från 2027-07-01)' % (
            len(rader_med('N07')), sum(1 for v in n07_delade.values() if v[0] == 'A'),
            sum(1 for v in n07_delade.values() if v[0] == 'B'))),
        ('2 M1, alla fält', '%d rader' % len(rader_med('M1'))),
        ('3 S17-fönstret 2027-01-01–2027-03-31', '%d rader har radens eget fönster' % len(fonster)),
        ('4 Rollfynd prövade radvis', 'flyttade %d; behållna med märkning %d; behållna som Gridex roll %d' % (
            len(utanfor_nya), sum(n for (f, u), n in behall_per.items() if u == 'MOTTAG'),
            sum(n for (f, u), n in behall_per.items() if u == 'GRIDEX'))),
        ('5 E2SE6A och S17 utan 26.A-ID', '%d rader fick slutdatum' % len(e2se6a_daterade)),
        ('N27-11', '1 rad'),
        ('Täckning från 2027-04-01', '%d luckrader, %d 26.A-rader märkta med lucka' % (
            len(luckrader), len(rader_med('N12', lambda post: post['falt'] == 'lucka')))),
        ('Hänvisningar till flyttade rader', '%d rader märkta' % len(hanvisande)),
        ('Z04L helgflytt', '%d rader' % len(rader_med('M8', lambda post: post['falt'] == 'regel'))),
        ('Sistahand och S19 utanför listorna', '%d och %d rader' % (
            len(rader_med('N14', lambda post: post['falt'] == 'giltig_fran')) - 2,
            len(rader_med('N13', lambda post: post['falt'] == 'giltig_fran')) - 3)),
        ('Omgranskning 1: N07, utfallskolumner och Svk5', 'ERC/guideutgåva delade per period; Svk5 delad; A904 260 enhetligt i %d '
         'rader utanför N07' % len([i for i in a904_enhetliga if not i.endswith('-FRAN-2027-07-01')])),
        ('Omgranskning 2: skydd mot flytt', 'flyttade %d; behållna %d (nivå %d, skyddsterm eller familj %d)' % (
            len(utanfor_nya), len(behallna), sum(1 for v in behallna.values() if v[1] == 'GRIDEX'),
            sum(1 for v in behallna.values() if v[1] == 'MOTTAG'))),
        ('Omgranskning 3: jämförelse mot P 27.A r1', '%d rader i oförändrade avsnitt har utgåvan 26.A r4 + 27.A r1 utan slutdatum; '
         '%d luckrader kvar (produktkoder och energidelning)' % (len(jamforda), len(luckrader))),
        ('E2SE6A per riktning och period', '%d rader delade i sändning/mottagning t.o.m. 2027-03-31 och mottagning 2027-04-01–04-14'
         % len(e2se6a_delade)),
    ]

    k = []
    k.append('# Kontroll av regelmatris v55 (omgång 20)\n')
    k.append('Rapporten skrivs av `bygg_v55.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.\n')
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
    k.append('### Källa per rad\n')
    k.append('| Säkerhet | Kategori | Rader |\n|---|---|---|')
    for (sak, kat), n in sorted(kalla_kategori.items()):
        k.append('| %s | %s | %d |' % (sak, kat, n))
    k.append('\nKategorin står i fältet `kallkategori` per rad. Regelrader (inte INFO eller PROV) med bara `sakerhet_grund` som '
             'källa ingår i kontrollen; de är %d och har kategorin gridex, beslut eller lucka.\n' % len(endast_grund))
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
    k.append('## Granskningen av PR #1338\n')
    k.append('| Punkt | Utfall |\n|---|---|')
    for a, b in gp:
        k.append('| %s | %s |' % (a, b))
    k.append('')
    k.append('## Diagnostik (inte krav)\n')
    k.append('- N01-mönstret i sändrader utanför N01:s lista, rättade med samma text: %d rader.' % len(n01_extra))
    k.append('- Samma motsägelse ("Ingen kontroll" och ERC 41/42 i samma rad) utanför listorna, rättad som variant av N01–N04: '
             '%d rader.' % len(variant_n01))
    k.append('- 26.A-rader utan 27.A-motsvarighet med samma ID-mönster: %d (alla nivåer); regelraderna bland dem, %d, fördelade på %d täckningsluckor.'
             % (len(utan_motsvarighet), sum(len(v) for v in kluster_27a.values()), len(kluster_27a)))
    k.append('- Rader utan 26.A-ID som citerar 26.A och saknar slutdatum, men vars regeltext inte kräver E2SE6A eller S17: %d. '
             'De är inte ändrade; de behöver bedömas radvis.' % len(diag_26a))
    k.append('')
    skriv_text(os.path.join(tmp, 'KONTROLL_v55.md'), '\n'.join(k) + '\n')

    versions_id = 'regelmatris-v55-omg20-' + sha256_fil(os.path.join(tmp, 'regler_v55.jsonl.gz'))[:12]
    last = bool(alla_ok and args.last)
    status = 'låst' if last else 'väntar på granskning'

    # README (skrivs före exporten så att dess sha256 kan låsas i exporten)
    r = []
    r.append('# Regelmatris v55 (omgång 20)\n')
    r.append('Omgång 20 är steg 5 i rättningsplanen (`../rattningsplan-2026-12-07/RATTNINGSPLAN.md`). Den rättar matrisfynden '
             'M1–M11 (`../jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md`) och N01–N22 (`../granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md`) '
             'i byggmatris v54, och avgör kvittensens version under övergången 2027-04-01–04-14 (D35). Rättelserna efter granskningen av '
             'PR #1338 är införda. Allt är dokumentarbete: ingen produktionskod och ingen sändning.\n')
    r.append('Versions-id: `%s`. Status: **%s** (`last: %s` i `EXPORT_v55.json`). Alla automatiska kontroller: **%s** (se `KONTROLL_v55.md`).\n'
             % (versions_id, status, 'true' if last else 'false', 'OK' if alla_ok else 'FEL'))
    r.append('## Filer\n')
    r.append('| Fil | Innehåll |\n|---|---|')
    r.append('| `regler_v55.jsonl.gz` | Matrisen, en post per rad (%d rader). Samma fält som v54 plus `utgava`, `ansvar`, `gridex_del`, `hantering` och `andringar_v55`. |' % len(ut))
    r.append('| `regler_v55_utanfor.jsonl.gz` | Arkivet UTANFÖR (%d rader, varav %d flyttade i omgång 20). |' % (len(utanfor), len(utanfor_nya)))
    r.append('| `regler_v55_meta.json` | Metadata och fältbeskrivning. |')
    r.append('| `ANDRINGAR_v55.tsv` | En ändringspost per rad och fält: rad-id, fynd-id, fält, före, efter, motiv, källa och citat (%d poster). '
             '`null` betyder att värdet saknades (null i v54 eller ny rad). Listor skrivs som JSON. |' % len(logg.poster))
    r.append('| `KONTROLL_v55.md` | De automatiska kontrollerna och räknetalen. |')
    r.append('| `EXPORT_v55.json` | Export med versions-id, källa och sha256 per fil. Facit för generatorn i steg 6. |')
    r.append('| `bygg_v55.py` | Bygget. Samma indata ger samma utdata och sha256. |\n')
    r.append('Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py`. '
             'Indata (v54, ID-listorna och jämförelsen) finns i commit `%s`; finns de inte i arbetskatalogen anges '
             '`--kalla <utcheckning>/quality/audits/ediel-regelgranskning-2026-12-03`, där `<utcheckning>` är en utcheckning av den commiten. Skriptet stoppar om indatas sha256 avviker. Utdata skrivs till en temporär katalog och flyttas '
             'in först när alla kontroller är OK; vid FEL skrivs ingenting. Exporten märks `last: true` bara med `--last`, när PR:en är mergad.\n'
             % KALLCOMMIT[:9])
    r.append('## Exportens schema (`EXPORT_v55.json`)\n')
    r.append('| Fält | Typ | Innehåll |\n|---|---|---|')
    r.append('| `versions_id` | sträng | `regelmatris-v55-omg20-` följt av de 12 första tecknen i sha256 för `regler_v55.jsonl.gz`. |')
    r.append('| `version`, `skapad` | sträng | Version och datum. |')
    r.append('| `last` | bool | `true` bara när alla kontroller är OK och bygget körts med `--last` efter merge. |')
    r.append('| `status` | sträng | `låst` eller `väntar på granskning`. |')
    r.append('| `kalla` | objekt | `bas`, `kallcommit`, `fynd` och `indata` (fil och sha256 per indatafil) samt kommandot för `bygge`. |')
    r.append('| `filer` | objekt | Per fil: `sha256`, `byte` och för datafilerna `rader`. Omfattar data, meta, ändringar, kontroll, README och skriptet. |')
    r.append('| (per rad) `kallkategori` | sträng | I `regler_v55.jsonl.gz`: `extern`, `gridex`, `beslut` eller `lucka`. |')
    r.append('| `kontroller` | objekt | Antal fel per kontroll. `kontroller_ok` är `true` när alla är 0. |')
    r.append('| `facit` | objekt | `fil`, `ta_med` och `ta_inte_med` (listor med värden i fältet `sakerhet`), `ta_inte_med_skal` och `regel`. |\n')
    r.append('## Räknetal per status\n')
    r.append('| Säkerhet | v54 | v55 | Skillnad |\n|---|---|---|---|')
    for s in alla_status:
        r.append('| %s | %d | %d | %+d |' % (s, fore_status[s], efter_status[s], efter_status[s] - fore_status[s]))
    r.append('| **Summa** | **%d** | **%d** | **%+d** |' % (sum(fore_status.values()), len(ut), len(ut) - sum(fore_status.values())))
    r.append('| UTANFÖR (arkivet) | %d | %d | %+d |\n' % (fore_utanfor, len(utanfor), len(utanfor) - fore_utanfor))
    r.append('## Ändrade rader per fynd\n')
    r.append('| Fynd | Rader | Åtgärd |\n|---|---|---|')
    atgard = {
        'M1': 'Formatfel i 7111 ger negativt CONTRL, inte APERAK 41/242, i alla fält. Övriga avsteg i raden står kvar.',
        'M2': 'Fält 316: kontroll frivillig, 41/316 tillåtet.',
        'M3': 'Kolumnerna Förväntat källutfall och ERC samma som regeln (41/225 tillåtet).',
        'M4': 'Prövade radvis med skydden; rader utan skydd flyttade till UTANFÖR.', 'M5': 'Behållna och märkta: AI- och BI-listan läses och kontrolleras av Gridex.',
        'M6': 'Märkta `hantering` = manuell (E74/S07).',
        'M7': 'Märkta `ansvar` = nätet; mottagarregeln står kvar.',
        'M8': 'Nätets frist skild från Gridex bevakning; helgflytt i tredagarsfristerna.',
        'M9': 'Prövade radvis med skydden; rader utan skydd flyttade till UTANFÖR.', 'M10': 'Ingen matrisändring (namnrymd `mp:` i registret, steg 6).',
        'M11': 'Prövade radvis: rader utan Gridex del flyttade, övriga behållna.',
        'N01': 'Kontroll frivillig i fältkatalogen; båda utfallen tillåtna (inklusive samma mönster i sändrader).',
        'N02': 'Som M2.', 'N03': 'Grå O-fält: saknat ger aldrig avvisning, felaktigt får ge 42.',
        'N04': 'Grå D-fält: villkoret delat.', 'N05': 'Fält som inte används ger aldrig 42 eller negativt APERAK.',
        'N06': 'Avslutande blank ger negativt CONTRL; nytt prov för ledande blank.',
        'N07': 'Omöjliga intervall delade per period i alla fält och utfallskolumner (ny rad -FRAN-2027-07-01); Svk5 delad; A904 260 enhetligt.',
        'N08': 'Slutdatum borttaget.', 'N09': 'null blev tom sträng.', 'N10': '2026-04-01–2027-03-31.',
        'N11': 'Slutdatum 2027-03-31 för E2SE6A (radens eget fönster för S17).',
        'N12': '26.A-rader och rader som kräver E2SE6A/S17 har slutdatum; oförändrade avsnitt gäller i båda utgåvorna; luckor för produktkoder och energidelning.',
        'N13': 'S17 januari–mars, S19 från 2027-04-01.', 'N14': 'Sistahand från 2027-07-01; felkoden för fält 260 enhetlig (ERC 42, A904 260).', 'N15': 'Lagdatum satta.',
        'N16': 'Lagdatum 2027-01-01 efter radvis kontroll (%d av %d).' % (len(N16_2027), len(N['N16'])),
        'N17': 'Prövade radvis: nätets mottagningsrelevanta skyldigheter behållna och märkta.',
        'N18': 'Märkta som nätets sändinnehåll med Gridex del.',
        'N19': 'Märkta som nätets krav med Gridex del.', 'N20': 'OM-01 och Z09B-ESETT-DAILY-14-HANDBOOK behållna; övriga flyttade.',
        'N21': 'Regeltexten säger Z14N: – (utelämna).', 'N22': 'giltig_fran 2027-01-01 (via N16).',
        'D35': 'Tre nya regler för kvittensens version; N27-11 gäller från 2027-04-01.',
        'BESLUT-2026-12-07': 'Ägarbeslut 2026-12-07: fält 260 från 2027-07-01 (5 rader BESLUT) och S/MIME för UTILTS (ny BESLUT-rad).',
    }
    for f, ids in per_fynd_rader.items():
        r.append('| %s | %d | %s |' % (f, len(ids), atgard.get(f, '')))
    r.append('')
    r.append('## Rader som flyttas till UTANFÖR\n')
    r.append('Varje rad i rollfynden (M4, M5, M9, M11, N17, N20) är prövad för sig, i denna ordning:\n')
    r.append('1. Nivåerna GRIDEX, BESLUT och LUCKA flyttas aldrig.')
    r.append('2. Termerna tillstånd, Z15, Z18, F327 och DGI skyddar mot flytt, eftersom Gridex tar emot eller själv sänder sådana '
             'meddelanden (till exempel fält 327 i Z18 som DGI).')
    r.append('3. En huvudrad och dess delrader (-SVAR, -LUCKA, -GRIDEX …) delar utfall: behålls en rad i familjen, behålls alla.')
    r.append('4. Därefter: M4 och M9 flyttas med fyndets skäl; M5 behålls; N20 enligt granskningen; M11 och N17 flyttas bara när raden '
             'är ett provsteg för nätägare eller BRP, eller saknar elhandelsföretag, leverantör, berättigad part, energitjänsteföretag, '
             'ombud, DDQ, DGI, APERAK och mottagare.\n')
    r.append('Rader där Gridex är aktör eller som har skyddad nivå behålls utan märkning; övriga behållna rader märks med `ansvar` och '
             '`gridex_del`. Kontrollen `flytt_skydd` fångar en flyttad rad som någon av regel 1–3 skulle ha behållit.\n')
    grupper = OrderedDict()
    for i, (fynd, skal) in flytt_skal.items():
        grupper.setdefault((fynd, skal), []).append(i)
    r.append('| Fynd | Skäl | Rader |\n|---|---|---|')
    for (fynd, skal), ids in grupper.items():
        r.append('| %s | %s | %d |' % (fynd, skal, len(ids)))
    r.append('')
    for (fynd, skal), ids in grupper.items():
        r.append('<details><summary>%s: %s (%d)</summary>\n\n%s\n\n</details>\n' % (fynd, skal, len(ids), ', '.join('`%s`' % i for i in ids)))
    behall_grupper = OrderedDict()
    for i, (fynd, utfall, skal) in behallna.items():
        behall_grupper.setdefault((fynd, 'märkt' if utfall == 'MOTTAG' else 'Gridex roll'), []).append(i)
    r.append('Behållna rader ur rollfynden:\n')
    for (fynd, typ), ids in behall_grupper.items():
        r.append('<details><summary>%s, %s (%d)</summary>\n\n%s\n\n</details>\n' % (fynd, typ, len(ids), ', '.join('`%s`' % i for i in ids)))
    r.append('## Jämförelse av P 26.A r4 och P 27.A r1\n')
    r.append('Källtexterna (P 26.A r4 och P 27.A r1, båda daterade 2026-11-04) jämfördes rad för rad efter normalisering av versionskod, '
             'datum i exemplen, sidnummer och dokumentnamn i sidhuvudet. Skillnaderna finns bara i:\n')
    r.append('- §2.1 s. 14–15: Z26 omfattar också sistahandsleverantör, transaktionstypen S19 ("S Start eller slut av energidelning S19") '
             'och meningen "Ett PRODAT Z04A gällande sistahandsleverantör bör avvisas om inte förutsättningarna att ta emot PRODAT Z04A är uppfyllda.";')
    r.append('- §2.3 s. 36–43: energidelning med S19 i stället för S17, och versionen E2SE7A;')
    r.append('- §2.6 s. 66: koderna Z26 ("Change to default supplier or to supplier of last resort") och S19;')
    r.append('- s. 88–99: hänvisningsnummer och versionsförklaringen ("7A betyder år 2027");')
    r.append('- Bilaga 4 s. 124–125: S19 och fält 260 i Z04A ("anvisad leverantör / sistahandsleverantör");')
    r.append('- exemplen s. 128–143.\n')
    r.append('Statustabellerna i §2.2 (s. 16–24), produktkodstabellen i §2.6 (s. 71–72, bara radbrytning och fotnotsnummer skiljer) och '
             'kontrollerna för Z04D och Z10M i Bilaga 4 är oförändrade. Citat ur P 27.A r1: s. 21 "Obligatorisk i Z06F 242 Product code '
             'Produktkod - - - R - D - - D - - - - (transaktionstyp=E64) och Z06G (transaktionstyp=E32)."; s. 66 "E58 Update of masterdata, '
             'meter (Z10M)"; s. 122 "Z04A, Z04D - ej blankt". Detta stämmer med `v54/bygghandbok/99_andringar_2027.md` §4 (PV-012): '
             '"Övriga fält och APERAK-koder: Oförändrade".\n')
    r.append('Därför har %d rader i Z06-kombinationerna, Z04D/Z10M-avsnitten och fälten 240 och 320 utgåvan "26.A r4 + 27.A r1" utan '
             'slutdatum, med citatet i `kalla_citat`. Fält 312 (versionen) byter till E2SE7A och behåller slutdatumet; det täcks av 27.A:s '
             'fältkatalog. Z04A-profilen täcks av `P27-E2SE7A-Z04A-el-ANVISAD` och `-SISTAHAND`. Luckor står kvar bara för produktkoderna '
             '(kopplingen till tidsserieproduktlistan) och energidelningen (S19-raderna har andra ID).\n' % len(jamforda))
    r.append('## D35: kvittensens version 2027-04-01–04-14\n')
    r.append('Avgjort ur källan (T 24.A r7 §1.4 s. 4: "alltid använda aktuell version av en Ediel-anvisning och ska dessutom under en '
             'övergångsperiod, två veckor från och med att en ny anvisning börjar gälla, även kunna hantera den närmast föregående giltiga '
             'anvisningen. Vid omsändningar gäller grundregeln, om inget annat överenskoms bilateralt, att den version som gäller då meddelandet '
             'skickas ska användas."):\n')
    r.append('- **CONTRL** har alltid `CONTRL:2:2:UN:EDIEL2` (T 24.A r7 s. 15) och påverkas inte av profilbytet (`V55-D35-KVITTENS-CONTRL`).')
    r.append('- **PRODAT-APERAK som sänds från 2027-04-01** har `E2SE7A`, också på original med `E2SE6A` och på original mottagna före 04-01. '
             'APERAK som sänds till och med 2027-03-31 har `E2SE6A` (`V55-D35-KVITTENS-APERAK-SAND`, HÄRLEDD). N27-11 gäller nu från 2027-04-01.')
    r.append('- **Mottagning 2027-04-01–04-14**: `E2SE6A` hanteras i PRODAT och PRODAT-APERAK; från 2027-04-15 inte (`V55-D35-KVITTENS-MOTTAG`, HÄRLEDD).')
    r.append('- Källan säger inte uttryckligen vilken version en kvittens på ett `E2SE6A`-original ska ha. Slutsatsen vilar på att kvittensen '
             'är ett nytt meddelande som sänds i aktuell version. Den ska styrkas i motpartsprov VD-02.\n')
    r.append('## Inte rättat, eller kräver ägarbeslut\n')
    r.append('- **N16, %d rader utan datum.** De bygger på regler som redan gäller (ellagen 1997:857, EIFS 2025:1, handboken) eller blandar '
             'perioder. De behöver radvis kontroll mot gällande rätt: %s.' % (len(N16_EJ), ', '.join('`%s`' % i for i in N16_EJ)))
    r.append('- **Gridex val för grå fält (N01–N04, M2, M3).** Källan gör kontrollen frivillig. Matrisen anger nu båda utfallen som tillåtna. '
             'Vilket utfall Gridex väljer per fält är ett designval (GRIDEX) som ägaren eller steg 6 bestämmer; tills dess behåller koden sitt nuvarande utfall.')
    r.append('- **Täckning från 2027-04-01.** Efter jämförelsen mot P 27.A r1 (se nedan) saknar %d regelrader ur 26.A en 27.A-rad. '
             'De har luckan i kolumnen `lucka` och en LUCKA-rad utan tillfälligt val, eftersom källan inte stöder något: %s.'
             % (sum(len(v) for v in kluster_27a.values()), '; '.join('%s (%d)' % (flik, len(ids)) for flik, ids in kluster_27a.items())))
    r.append('- **%d rader utan 26.A-ID som citerar 26.A och saknar slutdatum**, men vars regeltext inte kräver E2SE6A eller S17. '
             'De är inte ändrade; många gäller oförändrat i 27.A och behöver bedömas radvis.' % len(diag_26a))
    r.append('- **N18 och N19 (TROLIG).** Märkta som nätets krav i stället för flyttade, eftersom de beskriver vad Gridex tar emot.')
    r.append('- **N06 (TROLIG).** Provet för avslutande blank ger nu negativt CONTRL. Utfallet ska styrkas i motpartsprov.')
    r.append('- **M10.** Ingen ändring i matrisen; namnrymden `mp:` för masterplanens ID införs i registret i steg 6.')
    r.append('- **Exporten låses** (`last: true`) först när granskarna har godkänt och PR:en är mergad.\n')
    r.append('## Ägarbeslut 2026-12-07\n')
    r.append('Båda besluten har ändringsposter med fynd-id `BESLUT-2026-12-07` och källan "Ägarbeslut 2026-12-07".\n')
    r.append('1. **Fält 260 i Z04A följer lagen.** Kontrollen för anvisad leverantör och sistahandsleverantör gäller från 2027-07-01, inte '
             'från 2027-04-01 (SFS 2026:1282 1 §). Det är vad matrisen redan gör. Raderna `P27-PF-Z04A-260`, `P27-PF-Z04A-260-SVAR`, '
             '`P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA` och `Z04A-P27-ACK` har nivån BESLUT med beslutet i `sakerhet_grund`.')
    r.append('2. **S/MIME för UTILTS-affärsmeddelanden.** UTILTS-affärsmeddelanden behåller S/MIME, och Gridex kräver inte att en '
             'bilateral överenskommelse är registrerad innan de krypteras. Källan (T 24.A r7 §3.1 s. 20) tillåter kryptering av andra '
             'meddelanden än PRODAT efter bilateral överenskommelse: "krypteras samtliga typer av PRODAT-meddelanden. Däremot inte '
             'tillhörande kvittenser. Aktörer kan överenskomma bilateralt …". Ägaren tar ansvar för att överenskommelserna finns, utan '
             'att systemet kontrollerar det. Beslutet står i den nya BESLUT-raden `V55-BESLUT-UTILTS-SMIME`.\n')
    r.append('## Ägarbeslut mot källan\n')
    r.append('Källan vinner. Ingen källrad är ändrad för att följa ett ägarbeslut; där en beslutsrad strider mot källan följer raden källan.\n')
    r.append('| Beslut | Bedömning |\n|---|---|')
    r.append('| TR-09: kvittenser (CONTRL, APERAK, UTILTS-ERR) utan S/MIME men med TLS; PRODAT krypteras | Stämmer med T 24.A r7 §3.1 s. 20 '
             '("krypteras samtliga typer av PRODAT-meddelanden. Däremot inte tillhörande kvittenser") och CONTRL-TRANSPORT. |')
    r.append('| TR-09: UTILTS-affärsmeddelanden behåller S/MIME | Ingen konflikt. Källan tillåter kryptering efter bilateral överenskommelse '
             '(T 24.A r7 §3.1 s. 20). Enligt ägarbeslut 2026-12-07 kontrollerar systemet inte att överenskommelsen finns; ägaren ansvarar '
             'för den (`V55-BESLUT-UTILTS-SMIME`). TLS gäller alltid. |')
    r.append('| Z14: påminnelse efter 24 h är intern och stängs när Z14 kommer | Ingen konflikt. Gridex interna design (GRIDEX); ingen rad gör 24 h till avvisning. |')
    r.append('| Z04L: 24 h från 2026-12-31, bara för Z03L; 3 kalenderdagar för Z03L mottagen till och med 2026-12-30 | Förenligt (EIFS 11 kap. 6 §, '
             'EU 2026/855 art. 3). Tredagarsfristen flyttas enligt lag (1930:173) 2 § när sista dagen är en helgdag; det står nu i TF-10, '
             'GT7-02-SVAR och Z04L-Z04LK-CONFIRM-3D. En Z03L mottagen 2026-12-28–30 har frist 2027-01-04. Bevakningen är Gridex egen (M8). |')
    r.append('| Energidelning som elhandlare manuellt från 2027-01-01; avdrag enligt 14 kap. 6 § utom i undantagsfallen | Ingen konflikt. '
             'Raderna för avdrag (SF-24, V48-AV-*, ED-ANM-*) gäller från 2027-01-01; S17 gäller i PRODAT januari–mars (N13). |')
    r.append('| Beslutsraderna för Z04A och fält 260 (`P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA`, `Z04A-P27-ACK`): sistahandsavvisning från 2027-04-01 | '
             '**Konflikt, rättad efter källan och bekräftad av ägaren 2026-12-07.** Kontrollen gäller från 2027-07-01 (SFS 2026:1282 1 §). '
             'Ägarens felkod (ERC 42, A904 260) står kvar. |')
    r.append('| DGI förbereds men startar först efter verifiering | Ingen konflikt (beslut 1a1). |')
    r.append('| E74 och S07 avgörs manuellt | Ingen konflikt; källan gör dem bilaterala. Märkta i M6. |')
    r.append('')
    skriv_text(os.path.join(tmp, 'README.md'), '\n'.join(r) + '\n')

    filer = OrderedDict()
    for namn in ('regler_v55.jsonl.gz', 'regler_v55_utanfor.jsonl.gz', 'regler_v55_meta.json', 'ANDRINGAR_v55.tsv',
                 'KONTROLL_v55.md', 'README.md', 'bygg_v55.py'):
        sokvag = os.path.join(tmp, namn) if namn != 'bygg_v55.py' else os.path.abspath(__file__)
        filer[namn] = OrderedDict([('sha256', sha256_fil(sokvag)), ('byte', os.path.getsize(sokvag))])
    filer['regler_v55.jsonl.gz']['rader'] = len(ut)
    filer['regler_v55_utanfor.jsonl.gz']['rader'] = len(utanfor)
    filer['ANDRINGAR_v55.tsv']['rader'] = len(logg.poster)
    export = OrderedDict([
        ('versions_id', versions_id), ('version', VERSION), ('skapad', DATUM), ('last', last), ('status', status),
        ('kalla', OrderedDict([
            ('bas', 'regelmatris v54, omgång 19b'),
            ('kallcommit', KALLCOMMIT),
            ('fynd', ['jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md (M1–M11)',
                      'granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md (N01–N22, D35)']),
            ('indata', OrderedDict((namn, OrderedDict([('fil', rel), ('sha256', sha)])) for namn, (rel, _, sha) in indata.items())),
            ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py [--kalla <katalog>] [--last]'),
        ])),
        ('filer', filer),
        ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontroller.items())),
        ('kontroller_ok', alla_ok),
        ('facit', OrderedDict([
            ('fil', 'regler_v55.jsonl.gz'),
            ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
            ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
            ('ta_inte_med_skal', OrderedDict([
                ('INFO', 'förklaring eller navigering, ingen byggregel'),
                ('PROV', 'testfall, inte regler'),
                ('UTANFÖR', 'finns bara i regler_v55_utanfor.jsonl.gz'),
            ])),
            ('regel', 'Generatorn i steg 6 läser bara filerna ovan, kontrollerar sha256 före läsning och kräver last: true. '
                      'Avvikelser från facit läggs i granskade overrides med ID och motivering, aldrig i exporten.'),
        ])),
    ])
    skriv_text(os.path.join(tmp, 'EXPORT_v55.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e, file=sys.stderr)
        sys.exit(2)
