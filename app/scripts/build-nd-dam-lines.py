#!/usr/bin/env python3
"""Build src/lib/crest/data/nd_dam_lines.json: the ND DWR dam lines by DWR structure number, for "Use DWR line".

The Damsline layer of the ND Department of Water Resources MapService (layer 253), downloaded by hand as SpatiaLite the
way DamSafety Data's pack builder does (pack_build.py dwr_download: qlay=Damsline, downloadformat=spat, srid=4269):

    python3 scripts/build-nd-dam-lines.py Damsline.sqlite --pulled 2026-12-30T21:20:00Z [--out FILE]

Only the structure number and the geometry are kept (NAD83 longitude and latitude, 1e-6 degree, about 0.1 m). A line is a
flat list of integers in 1e-6 degree: the first vertex, then the step to each next one. Which line fits a dam is decided
in the desk (nd-dam-lines.ts), by the DamSafety Runner's own rules. Standard library only.
"""

import argparse
import hashlib
import json
import sqlite3
import struct
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "src/lib/crest/data/nd_dam_lines.json"
URL = "https://mapservice.dwr.nd.gov/php/downloadShape.php"
ATTRIBUTION = (
    "Dam lines: North Dakota Department of Water Resources, Dams layer lines (mapservice.dwr.nd.gov), downloaded {date}. "
    "Provisional, provided 'as is'."
)


def multiline(blob):
    """The parts [[(x, y), ...]] of a SpatiaLite MULTILINESTRING blob."""
    if len(blob) < 47 or blob[0] != 0 or blob[38] != 0x7C:
        raise ValueError("not a SpatiaLite geometry")
    e = "<" if blob[1] == 1 else ">"
    kind, n = struct.unpack_from(e + "ii", blob, 39)
    if kind != 5:
        raise ValueError(f"geometry type {kind}, not MULTILINESTRING")
    at, parts = 47, []
    for _ in range(n):
        at += 5  # entity mark and type
        (k,) = struct.unpack_from(e + "i", blob, at)
        v = struct.unpack_from(f"{e}{2 * k}d", blob, at + 4)
        at += 4 + 16 * k
        parts.append(list(zip(v[::2], v[1::2])))
    return parts


def encode(points):
    """[x0, y0, dx, dy, ...] in 1e-6 degree without repeated vertices, or None when fewer than two are left."""
    out, last = [], None
    for x, y in points:
        q = (round(x * 1e6), round(y * 1e6))
        if last is None:
            out += q
        elif q != last:
            out += (q[0] - last[0], q[1] - last[1])
        last = q
    return out if len(out) >= 4 else None


def build(path, pulled):
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    lines, records = {}, 0
    for sid, blob in con.execute("SELECT structure_id, the_geom FROM damsline ORDER BY ogc_fid"):
        records += 1
        for part in multiline(blob) if blob else ():
            code = encode(part)
            if code:
                lines.setdefault(int(sid), []).append(code)
    source = {
        "formUrl": URL,
        "layer": "Damsline (layer 253)",
        "pulledUtc": pulled,
        "sha256": hashlib.sha256(Path(path).read_bytes()).hexdigest(),
        "crs": "NAD83 longitude and latitude (EPSG:4269)",
        "records": records,
        "structures": len(lines),
        "attribution": ATTRIBUTION.format(date=pulled[:10]),
    }
    return {"v": 1, "source": source, "lines": {str(k): lines[k] for k in sorted(lines)}}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("sqlite")
    ap.add_argument("--pulled", required=True, help="when it was downloaded, UTC (2026-12-30T21:20:00Z)")
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args()
    data = build(a.sqlite, a.pulled)
    a.out.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{data['source']['structures']} structures, {a.out.stat().st_size} bytes: {a.out}", file=sys.stderr)
