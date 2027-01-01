#!/usr/bin/env python3
"""Bygger lib/pdf/documentFontData.ts ur Liberation Sans 2.x (SIL OFL 1.1).

Kör: python3 scripts/build-document-font.py <sökväg till LiberationSans-Regular.ttf>

Glyfer utanför teckenområdena töms men behåller sitt nummer, så att numren i
PDF:en är desamma som i ursprungsfilen. Den ändrade filen får ett eget namn,
eftersom licensen inte tillåter att "Liberation" används på en ändrad version.
"""
import base64, struct, sys, zlib

RANGES = [(0x20, 0x7E), (0xA0, 0x17F), (0x180, 0x24F), (0x2BC, 0x2BC), (0x2C6, 0x2DD), (0x370, 0x3FF),
          (0x400, 0x4FF), (0x1E00, 0x1EFF), (0x2010, 0x2026), (0x2030, 0x203A), (0x20AC, 0x20AC),
          (0x2116, 0x2116), (0x2122, 0x2122), (0x2212, 0x2212)]
NAME = 'GridexDokument-Regular'
src = open(sys.argv[1], 'rb').read()
tables = {}
for i in range(struct.unpack('>H', src[4:6])[0]):
    tag, _, off, length = struct.unpack('>4sIII', src[12 + 16 * i:28 + 16 * i])
    tables[tag.decode()] = src[off:off + length]

cmap, best = tables['cmap'], None
for i in range(struct.unpack('>H', cmap[2:4])[0]):
    platform, enc, off = struct.unpack('>HHI', cmap[4 + 8 * i:12 + 8 * i])
    if (platform, enc) == (3, 1) and struct.unpack('>H', cmap[off:off + 2])[0] == 4: best = off
seg = struct.unpack('>H', cmap[best + 6:best + 8])[0] // 2
at = lambda p: struct.unpack('>H', cmap[p:p + 2])[0]
mapping = {}
for s in range(seg):
    end, start = at(best + 14 + 2 * s), at(best + 16 + 2 * (seg + s))
    delta, rp = at(best + 16 + 2 * (2 * seg + s)), best + 16 + 2 * (3 * seg + s)
    for c in range(start, end + 1):
        if c == 0xFFFF or not any(a <= c <= b for a, b in RANGES): continue
        ro = at(rp)
        g = (c + delta) & 0xFFFF if ro == 0 else at(rp + ro + 2 * (c - start))
        if ro and g: g = (g + delta) & 0xFFFF
        if g: mapping[c] = g

count = struct.unpack('>H', tables['maxp'][4:6])[0]
long = struct.unpack('>h', tables['head'][50:52])[0]
loca = struct.unpack('>%d%s' % (count + 1, 'I' if long else 'H'), tables['loca'][:(count + 1) * (4 if long else 2)])
if not long: loca = [2 * x for x in loca]
glyph = lambda g: tables['glyf'][loca[g]:loca[g + 1]]
keep, todo = set(), [0, *mapping.values()]
while todo:
    g = todo.pop()
    if g in keep: continue
    keep.add(g); data = glyph(g)
    if len(data) > 10 and struct.unpack('>h', data[:2])[0] < 0:
        p = 10
        while True:
            flags, part = struct.unpack('>HH', data[p:p + 4]); todo.append(part)
            p += 4 + (4 if flags & 1 else 2) + (2 if flags & 8 else 4 if flags & 0x40 else 8 if flags & 0x80 else 0)
            if not flags & 0x20: break
last = max(keep) + 1
glyf, offsets = b'', [0]
for g in range(last):
    if g in keep: glyf += glyph(g) + b'\0' * (-len(glyph(g)) % 4)
    offsets.append(len(glyf))

metrics = struct.unpack('>H', tables['hhea'][34:36])[0]
def width(g):
    return struct.unpack('>H', tables['hmtx'][4 * min(g, metrics - 1):][:2])[0]
def bearing(g):
    p = 4 * g + 2 if g < metrics else 4 * metrics + 2 * (g - metrics)
    return tables['hmtx'][p:p + 2]
name = NAME.encode('utf-16-be')
records = b''.join(struct.pack('>HHHHHH', 3, 1, 0x409, n, len(name), 0) for n in (1, 4, 6))
out = {
    'head': tables['head'][:8] + b'\0\0\0\0' + tables['head'][12:50] + struct.pack('>h', 1) + tables['head'][52:],
    'hhea': tables['hhea'][:34] + struct.pack('>H', last),
    'maxp': tables['maxp'][:4] + struct.pack('>H', last) + tables['maxp'][6:],
    'hmtx': b''.join(struct.pack('>H', width(g)) + bearing(g) for g in range(last)),
    'loca': struct.pack('>%dI' % len(offsets), *offsets), 'glyf': glyf,
    'name': struct.pack('>HHH', 0, 3, 6 + len(records)) + records + name,
    **{t: tables[t] for t in ('cvt ', 'fpgm', 'prep') if t in tables},
}
def checksum(b):
    b += b'\0' * (-len(b) % 4)
    return sum(struct.unpack('>%dI' % (len(b) // 4), b)) & 0xFFFFFFFF
n = len(out); power = 1
while power * 2 <= n: power *= 2
font, body, off = struct.pack('>IHHHH', 0x10000, n, power * 16, power.bit_length() - 1, (n - power) * 16), b'', 12 + 16 * n
for tag in sorted(out):
    data = out[tag]
    font += struct.pack('>4sIII', tag.encode(), checksum(data), off + len(body), len(data))
    body += data + b'\0' * (-len(data) % 4)
font += body
at_head = font.index(b'head')
head = struct.unpack('>I', font[at_head + 8:at_head + 12])[0]
font = font[:head + 8] + struct.pack('>I', (0xB1B0AFBA - checksum(font)) & 0xFFFFFFFF) + font[head + 12:]

units = struct.unpack('>H', tables['head'][18:20])[0]
glyphs = ' '.join('%x:%x:%d' % (c, g, round(width(g) * 1000 / units)) for c, g in sorted(mapping.items()))
open('lib/pdf/documentFontData.ts', 'w').write(f"""// Genererad av scripts/build-document-font.py. Ändra inte för hand.
// Ändrad delmängd av Liberation Sans 2.x. Copyright (c) 2012 Red Hat, Inc. med
// reserverat namn Liberation, och (c) 2010 Google Corporation. Licens: SIL Open
// Font License 1.1, se lib/pdf/DOCUMENT-FONT-LICENSE.txt.
export const DOCUMENT_FONT_NAME = '{NAME}'
export const DOCUMENT_FONT_LENGTH = {len(font)}
/** kodpunkt:glyf:bredd (1/1000 em), hexadecimalt utom bredden. */
export const DOCUMENT_FONT_GLYPHS = '{glyphs}'
/** Teckensnittsfilen, zlib-packad och base64. */
export const DOCUMENT_FONT_ZLIB = '{base64.b64encode(zlib.compress(font, 9)).decode()}'
""")
print(len(mapping), 'tecken', len(font), 'byte')
