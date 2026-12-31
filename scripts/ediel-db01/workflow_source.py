"""Ger hela DB01-arbetsflödet som en text, med den utflyttade kontrollen på sin gamla plats.

GitHub kör inga arbetsflöden över 512 000 byte. Kontrollen ligger därför i
qualify-current-guards.py. Proven läser arbetsflödet härifrån, så att varje krav
fortfarande prövas mot både arbetsflödet och kontrollen.
"""
import pathlib
import sys

WORKFLOW = '.github/workflows/ediel-db01-current-native.yml'
SCRIPT = 'scripts/ediel-db01/qualify-current-guards.py'
INDENT = ' ' * 10
CALL = INDENT + 'cat "$CURRENT_ROOT/' + SCRIPT + '" > "$DB01_PRIVATE/qualify-current-guards.py"\n'
START = INDENT + 'cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n'
END = INDENT + 'PY\n'


def read(root='.'):
    root = pathlib.Path(root)
    workflow = (root / WORKFLOW).read_text()
    script = (root / SCRIPT).read_text()
    if workflow.count(CALL) != 1 or START in workflow:
        raise RuntimeError('db01_workflow_guard_call_missing')
    lines = script.splitlines(keepends=True)
    if not lines or not script.endswith('\n') or 'PY\n' in lines:
        raise RuntimeError('db01_guard_script_invalid')
    body = ''.join(line if line == '\n' else INDENT + line for line in lines)
    return workflow.replace(CALL, START + body + END)


if __name__ == '__main__':
    sys.stdout.buffer.write(read().encode())
