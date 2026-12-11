#!/usr/bin/env python3
"""Bygger regelmatris v57 (omgång 22) ur den låsta regelmatris v56.

Basen är den låsta exporten under quality/sources/ediel-regelmatris-v56/ (sha256 enligt EXPORT_v56.json). Omgång 22 lägger in
fältkatalogens 37 avvikande celler (quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json), ägarbesluten M-01, Z09B och
G2-DGI-HOLD, beläggen för M-03, M-04 och M-05 och de öppna frågorna till Svk/Ediel. Ändringarna står i v57_rattelser.py. Skriptet är
deterministiskt; vid FEL skrivs ingenting.

Körning från repots rot:

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py [--kontrollera] [--last]
"""
import argparse
import gzip
import hashlib
import io
import json
import os
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict

sys.dont_write_bytecode = True
HAR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HAR)
import v57_rattelser  # noqa: E402
from v57_rattelser import Fel, kräv  # noqa: E402

VERSION = 'regelmatris v57, omgång 22'
DATUM = v57_rattelser.DATUM
GRANSKNING = os.path.dirname(HAR)
REPO = os.path.dirname(os.path.dirname(os.path.dirname(GRANSKNING)))
SOURCES56 = os.path.join(REPO, 'quality', 'sources', 'ediel-regelmatris-v56')
SOURCES57 = os.path.join(REPO, 'quality', 'sources', 'ediel-regelmatris-v57')
V56 = os.path.join(GRANSKNING, 'regelmatris-v56')
LUCKOR = os.path.join(REPO, 'quality', 'sources', 'ediel-faltkatalog-v57', 'FALTKATALOG_LUCKOR_v57.json')
HANDSKRIVNA = ('GRANSKNING_v57.md',)
SKRIPT = ('bygg_v57.py', 'v57_rattelser.py')
PUBLICERADE = ('EXPORT_v57.json', 'regler_v57.jsonl.gz', 'regler_v57_meta.json')
SAKERHET = ('KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA', 'INFO', 'PROV')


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


def kallkategori_for(rad):
    """Samma regel som v55_gemensamt.kallkategori_for."""
    niva = {'BESLUT': 'beslut', 'LUCKA': 'lucka', 'GRIDEX': 'gridex'}.get(rad.get('sakerhet'))
    if niva:
        return niva
    if str(rad.get('kalla_dokument', '')).strip() and str(rad.get('kalla_citat', '')).strip():
        return 'extern'
    return 'gridex'


def kontroller_for(ut, ut56, logg, luckor):
    K = OrderedDict()

    def kontroll(namn, besk, traff):
        K[namn] = (besk, list(traff))

    v56_id = {p['id']: p for p in ut56}
    per_id = OrderedDict()
    dubbletter = []
    for p in ut:
        if p['id'] in per_id:
            dubbletter.append(p['id'])
        per_id[p['id']] = p
    kontroll('unika_id', 'två rader med samma id', dubbletter)
    nycklar = list(ut[0].keys())
    kontroll('samma_falt_i_alla_rader', 'rad med andra fält eller annan ordning än första raden',
             [p['id'] for p in ut if list(p.keys()) != nycklar])
    kontroll('v56_rader_finns_kvar', 'rad i v56 som saknas i v57', [i for i in v56_id if i not in per_id])
    poster_per_rad = {}
    for post in logg.poster:
        poster_per_rad.setdefault(post['rad_id'], set()).add(post['falt'])
    odok = []
    for i, gammal in v56_id.items():
        ny = per_id.get(i)
        if ny is None:
            continue
        for k in gammal:
            if gammal[k] != ny[k] and k not in poster_per_rad.get(i, set()):
                odok.append('%s.%s' % (i, k))
        if ny['andringar_v57'] and not poster_per_rad.get(i):
            odok.append(i + '.andringar_v57')
    kontroll('ingen_andring_utan_post', 'fält i en v56-rad som ändrats utan ändringspost', odok)
    nya = [p for p in ut if p['id'] not in v56_id]
    kontroll('nya_rader_har_post', 'ny rad utan posten (ny rad)', [p['id'] for p in nya if '(ny rad)' not in poster_per_rad.get(p['id'], set())])
    kontroll('varje_post_har_kalla_och_fynd', 'ändringspost utan källa, citat, motiv eller fynd-id',
             [post['rad_id'] for post in logg.poster if not all(post[f] for f in ('kalla', 'citat', 'motiv', 'fynd_id'))])
    kontroll('andringar_v57_stammer', 'rad vars andringar_v57 inte är fynd-id:n i dess poster',
             [p['id'] for p in ut if sorted(p['andringar_v57']) != sorted({x['fynd_id'] for x in logg.poster if x['rad_id'] == p['id']})])
    kontroll('sakerhet_tillaten', 'okänd säkerhet', [p['id'] for p in ut if p['sakerhet'] not in SAKERHET])
    kontroll('kallkategori_stammer', 'kallkategori stämmer inte med säkerhet och källfält',
             [p['id'] for p in ut if p['kallkategori'] != kallkategori_for(p)])
    kontroll('kalla_harledd_har_citat', 'ny eller ändrad KÄLLA- eller HÄRLEDD-rad utan dokument, sida och citat',
             [p['id'] for p in ut if p['andringar_v57'] and p['sakerhet'] in ('KÄLLA', 'HÄRLEDD')
              and not all(str(p[f]).strip() for f in ('kalla_dokument', 'kalla_sida', 'kalla_citat'))])
    celler = [c for c in luckor['celler'] if c.get('kalla') == 'matris-logg']
    kat_fel = []
    for c in celler:
        p = per_id.get(c['id'])
        if p is None:
            kat_fel.append(c['id'] + ': saknas')
            continue
        status = p['kolumner'].get('Status v57')
        if (p['sakerhet'], status) not in (('KÄLLA', 'KÄLLBELAGD'), ('HÄRLEDD', 'HÄRLEDD')):
            kat_fel.append(c['id'] + ': säkerhet och status stämmer inte')
        if p['kolumner'].get('Katalogvärde') != c['katalog'] or p['kolumner'].get('Matrisvärde') != c['matrisVarde']:
            kat_fel.append(c['id'] + ': katalog- eller matrisvärdet avviker från FALTKATALOG_LUCKOR_v57.json')
        if status == 'KÄLLBELAGD' and p['kolumner'].get('Källans värde') not in (c['katalog'], '-'):
            kat_fel.append(c['id'] + ': källans värde stöder inte katalogen')
    kontroll('kat_37_celler', 'KAT-cell som saknar rad eller har fel säkerhet, status eller värden', kat_fel)
    oppna = [p for p in ut if p['andringar_v57'] and p['sakerhet'] == 'LUCKA']
    kontroll('oppna_fragor_har_fragetext', 'ny LUCKA-rad utan "ÖPPEN fråga" och frågetecken, eller utan hantering ÖPPEN',
             [p['id'] for p in oppna if not (p['regel'].startswith('ÖPPEN fråga till Svk/Ediel: ') and '?' in p['regel']
                                              and p['hantering'].startswith('ÖPPEN'))])
    kontroll('beslut_har_datum', 'ny BESLUT-rad utan datum i sakerhet_grund',
             [p['id'] for p in ut if p['andringar_v57'] and p['sakerhet'] == 'BESLUT' and '2026-12-' not in p['sakerhet_grund']])
    return K


def tsv(v):
    if v is None:
        v = 'null'
    elif not isinstance(v, str):
        v = json.dumps(v, ensure_ascii=False)
    return v.replace('\\', '\\\\').replace('\t', '\\t').replace('\r', '\\r').replace('\n', '\\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--ut', default=HAR, help='katalog för utdata')
    ap.add_argument('--last', action='store_true', help='märk exporten last: true och lägg den under quality/sources/ediel-regelmatris-v57/')
    ap.add_argument('--kontrollera', action='store_true', help='bygg om till en temporär katalog och jämför med de incheckade filerna')
    args = ap.parse_args()
    incheckad = None
    if args.kontrollera:
        with open(os.path.join(HAR, 'EXPORT_v57.json'), encoding='utf-8') as f:
            incheckad = json.load(f)
        args.last = bool(incheckad['last'])
        args.ut = tempfile.mkdtemp(prefix='bygg_v57_kontroll_')

    # ---------------- Den låsta v56 som bas ----------------
    with open(os.path.join(SOURCES56, 'EXPORT_v56.json'), encoding='utf-8') as f:
        export56 = json.load(f)
    kräv(export56['last'] is True and export56['status'] == 'låst', 'v56-exporten är inte låst')
    bas = os.path.join(SOURCES56, 'regler_v56.jsonl.gz')
    kräv(sha256_fil(bas) == export56['filer']['regler_v56.jsonl.gz']['sha256'], 'regler_v56.jsonl.gz avviker från låsningen')
    utanfor_fil = os.path.join(V56, 'regler_v56_utanfor.jsonl.gz')
    kräv(sha256_fil(utanfor_fil) == export56['filer']['regler_v56_utanfor.jsonl.gz']['sha256'], 'regler_v56_utanfor avviker')
    ut56 = las_jsonl_gz(bas)
    utanfor = las_jsonl_gz(utanfor_fil)
    tmp = tempfile.mkdtemp(prefix='bygg_v57_v56_')
    try:
        skriv_jsonl_gz(os.path.join(tmp, 'a.gz'), ut56)
        kräv(sha256_fil(os.path.join(tmp, 'a.gz')) == export56['filer']['regler_v56.jsonl.gz']['sha256'],
             'v56 läst och skriven ger inte samma byte')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    with open(LUCKOR, encoding='utf-8') as f:
        luckor = json.load(f)
    luckor_sha = sha256_fil(LUCKOR)

    # ---------------- Omgång 22 ----------------
    ut = [OrderedDict((k, json.loads(json.dumps(v))) for k, v in p.items()) for p in ut56]
    per_id = OrderedDict((p['id'], p) for p in ut)
    logg, nya = v57_rattelser.kor(per_id, ut, luckor)
    ut = ut + nya
    for p in ut:
        p['kallkategori'] = kallkategori_for(p)
    K = kontroller_for(ut, ut56, logg, luckor)
    alla_ok = all(not t for _, t in K.values())
    for namn, (_, traff) in K.items():
        print('kontroll', namn, 'OK' if not traff else 'FEL %d: %s' % (len(traff), ', '.join(traff[:5])))
    if not alla_ok:
        print('FEL: minst en kontroll FEL; ingenting skrivet', file=sys.stderr)
        return 1

    ut_katalog = os.path.abspath(args.ut)
    os.makedirs(ut_katalog, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='.bygg_v57_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_alla(tmp, args, ut, utanfor, logg, K, export56, nya, luckor_sha)
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    with open(os.path.join(ut_katalog, 'EXPORT_v57.json'), encoding='utf-8') as f:
        export = json.load(f)
    print('versions_id:', export['versions_id'])
    if args.kontrollera:
        avvikelser = []
        try:
            if export != incheckad:
                avvikelser.append('EXPORT_v57.json')
            for namn in sorted(os.listdir(ut_katalog)):
                if not os.path.exists(os.path.join(HAR, namn)) or sha256_fil(os.path.join(HAR, namn)) != sha256_fil(
                        os.path.join(ut_katalog, namn)):
                    avvikelser.append(namn)
            if export['last']:
                for namn in PUBLICERADE:
                    if not os.path.exists(os.path.join(SOURCES57, namn)) or sha256_fil(os.path.join(SOURCES57, namn)) != sha256_fil(
                            os.path.join(ut_katalog, namn)):
                        avvikelser.append('quality/sources/ediel-regelmatris-v57/' + namn)
        finally:
            shutil.rmtree(ut_katalog, ignore_errors=True)
        if avvikelser:
            print('FEL: ombygget avviker från de incheckade filerna: ' + ', '.join(sorted(set(avvikelser))), file=sys.stderr)
            return 1
        print('ombygget är identiskt med de incheckade filerna (last: %s)' % ('true' if export['last'] else 'false'))
        return 0
    if export['last']:
        os.makedirs(SOURCES57, exist_ok=True)
        for namn in PUBLICERADE:
            shutil.copyfile(os.path.join(ut_katalog, namn), os.path.join(SOURCES57, namn))
        print('låst export lagd under quality/sources/ediel-regelmatris-v57/')
    print('rader v57:', len(ut), '| nya:', len(nya), '| utanför:', len(utanfor), '| ändringsposter:', len(logg.poster))
    return 0


def skriv_alla(tmp, args, ut, utanfor, logg, K, export56, nya, luckor_sha):
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v57.jsonl.gz'), ut)
    skriv_jsonl_gz(os.path.join(tmp, 'regler_v57_utanfor.jsonl.gz'), utanfor)
    rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
    rader_tsv = ['\t'.join(rubrik)]
    for nr, post in enumerate(logg.poster, start=1):
        rader_tsv.append('\t'.join([str(nr)] + [tsv(post[k]) for k in rubrik[1:]]))
    skriv_text(os.path.join(tmp, 'ANDRINGAR_v57.tsv'), '\n'.join(rader_tsv) + '\n')

    per_fynd_rader = OrderedDict((f, set()) for f in v57_rattelser.FYND)
    per_fynd_poster = Counter()
    for post in logg.poster:
        per_fynd_rader[post['fynd_id']].add(post['rad_id'])
        per_fynd_poster[post['fynd_id']] += 1
    nya_id = [p['id'] for p in nya]
    status = Counter(p['sakerhet'] for p in ut)
    status56 = Counter(p['sakerhet'] for p in ut if p['id'] not in set(nya_id))
    andrade = sorted({post['rad_id'] for post in logg.poster} - set(nya_id))

    meta = OrderedDict([
        ('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v56, omgång 21 (låst, %s)' % export56['versions_id']),
        ('antal', len(ut)), ('fil', 'regler_v57.jsonl.gz'),
        ('format', 'gzip, JSON Lines: en post per rad (samma fält som v56, plus andringar_v57)'),
        ('falt', list(ut[0].keys())),
        ('nya_falt', OrderedDict([('andringar_v57', 'Fynd-id som ändrat eller lagt till raden i omgång 22; detaljer i ANDRINGAR_v57.tsv.')])),
        ('sakerhet', OrderedDict((k, status[k]) for k in sorted(status))),
        ('utanfor', OrderedDict([('antal', len(utanfor)), ('fil', 'regler_v57_utanfor.jsonl.gz'), ('anmarkning', 'oförändrat från v56')])),
        ('nya_rader', len(nya_id)), ('andrade_rader', len(andrade)), ('andringsposter', len(logg.poster)),
    ])
    skriv_text(os.path.join(tmp, 'regler_v57_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')

    k = ['# Kontroll av regelmatris v57 (omgång 22)\n',
         'Rapporten skrivs av `bygg_v57.py`. Den ändras inte för hand. Bygget skriver ingenting om någon kontroll är FEL.\n',
         '## Bas\n',
         'Den låsta v56 (`%s`) under `quality/sources/ediel-regelmatris-v56/`, med sha256 enligt `EXPORT_v56.json`. Bygget kräver att '
         'v56 läst och skriven igen blir byte för byte densamma innan ändringarna i omgång 22 görs.\n' % export56['versions_id'],
         '## Automatiska kontroller\n', '| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|']
    for namn, (besk, traff) in K.items():
        k.append('| `%s` | %s | %d | %s |' % (namn, besk, len(traff), 'OK' if not traff else 'FEL'))
    k.append('\n## Räknetal\n')
    k.append('| Säkerhet | v56 | v57 | Skillnad |\n|---|---|---|---|')
    for s in sorted(set(status) | set(status56)):
        k.append('| %s | %d | %d | %+d |' % (s, status56[s], status[s], status[s] - status56[s]))
    k.append('| **Summa** | **%d** | **%d** | **%+d** |\n' % (len(ut) - len(nya_id), len(ut), len(nya_id)))
    k.append('Nya rader: %d. Ändrade v56-rader: %d. Ändringsposter: %d.\n' % (len(nya_id), len(andrade), len(logg.poster)))
    k.append('## Ändrade rader per fynd\n')
    k.append('| Fynd | Rader | Poster | Åtgärd |\n|---|---|---|---|')
    for f, ids in per_fynd_rader.items():
        k.append('| %s | %d | %d | %s |' % (f, len(ids), per_fynd_poster[f], v57_rattelser.FYND[f]))
    k.append('')
    skriv_text(os.path.join(tmp, 'KONTROLL_v57.md'), '\n'.join(k) + '\n')

    versions_id = 'regelmatris-v57-omg22-' + sha256_fil(os.path.join(tmp, 'regler_v57.jsonl.gz'))[:12]
    last = bool(args.last)
    status_text = 'låst' if last else 'väntar på granskning'
    r = ['# Regelmatris v57 (omgång 22)\n',
         'Omgång 22 bygger på den låsta v56 (`%s`). Den lägger in fältkatalogens 37 avvikande celler '
         '(`quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json`), ägarbesluten M-01 (2026-12-11), Z09B (rättningsplanen '
         'steg 3) och G2-DGI-HOLD (E50), beläggen för M-03, M-04 och M-05 och de öppna frågorna till Svk/Ediel (M-01:s grundfråga och '
         'M-08, varav E22). Källan vinner; det som inte gick att belägga står i `GRANSKNING_v57.md`. Allt är dokumentarbete: ingen '
         'produktionskod, ingen regelgenerering och ingen sändning.\n' % export56['versions_id'],
         'Versions-id: `%s`. Status: **%s** (`last: %s` i `EXPORT_v57.json`). Alla automatiska kontroller: **OK** (se `KONTROLL_v57.md`).\n'
         % (versions_id, status_text, 'true' if last else 'false'),
         '## Filer\n', '| Fil | Innehåll |\n|---|---|',
         '| `regler_v57.jsonl.gz` | Matrisen, en post per rad (%d rader). Samma fält som v56 plus `andringar_v57`. |' % len(ut),
         '| `regler_v57_utanfor.jsonl.gz` | Arkivet UTANFÖR (%d rader), oförändrat från v56. |' % len(utanfor),
         '| `regler_v57_meta.json` | Metadata och fältbeskrivning. |',
         '| `ANDRINGAR_v57.tsv` | En ändringspost per rad och fält med fynd-id, före, efter, motiv, källa och citat (%d poster). |' % len(logg.poster),
         '| `KONTROLL_v57.md` | De automatiska kontrollerna och räknetalen. |',
         '| `GRANSKNING_v57.md` | Diffrapporten: varje ändrad rad med källa, källdokumentens sha256 och citatkontrollen. Skrivs för hand. |',
         '| `EXPORT_v57.json` | Export med versions-id, bas och sha256 per fil. |',
         '| `bygg_v57.py`, `v57_rattelser.py` | Bygget med kontrollerna och ändringarna i omgång 22. |\n',
         'Bygg om från repots rot: `python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py`; '
         '`--kontrollera` bygger till en temporär katalog och jämför med de incheckade filerna (prövas av '
         '`__tests__/ediel-regelmatris-v57-export.test.ts`). `--last` märker exporten `last: true` och lägger den under '
         '`quality/sources/ediel-regelmatris-v57/`. v57 importerar inga v55- eller v56-skript; basen är den låsta v56-filen.\n',
         'Regelgeneratorn körs inte mot v57 i denna omgång och `lib/ediel/rules` är oförändrad; det görs i ett eget steg efter två granskare.\n',
         '## Ändrade rader per fynd\n', '| Fynd | Rader | Poster | Åtgärd |\n|---|---|---|---|']
    for f, ids in per_fynd_rader.items():
        r.append('| %s | %d | %d | %s |' % (f, len(ids), per_fynd_poster[f], v57_rattelser.FYND[f]))
    r.append('')
    skriv_text(os.path.join(tmp, 'README.md'), '\n'.join(r) + '\n')

    filer = OrderedDict()
    for namn in ('regler_v57.jsonl.gz', 'regler_v57_utanfor.jsonl.gz', 'regler_v57_meta.json', 'ANDRINGAR_v57.tsv', 'KONTROLL_v57.md',
                 'README.md') + HANDSKRIVNA + SKRIPT:
        sokvag = os.path.join(HAR, namn) if namn in HANDSKRIVNA or namn in SKRIPT else os.path.join(tmp, namn)
        kräv(os.path.exists(sokvag), 'fil saknas: ' + namn)
        filer[namn] = OrderedDict([('sha256', sha256_fil(sokvag)), ('byte', os.path.getsize(sokvag))])
    filer['regler_v57.jsonl.gz']['rader'] = len(ut)
    filer['regler_v57_utanfor.jsonl.gz']['rader'] = len(utanfor)
    filer['ANDRINGAR_v57.tsv']['rader'] = len(logg.poster)
    export = OrderedDict([
        ('versions_id', versions_id), ('version', VERSION), ('skapad', DATUM), ('last', last), ('status', status_text),
        ('kalla', OrderedDict([
            ('bas', OrderedDict([('versions_id', export56['versions_id']),
                                 ('fil', 'quality/sources/ediel-regelmatris-v56/regler_v56.jsonl.gz'),
                                 ('sha256', export56['filer']['regler_v56.jsonl.gz']['sha256'])])),
            ('faltkatalog', OrderedDict([('fil', 'quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json'),
                                         ('sha256', luckor_sha)])),
            ('fynd', ['fältkatalogens luckor v57 (37 celler, kalla matris-logg)',
                      'rattningsplan-2026-12-07/MOTSAGELSER.md (M-01, M-03, M-04, M-05, M-06, M-07, M-08)',
                      'ägarbesluten M-01 (2026-12-11), Z09B (rättningsplanen steg 3) och G2-DGI-HOLD (E50)']),
            ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py [--kontrollera] [--last]'),
        ])),
        ('filer', filer),
        ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in K.items())),
        ('kontroller_ok', True),
        ('facit', OrderedDict([
            ('fil', 'regler_v57.jsonl.gz'), ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
            ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
            ('regel', 'Som v56: generatorn läser bara filerna ovan, kontrollerar sha256 och kräver last: true.'),
        ])),
    ])
    skriv_text(os.path.join(tmp, 'EXPORT_v57.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e, file=sys.stderr)
        sys.exit(2)
