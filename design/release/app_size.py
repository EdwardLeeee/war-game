"""art-v7.12 (ceo 2026-11-27: a release PR says how much bigger the app gets): how much the art the app carries (art.lock.json: x3, astc-x3, x2) grows, old tag -> new: unpacked bytes, and
zipped (each file deflated at level 6, what ditto -c -k / an .ipa does) -- by package and for buildings/ alone.
python3 -I app_size.py OLD_DIR NEW_DIR   (each holding <tag>-x3.tar.gz, <tag>-astc-x3.tar.gz, <tag>-x2.tar.gz)"""
import sys, tarfile, zlib
from pathlib import Path

def pick(d, kind):
    hits = [h for h in Path(d).glob(f"*-{kind}.tar.gz") if kind.startswith("astc") or "-astc-" not in h.name]
    assert len(hits) == 1, (d, kind, hits)
    return hits[0]


def sizes(p):
    raw = zipped = braw = bzip = 0
    with tarfile.open(p) as t:
        for m in t:
            if not m.isfile():
                continue
            b = t.extractfile(m).read()
            z = len(zlib.compress(b, 6))
            raw += len(b); zipped += z
            if m.name.lstrip("./").startswith("buildings/"):
                braw += len(b); bzip += z
    return raw, zipped, braw, bzip

mb = lambda v: f"{v / 1e6:.1f}"
tot = [0, 0, 0, 0]
for kind in ("x3", "astc-x3", "x2"):
    o = sizes(pick(sys.argv[1], kind))
    n = sizes(pick(sys.argv[2], kind))
    print(f"{kind}: unpacked {mb(o[0])} -> {mb(n[0])} MB (+{mb(n[0]-o[0])}), zipped {mb(o[1])} -> {mb(n[1])} MB (+{mb(n[1]-o[1])}); "
          f"buildings/ unpacked {mb(o[2])} -> {mb(n[2])}, zipped {mb(o[3])} -> {mb(n[3])}")
    for i in range(4):
        tot[i] += n[i] - o[i]
print(f"the app's three: unpacked +{mb(tot[0])} MB, zipped +{mb(tot[1])} MB (buildings/ +{mb(tot[2])} / +{mb(tot[3])})")
