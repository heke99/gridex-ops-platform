"""Log only known filenames and counts. Keep raw diagnostics on the disposable runner."""
from pathlib import Path
import hashlib
import json
import sys
import xml.etree.ElementTree as ET

known = json.loads(Path('scripts/ci-four-names.json').read_text())
for suite in ET.parse(sys.argv[1]).getroot():
    if suite.get('name') in known and any(suite.get(k) != '0' for k in ('failures','errors','skipped')):
        print(suite.get('name'), 'failed or incomplete')

        for case in suite.findall('testcase'):
            if case.find('failure') is not None or case.find('error') is not None:
                title = hashlib.sha256(case.get('name','').encode()).hexdigest()
                expected = known[suite.get('name')]
                print('case number',expected.index(title)+1 if title in expected else 'unknown')
