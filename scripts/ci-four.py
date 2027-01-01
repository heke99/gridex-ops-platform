"""Measure four clean local stacks. No release attestations."""
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import sys
import time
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


CATALOG = 'scripts/ediel-requested-change-native.test.ts'
INCIDENT = 'scripts/ediel-fresh-business-incident-native.test.ts'
POST = 'post-browser genuine native receipt retains exactly two incidents, immutable accepted ACK, held plans and zero market/outbox mutations'


def junit(path, phase='normal'):
    report = ET.parse(path).getroot()
    names = {}
    check(report.tag == 'testsuites', 'junit')
    total = 0
    for suite in report:
        f = suite.attrib['name']
        check(suite.tag == 'testsuite' and f not in names, 'duplicate suite')
        check((f == INCIDENT) == (phase in ('before', 'after')), 'incident phase')
        check((f == CATALOG) == (phase == 'catalog'), 'catalog phase')
        names[f] = []
        cases = suite.findall('testcase')
        for case in cases:
            title = case.attrib['name']
            waiting = (phase == 'before' and title == POST) or (phase == 'after' and title != POST)
            check(case.get('classname') == f and all(c.tag in ('system-out','system-err','skipped') for c in case), 'case failed')
            check(waiting == (case.find('skipped') is not None), 'wrong phase or skip')
            if not waiting:
                names[f].append(digest(title))
        check(len(cases) == int(suite.attrib['tests']), 'suite count')
        check(int(suite.attrib['skipped']) == len(cases)-len(names[f]), 'skipped count')
        check(all(suite.get(k) == '0' for k in ('errors','failures')), 'suite status')
        if f == INCIDENT:
            check(sorted(digest(c.attrib['name']) for c in cases) == sorted(NAMES[f]), 'incident catalog')
        total += len(cases)
    check(int(report.attrib['tests']) == total, 'xml count')
    return names


def read_part(part):
    ids, names = [], {}
    files = groups()[part-1]
    phases = (['catalog'] if CATALOG in files else []) + ['normal']
    if INCIDENT in files:
        phases.extend(['before', 'after'])
    for phase in phases:
        base = Path(os.environ['RUNNER_TEMP']) / phase
        current = junit(base.with_suffix('.xml'), phase)
        passed = json.loads(base.with_suffix('.json').read_text())
        check(len(passed) == sum(map(len,current.values())), 'phase count')
        ids.extend(passed)
        for f, titles in current.items():
            names.setdefault(f, []).extend(titles)
    return names, ids


def wait_ports():
    # A reservation cannot evict an existing outgoing connection or TIME_WAIT.
    # Probe the same wildcard binds Docker needs, without opening a listener.
    for attempt in range(91):
        for port in (54321, 54322):
            try:
                with socket.socket() as probe:
                    probe.bind(('0.0.0.0', port))
            except OSError as exc:
                if exc.errno != errno.EADDRINUSE:
                    raise
                if attempt == 90:
                    raise TimeoutError(f'local stack port {port} still occupied') from None
                if attempt == 0:
                    print(f'Waiting for local stack port {port}', file=sys.stderr)
                time.sleep(1)
                break
        else:
            return


def run():
    mode, arg = sys.argv[1:]
    if mode == 'ports':
        wait_ports()
        return
    if mode == 'files':
        print(*(f for f in groups()[int(arg)-1] if f not in (INCIDENT, CATALOG)), sep='\n')
        return
    key = [os.environ[k] for k in ['PROOF_SHA','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT']]
    if mode == 'save':
        part = int(arg)
        names, ids = read_part(part)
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
