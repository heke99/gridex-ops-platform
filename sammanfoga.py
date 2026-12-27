"""Sammanfoga delarna. Använd en privat katalog utanför ett Git-repo."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

CHUNK = 20 * 1024 * 1024
def check(ok, msg):
    if not ok:
        raise ValueError(msg)

def join(out, sources):
    os.umask(0o077)
    out = Path(out).absolute()
    check(out.suffix.lower() == ".zip" and not os.path.lexists(out), "Välj en ny ZIP-fil som mål")
    check(not any(((d / ".git").is_file() or (d / ".git/HEAD").exists()) for d in [out.parent.resolve(), *out.parent.resolve().parents]),
          "Välj en privat mapp utanför Git")
    check(sources, "Ange alla delar")
    items, group = {}, None
    for p in sources:
        with zipfile.ZipFile(p) as z:
            check(sorted(z.namelist()) == ["del.bin", "del.json"], "Oväntat innehåll i en delfil")
            check(z.getinfo("del.json").file_size < 4096 and 0 < z.getinfo("del.bin").file_size <= CHUNK,
                  "Fel storlek")
            m = json.loads(z.read("del.json"))
            check(m["version"] == 1 and isinstance(m["name"], str), "Fel metadata")
            i, n, length = m["index"], m["count"], m["bytes"]
            check(all(type(x) is int for x in (i, n, length)) and 1 <= i <= n <= 9999
                  and (n-1)*CHUNK < length <= n*CHUNK, "Fel numrering")
            check(i not in items, "Samma del finns flera gånger")
            key = (m["name"], n, length, m["listSha256"])
            if group is None:
                group = key
            check(key == group, "Delar från olika filer")
            check(re.fullmatch("[0-9a-f]{64}", m["sha256"]), "Ogiltig kontrollsumma")
            items[i] = p, m["sha256"]
    name, count, size, expected = group
    missing = sorted(set(range(1, count+1)) - set(items))
    check(not missing, "Saknade delar " + str(missing))
    digest_list = "\n".join(items[i][1] for i in range(1, count+1))
    check(hashlib.sha256(digest_list.encode("ascii")).hexdigest() == expected, "Fel delserie")
    total = hashlib.sha256()
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        tmpfile = Path(tmp) / "sammanfogad.zip"
        with tmpfile.open("xb") as f:
            for i in range(1, count+1):
                p, digest = items[i]
                with zipfile.ZipFile(p) as z:
                    actual = CHUNK if i < count else size - (count-1)*CHUNK
                    check(z.getinfo("del.bin").file_size == actual, "Fel längd på del " + str(i))
                    data = z.read("del.bin")
                check(hashlib.sha256(data).hexdigest() == digest, "Fel i del " + str(i))
                total.update(data)
                f.write(data)
        check(tmpfile.stat().st_size == size, "Fel storlek på resultatet")
        with zipfile.ZipFile(tmpfile) as z:
            check(z.testzip() is None, "Originalets ZIP-kontroll misslyckades")
        os.link(tmpfile, out)
    print("Verifierad", out.name, size, "byte", "SHA-256", total.hexdigest())

if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit("python3 -I sammanfoga.py ny-fil.zip del1.zip del2.zip ...")
    try:
        join(sys.argv[1], sys.argv[2:])
    except Exception as e:
        sys.exit("Stopp. " + str(e))
