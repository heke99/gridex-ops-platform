"""Mät ett helt kallbygge på Linux. Kör i en arbetskopia utan .next."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

if len(sys.argv) != 2 or not sys.argv[1].endswith(".log"):
    sys.exit("Ange en ny sökväg för mätloggen med ändelsen .log.")
if Path(".next").exists():
    sys.exit("Välj en ren arbetskopia utan .next.")
if not Path("node_modules/next").exists():
    sys.exit("Projektets beroenden saknas.")

def rss():
    processes = {}
    for entry in Path("/proc").glob("[0-9]*/status"):
        try:
            fields = dict(line.split(":", 1) for line in entry.read_text().splitlines())
            processes[int(fields["Pid"])] = (int(fields["PPid"]), int(fields.get("VmRSS", "0").split()[0]))
        except (OSError, KeyError, ValueError):
            continue
    own = {child.pid}
    while True:
        old = len(own)
        own.update(pid for pid, (parent, _) in processes.items() if parent in own)
        if len(own) == old:
            break
    return {pid: (size + 1023) // 1024 for pid, (_, size) in processes.items() if pid in own}

def stage(processes):
    if not output.exists():
        return "start"
    text = output.read_text(errors="replace")
    for marker in ["Collecting build traces", "Finalizing page optimization", "Generating static pages",
                   "Collecting page data", "Running TypeScript", "Creating an optimized production build"]:
        if marker in text:
            if marker == "Creating an optimized production build":
                for pid in processes:
                    try:
                        command = Path(f"/proc/{pid}/cmdline").read_bytes()
                    except OSError:
                        continue
                    if b"processChild" in command:
                        workers.setdefault(pid, len(workers) + 1)
                        return f"Webpack worker {workers[pid]}"
            return marker
    return "start"

output = Path(sys.argv[1])
samples = output.with_suffix(".jsonl")
guard = Path("scripts/lib/unit-loopback-network-boundary.cjs").resolve(strict=True)
env = {**os.environ, "NEXT_TELEMETRY_DISABLED": "1", "RAYON_NUM_THREADS": "1",
       "NODE_OPTIONS": f'--max-old-space-size=6144 --require="{guard}"'}
start = time.monotonic()
peaks = {}
workers = {}
with output.open("x") as log, samples.open("x") as record:
    child = subprocess.Popen(["npm", "run", "build"], stdout=log, stderr=subprocess.STDOUT, env=env)
    previous = None
    while child.poll() is None:
        data = rss()
        current = stage(data)
        duration = round(time.monotonic() - start, 1)
        if current != previous:
            print(duration, current, flush=True)
            previous = current
        peaks[current] = max(peaks.get(current, 0), sum(data.values()))
        print(json.dumps({"seconds": duration, "stage": current, "MiB": sum(data.values()), "processes": data}), file=record, flush=True)
        time.sleep(0.5)
print(json.dumps({"exit": child.returncode, "seconds": round(time.monotonic() - start, 1), "peakMiB": peaks}))
sys.exit(child.returncode)
