#!/usr/bin/env python3
"""Receipts for .github/workflows/native-proofs.yml.

job   <outdir> <sha> <label>       one job's receipt.json from vitest JSON output
merge <artifacts-dir> <sha> <out>  one combined receipt; exits 1 on any failure

Suite status: passed | failed | not_applicable_all_skipped (every test skipped,
no failure, no file error) | not_applicable (classified, with reason) | missing.
Only passed counts as proven; not_applicable is never reported as passed.
"""
import glob
import json
import os
import re
import runpy
import sys
from datetime import datetime, timezone

CLASSIFICATION = '.github/native-proofs-ci.json'
rel = lambda n: n[n.rfind('/scripts/') + 1:] if '/scripts/' in n else n
ANSI = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]')
now = lambda: datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def suite_status(f, tests):
    failed = sum(t['status'] == 'failed' for t in tests)
    passed = sum(t['status'] == 'passed' for t in tests)
    if failed or (f.get('message') or '').strip():
        return 'failed'
    if tests and passed == 0:
        return 'not_applicable_all_skipped'
    return 'passed' if f.get('status') == 'passed' and passed else 'failed'


def local_secrets(redactor):
    """The disposable stack's own keys, so their exact values never reach the log."""
    path = os.path.join(os.environ.get('RUNNER_TEMP', ''), 'native-proofs-status.json')
    if not os.path.isfile(path):
        return []
    return [v.encode() for k, v in json.load(open(path)).items()
            if redactor['sensitive_name'](k) and isinstance(v, str) and len(v) >= 8]


def log_failures(data):
    """Print file, test name and first error line for every red test. Log only: never changes the receipt or the outcome."""
    try:
        redactor = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'gridex-redact-native-evidence.py'))
        secrets = local_secrets(redactor)

        def show(label, text):
            # Redact the whole text first: a cut value would no longer be recognized.
            clean = redactor['scrub'](ANSI.sub('', str(text or '')).encode('utf-8', 'replace'), secrets).decode('utf-8', 'replace')
            line = next((x.strip() for x in clean.splitlines() if x.strip()), '-')
            print(f'{label}: {"".join(c if c.isprintable() else " " for c in line)}'[:300])

        for f in data.get('testResults', []):
            red = [a for a in f.get('assertionResults', []) if a.get('status') == 'failed']
            if not red and not (f.get('message') or '').strip():
                continue
            show('RED FILE', rel(f.get('name', '')))
            for a in red:
                show('  TEST', a.get('fullName'))
                show('  ERROR', next(iter(a.get('failureMessages') or []), ''))
            if not red:
                show('  ERROR', f.get('message'))
    except Exception as exc:  # never print the exception text: it may hold unredacted output
        print(f'RED TESTS: not shown ({type(exc).__name__})')


def job(outdir, sha, label):
    read = lambda n, d: open(os.path.join(outdir, n)).read().strip() if os.path.exists(os.path.join(outdir, n)) else d
    receipt = {'sha': sha, 'job': label, 'started_at': read('started-at', 'unknown'), 'finished_at': now(),
               'vitest_exit': read('vitest-exit', 'timeout_or_cancelled'), 'suites': []}
    try:
        data = json.load(open(os.path.join(outdir, 'native-results.json')))
    except Exception as exc:  # no results: the job failed before or during vitest
        data = {'testResults': []}
        receipt['error'] = f'no_json_results:{type(exc).__name__}'
    for f in data.get('testResults', []):
        tests = [{'name': a.get('fullName'), 'status': a.get('status')} for a in f.get('assertionResults', [])]
        receipt['suites'].append({
            'file': rel(f.get('name', '')), 'status': suite_status(f, tests),
            'passed': sum(t['status'] == 'passed' for t in tests),
            'failed': sum(t['status'] == 'failed' for t in tests),
            'skipped': sum(t['status'] in ('skipped', 'pending', 'todo') for t in tests),
            'tests': tests,
        })
    receipt['suites'].sort(key=lambda s: s['file'])
    json.dump(receipt, open(os.path.join(outdir, 'receipt.json'), 'w'), indent=2)
    log_failures(data)
    # A non-zero vitest exit (e.g. unhandled errors after all assertions passed, timeout, cancel) is never green.
    bad = 'error' in receipt or receipt['vitest_exit'] != '0' or any(s['status'] == 'failed' for s in receipt['suites'])
    return 1 if bad else 0


def combine(parts, count):
    if set(parts) != {f'shard-{i + 1}' for i in range(count)}:
        raise ValueError('missing_split_part')
    names = None
    results = {}
    for part in parts.values():
        tests = part['tests']
        current = {t['name'] for t in tests}
        if (part['status'] != 'passed' or len(current) != len(tests) or not current
                or (names is not None and current != names)):
            raise ValueError('invalid_split_catalog')
        names = current
        for test in tests:
            if test['status'] == 'passed':
                if test['name'] in results:
                    raise ValueError('duplicate_split_case')
                results[test['name']] = test
            elif test['status'] not in ('skipped', 'pending'):
                raise ValueError('failed_split_case')
    if set(results) != names:
        raise ValueError('unproven_split_case')
    return {'file': parts['shard-1']['file'], 'job': ','.join(sorted(parts)), 'status': 'passed',
            'passed': len(results), 'failed': 0, 'skipped': 0, 'tests': list(results.values())}


def merge(artifacts, sha, out):
    cls = json.load(open(CLASSIFICATION))
    expected = sorted(glob.glob('scripts/**/*native*.test.ts', recursive=True))
    timing = json.load(open('scripts/native-proofs-ci-times.json'))
    parts = {}
    suites, jobs = {}, []
    for path in sorted(glob.glob(os.path.join(artifacts, '*', 'receipt.json'))):
        r = json.load(open(path))
        if r['sha'] != sha or any(j['job'] == r['job'] for j in jobs):
            raise ValueError('foreign_or_duplicate_job')
        jobs.append({k: r.get(k) for k in ('job', 'started_at', 'finished_at', 'vitest_exit', 'error')})
        for s in r['suites']:
            if s['file'] == timing['split']:
                if r['job'] in parts:
                    raise ValueError('duplicate_split_part')
                parts[r['job']] = s
            elif s['file'] in suites:
                raise ValueError('duplicate_suite')
            else:
                suites[s['file']] = {**s, 'job': r['job']}
    suites[timing['split']] = combine(parts, timing['parts'])
    for file, reason in cls['not_applicable'].items():
        if file in suites:
            raise SystemExit(f'not_applicable suite was executed: {file}')
        suites[file] = {'file': file, 'status': 'not_applicable', 'reason': reason, 'tests': []}
    for file in expected:
        suites.setdefault(file, {'file': file, 'status': 'missing', 'tests': []})
    ordered = [suites[k] for k in sorted(suites)]
    counts = {}
    for s in ordered:
        counts[s['status']] = counts.get(s['status'], 0) + 1
    receipt = {'sha': sha, 'config': 'scripts/native-proofs.config.ts', 'classification': CLASSIFICATION,
               'generated_at': now(), 'counts': counts, 'jobs': jobs, 'suites': ordered}
    json.dump(receipt, open(out, 'w'), indent=2)
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a') as w:
            w.write(f'## Native proofs @ {sha}\n\n{counts}\n\n| suite | status | pass | fail | skip | job / reason |\n|---|---|---|---|---|---|\n')
            for s in ordered:
                w.write(f"| {s['file']} | {s['status']} | {s.get('passed', '')} | {s.get('failed', '')} | {s.get('skipped', '')} | {s.get('job') or s.get('reason', '')} |\n")
    bad = (any(s['status'] in ('failed', 'missing') for s in ordered) or any(j.get('error') for j in jobs)
           or any(j.get('vitest_exit') != '0' for j in jobs))
    return 1 if bad else 0


if __name__ == '__main__':
    mode, *args = sys.argv[1:]
    sys.exit(job(*args) if mode == 'job' else merge(*args))
