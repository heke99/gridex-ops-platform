"""Gemensamma konstanter, källcitat och hjälpfunktioner för bygget av regelmatris v55 (omgång 20)."""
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
    # Granskare B av v55 (2026-12-10): citaten är hämtade ur v54-radernas kalla_citat (EIFS-D-07-05-003, P27-AP-UNH0057, UA-312).
    'MATNING_MOTTAG': ('EIFS 2025:1 7 kap. 5 § (s. 12)',
                       '"Om mätvärden saknas vid föreskriven rapporteringstidpunkt ska nätföretaget inom en vardag efter det att mätvärdet '
                       'är tillgängligt rapportera korrigerade mätvärden till mottagare enligt 3, 4 och 7 §§."'),
    'UTILTS_POS_APERAK': ('U 25.A-5 §5 s. 109, 113 och 117',
                          'U 25-A-5 §5 s. 113: "Kod 312 används för positivt APERAK, dvs endast när de refererade UTILTS-transaktionerna '
                          'är ok i mottaget UTILTS."; s. 109: "Skickas om SG4/FTX+AAO/C107/4441 Acceptanskoden inte är 100 (="OK")."; '
                          's. 117: "ERC+100::260\'"'),
    'D35_VD02': ('P 27.A r1 s. 99 och s. 122 (rad P27-AP-UNH0057); U 25.A-5 s. 108 (rad UA-312)',
                 'P27-AP-UNH0057: "Ange APERAK:D:96A:UN:E2SE7A i utgående 27.A-profil. Vid felaktigt original används den förväntade '
                 'profilens version. … Styrk svarsversion och originalkorrelation i separat motpartsprov enligt VD-02."; U 25.A-5 s. 108, '
                 'A312: "Samma version som i det mottagna Ediel-meddelandet".'),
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
    'P27_PRODUKTKODER': ('P 27.A r1 §2.6 s. 71–72 (jämfört med P 26.A r4 i omgång 20)',
                         'P 27.A r1 s. 71: "DE 7110: Produktkod"; "L639Q Uppmätt förbr. NA, BR Vanlig kvartsmätt Z04 (kvart) Z32"; '
                         '"L917 Slutliga andelstal per Månadsavräknad Z01 Z31"; s. 72: "L653Q Energilager Z04 (kvart) Z32 B25". '
                         'Kodtabellen är densamma som i P 26.A r4 utom radbrytning och fotnotsnummer.'),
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
    niva = {'BESLUT': 'beslut', 'LUCKA': 'lucka', 'GRIDEX': 'gridex'}.get(rad.get('sakerhet'))
    if niva:
        return niva
    if str(rad.get('kalla_dokument', '')).strip() and str(rad.get('kalla_citat', '')).strip():
        return 'extern'
    return 'gridex'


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
