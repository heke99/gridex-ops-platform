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

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from v55_gemensamt import *  # noqa: E402,F401,F403
import v55_rattelser  # noqa: E402
import v55_granskning  # noqa: E402
import v55_kontroller  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--kalla', default=GRANSKNING,
                    help='katalog med indata (struktur som ediel-regelgranskning-2026-12-03)')
    ap.add_argument('--ut', default=HAR, help='katalog för utdata')
    ap.add_argument('--last', action='store_true', help='märk exporten last: true (bara efter godkänd granskning) och lägg den '
                    'låsta exporten under quality/sources/ediel-regelmatris-v55/')
    ap.add_argument('--kontrollera', action='store_true', help='bygg om till en temporär katalog, kör alla kontroller och jämför '
                    'sha256 med de incheckade filerna; skriver ingenting i repot (används av testet i CI)')
    args = ap.parse_args()
    incheckad = None
    if args.kontrollera:
        with open(os.path.join(HAR, 'EXPORT_v55.json'), encoding='utf-8') as f:
            incheckad = json.load(f)
        args.last = bool(incheckad['last'])
        args.ut = tempfile.mkdtemp(prefix='bygg_v55_kontroll_')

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

    LADDA = dict(locals())
    R = v55_rattelser.kor(dict(LADDA))
    ALLA = dict(LADDA)
    ALLA.update(R)
    ALLA.update(v55_granskning.kor(dict(ALLA)))
    KR = v55_kontroller.kor(dict(ALLA))
    if KR is None:
        return 1
    ALLA.update(KR)
    N = ALLA.get('N')
    N16_2027 = ALLA.get('N16_2027')
    N16_EJ = ALLA.get('N16_EJ')
    a904_enhetliga = ALLA.get('a904_enhetliga')
    alla_ok = ALLA.get('alla_ok')
    args = ALLA.get('args')
    behallna = ALLA.get('behallna')
    diag_26a = ALLA.get('diag_26a')
    e2se6a_daterade = ALLA.get('e2se6a_daterade')
    e2se6a_delade = ALLA.get('e2se6a_delade')
    endast_grund = ALLA.get('endast_grund')
    f = ALLA.get('f')
    flytt_skal = ALLA.get('flytt_skal')
    fore_status = ALLA.get('fore_status')
    fore_utanfor = ALLA.get('fore_utanfor')
    hanvisande = ALLA.get('hanvisande')
    indata = ALLA.get('indata')
    jamforda = ALLA.get('jamforda')
    kalla_kategori = ALLA.get('kalla_kategori')
    kluster_27a = ALLA.get('kluster_27a')
    kontroller = ALLA.get('kontroller')
    logg = ALLA.get('logg')
    luckrader = ALLA.get('luckrader')
    n01_extra = ALLA.get('n01_extra')
    n07_delade = ALLA.get('n07_delade')
    namn = ALLA.get('namn')
    nyckelordning = ALLA.get('nyckelordning')
    profil_rattade = ALLA.get('profil_rattade')
    sistahand_daterade = ALLA.get('sistahand_daterade')
    traff = ALLA.get('traff')
    ut = ALLA.get('ut')
    utan_motsvarighet = ALLA.get('utan_motsvarighet')
    utanfor = ALLA.get('utanfor')
    utanfor_nya = ALLA.get('utanfor_nya')
    variant_n01 = ALLA.get('variant_n01')

    # ---------------- Skriv (till temporär katalog, flyttas in när allt är skrivet) ----------------
    utdrag_ids = las_utdrag_ids()
    ut_katalog = os.path.abspath(args.ut)
    os.makedirs(ut_katalog, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='.bygg_v55_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_alla(tmp, args, ut, utanfor, utanfor_nya, logg, indata, kontroller, alla_ok, fore_status, fore_utanfor,
                   nyckelordning, N, N16_2027, N16_EJ, n01_extra, variant_n01, utan_motsvarighet, diag_26a, kalla_kategori,
                   endast_grund, flytt_skal, behallna, hanvisande, e2se6a_daterade, luckrader, kluster_27a, n07_delade,
                   jamforda, a904_enhetliga, e2se6a_delade, sistahand_daterade, profil_rattade,
                   ALLA.get('sistahand_bredare') or [], ALLA.get('bedomning_26a'), ALLA.get('undantag_41_42'))
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    for namn, (_, traff) in kontroller.items():
        print('kontroll', namn, 'OK' if not traff else 'FEL %d' % len(traff))
    with open(os.path.join(ut_katalog, 'EXPORT_v55.json'), encoding='utf-8') as f:
        export = json.load(f)
    print('versions_id:', export['versions_id'])
    if args.kontrollera:
        avvikelser = []
        try:
            if export != incheckad:
                avvikelser.append('EXPORT_v55.json')
            for namn in sorted(os.listdir(ut_katalog)):
                if not os.path.exists(os.path.join(HAR, namn)) or sha256_fil(os.path.join(HAR, namn)) != sha256_fil(os.path.join(ut_katalog, namn)):
                    avvikelser.append(namn)
            if export['last']:
                publicera(ut_katalog, ut, utdrag_ids, os.path.join(ut_katalog, 'sources'))
                for namn in sorted(os.listdir(os.path.join(ut_katalog, 'sources'))):
                    if not os.path.exists(os.path.join(SOURCES, namn)) or sha256_fil(os.path.join(SOURCES, namn)) != sha256_fil(
                            os.path.join(ut_katalog, 'sources', namn)):
                        avvikelser.append('quality/sources/ediel-regelmatris-v55/' + namn)
        finally:
            shutil.rmtree(ut_katalog, ignore_errors=True)
        if avvikelser:
            print('FEL: ombygget avviker från de incheckade filerna: ' + ', '.join(sorted(set(avvikelser))), file=sys.stderr)
            return 1
        print('ombygget är identiskt med de incheckade filerna (last: %s)' % ('true' if export['last'] else 'false'))
        return 0
    if export['last']:
        publicera(ut_katalog, ut, utdrag_ids, SOURCES)
        print('låst export lagd under quality/sources/ediel-regelmatris-v55/')
    print('rader v55:', len(ut), '| utanför:', len(utanfor), '| ändringsposter:', len(logg.poster))
    return 0


HANDSKRIVNA = ('GRANSKNING_v55.md', 'AGARBESLUT_v55.md')
REPO = os.path.dirname(os.path.dirname(os.path.dirname(GRANSKNING)))
SOURCES = os.path.join(REPO, 'quality', 'sources', 'ediel-regelmatris-v55')
UTDRAG_V54 = os.path.join(REPO, 'quality', 'sources', 'ediel-regelmatris-v54', 'regelregister-utdrag.json')
UTDRAG_FALT = ['id', 'befintligt_id', 'sakerhet', 'flik', 'rad', 'giltig_fran', 'giltig_till', 'regel', 'kalla_dokument', 'kalla_sida',
               'kalla_citat']
PUBLICERADE = ('EXPORT_v55.json', 'regler_v55.jsonl.gz', 'regler_v55_meta.json')


def las_utdrag_ids():
    """ID:n och rader i v54-utdraget (de rader regelregistret refererar), i utdragets ordning."""
    with open(UTDRAG_V54, encoding='utf-8') as f:
        utdrag = json.load(f)
    kräv(utdrag['falt'] == UTDRAG_FALT, 'v54-utdraget har andra fält än väntat')
    return OrderedDict((rad['id'], rad) for rad in utdrag['rader'])


def publicera(ut_katalog, ut, utdrag_v54, mal):
    """Lägger den låsta exporten under quality/sources/ediel-regelmatris-v55/, i samma form som v54-katalogen.

    Regelregistrets jämförelse (__tests__/ediel-rule-registry-matrix.test.ts) går fortfarande mot v54; den flyttas i steg 6.
    Utdraget här har samma ID:n som v54-utdraget, hämtade ur v55, så att steg 6 ser vad som skiljer.
    """
    os.makedirs(mal, exist_ok=True)
    for namn in PUBLICERADE:
        shutil.copyfile(os.path.join(ut_katalog, namn), os.path.join(mal, namn))
    per_id = {p['id']: p for p in ut}
    rader, andrade, saknas = [], [], []
    for rad_id, v54_rad in utdrag_v54.items():
        p = per_id.get(rad_id)
        if p is None:
            saknas.append(rad_id)
            continue
        rad = OrderedDict((f, p[f]) for f in UTDRAG_FALT)
        rader.append(rad)
        skillnad = [f for f in UTDRAG_FALT if (v54_rad[f] or '') != (rad[f] or '')]
        if skillnad:
            andrade.append(OrderedDict([('id', rad_id), ('falt', skillnad)]))
    utdrag = OrderedDict([
        ('beskrivning', 'Utdrag ur den låsta regelmatrisen v55 (omgång 20) med de rader som Ediel-regelregistret refererar i '
                        'v54-utdraget. Regelregistrets jämförelse går fortfarande mot v54 och flyttas hit i steg 6. Kontrolleras mot '
                        'hela exporten av __tests__/ediel-regelmatris-v55-export.test.ts.'),
        ('export', OrderedDict([
            ('fil', 'quality/sources/ediel-regelmatris-v55/regler_v55.jsonl.gz'),
            ('sha256', sha256_fil(os.path.join(ut_katalog, 'regler_v55.jsonl.gz'))),
            ('antal', len(ut)),
        ])),
        ('falt', UTDRAG_FALT),
        ('andrade_mot_v54', andrade),
        ('saknas_i_v55', saknas),
        ('rader', rader),
    ])
    skriv_text(os.path.join(mal, 'regelregister-utdrag.json'), json.dumps(utdrag, ensure_ascii=False, indent=2) + '\n')


def tsv(v):
    if v is None:
        v = 'null'
    elif not isinstance(v, str):
        v = json.dumps(v, ensure_ascii=False)
    return v.replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')


def skriv_alla(tmp, args, ut, utanfor, utanfor_nya, logg, indata, kontroller, alla_ok, fore_status, fore_utanfor,
               nyckelordning, N, N16_2027, N16_EJ, n01_extra, variant_n01, utan_motsvarighet, diag_26a, kalla_kategori,
               endast_grund, flytt_skal, behallna, hanvisande, e2se6a_daterade, luckrader, kluster_27a, n07_delade,
                   jamforda, a904_enhetliga, e2se6a_delade, sistahand_daterade, profil_rattade, sistahand_bredare,
               bedomning_26a, undantag_41_42):
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v55.jsonl.gz'), ut)
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v55_utanfor.jsonl.gz'), utanfor)

    rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
    rader_tsv = ['\t'.join(rubrik)]
    for nr, post in enumerate(logg.poster, start=1):
        rader_tsv.append('\t'.join([str(nr)] + [tsv(post[k]) for k in rubrik[1:]]))
    skriv_text(os.path.join(tmp, 'ANDRINGAR_v55.tsv'), '\n'.join(rader_tsv) + '\n')

    # Bedömningen av rader som citerar 26.A utan 26.A-ID och slutdatum (steg 5)
    bed = ['\t'.join(['rad_id', 'klass', 'termer', 'skal'])]
    for rad_id, klass, termer in bedomning_26a:
        bed.append('\t'.join([rad_id, klass, ', '.join(termer), v55_granskning.BEDOMNING_SKAL[klass]]))
    skriv_text(os.path.join(tmp, 'BEDOMNING_26A_v55.tsv'), '\n'.join(bed) + '\n')
    bed_klass = Counter(klass for _, klass, _ in bedomning_26a)
    bed_text = '; '.join('%s: %d' % (klass, bed_klass[klass]) for klass in v55_granskning.BEDOMNING_SKAL)

    efter_status = Counter(p['sakerhet'] for p in ut)
    alla_status = sorted(set(fore_status) | set(efter_status))
    per_fynd_rader = OrderedDict()
    per_fynd_poster = Counter()
    for f in (['M%d' % n for n in range(1, 12)] + ['N%02d' % n for n in range(1, 23)] + ['D35', 'BESLUT-2026-12-07']
              + list(v55_granskning.ATGARD_S5)):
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
         '%d luckrad kvar (energidelning)' % (len(jamforda), len(luckrader))),
        ('Slutgranskning: sistahand före 2027-07-01', '%d rader daterade från 2027-07-01 (med familj); meningen i FK-P27-PF-Z04A-260 '
         'tidsbestämd' % len(sistahand_daterade)),
        ('Sista kontrollen: bredare sistahandskontroll', 'fristående "avvisa/avvisas/avvisar" och PROV ingår; %s tidsbestämda; '
         'FK-P27-PF-Z04A-260 TF2 och Felkod gäller okänt eller ogiltigt områdes-id från 2027-04-01'
         % ', '.join(sistahand_bredare)),
        ('Sista kontrollen: övergångsundantaget', '"Direkt S19-exempel: False" ger inget undantag; syskonraderna behandlas lika'),
        ('Sista kontrollen: V29-AGT-N9–N12', 'flyttade som AT-N9–N12 (elnätsföretaget är aktör under test)'),
        ('Slutgranskning: profil E2SE6A efter övergången', '%d rader anger båda utgåvorna' % len(profil_rattade)),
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
             'Var och en är bedömd i `BEDOMNING_26A_v55.tsv` (%s); ingen ska ha slutdatum.' % (len(diag_26a), bed_text))
    k.append('- Rader med "ingen kontroll" där ERC 41/42 bara nämns som förbud ("får inte ge ERC 41", "utan ERC 41"), och som '
             'negationsfiltret i `ingen_kontroll_och_erc_41_42` därför undantar: %d (%s). De kräver inte ERC 41/42 och är inte ändrade; '
             'kontrollen `ingen_kontroll_undantag_kanda` ger fel om ett annat slags undantag uppstår.'
             % (len(undantag_41_42), ', '.join('`%s`' % i for i in undantag_41_42)))
    k.append('')
    skriv_text(os.path.join(tmp, 'KONTROLL_v55.md'), '\n'.join(k) + '\n')

    versions_id = 'regelmatris-v55-omg20-' + sha256_fil(os.path.join(tmp, 'regler_v55.jsonl.gz'))[:12]
    last = bool(alla_ok and args.last)
    status = 'låst' if last else 'väntar på granskning'
    las_text = ('Exporten är låst efter godkänd granskning i steg 5 (`GRANSKNING_v55.md`).' if last else
                'Exporten märks `last: true` bara med `--last`, när granskarna har godkänt (`GRANSKNING_v55.md`).')

    # README (skrivs före exporten så att dess sha256 kan låsas i exporten)
    r = []
    r.append('# Regelmatris v55 (omgång 20)\n')
    r.append('Omgång 20 är steg 5 i rättningsplanen (`../rattningsplan-2026-12-07/RATTNINGSPLAN.md`). Den rättar matrisfynden '
             'M1–M11 (`../jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md`) och N01–N22 (`../granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md`) '
             'i byggmatris v54, och avgör kvittensens version under övergången 2027-04-01–04-14 (D35). Rättelserna efter granskningen av '
             'PR #1338 och efter slutgranskningen i steg 5 (`GRANSKNING_v55.md`, fynd-id S5-nn) är införda. Öppna punkter för ägaren står i '
             '`AGARBESLUT_v55.md`. Allt är dokumentarbete: ingen produktionskod och ingen sändning.\n')
    r.append('Versions-id: `%s`. Status: **%s** (`last: %s` i `EXPORT_v55.json`). Alla automatiska kontroller: **%s** (se `KONTROLL_v55.md`).\n'
             % (versions_id, status, 'true' if last else 'false', 'OK' if alla_ok else 'FEL'))
    r.append('## Filer\n')
    r.append('| Fil | Innehåll |\n|---|---|')
    r.append('| `regler_v55.jsonl.gz` | Matrisen, en post per rad (%d rader). Samma fält som v54 plus `utgava`, `ansvar`, `gridex_del`, `hantering` och `andringar_v55`. |' % len(ut))
    r.append('| `regler_v55_utanfor.jsonl.gz` | Arkivet UTANFÖR (%d rader, varav %d flyttade i omgång 20). |' % (len(utanfor), len(utanfor_nya)))
    r.append('| `regler_v55_meta.json` | Metadata och fältbeskrivning. |')
    r.append('| `ANDRINGAR_v55.tsv` | En ändringspost per rad och fält: rad-id, fynd-id, fält, före, efter, motiv, källa och citat (%d poster). '
             '`null` betyder att värdet saknades (null i v54 eller ny rad). Listor skrivs som JSON. |' % len(logg.poster))
    r.append('| `BEDOMNING_26A_v55.tsv` | Bedömning per rad av de %d rader som citerar 26.A utan 26.A-ID och slutdatum: klass, träffade termer och skäl. |' % len(bedomning_26a))
    r.append('| `GRANSKNING_v55.md` | Slutgranskningen i steg 5: de två oberoende granskarna, utfall per ID och vad som rättades. Skrivs för hand. |')
    r.append('| `AGARBESLUT_v55.md` | Öppna punkter som kräver ägarbeslut, med rekommendation, och ägarbesluten 2026-12-08. Skrivs för hand. |')
    r.append('| `KONTROLL_v55.md` | De automatiska kontrollerna och räknetalen. |')
    r.append('| `EXPORT_v55.json` | Export med versions-id, källa och sha256 per fil. Facit för generatorn i steg 6. |')
    r.append('| `bygg_v55.py` | Bygget: läser indata, anropar modulerna och skriver utdata. Samma indata ger samma utdata och sha256. |')
    r.append('| `v55_gemensamt.py`, `v55_rattelser.py`, `v55_granskning.py`, `v55_kontroller.py` | Källcitat och hjälpfunktioner, rättelserna, '
             'rättelserna efter slutgranskningen i steg 5 och de automatiska kontrollerna. |\n')
    r.append('Den låsta exporten ligger också under `quality/sources/ediel-regelmatris-v55/` och prövas i CI av '
             '`__tests__/ediel-regelmatris-v55-export.test.ts`.\n')
    r.append('Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/bygg_v55.py`. '
             'Indata (v54, ID-listorna och jämförelsen) finns i commit `%s`; finns de inte i arbetskatalogen anges '
             '`--kalla <utcheckning>/quality/audits/ediel-regelgranskning-2026-12-03`, där `<utcheckning>` är en utcheckning av den commiten. Skriptet stoppar om indatas sha256 avviker. Utdata skrivs till en temporär katalog och flyttas '
             'in först när alla kontroller är OK; vid FEL skrivs ingenting. %s\n'
             % (KALLCOMMIT[:9], las_text))
    r.append('## Exportens schema (`EXPORT_v55.json`)\n')
    r.append('| Fält | Typ | Innehåll |\n|---|---|---|')
    r.append('| `versions_id` | sträng | `regelmatris-v55-omg20-` följt av de 12 första tecknen i sha256 för `regler_v55.jsonl.gz`. |')
    r.append('| `version`, `skapad` | sträng | Version och datum. |')
    r.append('| `last` | bool | `true` bara när alla kontroller är OK och bygget körts med `--last` efter godkänd granskning. |')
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
    atgard = dict(v55_granskning.ATGARD_S5)
    atgard.update({
        'M1': 'Formatfel i 7111 ger negativt CONTRL, inte APERAK 41/242, i alla fält. Övriga avsteg i raden står kvar.',
        'M2': 'Fält 316: kontroll frivillig, 41/316 tillåtet.',
        'M3': 'Kolumnerna Förväntat källutfall och ERC samma som regeln (41/225 tillåtet).',
        'M4': 'Prövade radvis med skydden; rader utan skydd flyttade till UTANFÖR.', 'M5': 'Behållna och märkta: AI- och BI-listan läses och kontrolleras av Gridex.',
        'M6': 'Märkta `hantering` = manuell (E74/S07).',
        'M7': 'Märkta `ansvar` = nätet; mottagarregeln står kvar.',
        'M8': 'Nätets frist skild från Gridex bevakning; helgflytt i tredagarsfristerna.',
        'M9': 'Prövade radvis med skydden; rader utan skydd flyttade till UTANFÖR.', 'M10': 'Ingen matrisändring (namnrymd `mp:` i registret, steg 6).',
        'M11': 'Prövade radvis: rader utan Gridex del flyttade, övriga behållna. Elva mätvärdesrader som Gridex tar emot behållna efter granskare B.',
        'N01': 'Kontroll frivillig i fältkatalogen; båda utfallen tillåtna (inklusive samma mönster i sändrader).',
        'N02': 'Som M2.', 'N03': 'Grå O-fält: saknat ger aldrig avvisning, felaktigt får ge 42.',
        'N04': 'Grå D-fält: villkoret delat.', 'N05': 'Fält som inte används ger aldrig 42 eller negativt APERAK.',
        'N06': 'Avslutande blank ger negativt CONTRL; nytt prov för ledande blank.',
        'N07': 'Omöjliga intervall delade per period i alla fält och utfallskolumner (ny rad -FRAN-2027-07-01); Svk5 delad; A904 260 enhetligt.',
        'N08': 'Slutdatum borttaget.', 'N09': 'null blev tom sträng.', 'N10': '2026-04-01–2027-03-31.',
        'N11': 'Slutdatum 2027-03-31 för E2SE6A (radens eget fönster för S17); APERAK-versionens rader delade eller angivna för båda utgåvorna (granskare B).',
        'N12': '26.A-rader och rader som kräver E2SE6A/S17 har slutdatum; oförändrade avsnitt gäller i båda utgåvorna, med 27.A-fältkatalogens citat per fält; lucka för energidelning. Granskare B: E2SE6A i kolumner anges för båda utgåvorna; T-02, BYGG-P-02 och P-21 får en rad från 2027-04-01.',
        'N13': 'S17 januari–mars, S19 från 2027-04-01.', 'N14': 'Sistahand från 2027-07-01; felkoden för fält 260 enhetlig (ERC 42, A904 260).', 'N15': 'Lagdatum satta.',
        'N16': 'Lagdatum 2027-01-01 efter radvis kontroll (%d av %d).' % (len(N16_2027), len(N['N16'])),
        'N17': 'Prövade radvis: nätets mottagningsrelevanta skyldigheter behållna och märkta.',
        'N18': 'Märkta som nätets sändinnehåll med Gridex del; EIFS-D-11-18-009 (anvisad elleverantör) undantagen (granskare B).',
        'N19': 'Märkta som nätets krav med Gridex del.', 'N20': 'OM-01, Z09B-ESETT-DAILY-14-HANDBOOK och ST-10 behållna (ST-10 efter granskare B); övriga flyttade.',
        'N21': 'Regeltexten säger Z14N: – (utelämna).', 'N22': 'giltig_fran 2027-01-01 (via N16).',
        'D35': 'Tre nya regler för kvittensens version; N27-11 gäller från 2027-04-01. APERAK-versionen för ett E2SE6A-original under övergången är obestyrkt tills motpartsprov VD-02 är kört (granskare B).',
        'GRANSKNING-B': 'Granskare B av v55 (B-9): V33-AK-E73-OK citerar BGM 312 och ERC 100 ur U 25.A-5.',
        'BESLUT-2026-12-07': 'Ägarbeslut 2026-12-07: fält 260 från 2027-07-01 (5 rader BESLUT) och S/MIME för UTILTS (ny BESLUT-rad).',
    })
    for f, ids in per_fynd_rader.items():
        r.append('| %s | %d | %s |' % (f, len(ids), atgard.get(f, '')))
    r.append('')
    r.append('## Rader som flyttas till UTANFÖR\n')
    r.append('Varje rad i rollfynden (M4, M5, M9, M11, N17, N20) är prövad för sig, i denna ordning:\n')
    r.append('1. Nivåerna GRIDEX, BESLUT och LUCKA flyttas aldrig.')
    r.append('2. Termerna tillstånd, Z15, Z18, F327 och DGI skyddar mot flytt, eftersom Gridex tar emot eller själv sänder sådana '
             'meddelanden (till exempel fält 327 i Z18 som DGI).')
    r.append('3. En huvudrad och dess delrader (-SVAR, -LUCKA, -GRIDEX …) delar utfall, och provsteg med samma Prov-ID delar utfall: '
             'behålls en rad i familjen, behålls alla. Ett provfall där alla steg gäller rollen nätägare eller balansansvarig flyttas '
             'som helhet (också steg utanför fyndlistan), om inget steg har skyddad nivå; skyddstermerna gäller inte där, eftersom '
             'provet prövar den andra rollen.')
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
             'fältkatalog. Z04A-profilen täcks av `P27-E2SE7A-Z04A-el-ANVISAD` och `-SISTAHAND`. Produktkoderna (`P26-R4-Z06-F242-*`) har '
             'samma kodtabell i P 27.A r1 s. 71–72 och gäller också i båda utgåvorna. Rader som gäller efter 2027-04-14 och angav profilen '
             'E2SE6A anger nu båda utgåvorna (E2SE6A till och med 2027-03-31, E2SE7A därefter). En lucka står kvar bara för '
             'energidelningen (S19-raderna har andra ID).\n' % len(jamforda))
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
    r.append('Rekommendation per punkt står i `AGARBESLUT_v55.md`. Ingen av punkterna är rättad på gissning.\n')
    r.append('- **N16, %d rader utan datum.** De bygger på regler som redan gäller (ellagen 1997:857, EIFS 2025:1, handboken) eller blandar '
             'perioder: %s.' % (len(N16_EJ), ', '.join('`%s`' % i for i in N16_EJ)))
    r.append('- **Gridex val för grå fält (N01–N04, M2, M3).** Källan gör kontrollen frivillig. Matrisen anger båda utfallen som tillåtna. '
             'Vilket utfall Gridex väljer per fält är ett designval (GRIDEX); tills det är bestämt behåller koden sitt nuvarande utfall.')
    r.append('- **Täckning från 2027-04-01.** Efter jämförelsen mot P 27.A r1 (se nedan) saknar %d regelrader ur 26.A en 27.A-rad. '
             'De har luckan i kolumnen `lucka` och en LUCKA-rad utan tillfälligt val, eftersom källan inte stöder något: %s.'
             % (sum(len(v) for v in kluster_27a.values()), '; '.join('%s (%d)' % (flik, len(ids)) for flik, ids in kluster_27a.items())))
    r.append('- **Öppen fråga: tidsserieproduktlistan.** Produktkoderna i P 27.A r1 §2.6 är desamma som i 26.A, men listan '
             '"Tidsserieprodukter" (2026-09-28) är en egen källa som kan ändras oberoende av anvisningen. Kopplingen mellan '
             'anvisningens koder och listan är inte prövad och tas upp i steg 6–7.')
    r.append('- **N18 och N19 (TROLIG).** Märkta som nätets krav i stället för flyttade, eftersom de beskriver vad Gridex tar emot.')
    r.append('- **N06 (TROLIG).** Provet för avslutande blank ger negativt CONTRL. Utfallet ska styrkas i motpartsprov.')
    r.append('- **M10.** Ingen ändring i matrisen; namnrymden `mp:` för masterplanens ID införs i registret i steg 6.\n')
    r.append('## Bedömt i steg 5 utan ändring\n')
    r.append('- **%d rader utan 26.A-ID som citerar 26.A och saknar slutdatum**, men vars regeltext inte kräver E2SE6A eller S17. '
             'Var och en har klass och skäl i `BEDOMNING_26A_v55.tsv` (%s). Ingen ska ha slutdatum. Bedömningen bygger på '
             'textjämförelsen nedan och på radens egen text, inte på en ny läsning av P 27.A r1 rad för rad.' % (len(bedomning_26a), bed_text))
    r.append('- **%d rader med "ingen kontroll" och ERC 41/42 som negationsfiltret undantar** (fält 237 per undertyp: %s). ERC 41 nämns '
             'där bara som förbud ("Frånvaro av 237 får inte ge ERC 41", "Acceptera saknad 237 utan ERC 41"), vilket är samma sak '
             'som ingen kontroll (Bilaga 4 s. 121). De är inte ändrade.\n'
             % (len(undantag_41_42), ', '.join('`%s`' % i for i in undantag_41_42)))
    r.append('## Ägarbeslut 2026-12-07\n')
    r.append('Båda besluten har ändringsposter med fynd-id `BESLUT-2026-12-07` och källan "Ägarbeslut 2026-12-07".\n')
    r.append('1. **Fält 260 i Z04A följer lagen.** Kontrollen för anvisad leverantör och sistahandsleverantör gäller från 2027-07-01, inte '
             'från 2027-04-01 (SFS 2026:1282 1 §). Det är vad matrisen redan gör. Raderna `P27-PF-Z04A-260`, `P27-PF-Z04A-260-SVAR`, '
             '`P27-PF-Z04A-260-LUCKA`, `V32-S-01-LUCKA` och `Z04A-P27-ACK` har nivån BESLUT med beslutet i `sakerhet_grund`. '
             '`P27-PF-Z04A-260` och `-SVAR` var HÄRLEDD i v54 och är nu BESLUT; de tre övriga var redan BESLUT.')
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
                 'BEDOMNING_26A_v55.tsv', 'KONTROLL_v55.md', 'README.md', 'GRANSKNING_v55.md', 'AGARBESLUT_v55.md', 'bygg_v55.py',
                 'v55_gemensamt.py', 'v55_rattelser.py', 'v55_granskning.py', 'v55_kontroller.py'):
        sokvag = os.path.join(HAR, namn) if namn.endswith('.py') or namn in HANDSKRIVNA else os.path.join(tmp, namn)
        if namn in HANDSKRIVNA:
            kräv(os.path.exists(sokvag), 'handskriven fil saknas: ' + namn)
        filer[namn] = OrderedDict([('sha256', sha256_fil(sokvag)), ('byte', os.path.getsize(sokvag))])
    filer['regler_v55.jsonl.gz']['rader'] = len(ut)
    filer['regler_v55_utanfor.jsonl.gz']['rader'] = len(utanfor)
    filer['ANDRINGAR_v55.tsv']['rader'] = len(logg.poster)
    filer['BEDOMNING_26A_v55.tsv']['rader'] = len(bedomning_26a)
    export = OrderedDict([
        ('versions_id', versions_id), ('version', VERSION), ('skapad', DATUM), ('last', last), ('status', status),
        ('kalla', OrderedDict([
            ('bas', 'regelmatris v54, omgång 19b'),
            ('kallcommit', KALLCOMMIT),
            ('fynd', ['jamforelse-main-2137cb87/MATRIS_ANMARKNINGAR.md (M1–M11)',
                      'granskning-main-f7d0e58/GRANSKNING_EGNA_DOKUMENT.md (N01–N22, D35)',
                      'regelmatris-v55/GRANSKNING_v55.md (S5-nn, slutgranskningen i steg 5)']),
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
