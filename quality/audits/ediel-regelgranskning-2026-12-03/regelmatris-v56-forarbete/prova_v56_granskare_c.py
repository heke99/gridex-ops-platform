"""Provar rättelserna i v56_granskare_c.py mot den låsta regelmatrisen v55, utan att ändra den.

    python3 -I prova_v56_granskare_c.py               # prövar och skriver ANDRINGAR_v56_granskare_c.tsv
    python3 -I prova_v56_granskare_c.py --kontrollera # prövar och jämför med den incheckade filen; skriver ingenting

Prövningen kräver att
- indata är den låsta v55 (sha256 nedan),
- varje kontroll i v56_granskare_c.kontroller() har träffar före och är tom efter rättelserna,
- bara de rader som rättelserna avser ändras, och varje ändrat fält har en post i ändringsloggen,
- v55:s egna kontroller för E2SE6A och mottagning inte får nya träffar.
"""
import sys

sys.dont_write_bytecode = True

import copy  # noqa: E402
import csv  # noqa: E402
import gzip  # noqa: E402
import hashlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402

HAR = os.path.dirname(os.path.abspath(__file__))
V55 = os.path.join(os.path.dirname(HAR), 'regelmatris-v55')
sys.path.insert(0, V55)
sys.path.insert(0, HAR)

import v55_gemensamt as g  # noqa: E402
import v56_granskare_c as c  # noqa: E402

LAST_V55 = ('regler_v55.jsonl.gz', '76d5b350e06eeb5223b0a71fb393916c9b1397afd9a803efb06fef4753976714')
UTFIL = os.path.join(HAR, 'ANDRINGAR_v56_granskare_c.tsv')
BERORDA = set(c.MOTTAG_RADER) | {c.SANDRAD, c.BYGG_MOTTAG, c.FT08} | set(c.C5_FACIT)


def las_v55():
    sokvag = os.path.join(V55, LAST_V55[0])
    with open(sokvag, 'rb') as f:
        data = f.read()
    sha = hashlib.sha256(data).hexdigest()
    g.kräv(sha == LAST_V55[1], 'indata är inte den låsta v55: sha256 %s' % sha)
    return [json.loads(rad) for rad in gzip.decompress(data).decode('utf-8').splitlines() if rad.strip()]


def falt_skillnader(fore, efter):
    ut = []
    for nyckel in sorted(set(fore) | set(efter)):
        if nyckel == 'kolumner':
            a, b = fore.get(nyckel) or {}, efter.get(nyckel) or {}
            ut += ['kolumner.' + k for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]
        elif nyckel != 'andringar_v55' and fore.get(nyckel) != efter.get(nyckel):
            ut.append(nyckel)
    return ut


def tsv(poster):
    buf = io.StringIO()
    w = csv.writer(buf, delimiter='\t', lineterminator='\n')
    w.writerow(['nr', 'rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat'])
    for nr, p in enumerate(poster, 1):
        w.writerow([nr] + [p[k] if p[k] is not None else '' for k in ('rad_id', 'fynd_id', 'falt', 'fore', 'efter', 'motiv', 'kalla', 'citat')])
    return buf.getvalue()


def main(argv):
    kontrollera = '--kontrollera' in argv
    fore = las_v55()
    efter = copy.deepcopy(fore)
    c.registrera_kallor(g.K)

    k_fore = c.kontroller(fore)
    logg = g.Logg()
    c.kor(efter, logg, g.kräv)
    k_efter = c.kontroller(efter)

    fel = []
    for namn in k_fore:
        print('kontroll %-34s före: %2d  efter: %d  %s' % (namn, len(k_fore[namn]), len(k_efter[namn]), ', '.join(k_fore[namn])))
        if not k_fore[namn]:
            fel.append('%s hittar inget i v55, så den prövar inte rättelsen' % namn)
        if k_efter[namn]:
            fel.append('%s har träffar efter rättelserna: %s' % (namn, ', '.join(k_efter[namn])))

    loggade = {(p['rad_id'], p['falt']) for p in logg.poster}
    andrade = set()
    for a, b in zip(fore, efter):
        g.kräv(a['id'] == b['id'], 'radordningen ändrades')
        for f in falt_skillnader(a, b):
            andrade.add((a['id'], f))
    if {i for i, _ in andrade} - BERORDA:
        fel.append('rader utanför rättelserna ändrades: %s' % sorted({i for i, _ in andrade} - BERORDA))
    if andrade != loggade:
        fel.append('ändrade fält utan post eller post utan ändring: %s' % sorted(andrade ^ loggade))

    # v55:s egna kontroller för samma fel får inga nya träffar.
    def v55_e2se6a(rader):
        import re
        return sorted(p['id'] for p in rader if p['sakerhet'] not in ('INFO', 'PROV')
                      and not (p['giltig_till'] and p['giltig_till'] <= '2027-04-14')
                      and re.search(r'Aktuell svensk elprofil E2SE6A|E2SE6A i aktuell svensk elprofil|'
                                    r'[Ss]vensk elprofil E2SE6A(?! till| enligt 26\.A)', g.radtext(p)))
    if set(v55_e2se6a(efter)) - set(v55_e2se6a(fore)):
        fel.append('aktuell_profil_e2se6a_efter_overgang får nya träffar')

    print('ändrade rader: %d, ändrade fält: %d, poster: %d' % (len({i for i, _ in andrade}), len(andrade), len(logg.poster)))
    if fel:
        for f in fel:
            print('FEL:', f, file=sys.stderr)
        return 1

    text = tsv(logg.poster)
    if kontrollera:
        with open(UTFIL, encoding='utf-8') as f:
            if f.read() != text:
                print('FEL: %s skiljer sig från prövningen' % os.path.basename(UTFIL), file=sys.stderr)
                return 1
        print('prövningen är identisk med %s' % os.path.basename(UTFIL))
        return 0
    with open(UTFIL, 'w', encoding='utf-8') as f:
        f.write(text)
    print('skrev', os.path.basename(UTFIL))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
