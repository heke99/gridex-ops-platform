"""Log only known filenames and counts. Keep raw diagnostics on the disposable runner."""
from pathlib import Path
import json
import sys
import xml.etree.ElementTree as ET

known = json.loads(Path('scripts/ci-four-names.json').read_text())
for suite in ET.parse(sys.argv[1]).getroot():
    if suite.get('name') in known and any(suite.get(k) != '0' for k in ('failures','errors','skipped')):
        print(suite.get('name'), 'failed or incomplete')
