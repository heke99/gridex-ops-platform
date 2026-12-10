#!/usr/bin/env python3
"""Bygger regelmatris v57 (omgång 22) ur regelmatris v56.

Omgång 22 rättar två punkter som stod kvar efter omgång 21:

- U-1: tio rader med bara 26.A som källa som beskrev både E2SE6A och E2SE7A för fält 312.
  26.A-delen gäller till och med 2027-03-31; 27.A-delen täcks redan av befintliga 27.A-rader,
  som raden hänvisar till.
- U-2: fem rader med bara 26.A som källa vars regel enligt texten gäller i båda utgåvorna.
  Matrisens egna 26.A- och 27.A-rader för de berörda fälten jämförs; är de lika får raden
  utgåvan "26.A r4 + 27.A r1" med 27.A-belägg.
- F316-R och F316-D: fält 316 med "Ingen kontroll, varken om fältet finns eller saknas" i
  andra huvudtyper än Z14/Z15 (M2/N02 och A-3 rättade Z14/Z15). R-fält får M2:s text och
  D-fält N04:s text. Fält som inte används i varianten (utelämna, falskt D, register 2+,
  O-kopia) ger aldrig avvisning (N05) och ändras inte.

Deterministiskt; indatas sha256 kontrolleras; utdata skrivs bara när alla kontroller är OK.

    python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py
"""
import argparse
import json
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, OrderedDict

sys.dont_write_bytecode = True
HAR = os.path.dirname(os.path.abspath(__file__))
GRANSKNING = os.path.dirname(HAR)
sys.path.insert(0, os.path.join(GRANSKNING, 'regelmatris-v56'))
from bygg_v56 import (Fel, kräv, sha256_fil, las_jsonl_gz, skriv_jsonl_gz, skriv_text, hamta, satt,  # noqa: E402
                      textfalt, radtext, tsv, jamfor_pf, a6_urval, GAMMAL_316, NY_316, K as K56)

VERSION = 'regelmatris v57, omgång 22'
DATUM = '2026-12-10'
INDATA = OrderedDict([
    ('v56', ('regelmatris-v56/regler_v56.jsonl.gz', 'df1bb6f05fd6be16d2fa1c0ff8700c3cdac530542f232655d9b6949ed43e5606')),
    ('v56_utanfor', ('regelmatris-v56/regler_v56_utanfor.jsonl.gz',
                     '65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630')),
])
FYND = ['U-1', 'U-2', 'F316-R', 'F316-D']

K = dict(K56)
K['N04'] = ('P 26.A r4 och P 27.A r1 Bilaga 4 s. 121 (som N04 i omgång 20)',
            '"Gråmarkerade fält behöver inte kontrolleras (oavsett om de finns med eller inte i mottaget meddelande)."')

NY_316_D = ('Kontroll frivillig (Bil. 4 s. 121: gråmarkerat fält behöver inte kontrolleras, oavsett om det finns med eller inte). '
            'Ouppfyllt villkor: medskickat fält ger ingen negativ APERAK. Uppfyllt villkor: saknat fält 316 får ge ERC 41 och '
            'felaktigt innehåll ERC 42, med A904 316; positiv APERAK är också tillåten.')

# U-1: (rad, [(gammal text, ny text)], hänvisning till 27.A-raden)
E312_ANGE = ('Ange E2SE6A i 26.A. Från 1 april 2027 används E2SE7A för 27.A i svensk el.', 'Ange E2SE6A i 26.A.')
U1 = OrderedDict([
    ('P-DE-043-16', ([(' Från 27.A:s giltighetsdag 1 april 2027 skrivs E2SE7A.', ''),
                      ('E2SE6A (el), E2SE6B (naturgas). 27.A: E2SE7A (el)', 'E2SE6A (el), E2SE6B (naturgas)')],
                     'P27-R1-312-PROFILE och P27-PF-Z01L-312 med flera (en per undertyp)')),
    ('P-DE-099-16', ([(' Från 27.A:s giltighetsdag 1 april 2027 skrivs E2SE7A.', ''),
                      ('E2SE6A (el), E2SE6B (naturgas). 27.A: E2SE7A (el)', 'E2SE6A (el), E2SE6B (naturgas)')],
                     'P27-AP-UNH0057 och V55-D35-KVITTENS-APERAK-SAND')),
    ('Z03C-F-312', ([('E2SE6A för 26.A el och E2SE7A från svensk 27.A:s giltiga datum.', 'E2SE6A för 26.A el.')],
                    'P27-PF-Z03C-312')),
    ('Z04C-F-312', ([('E2SE6A för 26.A el och E2SE7A från svensk 27.A:s giltiga datum.', 'E2SE6A för 26.A el.')],
                    'P27-PF-Z04C-312')),
    ('Z09B-F-312', ([('Ange E2SE6A från tillämplig 26.A eller E2SE7A från tillämplig 27.A för svensk el.',
                      'Ange E2SE6A från tillämplig 26.A för svensk el.')], 'P27-PF-Z09B-312')),
    ('AP-PRODAT-UNH0057', ([(' Profilbytet 1 april 2027 och den tekniska övergången följs separat enligt BD-01 och VD-02.', '')],
                           'P27-AP-UNH0057 och V55-D35-KVITTENS-APERAK-SAND')),
    ('Z15V-F-312', ([E312_ANGE], 'P27-PF-Z15V-312')),
    ('Z15VH-F-312', ([E312_ANGE], 'P27-PF-Z15VH-312')),
    ('Z15C-F-312', ([E312_ANGE], 'P27-PF-Z15C-312')),
    ('Z18V-F-312', ([E312_ANGE], 'P27-PF-Z18V-312')),
])
U2 = OrderedDict([
    ('RP-06', [('Z03C', '223'), ('Z04C', '223'), ('Z05C', '223')]),
    ('Z09FG-F-REQUEST', [('Z09F', '217'), ('Z09F', '223')]),
    ('E34-SUPPLIER-BANKRUPTCY-SEPARATE-SVAR', [('Z06E', '223'), ('Z09E', '223')]),
    ('V43-S02-F07', [('Z04D', '213'), ('Z10M', '213')]),
    ('V49-PRO-R-FORM-G', [('Z13V', '223'), ('Z13V', '311')]),
])


class Logg:
    def __init__(self):
        self.poster = []

    def andra(self, rad, falt, nytt, fynd, motiv, kalla_nyckel):
        gammalt = hamta(rad, falt)
        if gammalt == nytt:
            return False
        kalla, citat = K[kalla_nyckel]
        self.poster.append(OrderedDict([('rad_id', rad['id']), ('fynd_id', fynd), ('falt', falt), ('fore', gammalt),
                                        ('efter', nytt), ('motiv', motiv), ('kalla', kalla), ('citat', citat)]))
        satt(rad, falt, nytt)
        if fynd not in rad['andringar_v57']:
            rad['andringar_v57'].append(fynd)
        return True


def status_316(p):
    k = p['kolumner']
    s = (k.get('Tillämpad status') or k.get('Status') or k.get('Sändkrav för varianten') or '').strip()
    if s in ('R', 'D→R') or s.startswith('R ·'):
        return 'R'
    if not s and (re.search(r'Fält 316 [^:]*: R;', p['regel'])
                  or p['regel'].startswith('Ange landskod i elanvändarens obligatoriska NAD+UD')):
        return 'R'
    if not s and re.search(r'Fält 316 [^:]*: D;', p['regel']):
        return 'D'
    return 'används inte: ' + (s or p['regel'][:40])


def u1(idx, logg):
    motiv = ('U-1: raden har bara 26.A som källa men beskrev också 27.A-profilen (E2SE7A). 26.A-delen gäller till och med '
             '2027-03-31; 27.A-delen täcks av %s, som har 27.A-källa.')
    for rid, (byten, hanvisning) in U1.items():
        p = idx[rid]
        m = motiv % hanvisning
        antal = 0
        for gammal, ny in byten:
            for f in textfalt(p):
                v = hamta(p, f)
                if isinstance(v, str) and gammal in v:
                    antal += logg.andra(p, f, v.replace(gammal, ny), 'U-1', m, 'P27_312')
        kräv(antal > 0, 'U-1: ingen ändring i ' + rid)
        if p['kolumner'].get('Kodvärden') == 'E2SE7A':
            logg.andra(p, 'kolumner.Kodvärden', 'E2SE6A', 'U-1', m, 'P27_312')
        logg.andra(p, 'regel', p['regel'].rstrip() + ' Efterföljande period (från 2027-04-01): ' + hanvisning + '.', 'U-1', m, 'P27_312')
        logg.andra(p, 'giltig_till', '2027-03-31', 'U-1', m, 'P27_312')
        logg.andra(p, 'utgava', '26.A r4', 'U-1', m, 'P27_312')
    return list(U1)


def u2(idx, logg):
    ut = []
    for rid, krav in U2.items():
        p = idx[rid]
        motparter = [(v, f, jamfor_pf(idx, v, f)) for v, f in krav]
        kräv(all(b for _, _, b in motparter), 'U-2: jämförelsen håller inte för %s: %s' % (
            rid, [(v, f) for v, f, b in motparter if not b]))
        motiv = ('U-2: raden har bara 26.A som källa men regeln gäller enligt texten i båda utgåvorna. Matrisens egna 26.A- och '
                 '27.A-rader för %s är jämförda (tryckt status, sändkrav och format) och lika; 27.A-beläggen läggs till.'
                 % ', '.join('fält %s i %s' % (f, v) for v, f, _ in motparter))
        sida = '; '.join('P 27.A r1 enligt %s' % b['id'] for _, _, b in motparter)
        citat = ' | '.join('P 27.A r1 (%s): %s Jämförelse i omgång 22: tryckt status, sändkrav och format för fält %s i %s är lika '
                           'i PF-%s-%s och %s.' % (b['id'], b['kalla_citat'][:300].rstrip(), f, v, v, f, b['id'])
                           for v, f, b in motparter)
        logg.andra(p, 'kalla_sida', (p['kalla_sida'] + '; ' if p['kalla_sida'] else '') + sida, 'U-2', motiv, 'GILTIG')
        logg.andra(p, 'kalla_citat', p['kalla_citat'] + ' | ' + citat, 'U-2', motiv, 'GILTIG')
        logg.andra(p, 'utgava', '26.A r4 + 27.A r1', 'U-2', motiv, 'GILTIG')
        ut.append(rid)
    return ut


def f316(rader, logg):
    motiv_r = ('F316-R: fält 316 är gråmarkerat i Bilaga 4 och R i varianten. "Behöver inte kontrolleras" gör kontrollen frivillig '
               'men förbjuder den inte; samma rättelse som M2/N02 och A-3 i Z14/Z15.')
    motiv_d = ('F316-D: fält 316 är gråmarkerat i Bilaga 4 och D i varianten. Kontrollen är frivillig; ouppfyllt villkor ger ingen '
               'negativ APERAK, uppfyllt villkor tillåter 41/42 med A904 316 (som N04).')
    utfall = OrderedDict([('R', []), ('D', []), ('lämnade', Counter())])
    for p in rader:
        if str(p['falt']) != '316' or p['sakerhet'] == 'INFO' or GAMMAL_316 not in radtext(p):
            continue
        s = status_316(p)
        if s in ('R', 'D'):
            ny, fynd, motiv, kalla = (NY_316, 'F316-R', motiv_r, 'BIL4') if s == 'R' else (NY_316_D, 'F316-D', motiv_d, 'N04')
            for f in textfalt(p):
                v = hamta(p, f)
                if isinstance(v, str) and GAMMAL_316 in v:
                    logg.andra(p, f, v.replace(GAMMAL_316, ny), fynd, motiv, kalla)
            utfall[s].append(p['id'])
        else:
            utfall['lämnade'][s] += 1
    kräv(len(utfall['R']) == 164 and len(utfall['D']) == 6, 'F316: väntade 164 R och 6 D, fick %d och %d' % (
        len(utfall['R']), len(utfall['D'])))
    return utfall


def kontroller(rader, utanfor, logg, v56_antal):
    K_ = OrderedDict()
    ids = [p['id'] for p in rader] + [p['id'] for p in utanfor]
    K_['unika_id'] = ('samma id mer än en gång i v57 och arkivet', [i for i, n in Counter(ids).items() if n > 1])
    K_['radantal'] = ('v57 har samma antal rader som v56', [] if len(rader) == v56_antal else [str(len(rader))])
    K_['inga_omojliga_intervall'] = ('giltig_fran > giltig_till', [p['id'] for p in rader if p['giltig_fran'] and p['giltig_till']
                                                                   and p['giltig_fran'] > p['giltig_till']])
    K_['inga_26A_utan_slutdatum'] = ('utgava "26.A r4" utan slutdatum 2027-03-31 eller tidigare',
                                     [p['id'] for p in rader if p['utgava'] == '26.A r4' and not (p['giltig_till'] and p['giltig_till'] <= '2027-03-31')])
    idx = {p['id']: p for p in rader}
    K_['u1_en_period_per_rad'] = ('U-1-rad som slutar 2027-03-31 men nämner E2SE7A i regel, förväntat beteende eller testfall',
                                  [i for i in U1 if 'E2SE7A' in idx[i]['regel'] + idx[i]['forvantat_beteende'] + idx[i]['testfall']
                                   or idx[i]['giltig_till'] != '2027-03-31'])
    K_['u1_hanvisning_finns'] = ('U-1-rad hänvisar till en 27.A-rad som inte finns',
                                 [i for i in U1 for h in re.findall(r'P27-[A-Z0-9-]+|V55-[A-Z0-9-]+', U1[i][1]) if h not in idx])
    K_['u2_belagd'] = ('U-2-rad utan utgåvan "26.A r4 + 27.A r1" och 27.A-jämförelse',
                       [i for i in U2 if idx[i]['utgava'] != '26.A r4 + 27.A r1' or 'Jämförelse i omgång 22' not in idx[i]['kalla_citat']])
    urval, undantag = a6_urval(rader)
    K_['a6_bara_26A_utan_slutdatum'] = ('rad med bara 26.A som källa utan utgåva och slutdatum, inklusive undantagen från omgång 21',
                                        [p['id'] for p in urval] + undantag)
    K_['f316_r_d_ingen_kontroll'] = ('fält 316 (R eller D, inte INFO) med "Ingen kontroll, varken …"',
                                     [p['id'] for p in rader if str(p['falt']) == '316' and p['sakerhet'] != 'INFO'
                                      and GAMMAL_316 in radtext(p) and status_316(p) in ('R', 'D')])
    K_['f316_d_utan_villkor'] = ('D-rad för fält 316 som tillåter 41 utan villkoret',
                                 [p['id'] for p in rader if 'F316-D' in p['andringar_v57'] and NY_316 in radtext(p)])
    med_post = {post['rad_id'] for post in logg.poster}
    K_['varje_andring_har_post'] = ('rad med andringar_v57 utan ändringspost', [p['id'] for p in rader if p['andringar_v57'] and p['id'] not in med_post])
    K_['varje_post_har_kalla'] = ('ändringspost utan källa, citat, motiv eller fynd',
                                  [x['rad_id'] for x in logg.poster if not (x['kalla'] and x['citat'] and x['motiv'] and x['fynd_id'])])
    return K_


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--kalla', default=GRANSKNING)
    ap.add_argument('--ut', default=HAR)
    ap.add_argument('--last', action='store_true')
    args = ap.parse_args()
    indata = OrderedDict()
    for namn, (rel, forv) in INDATA.items():
        sok = os.path.join(args.kalla, rel)
        kräv(os.path.exists(sok), 'indata saknas: ' + rel)
        sha = sha256_fil(sok)
        kräv(sha == forv, 'fel sha256 för %s: %s' % (rel, sha))
        indata[namn] = (rel, sok, sha)
    rader = las_jsonl_gz(indata['v56'][1])
    utanfor = las_jsonl_gz(indata['v56_utanfor'][1])
    fore_status = Counter(p['sakerhet'] for p in rader)
    for p in rader:
        p['andringar_v57'] = []
    idx = {p['id']: p for p in rader}
    logg = Logg()
    res = OrderedDict([('U-1', u1(idx, logg)), ('U-2', u2(idx, logg))])
    f = f316(rader, logg)
    res['F316-R'], res['F316-D'] = f['R'], f['D']
    kontr = kontroller(rader, utanfor, logg, len(idx))
    for namn, (_, t) in kontr.items():
        print('kontroll', namn, 'OK' if not t else 'FEL %d: %s' % (len(t), ', '.join(t[:5])))
    if any(t for _, t in kontr.values()):
        print('minst en kontroll FEL; ingenting skrivs')
        return 1

    ut_katalog = os.path.abspath(args.ut)
    tmp = tempfile.mkdtemp(prefix='.bygg_v57_', dir=os.path.dirname(ut_katalog))
    try:
        skriv_jsonl_gz(os.path.join(tmp, 'regler_v57.jsonl.gz'), rader)
        skriv_jsonl_gz(os.path.join(tmp, 'regler_v57_utanfor.jsonl.gz'), utanfor)
        rubrik = ['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat']
        rt = ['\t'.join(rubrik)] + ['\t'.join([str(n)] + [tsv(x[k]) for k in rubrik[1:]]) for n, x in enumerate(logg.poster, 1)]
        skriv_text(os.path.join(tmp, 'ANDRINGAR_v57.tsv'), '\n'.join(rt) + '\n')
        efter = Counter(p['sakerhet'] for p in rader)
        meta = OrderedDict([('version', VERSION), ('skapad', DATUM), ('bas', 'regelmatris v56, omgång 21'), ('antal', len(rader)),
                            ('fil', 'regler_v57.jsonl.gz'), ('nya_falt', {'andringar_v57': 'Fynd-id (U-1, U-2, F316-R, F316-D) i omgång 22.'}),
                            ('sakerhet', OrderedDict(sorted(efter.items()))), ('utanfor', {'antal': len(utanfor), 'andrat': 'nej'}),
                            ('andringsposter', len(logg.poster))])
        skriv_text(os.path.join(tmp, 'regler_v57_meta.json'), json.dumps(meta, ensure_ascii=False, indent=1) + '\n')
        per_rad, per_post = {x: set() for x in FYND}, Counter()
        for x in logg.poster:
            per_rad[x['fynd_id']].add(x['rad_id'])
            per_post[x['fynd_id']] += 1
        k = ['# Kontroll av regelmatris v57 (omgång 22)\n',
             'Rapporten skrivs av `bygg_v57.py`. Bygget skriver ingenting om någon kontroll är FEL.\n',
             '## Indata\n', '| Fil | sha256 |\n|---|---|'] + ['| `%s` | `%s` |' % (rel, sha) for rel, _, sha in indata.values()]
        k += ['\n## Automatiska kontroller\n', '| Kontroll | Villkor för fel | Antal fel | Utfall |\n|---|---|---|---|']
        k += ['| `%s` | %s | %d | %s |' % (n, b, len(t), 'OK' if not t else 'FEL') for n, (b, t) in kontr.items()]
        k += ['\nSamlat utfall: **alla kontroller OK**.\n', '## Räknetal\n', '| Säkerhet | v56 | v57 |\n|---|---|---|']
        k += ['| %s | %d | %d |' % (s, fore_status[s], efter[s]) for s in sorted(set(fore_status) | set(efter))]
        k += ['\n## Ändrade rader per fynd\n', '| Fynd | Rader | Poster |\n|---|---|---|']
        k += ['| %s | %d | %d |' % (x, len(per_rad[x]), per_post[x]) for x in FYND]
        k += ['| **Unika rader** | **%d** | **%d** |\n' % (len({x['rad_id'] for x in logg.poster}), len(logg.poster))]
        k += ['## Fält 316 som inte ändrats\n',
              'Raderna har kvar "Ingen kontroll, varken om fältet finns eller saknas", eftersom fältet inte används i varianten och '
              'därför aldrig ger avvisning (N05):\n', '| Status | Rader |\n|---|---|']
        k += ['| %s | %d |' % (s, n) for s, n in sorted(f['lämnade'].items())]
        k += ['\n## U-1 och U-2\n', '| Rad | Fynd | Åtgärd |\n|---|---|---|']
        k += ['| `%s` | U-1 | slutar 2027-03-31; efterföljande period: %s |' % (i, U1[i][1]) for i in U1]
        k += ['| `%s` | U-2 | båda utgåvorna; jämförda fält: %s |' % (i, ', '.join('%s %s' % vf for vf in U2[i])) for i in U2]
        skriv_text(os.path.join(tmp, 'KONTROLL_v57.md'), '\n'.join(k) + '\n')
        shutil.copyfile(os.path.join(HAR, 'README.md'), os.path.join(tmp, 'README.md'))
        shutil.copyfile(os.path.abspath(__file__), os.path.join(tmp, 'bygg_v57.py'))
        filer = OrderedDict()
        for namn, antal in [('regler_v57.jsonl.gz', len(rader)), ('regler_v57_utanfor.jsonl.gz', len(utanfor)),
                            ('regler_v57_meta.json', None), ('ANDRINGAR_v57.tsv', len(logg.poster)), ('KONTROLL_v57.md', None),
                            ('README.md', None), ('bygg_v57.py', None)]:
            sok = os.path.join(tmp, namn)
            e = OrderedDict([('sha256', sha256_fil(sok)), ('byte', os.path.getsize(sok))])
            if antal is not None:
                e['rader'] = antal
            filer[namn] = e
        export = OrderedDict([
            ('versions_id', 'regelmatris-v57-omg22-' + filer['regler_v57.jsonl.gz']['sha256'][:12]),
            ('version', VERSION), ('skapad', DATUM), ('last', bool(args.last)),
            ('status', 'låst' if args.last else 'väntar på granskning'),
            ('kalla', OrderedDict([('bas', 'regelmatris v56, omgång 21'),
                                   ('fynd', ['undantagen i A-6 (KONTROLL_v56.md)', 'fält 316 utanför Z14/Z15 (granskare A, A-3)']),
                                   ('indata', OrderedDict((n, OrderedDict([('fil', r), ('sha256', s)])) for n, (r, _, s) in indata.items())),
                                   ('bygge', 'python3 -I quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v57/bygg_v57.py [--last]')])),
            ('filer', filer), ('kontroller', OrderedDict((n, len(t)) for n, (_, t) in kontr.items())), ('kontroller_ok', True),
            ('facit', OrderedDict([('fil', 'regler_v57.jsonl.gz'), ('ta_med', ['KÄLLA', 'HÄRLEDD', 'BESLUT', 'GRIDEX', 'LUCKA']),
                                   ('ta_inte_med', ['INFO', 'PROV', 'UTANFÖR']),
                                   ('regel', 'Som i v55: generatorn läser bara filerna ovan, kontrollerar sha256 och kräver last: true.')])),
        ])
        skriv_text(os.path.join(tmp, 'EXPORT_v57.json'), json.dumps(export, ensure_ascii=False, indent=1) + '\n')
        for namn in sorted(os.listdir(tmp)):
            os.replace(os.path.join(tmp, namn), os.path.join(ut_katalog, namn))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print('versions_id:', export['versions_id'])
    print('rader v57:', len(rader), '| ändringsposter:', len(logg.poster))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Fel as e:
        print('FEL:', e)
        sys.exit(1)
