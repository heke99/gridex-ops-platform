from pathlib import Path
src=Path('../wake1065/work/__tests__/wake.test.ts').read_text()
Path('work/__tests__/wake.test.ts').write_text(src.split("it('verified archived mandate, original queued switch.")[0]+Path('add.ts').read_text())
