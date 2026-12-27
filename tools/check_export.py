"""Check Excursio export zips against the file format (doc 85, sections 1, 3 and 3b). Read-only.

Usage: python3 tools/check_export.py [--pack phone_pack.zip] <export.zip>...
Columns, order and rules are written out here on purpose, not imported from the app. With --pack, sex, stage
and method values must be on the pack's lists. Exit code 0 = all fine.
"""
import csv
import io
import json
import re
import sys
import uuid
import zipfile
from pathlib import Path

COLS = {
    "visits.csv": "visit_uuid,visit_ref,device,mode,job_id,job_name,project_name,client,embargo_until,site_name,site_gridref,date,start_time,end_time,"
                  "recorder,notes,created_at,updated_at,weather_temp_start,weather_wind_start,weather_cloud_start,weather_temp_end,weather_wind_end,"
                  "weather_cloud_end,weather_notes,job_visit_number",
    "records.csv": "record_uuid,record_ref,visit_uuid,device,mode,project_name,client,site_name,date,time,species_name,species_tvk,common_name,"
                   "order_name,family,taxon_rank,unidentified,unidentified_note,quantity,sex,stage,method,certainty,sub_location,trap_number,"
                   "trap_entry_uuid,grid_ref,gridref_precision_m,gridref_source,lat,lon,gps_accuracy_m,vice_county,vc_number,recorder,determiner,"
                   "comment,keep_flag,photo_files,created_at,updated_at",
    "photos.csv": "photo_uuid,file_name,owner_type,owner_uuid,question_name,taken_at,lat,lon",
    "deletions.csv": "item_uuid,item_type,item_ref,deleted_at",
}
COLS = {k: v.split(",") for k, v in COLS.items()}
STD = ("entry_uuid,entry_ref,form_id,form_version,visit_uuid,device,project_name,client,site_name,date,grid_ref,gridref_precision_m,"
       "lat,lon,gps_accuracy_m,created_at,updated_at").split(",")
OWN = {"sample_point": "point_number,sub_location,gridref_source,photo,notes",
       "trap": "trap_type,trap_short,trap_number,trap_name,trap_label,cups,sub_location,gridref_source,set_date,photo,notes",
       "trap_emptying": "trap_uuid,trap_label,trap_type,sub_location,set_date,period_start,condition,cups_recovered,taken_up,label,photo,notes"}
FORM_COLS = {k: STD + v.split(",") for k, v in OWN.items()}
SAMPLE_COLS = "row_uuid,parent_uuid,row_number,method,method_short,sample_number,label,pot_label,time,photo,notes".split(",")
SHORT = {"Suction Sample": "Suction", "Beating tray": "Beating", "Hand Search": "Hand search", "Direct Search": "Direct search", "Net": "Sweep",
         "Sieving": "Sieving", "Grubbing": "Grubbing", "Pitfall Trap": "Pitfall", "Flight Interception Trap": "FIT", "Malaise Trap": "Malaise",
         "Water Trap": "Water", "Yellow Pan Trap": "Pan", "Light Trap": "Light", "Pheromone trap": "Pheromone"}
CONDITIONS = ["OK", "Flooded", "Disturbed", "Missing", "Dried out", "Eaten"]
SOURCES = ("GPS", "locked", "site", "typed", "map")
TS = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d")
ISO = re.compile(r"\d{4}-\d\d-\d\d")
HM = re.compile(r"\d\d:\d\d")
OFFSET_TS = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d")
GRIDREF = re.compile(r"[HNOST][A-HJ-Z]((?:\d\d){1,5})")
NUM = re.compile(r"-?\d+(\.\d+)?")


def short(method):
    return SHORT.get(method) or re.sub(r" (Sample|Trap|trap|tray)$", "", method)


def is_trap(method):
    return ("Trap" in method or "trap" in method) and method != "Light Trap"


def ddmm(iso):
    return f"{iso[8:10]}/{iso[5:7]}"


def is_uuid(s):
    try:
        uuid.UUID(s)
        return True
    except (ValueError, AttributeError, TypeError):
        return False


class Export:
    def __init__(self, path, lists, problems):
        self.name, self.lists, self.problems = Path(path).name, lists, problems
        self.zf = zipfile.ZipFile(path)
        self.names = set(self.zf.namelist())

    def bad(self, message):
        self.problems.append(f"{self.name}: {message}")

    def rows(self, n, cols):
        if n not in self.names:
            return []
        raw = self.zf.read(n)
        if not raw.startswith(b"\xef\xbb\xbf"):
            self.bad(f"{n} has no BOM")
        body = raw[3:] if raw.startswith(b"\xef\xbb\xbf") else raw
        # line ends inside a quoted cell are the cell's own; every row end must be CRLF
        outside = re.sub(rb'"(?:[^"]|"")*"', b"", body)
        if b"\n" in outside.replace(b"\r\n", b"") or not body.endswith(b"\r\n"):
            self.bad(f"{n} line ends are not CRLF")
        out = list(csv.reader(io.StringIO(body.decode("utf-8"), newline="")))
        if out[0] != cols:
            self.bad(f"{n} columns differ: got {out[0]}")
            return []
        if any(len(r) != len(cols) for r in out[1:]):
            self.bad(f"{n} has rows with the wrong number of cells")
            return []
        return [dict(zip(cols, r)) for r in out[1:]]

    def gridref(self, what, row):
        ref, precision = row["grid_ref"], row["gridref_precision_m"]
        if not ref:
            if precision or row["lat"] or row["lon"]:
                self.bad(f"{what}: precision/lat/lon without a grid ref")
            return
        m = GRIDREF.fullmatch(ref)
        if not m:
            self.bad(f"{what}: grid ref {ref!r} (no spaces, two letters, even figures)")
        elif str(10 ** (5 - len(m[1]) // 2)) != precision:
            self.bad(f"{what}: precision {precision} does not match {ref}")
        if not NUM.fullmatch(row["lat"]) or not NUM.fullmatch(row["lon"]):
            self.bad(f"{what}: lat/lon")

    def stamps(self, what, row):
        if not TS.fullmatch(row["created_at"]) or not TS.fullmatch(row["updated_at"]):
            self.bad(f"{what}: created_at/updated_at")

    def check_visit(self, v):
        what = f"visit {v['visit_ref']}"
        if not is_uuid(v["visit_uuid"]) or not re.fullmatch(r"[WK]-V\d{4,}", v["visit_ref"]) or v["device"] not in ("W", "K"):
            self.bad(f"{what}: uuid/ref/device")
        if v["mode"] not in ("Personal", "Commercial") or not ISO.fullmatch(v["date"]) or not HM.fullmatch(v["start_time"]):
            self.bad(f"{what}: mode/date/start_time")
        if v["end_time"] and not HM.fullmatch(v["end_time"]):
            self.bad(f"{what}: end_time {v['end_time']!r}")
        if not re.fullmatch(r"[1-9]\d*", v["job_visit_number"]):
            self.bad(f"{what}: job_visit_number {v['job_visit_number']!r}")
        if v["site_gridref"] and not GRIDREF.fullmatch(v["site_gridref"]):
            self.bad(f"{what}: site_gridref {v['site_gridref']!r}")
        weather = [k for k in v if k.startswith("weather_")]
        if v["mode"] == "Personal" and any(v[k] for k in weather + ["project_name", "client"]):
            self.bad(f"{what}: a Personal visit has weather, project or client")
        for when in ("start", "end"):
            t, w, c = (v[f"weather_{k}_{when}"] for k in ("temp", "wind", "cloud"))
            if (t and not NUM.fullmatch(t)) or (w and w not in list("01234567")) or (c and c not in list("012345678")):
                self.bad(f"{what}: weather {when} values {t!r} {w!r} {c!r}")
        self.stamps(what, v)

    def check_record(self, r, vis, photo_names, scope):
        what = f"record {r['record_ref']}"
        if not is_uuid(r["record_uuid"]) or not re.fullmatch(r"[WK]-\d{4,}", r["record_ref"]) or not is_uuid(r["visit_uuid"]):
            self.bad(f"{what}: uuid/ref")
        v = vis.get(r["visit_uuid"])
        if not v:
            self.bad(f"{what}: its visit is not in visits.csv")
        else:
            for k in ("mode", "project_name", "client", "site_name", "date"):
                if r[k] != v[k]:
                    self.bad(f"{what}: {k} {r[k]!r} differs from its visit ({v[k]!r})")
        if r["unidentified"] == "yes":
            if r["species_name"] or r["species_tvk"]:
                self.bad(f"{what}: unidentified but has a species")
        elif r["unidentified"] or not r["species_name"] or not r["species_tvk"]:
            self.bad(f"{what}: species/unidentified")
        if r["quantity"] and not re.fullmatch(r"[1-9]\d*", r["quantity"]):
            self.bad(f"{what}: quantity {r['quantity']!r}")
        for k in ("certainty", "trap_number", "trap_entry_uuid", "vice_county", "vc_number", "keep_flag"):
            if r[k]:
                self.bad(f"{what}: {k} should be blank, is {r[k]!r}")
        if self.lists:
            for k in ("sex", "stage", "method"):
                if r[k] and r[k] not in self.lists[k]:
                    self.bad(f"{what}: {k} {r[k]!r} is not on the pack's list")
        self.gridref(what, r)
        if bool(r["grid_ref"]) != (r["gridref_source"] in SOURCES):
            self.bad(f"{what}: gridref_source {r['gridref_source']!r}")
        if r["gridref_source"] == "GPS" and not r["gps_accuracy_m"]:
            self.bad(f"{what}: GPS record without accuracy")
        if not HM.fullmatch(r["time"]):
            self.bad(f"{what}: time {r['time']!r}")
        self.stamps(what, r)
        for f in filter(None, r["photo_files"].split("; ")):
            if f not in photo_names and scope != "since last export":
                self.bad(f"{what}: photo {f} not in this export")

    def check_entry(self, fid, e, vis, traps):
        what = f"{fid} {e['entry_ref']}"
        if not is_uuid(e["entry_uuid"]) or not re.fullmatch(r"[WK]-F\d{4,}", e["entry_ref"]) or (e["form_id"], e["form_version"]) != (fid, "1"):
            self.bad(f"{what}: uuid/ref/form_id/version")
        v = vis.get(e["visit_uuid"])
        if not v:
            self.bad(f"{what}: its visit is not in visits.csv")
        else:
            for k in ("device", "project_name", "client", "site_name", "date"):
                if e[k] != v[k]:
                    self.bad(f"{what}: {k} {e[k]!r} differs from its visit ({v[k]!r})")
        self.gridref(what, e)
        self.stamps(what, e)
        if "gridref_source" in e and bool(e["grid_ref"]) != (e["gridref_source"] in SOURCES):
            self.bad(f"{what}: gridref_source {e['gridref_source']!r}")
        if fid == "sample_point":
            if not re.fullmatch(r"[1-9]\d*", e["point_number"]):
                self.bad(f"{what}: point_number")
            return
        method = e["trap_type"]
        cups_type = short(method) in ("Pitfall", "Pan")
        if not is_trap(method) or (self.lists and method not in self.lists["method"]):
            self.bad(f"{what}: trap_type {method!r}")
        if not re.fullmatch(re.escape(short(method)) + r" [1-9]\d*", e["trap_label"]):
            self.bad(f"{what}: trap_label {e['trap_label']!r} is not '<trap_short> <n>'")
        if not ISO.fullmatch(e["set_date"]):
            self.bad(f"{what}: set_date")
        if fid == "trap":
            if e["trap_short"] != short(method) or e["trap_name"] or e["trap_label"] != f"{e['trap_short']} {e['trap_number']}":
                self.bad(f"{what}: trap_short/trap_name/trap_number/trap_label")
            if e["cups"] and (not cups_type or not re.fullmatch(r"[1-9]\d*", e["cups"])):
                self.bad(f"{what}: cups {e['cups']!r}")
            return
        conditions = e["condition"].split("; ")
        if any(c not in CONDITIONS for c in conditions) or len(set(conditions)) != len(conditions):
            self.bad(f"{what}: condition {e['condition']!r}")
        if e["cups_recovered"] and (not cups_type or not re.fullmatch(r"\d+", e["cups_recovered"])):
            self.bad(f"{what}: cups_recovered {e['cups_recovered']!r}")
        if e["taken_up"] not in ("", "yes") or not is_uuid(e["trap_uuid"]):
            self.bad(f"{what}: taken_up/trap_uuid")
        if not ISO.fullmatch(e["period_start"]) or not e["set_date"] <= e["period_start"] <= e["date"]:
            self.bad(f"{what}: period_start {e['period_start']!r}")
        sub = f"{e['sub_location']}, " if e["sub_location"] else ""
        if e["label"] != f"{sub}{e['trap_label']} · {ddmm(e['date'])}":
            self.bad(f"{what}: label {e['label']!r}")
        t = traps.get(e["trap_uuid"])
        keys = ("grid_ref", "lat", "lon", "trap_label", "trap_type", "set_date", "sub_location")
        if t and any(t[k] != e[k] for k in keys):
            self.bad(f"{what}: place/label/type/set date not copied from its trap")

    def check_sample(self, r, points, vis, numbers):
        what = f"sample {r['label']!r}"
        if not is_uuid(r["row_uuid"]) or not is_uuid(r["parent_uuid"]) or not re.fullmatch(r"[1-9]\d*", r["row_number"]):
            self.bad(f"{what}: uuid/parent/row_number")
        method = r["method"]
        if is_trap(method) or (self.lists and method not in self.lists["method"]):
            self.bad(f"{what}: method {method!r} must be a full non-trap term from the list")
        if r["method_short"] != short(method) or not re.fullmatch(r"[1-9]\d*", r["sample_number"]):
            self.bad(f"{what}: method_short/sample_number")
        if (r["parent_uuid"], method, r["sample_number"]) in numbers:
            self.bad(f"{what}: sample_number repeated for the method at the point")
        numbers.add((r["parent_uuid"], method, r["sample_number"]))
        if r["photo"] or not HM.fullmatch(r["time"]):
            self.bad(f"{what}: photo must be blank; time hh:mm")
        point = points.get(r["parent_uuid"])
        tail = re.escape(short(method))
        if point:
            v = vis.get(point["visit_uuid"], {})
            tag = ("" if v.get("device") == "W" else v.get("device", "")) + v.get("job_visit_number", "?")
            if not re.fullmatch(rf"(?:.+, )?{tag}\.{point['point_number']} {tail}", r["label"]):
                self.bad(f"{what}: label is not '<sub>, <visit>.<point> <short>' (visit {tag}, point {point['point_number']})")
            if r["pot_label"] != f"{ddmm(point['date'])} {r['label']}":
                self.bad(f"{what}: pot_label {r['pot_label']!r}")
        elif not re.fullmatch(rf"(?:.+, )?K?\d+\.\d+ {tail}", r["label"]) or not re.fullmatch(r"\d\d/\d\d " + re.escape(r["label"]), r["pot_label"]):
            self.bad(f"{what}: label/pot_label shape")

    def check(self):
        bad = self.bad
        if self.zf.testzip():
            bad("corrupt zip")
        if not re.fullmatch(r"Excursio_[WK]_\d{8}-\d{6}\.zip", self.name):
            bad("zip name is not Excursio_<W|K>_<yyyymmdd-hhmmss>.zip")
        for must in ("manifest.json", "visits.csv", "records.csv", "photos.csv", "points.geojson"):
            if must not in self.names:
                bad(f"{must} missing")
        known = r"manifest\.json|points\.geojson|(visits|records|photos|deletions)\.csv|photos/[^/]+\.jpg|" \
                r"forms/(sample_point|trap|trap_emptying)_v1\.csv|forms/sample_point_v1__sample\.csv|form_definitions/(sample_point|trap|trap_emptying)_v1\.json"
        extra = sorted(n for n in self.names if not re.fullmatch(known, n))
        if extra:
            bad(f"unexpected files {extra}")
        man = json.loads(self.zf.read("manifest.json"))
        if man.get("format") != "excursio-export" or man.get("format_version") != 1:
            bad(f"manifest format {man.get('format')!r} {man.get('format_version')!r}")
        for k in ("app_version", "device", "export_uuid", "exported_at", "scope", "uksi_pack_date", "forms", "counts"):
            if k not in man:
                bad(f"manifest lacks {k}")
        if not OFFSET_TS.fullmatch(man.get("exported_at", "")) or not is_uuid(man.get("export_uuid")):
            bad("manifest exported_at (with UTC offset) or export_uuid")
        scope = man.get("scope", "")
        if scope != "since last export" and not re.fullmatch(r"re-export of visit [WK]-V\d{4,}", scope):
            bad(f"manifest scope {scope!r}")

        vis_rows = self.rows("visits.csv", COLS["visits.csv"])
        recs = self.rows("records.csv", COLS["records.csv"])
        photos = self.rows("photos.csv", COLS["photos.csv"])
        dels = self.rows("deletions.csv", COLS["deletions.csv"])
        if "deletions.csv" in self.names and not dels:
            bad("deletions.csv is present but empty")
        ents = {f: self.rows(f"forms/{f}_v1.csv", FORM_COLS[f]) for f in FORM_COLS}
        samples = self.rows("forms/sample_point_v1__sample.csv", SAMPLE_COLS)
        want = {"visits": len(vis_rows), "records": len(recs), "form_entries": sum(map(len, ents.values())), "repeat_rows": len(samples),
                "photos": len(photos), "deletions": len(dels)}
        if man.get("counts") != want:
            bad(f"manifest counts {man.get('counts')} do not match the rows {want}")

        vis = {v["visit_uuid"]: v for v in vis_rows}
        for v in vis_rows:
            self.check_visit(v)
        photo_names = {p["file_name"] for p in photos}
        for r in recs:
            self.check_record(r, vis, photo_names, scope)
        traps = {t["entry_uuid"]: t for t in ents["trap"]}
        points = {p["entry_uuid"]: p for p in ents["sample_point"]}
        for fid, es in ents.items():
            for e in es:
                self.check_entry(fid, e, vis, traps)
        numbers = set()
        for r in samples:
            self.check_sample(r, points, vis, numbers)

        forms = sorted(f for f in FORM_COLS if ents[f] or (f == "sample_point" and samples))
        if sorted(f.get("form_id") for f in man.get("forms", [])) != forms:
            bad(f"manifest forms {man.get('forms')} do not match {forms}")
        for fid in forms:
            dn = f"form_definitions/{fid}_v1.json"
            if dn not in self.names:
                bad(f"{dn} missing")
                continue
            d = json.loads(self.zf.read(dn))
            top, inner, inside = [], [], False
            for q in d.get("questions", []):
                if q["type"] in ("begin_repeat", "end_repeat"):
                    inside = q["type"] == "begin_repeat"
                else:
                    (inner if inside else top).append(q["name"])
            if (d.get("form_id"), d.get("version")) != (fid, 1) or top != FORM_COLS[fid][len(STD):] or (inner and inner != SAMPLE_COLS[3:]):
                bad(f"{dn}: form_id/version or questions do not match the columns")

        owners = {"record": {r["record_uuid"] for r in recs}, "form_entry": {e["entry_uuid"] for es in ents.values() for e in es},
                  "repeat_row": {r["row_uuid"] for r in samples}}
        for p in photos:
            f = p["file_name"]
            if f"photos/{f}" not in self.names:
                bad(f"photos.csv lists {f} but the file is missing")
            elif not self.zf.read(f"photos/{f}").startswith(b"\xff\xd8"):
                bad(f"photos/{f} is not a JPEG")
            if p["owner_uuid"] not in owners.get(p["owner_type"], ()):
                bad(f"photo {f}: owner {p['owner_type']} not in this export")
            if p["question_name"] != ("" if p["owner_type"] == "record" else "photo") or not is_uuid(p["photo_uuid"]) or not TS.fullmatch(p["taken_at"]):
                bad(f"photo {f}: question_name/uuid/taken_at")
            if not re.fullmatch(r"\d{4}-\d\d-\d\d_[A-Za-z0-9_]+_[WK]-F?\d{4,}_\d+\.jpg", f):
                bad(f"photo name {f} is not <date>_<site>_<ref>_<n>.jpg")
        if {n[7:] for n in self.names if n.startswith("photos/")} != photo_names:
            bad("photo files and photos.csv differ")
        for d in dels:
            if d["item_type"] not in ("visit", "record", "form_entry", "repeat_row", "photo") or not is_uuid(d["item_uuid"]) or not TS.fullmatch(d["deleted_at"]):
                bad(f"deletion {d}")

        geo = json.loads(self.zf.read("points.geojson"))
        located = sum(1 for r in recs if r["lat"]) + sum(1 for es in ents.values() for e in es if e["lat"])
        if geo.get("type") != "FeatureCollection" or len(geo["features"]) != located:
            bad("points.geojson does not match the located records and entries")
        for f in geo["features"]:
            p = f["properties"]
            if set(p) != {"kind", "ref", "name", "grid_ref"} or p["kind"] not in ("record", "sample_point", "trap", "trap_emptying"):
                bad(f"points.geojson properties {p}")
            elif not GRIDREF.fullmatch(p["grid_ref"]):
                bad(f"points.geojson grid ref {p['grid_ref']!r}")
        return f"{self.name}: scope '{scope}', " + ", ".join(f"{k} {v}" for k, v in want.items())


def main(argv):
    lists = None
    if argv and argv[0] == "--pack":
        lists, argv = json.loads(zipfile.ZipFile(argv[1]).read("lists.json")), argv[2:]
    if not argv:
        print(__doc__)
        return 2
    problems = []
    for path in argv:
        print(Export(path, lists, problems).check())
    print("PROBLEMS:" if problems else "ALL OK", *problems, sep="\n  ")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
