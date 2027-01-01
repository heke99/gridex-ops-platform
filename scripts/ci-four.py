"""Measure four clean local stacks. No release attestations."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
PLAN = json.loads((ROOT / 'quality/vaga-20270108/CI-60.json').read_text())
NAMES = json.loads((ROOT / 'scripts/ci-four-names.json').read_text())


def check(ok, message):
    if not ok:
        raise ValueError(message)


def groups():
    config = (ROOT / 'scripts/ediel-source-owner-native.config.ts').read_text()
    configured = re.findall(r"'(scripts/[^']+\.test\.ts)'", config.split('include:[')[1].split(']')[0])
    parts = [[item['file'] for item in g['files']] for g in PLAN['groups']]
    paths = sum(parts, [])
    check(len(parts) == 4 and len(paths) == len(set(paths)) == 60, 'partition')
    check(sorted(paths) == sorted(configured) == sorted(NAMES), 'catalog')
    check(sum(map(len, NAMES.values())) == 817, 'case count')
    return parts


def digest(name):
    return hashlib.sha256(name.encode()).hexdigest()


def validate(names, ids, part):
    files = groups()[part-1]
    check(sorted(names) == sorted(files), 'files')
    for f in files:
        check(sorted(names[f]) == sorted(NAMES[f]), 'case titles '+f)
    check(isinstance(ids, list) and all(isinstance(i, str) and i for i in ids), 'case IDs')
    check(len(ids) == len(set(ids)) == sum(len(names[f]) for f in files), 'missing or repeated ID')


def junit(path):
    report = ET.parse(path).getroot()
    names = {}
    check(report.tag == 'testsuites', 'junit')
    for suite in report:
        f = suite.attrib['name']
        check(suite.tag == 'testsuite' and f not in names, 'duplicate suite')
        names[f] = []
        for case in suite.findall('testcase'):
            check(case.get('classname') == f and all(c.tag in ('system-out','system-err') for c in case), 'case failed or skipped')
            names[f].append(digest(case.attrib['name']))
        check(len(names[f]) == int(suite.attrib['tests']), 'suite count')
        check(all(suite.get(k) == '0' for k in ('errors','failures','skipped')), 'suite status')
    check(int(report.attrib['tests']) == sum(map(len, names.values())), 'xml count')
    return names


def run():
    mode, arg = sys.argv[1:]
    if mode == 'files':
        print(*groups()[int(arg)-1], sep='\n')
        return
    key = [os.environ[k] for k in ['PROOF_SHA','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT']]
    if mode == 'save':
        part = int(arg)
        ids = json.loads(Path(os.environ['CASE_IDS']).read_text())
        names = junit(os.environ['CASE_XML'])
        validate(names, ids, part)
        Path(f'part-{part}.json').write_text(json.dumps(dict(key=key, part=part, names=names, ids=ids)))
        return
    check(mode == 'join', 'command')
    folder = Path(arg)
    check(sorted(f.name for f in folder.iterdir()) == [f'part-{i}.json' for i in range(1,5)], 'parts')
    ids = []
    for i in range(1,5):
        row = json.loads((folder / f'part-{i}.json').read_text())
        check(row['key'] == key and row['part'] == i, 'stale receipt')
        validate(row['names'], row['ids'], i)
        ids.extend(row['ids'])
        print(i, len(row['names']), len(row['ids']))
    check(len(ids) == len(set(ids)) == 817, 'total')
    print('60 files, 817 distinct passing cases', *key)


if __name__ == '__main__':
    run()
