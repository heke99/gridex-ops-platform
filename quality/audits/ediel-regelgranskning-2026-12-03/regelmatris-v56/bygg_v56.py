#!/usr/bin/env python3
"""Bygger regelmatris v56 (omgång 21) ur den låsta regelmatris v55.

Omgång 21 för in ägarbesluten 2026-12-10 Ä4 och Ä12, avvikelserna från spår 6a och 6b och granskare C:s, D:s och E:s icke
rättade punkter från slutgranskningen av v55 (../regelmatris-v55/GRANSKNING_v55.md). Rättelserna står i v56_rattelser.py och
kontrollerna i v56_kontroller.py.

Bygget kör först v55-bygget i minnet (samma moduler och indata som ../regelmatris-v55/bygg_v55.py) och kräver att resultatet är
byte för byte den låsta v55-exporten (sha256 i quality/sources/ediel-regelmatris-v55/EXPORT_v55.json). Därefter görs rättelserna
i omgång 21, alla kontroller körs och utdata skrivs. Skriptet är deterministiskt; vid FEL skrivs ingenting.

Körning från repots rot:

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py [--kontrollera] [--last]
"""
import argparse
import csv
import json
import os
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict

sys.dont_write_bytecode = True
HAR56 = os.path.dirname(os.path.abspath(__file__))
V55 = os.path.join(os.path.dirname(HAR56), 'regelmatris-v55')
sys.path.insert(0, V55)
sys.path.insert(0, HAR56)
from v55_gemensamt import (GRANSKNING, INDATA, Fel, kallkategori_for, kräv, las_jsonl_gz, sha256_fil, skriv_jsonl_gz,  # noqa: E402
                           skriv_text, utgava_for)
import v55_gemensamt  # noqa: E402
import v55_rattelser  # noqa: E402
import v55_granskning  # noqa: E402
import v56_rattelser  # noqa: E402
import v56_kontroller  # noqa: E402

VERSION = 'regelmatris v56, omgång 21'
DATUM = '2026-12-10'
REPO = os.path.dirname(os.path.dirname(os.path.dirname(GRANSKNING)))
SOURCES55 = os.path.join(REPO, 'quality', 'sources', 'ediel-regelmatris-v55')
SOURCES56 = os.path.join(REPO, 'quality', 'sources', 'ediel-regelmatris-v56')
HANDSKRIVNA = ('GRANSKNING_v56.md', 'AGARBESLUT_v56.md')
SKRIPT = ('bygg_v56.py', 'v56_rattelser.py', 'v56_kontroller.py')
PUBLICERADE = ('EXPORT_v56.json', 'regler_v56.jsonl.gz', 'regler_v56_meta.json')
V55_SKRIPT = ('bygg_v55.py', 'v55_gemensamt.py', 'v55_rattelser.py', 'v55_granskning.py', 'v55_kontroller.py')
# 27.A-motsvarighet som v56 anger för en 26.A-rad vars id inte följer något av v55:s id-mönster (D-5).
MOTSVARIGHET_V56 = {'FK-AP-PRODAT-UNH0057': 'P27-AP-UNH0057'}


class Kombinerad:
    """v55:s och v56:s ändringsposter tillsammans (för kontrollen kolumn_och_regel_samstammiga)."""

    def __init__(self, *loggar):
        self.poster = [post for logg in loggar for post in logg.poster]


def bygg_v55_i_minnet():
    """Samma steg som main() i ../regelmatris-v55/bygg_v55.py fram till kontrollerna. Returnerar v55-byggets tillstånd."""
    indata = OrderedDict()
    for namn, (rel, forvantad) in INDATA.items():
        sokvag = os.path.join(GRANSKNING, rel)
        kräv(os.path.exists(sokvag), 'indata saknas: ' + rel)
        kräv(sha256_fil(sokvag) == forvantad, 'fel sha256 för ' + rel)
        indata[namn] = (rel, sokvag, forvantad)
    v54 = las_jsonl_gz(indata['v54'][1])
    v54_utanfor = las_jsonl_gz(indata['v54_utanfor'][1])
    jamf = las_jsonl_gz(indata['jamforelse'][1])
    with open(indata['n_listor'][1], encoding='utf-8') as f:
        n_listor = list(csv.DictReader(f, delimiter='\t'))
    rader = OrderedDict()
    for p in v54:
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
        ('M1', M('C2-7111-CONTRL')), ('M2', M('V2-316')), ('M3', ['P26-R4-10-NO-OLD-METER']), ('M4', M('E-ALLMAN-APERAK-05B')),
        ('M5', M('E-AI-NATFALT', 'E-BI-D06')), ('M6', M('F-E74', 'F-S07')), ('M7', M('F-REGKOD')),
        ('M8', M('C1-24H-NAT', 'C2-Z04AD-FRIST', 'G-Z04L-24H')), ('M9', M('V2-ED-UTANFOR')), ('M10', []),
        ('M11', [r['id'] for r in slutgr]),
    ])
    forvantat_antal = {'M1': 70, 'M2': 11, 'M3': 1, 'M4': 123, 'M5': 20, 'M6': 579, 'M7': 140, 'M8': 37, 'M9': 44, 'M10': 0, 'M11': 306}
    for m, ids in M_LISTOR.items():  # samma prövning (och samma loopvariabler) som i bygg_v55.py
        kräv(len(ids) == forvantat_antal[m], '%s: %d rader, väntat %d' % (m, len(ids), forvantat_antal[m]))
        for i in ids:
            kräv(i in rader, '%s: okänt id %s' % (m, i))
    fp_skal = {r['id']: (r.get('fp_skal') or r.get('slutgranskning') or '') for r in jamf}
    logg = v55_gemensamt.Logg()
    flyttas = OrderedDict()
    nya_efter = OrderedDict()
    ej_rattade = []
    args = argparse.Namespace(last=True, kalla=GRANSKNING)
    LADDA = dict(locals())
    R = v55_rattelser.kor(dict(LADDA))
    ALLA = dict(LADDA)
    ALLA.update(R)
    ALLA.update(v55_granskning.kor(dict(ALLA)))
    return ALLA


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--ut', default=HAR56, help='katalog för utdata')
    ap.add_argument('--last', action='store_true', help='märk exporten last: true (bara efter godkänd granskning) och lägg den låsta '
                    'exporten under quality/sources/ediel-regelmatris-v56/')
    ap.add_argument('--kontrollera', action='store_true', help='bygg om till en temporär katalog, kör alla kontroller och jämför '
                    'sha256 med de incheckade filerna; skriver ingenting i repot')
    args = ap.parse_args()
    incheckad = None
    if args.kontrollera:
        with open(os.path.join(HAR56, 'EXPORT_v56.json'), encoding='utf-8') as f:
            incheckad = json.load(f)
        args.last = bool(incheckad['last'])
        args.ut = tempfile.mkdtemp(prefix='bygg_v56_kontroll_')

    # ---------------- Den låsta v55 som bas ----------------
    with open(os.path.join(SOURCES55, 'EXPORT_v55.json'), encoding='utf-8') as f:
        export55 = json.load(f)
    kräv(export55['last'] is True, 'v55-exporten är inte låst')
    for namn in V55_SKRIPT:
        kräv(sha256_fil(os.path.join(V55, namn)) == export55['filer'][namn]['sha256'], 'v55-skriptet avviker från låsningen: ' + namn)
    ALLA = bygg_v55_i_minnet()
    ut = ALLA['ut']
    utanfor = ALLA['utanfor']
    tmp55 = tempfile.mkdtemp(prefix='bygg_v56_v55_')
    try:
        for namn, rader in (('regler_v55.jsonl.gz', ut), ('regler_v55_utanfor.jsonl.gz', utanfor)):
            skriv_jsonl_gz(os.path.join(tmp55, namn), rader)
            kräv(sha256_fil(os.path.join(tmp55, namn)) == export55['filer'][namn]['sha256'],
                 'v55-bygget i minnet ger inte den låsta %s' % namn)
    finally:
        shutil.rmtree(tmp55, ignore_errors=True)

    # ---------------- Omgång 21 ----------------
    nyckelordning = list(ut[0].keys())
    nyckelordning.insert(nyckelordning.index('andringar_v55') + 1, 'andringar_v56')
    ut = [OrderedDict([(k, p['andringar_v56'] if k == 'andringar_v56' else p[k]) for k in nyckelordning])
          for p in (dict(q, andringar_v56=[]) for q in ut)]
    per_id = OrderedDict((p['id'], p) for p in ut)
    kategori_fore = {p['id']: p['kallkategori'] for p in ut}
    logg56, nya_efter = v56_rattelser.kor(per_id, ut)
    ut56 = []
    for p in ut:
        ut56.append(p)
        for ny in nya_efter.get(p['id'], []):
            ut56.append(OrderedDict((k, ny[k]) for k in nyckelordning))
    for p in ut56:
        p['kallkategori'] = kallkategori_for(p)
        kräv(p['id'] not in kategori_fore or kategori_fore[p['id']] == p['kallkategori'], 'kallkategori ändrad utan post: ' + p['id'])

    R = dict(ALLA)
    R.update(ut=ut56, logg=Kombinerad(ALLA['logg'], logg56), logg_v56=logg56, MOTSVARIGHET_V56=MOTSVARIGHET_V56)
    KR = v56_kontroller.kor(R)
    if KR is None:
        return 1
    kontroller = KR['kontroller']
    kontroller_v56 = KR['kontroller_v56']
    alla_ok = KR['alla_ok']

    ut_katalog = os.path.abspath(args.ut)
    os.makedirs(ut_katalog, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='.bygg_v56_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_alla(tmp, args, ut56, utanfor, logg56, kontroller, kontroller_v56, alla_ok, export55, KR)
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    for namn, (_, traff) in kontroller.items():
        print('kontroll', namn, 'OK' if not traff else 'FEL %d' % len(traff))
    with open(os.path.join(ut_katalog, 'EXPORT_v56.json'), encoding='utf-8') as f:
        export = json.load(f)
    print('versions_id:', export['versions_id'])
    if args.kontrollera:
        avvikelser = []
        try:
            if export != incheckad:
                avvikelser.append('EXPORT_v56.json')
            for namn in sorted(os.listdir(ut_katalog)):
                if not os.path.exists(os.path.join(HAR56, namn)) or sha256_fil(os.path.join(HAR56, namn)) != sha256_fil(
                        os.path.join(ut_katalog, namn)):
                    avvikelser.append(namn)
            if export['last']:
                for namn in PUBLICERADE:
                    if not os.path.exists(os.path.join(SOURCES56, namn)) or sha256_fil(os.path.join(SOURCES56, namn)) != sha256_fil(
                            os.path.join(ut_katalog, namn)):
                        avvikelser.append('quality/sources/ediel-regelmatris-v56/' + namn)
        finally:
            shutil.rmtree(ut_katalog, ignore_errors=True)
        if avvikelser:
            print('FEL: ombygget avviker från de incheckade filerna: ' + ', '.join(sorted(set(avvikelser))), file=sys.stderr)
            return 1
        print('ombygget är identiskt med de incheckade filerna (last: %s)' % ('true' if export['last'] else 'false'))
        return 0
    if export['last']:
        os.makedirs(SOURCES56, exist_ok=True)
        for namn in PUBLICERADE:
            shutil.copyfile(os.path.join(ut_katalog, namn), os.path.join(SOURCES56, namn))
        print('låst export lagd under quality/sources/ediel-regelmatris-v56/')
    print('rader v56:', len(ut56), '| utanför:', len(utanfor), '| ändringsposter:', len(logg56.poster))
    return 0


def tsv(v):
    if v is None:
        v = 'null'
    elif not isinstance(v, str):
        v = json.dumps(v, ensure_ascii=False)
    return v.replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')


def skriv_alla(tmp, args, ut, utanfor, logg, kontroller, kontroller_v56, alla_ok, export55, KR):
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v56.jsonl.gz'), ut)
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v56_utanfor.jsonl.gz'), utanfor)
    rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
    rader_tsv = ['\t'.join(rubrik)]
    for nr, post in enumerate(logg.poster, start=1):
        rader_tsv.append('\t'.join([str(nr)] + [tsv(post[k]) for k in rubrik[1:]]))
    skriv_text(os.path.join(tmp, 'ANDRINGAR_v56.tsv'), '\n'.join(rader_tsv) + '\n')

    per_fynd_rader = OrderedDict((f, set()) for f in v56_rattelser.FYND)
    per_fynd_poster = Counter()
    for post in logg.poster:
        per_fynd_rader[post['fynd_id']].add(post['rad_id'])
        per_fynd_poster[post['fynd_id']] += 1
    nya = [post['rad_id'] for post in logg.poster if post['falt'] == '(ny rad)']
    status = Counter(p['sakerhet'] for p in ut)
    status55 = Counter(p['sakerhet'] for p in ut if p['id'] not in nya)

    meta = OrderedDict([
        ('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v55, omgång 20 (låst, %s)' % export55['versions_id']),
        ('antal', len(ut)), ('fil', 'regler_v56.jsonl.gz'),
        ('format', 'gzip, JSON Lines: en post per rad (samma fält som v55, plus andringar_v56)'),
        ('falt', list(ut[0].keys())),
        ('nya_falt', OrderedDict([('andringar_v56', 'Fynd-id som ändrat raden i omgång 21; detaljer i ANDRINGAR_v56.tsv.')])),
        ('sakerhet', OrderedDict((k, status[k]) for k in sorted(status))),
        ('utanfor', OrderedDict([('antal', len(utanfor)), ('fil', 'regler_v56_utanfor.jsonl.gz'),
                                 ('anmarkning', 'oförändrat från v55')])),
        ('andringsposter', len(logg.poster)),
    ])
    skriv_text(os.path.join(tmp, 'regler_v56_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')

    k = ['# Kontroll av regelmatris v56 (omgång 21)\n',
         'Rapporten skrivs av `bygg_v56.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.\n',
         '## Bas\n',
         'Den låsta v55 (`%s`). Bygget kör v55-bygget i minnet med v55:s skript (sha256 enligt den låsta exporten) och kräver att '
         '`regler_v55.jsonl.gz` och `regler_v55_utanfor.jsonl.gz` blir byte för byte de låsta, innan rättelserna i omgång 21 görs.\n'
         % export55['versions_id'],
         '## Automatiska kontroller\n',
         'Kontrollerna i v55 körs oförändrade utom `n07_en_period_per_rad` (godtar områdesprövningen för anvisad leverantör till och med '
         '2027-06-30 enligt Ä12), `tackning_fran_2027_04_01` (27.A-motsvarighet för `FK-AP-PRODAT-UNH0057`, D-5) och '
         '`varje_andring_har_post` (också `andringar_v56`). Nya kontroller i omgång 21 är märkta med (v56).\n',
         '| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|']
    for namn, (besk, traff) in kontroller.items():
        k.append('| `%s`%s | %s | %d | %s |' % (namn, ' (v56)' if namn in kontroller_v56 else '', besk, len(traff), 'OK' if not traff else 'FEL'))
    k.append('\nSamlat utfall: **%s**.\n' % ('alla kontroller OK' if alla_ok else 'minst en kontroll FEL'))
    k.append('## Räknetal\n')
    k.append('| Säkerhet | v55 | v56 | Skillnad |\n|---|---|---|---|')
    for s in sorted(set(status) | set(status55)):
        k.append('| %s | %d | %d | %+d |' % (s, status55[s], status[s], status[s] - status55[s]))
    k.append('| **Summa** | **%d** | **%d** | **%+d** |' % (len(ut) - len(nya), len(ut), len(nya)))
    k.append('| UTANFÖR (arkivet) | %d | %d | +0 |\n' % (len(utanfor), len(utanfor)))
    k.append('## Ändrade rader per fynd\n')
    k.append('"Poster" är antalet ändringsposter (en per rad och fält; en ny rad har en post).\n')
    k.append('| Fynd | Rader | Poster | Åtgärd |\n|---|---|---|---|')
    for f, ids in per_fynd_rader.items():
        k.append('| %s | %d | %d | %s |' % (f, len(ids), per_fynd_poster[f], v56_rattelser.FYND[f]))
    k.append('| **Unika rader** | **%d** | **%d** | |\n' % (len({post['rad_id'] for post in logg.poster}), len(logg.poster)))
    k.append('Nya rader: %s.\n' % ', '.join('`%s`' % i for i in nya))
    skriv_text(os.path.join(tmp, 'KONTROLL_v56.md'), '\n'.join(k) + '\n')

    versions_id = 'regelmatris-v56-omg21-' + sha256_fil(os.path.join(tmp, 'regler_v56.jsonl.gz'))[:12]
    last = bool(alla_ok and args.last)
    status_text = 'låst' if last else 'väntar på granskning'
    r = ['# Regelmatris v56 (omgång 21)\n',
         'Omgång 21 bygger på den låsta v55 (`%s`) och för in ägarbesluten 2026-12-10 Ä4 och Ä12 (`../regelmatris-v55/AGARBESLUT_v55.md`), '
         'avvikelserna från spår 6a och 6b och granskarnas icke rättade punkter ur `../regelmatris-v55/GRANSKNING_v55.md`. Källan vinner; '
         'det som inte gick att rätta ur repot står i `GRANSKNING_v56.md`. Allt är dokumentarbete: ingen produktionskod och ingen '
         'sändning.\n' % export55['versions_id'],
         'Versions-id: `%s`. Status: **%s** (`last: %s` i `EXPORT_v56.json`). Alla automatiska kontroller: **%s** (se `KONTROLL_v56.md`).\n'
         % (versions_id, status_text, 'true' if last else 'false', 'OK' if alla_ok else 'FEL'),
         '## Filer\n', '| Fil | Innehåll |\n|---|---|',
         '| `regler_v56.jsonl.gz` | Matrisen, en post per rad (%d rader). Samma fält som v55 plus `andringar_v56`. |' % len(ut),
         '| `regler_v56_utanfor.jsonl.gz` | Arkivet UTANFÖR (%d rader), oförändrat från v55. |' % len(utanfor),
         '| `regler_v56_meta.json` | Metadata och fältbeskrivning. |',
         '| `ANDRINGAR_v56.tsv` | En ändringspost per rad och fält med fynd-id, före, efter, motiv, källa och citat (%d poster). |' % len(logg.poster),
         '| `KONTROLL_v56.md` | De automatiska kontrollerna och räknetalen. |',
         '| `GRANSKNING_v56.md` | Vad som är rättat per punkt, och vad som inte gick att rätta. Skrivs för hand. |',
         '| `AGARBESLUT_v56.md` | Ägarbesluten som omgång 21 för in och de punkter som står kvar för ägaren. Skrivs för hand. |',
         '| `EXPORT_v56.json` | Export med versions-id, bas och sha256 per fil. |',
         '| `bygg_v56.py`, `v56_rattelser.py`, `v56_kontroller.py` | Bygget, rättelserna i omgång 21 och kontrollerna. |\n',
         'Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py`; '
         '`--kontrollera` bygger till en temporär katalog och jämför med de incheckade filerna (prövas av '
         '`__tests__/ediel-regelmatris-v56-export.test.ts`). Exporten märks `last: true` bara med `--last`, efter godkänd granskning; '
         'då läggs den också under `quality/sources/ediel-regelmatris-v56/`.\n',
         'Import av v55: `bygg_v56.py` lägger `../regelmatris-v55` och den egna katalogen först i `sys.path` och importerar '
         '`v55_gemensamt`, `v55_rattelser` och `v55_granskning` därifrån. Ingen `PYTHONPATH` behövs, och `python3 -I` (som '
         'ignorerar `PYTHONPATH`) fungerar. v55-skripten måste ha den låsta exportens sha256, annars stoppar bygget.\n',
         '## Ändrade rader per fynd\n', '| Fynd | Rader | Poster | Åtgärd |\n|---|---|---|---|']
    for f, ids in per_fynd_rader.items():
        r.append('| %s | %d | %d | %s |' % (f, len(ids), per_fynd_poster[f], v56_rattelser.FYND[f]))
    r.append('')
    skriv_text(os.path.join(tmp, 'README.md'), '\n'.join(r) + '\n')

    filer = OrderedDict()
    for namn in ('regler_v56.jsonl.gz', 'regler_v56_utanfor.jsonl.gz', 'regler_v56_meta.json', 'ANDRINGAR_v56.tsv', 'KONTROLL_v56.md',
                 'README.md') + HANDSKRIVNA + SKRIPT:
        sokvag = os.path.join(HAR56, namn) if namn in HANDSKRIVNA or namn in SKRIPT else os.path.join(tmp, namn)
        kräv(os.path.exists(sokvag), 'fil saknas: ' + namn)
        filer[namn] = OrderedDict([('sha256', sha256_fil(sokvag)), ('byte', os.path.getsize(sokvag))])
    filer['regler_v56.jsonl.gz']['rader'] = len(ut)
    filer['regler_v56_utanfor.jsonl.gz']['rader'] = len(utanfor)
    filer['ANDRINGAR_v56.tsv']['rader'] = len(logg.poster)
    export = OrderedDict([
        ('versions_id', versions_id), ('version', VERSION), ('skapad', DATUM), ('last', last), ('status', status_text),
        ('kalla', OrderedDict([
            ('bas', OrderedDict([('versions_id', export55['versions_id']),
                                 ('fil', 'quality/sources/ediel-regelmatris-v55/regler_v55.jsonl.gz'),
                                 ('sha256', export55['filer']['regler_v55.jsonl.gz']['sha256'])])),
            ('fynd', ['regelmatris-v55/AGARBESLUT_v55.md (Ä4, Ä12, Ä13)', 'spår 6a och 6b (avvikelser, se GRANSKNING_v56.md)',
                      'regelmatris-v55/GRANSKNING_v55.md (C-1, C-4, C-5, D-5, D-9; C-2 = Ä12)']),
            ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v56/bygg_v56.py [--kontrollera] [--last]'),
        ])),
        ('filer', filer),
        ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontroller.items())),
        ('kontroller_v56', kontroller_v56),
        ('kontroller_ok', alla_ok),
        ('facit', OrderedDict([
            ('fil', 'regler_v56.jsonl.gz'), ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
            ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
            ('regel', 'Som v55: generatorn läser bara filerna ovan, kontrollerar sha256 och kräver last: true.'),
        ])),
    ])
    skriv_text(os.path.join(tmp, 'EXPORT_v56.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e, file=sys.stderr)
        sys.exit(2)
