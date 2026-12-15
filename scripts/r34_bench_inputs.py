#!/usr/bin/env python3
"""r34 bench inputs: deterministic PNGs + a valid 3-page PDF."""
import os, struct, zlib, sys

out_dir = sys.argv[1] if len(sys.argv) > 1 else '/var/tmp/bench-input'
os.makedirs(out_dir, exist_ok=True)

def write_png(path, w, h, seed):
    data = bytearray()
    row = bytearray()
    r = seed
    for y in range(h):
        row = bytearray([0])  # filter none
        for x in range(w):
            r = (r * 1103515245 + 12345) & 0x7FFFFFFF
            row += bytes([ (r >> 16) & 0xFF, (r >> 8) & 0xFF, r & 0xFF ])
        data += row
    def chunk(tag, payload):
        c = struct.pack('>I', len(payload)) + tag + payload
        c += struct.pack('>I', zlib.crc32(tag + payload) & 0xFFFFFFFF)
        return c
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(bytes(data), 6)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)

# 12 PNGs for converter + 8 for compressor (first 8 shared)
for i in range(12):
    write_png(os.path.join(out_dir, f'bench-{i:02d}.png'), 800, 600, 1000 + i)
print("PNGs written")

# minimal valid 3-page PDF (hand-written xref)
def pdf_page(num):
    return f"{num} 0 obj\n<< /Type /Page /Parent 4 0 R /MediaBox [0 0 612 792] /Contents {num+10} 0 R /Resources << /Font << /F1 20 0 R >> >> >>\nendobj\n"
def pdf_content(num, text):
    stream = f"BT /F1 24 Tf 72 700 Td ({text}) Tj ET"
    return f"{num} 0 obj\n<< /Length {len(stream)} >>\nstream\n{stream}\nendstream\nendobj\n"

objs = []
objs.append("%PDF-1.4\n")
objs.append("1 0 obj\n<< /Type /Catalog /Pages 4 0 R >>\nendobj\n")          # 1
objs.append("2 0 obj\n<< /Type /Info /Title (NEXUS Bench) /Producer (bench) >>\nendobj\n")  # 2
body = ""
offsets = []
pos = len(objs[0]) + len(objs[1]) + len(objs[2])
for i, page_num in enumerate([3, 30, 31, 32]):
    pass
# build manually with correct offsets
out = bytearray()
out += b"%PDF-1.4\n"
offsets = {}
def add_obj(num, content):
    offsets[num] = len(out)
    out.extend(content.encode('latin-1'))

add_obj(1, "1 0 obj\n<< /Type /Catalog /Pages 4 0 R >>\nendobj\n")
add_obj(2, "2 0 obj\n<< /Type /Info /Title (NEXUS Bench) >>\nendobj\n")
for p in range(3):
    add_obj(3 + p, pdf_page(3 + p))
    add_obj(13 + p, pdf_content(13 + p, f"NEXUS bench page {p+1}"))
add_obj(4, "4 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>\nendobj\n")
add_obj(20, "20 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n")
# fix: kids must reference actual page objects 3,4,5 — but 4 is Pages! rewrite
offsets2 = {}
out2 = bytearray()
# r34 fix: l'header PDF va PRIMA di tutto (senza questo, out2 parte direttamente
# con "1 0 obj" e pdf_inspect restituisce "Invalid file header")
out2 += b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
def add2(num, content):
    offsets2[num] = len(out2)
    out2.extend(content.encode('latin-1'))
add2(1, "1 0 obj\n<< /Type /Catalog /Pages 4 0 R >>\nendobj\n")
add2(2, "2 0 obj\n<< /Type /Info /Title (NEXUS Bench) >>\nendobj\n")
pages = [3, 5, 7]
for p in range(3):
    add2(3 + 2*p, pdf_page(3 + 2*p))
    add2(4 + 2*p, pdf_content(4 + 2*p, f"NEXUS bench page {p+1}"))
kids = " ".join(f"{n} 0 R" for n in pages)
add2(20, f"20 0 obj\n<< /Type /Pages /Kids [{kids}] /Count 3 >>\nendobj\n")
add2(21, "21 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n")
xref_pos = len(out2)
out2 += b"xref\n0 22\n0000000000 65535 f \n"
for n in range(1, 22):
    if n in offsets2:
        out2 += f"{offsets2[n]:010d} 00000 n \n".encode()
    else:
        out2 += b"0000000000 65535 f \n"
out2 += f"trailer\n<< /Size 22 /Root 1 0 R /Info 2 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode()
with open(os.path.join(out_dir, 'bench-3pages.pdf'), 'wb') as f:
    f.write(out2)
print("PDF written:", len(out2), "bytes")
