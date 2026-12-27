"""Small made-up fixtures for tools/phone_test.py: two phone packs and a tiny map pack. No real data.

  pack_new.zip   lists.json with usage; jobs with job_id and mode, one with visits and sub_locations
  pack_old.zip   the same, without any of the new keys (like the pack maker of 30 Nov 2026)
  Test.pmtiles   one empty vector tile for every place and zoom (map screens draw a blank background)

Usage: python3 tools/fixtures/make_fixtures.py [out dir]   (default: this folder)
"""
import datetime
import json
import struct
import sys
import zipfile
from pathlib import Path

YEAR = datetime.date.today().year
SEX = ["Female", "Male", "Mixed", "Not recorded"]
STAGE = ["Adult", "Teneral", "Pupa", "Larva", "Nymph", "Egg", "Not recorded"]
METHOD = ["Unknown", "Field Observation", "Net", "Pitfall Trap", "Flight Interception Trap", "Malaise Trap", "Water Trap", "Yellow Pan Trap",
          "Suction Sample", "Hand Search", "Sieving", "Grubbing", "Direct Search", "Light Trap", "MV Light", "Beating tray", "Pheromone trap"]
USAGE = {"stage": {"Adult": 900, "Larva": 40}, "method": {"Net": 500, "Hand Search": 400, "Suction Sample": 300, "Beating tray": 200,
         "Sieving": 100, "Grubbing": 50, "Field Observation": 10, "Pitfall Trap": 800}}

SPECIES = [("NBN0001", "Carabus violaceus", "Species", "Coleoptera", "Carabidae"), ("NBN0002", "Pterostichus madidus", "Species", "Coleoptera", "Carabidae"),
           ("NBN0003", "Lucanus cervus", "Species", "Coleoptera", "Lucanidae"), ("NBN0004", "Abax parallelepipedus", "Species", "Coleoptera", "Carabidae"),
           ("NBN0005", "Rhagium mordax", "Species", "Coleoptera", "Cerambycidae"), ("NBN0006", "Nebria brevicollis", "Species", "Coleoptera", "Carabidae")]


def parts(new):
    jobs = [{"name": "Hook", "project_name": "Hook", "client": "Client A", "embargo_until": "2027-06-01"},
            {"name": "Wet Meadow", "project_name": "Meadow survey", "client": "Client B", "embargo_until": ""}]
    lists = {"sex": SEX, "stage": STAGE, "method": METHOD}
    if new:
        lists["usage"] = USAGE
        jobs[0].update(job_id=11, mode="Commercial", sub_locations=["Comp 1", "Comp 2"], visits=[
            {"year": YEAR, "date": f"{YEAR}-01-02", "visit_number": 2, "site_name": "Murrell Green"},
            {"year": YEAR, "date": f"{YEAR}-01-03", "visit_number": 2, "site_name": "Murrell Green"},
            {"year": YEAR - 1, "date": f"{YEAR - 1}-05-05", "visit_number": 7, "site_name": "Murrell Green"}])
        jobs[1].update(job_id=12, mode="Commercial")
        jobs += [{"job_id": 1, "mode": "Personal", "name": "Personal", "project_name": "", "client": "", "embargo_until": "",
                  "visits": [{"year": YEAR, "date": f"{YEAR}-01-04", "visit_number": 3, "site_name": "Home wood"}]},
                 {"job_id": 2, "mode": "Personal", "name": "Garden study", "project_name": "", "client": "", "embargo_until": ""}]
    return {"species.json": {"taxa": [[t, n, "", r, o, f] for t, n, r, o, f in SPECIES], "synonyms": [["Feronia madida", 1]],
                             "common": [["Violet ground beetle", 0, 1], ["Black clock", 1, 1], ["Stag beetle", 2, 1]]},
            "lists.json": lists, "people.json": {"recorders": ["Heeney, W.J.", "Potts, K."], "determiners": ["Falk, S.J."]},
            "jobs.json": jobs, "sites.json": [{"site_name": "Murrell Green", "grid_ref": "SU7453"}], "used.json": [["NBN0002", 40]]}


def write_pack(path, new):
    data = parts(new)
    manifest = {"format": "flauna-phone-pack", "format_version": 1, "made": f"{YEAR}-01-01T09:00:00", "uksi_db_date": f"{YEAR}-01-01",
                "counts": {"taxa": len(SPECIES), "jobs": len(data["jobs.json"]), "sites": 1}}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, value in [("manifest.json", manifest), *data.items()]:
            z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), json.dumps(value))


def varint(n):
    out = bytearray()
    while n > 0x7F:
        out.append(n & 0x7F | 0x80)
        n >>= 7
    out.append(n)
    return bytes(out)


def write_map(path):
    tile = bytes([0x1A, 0x08, 0x0A, 0x01, 0x61, 0x28, 0x80, 0x20, 0x78, 0x02])     # one empty layer
    run = (4 ** 17 - 1) // 3                                                           # every tile of zooms 0-16
    directory = varint(1) + varint(0) + varint(run) + varint(len(tile)) + varint(1)
    meta = b'{"vector_layers":[]}'
    root_at, meta_at = 127, 127 + len(directory)
    data_at = meta_at + len(meta)
    head = b"PMTiles\x03" + struct.pack("<11Q", root_at, len(directory), meta_at, len(meta), 0, 0, data_at, len(tile), run, 1, 1)
    head += struct.pack("<6B", 1, 1, 1, 1, 0, 16) + struct.pack("<4i", -60000000, 500000000, 20000000, 560000000)
    head += struct.pack("<B2i", 12, -9370000, 512790000)
    assert len(head) == 127
    path.write_bytes(head + directory + meta + tile)


def make(out):
    out.mkdir(parents=True, exist_ok=True)
    write_pack(out / "pack_new.zip", True)
    write_pack(out / "pack_old.zip", False)
    write_map(out / "Test.pmtiles")
    return out


if __name__ == "__main__":
    make(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent)
