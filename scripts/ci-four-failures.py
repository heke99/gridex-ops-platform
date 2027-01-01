"""Log only known filenames and counts. Keep raw diagnostics on the disposable runner."""
from pathlib import Path
import re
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

                detail = ''.join(''.join(n.itertext()) for n in case if n.tag in ('failure','error'))
                for line in re.findall(re.escape(suite.get('name')) + r':(\d{1,5}):\d+', detail)[:3]:
                    print('source line', int(line))
                for kind in ('TimeoutError','AssertionError','SQLSTATE','permission denied','expected false to be true','signature_request_expiry_invalid','contract_permission_denied'):
                    if kind in detail:
                        print('category',kind)
