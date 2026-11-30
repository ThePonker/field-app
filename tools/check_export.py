"""Check field-app export zips against the version-1 file format (doc 85). Read-only.

Usage: python3 tools/check_export.py [--pack phone_pack.zip] <export.zip>...
Imports Observatum's shared/osgb.py (read-only) to validate grid refs.
Exit code 0 = all fine.
"""
import csv, io, json, re, sys, uuid, zipfile
from pathlib import Path

sys.path.insert(0, "/mnt/user-data/uploads/Biological Software")
from shared import osgb  # noqa: E402

COLS = {
    "visits.csv": "visit_uuid,visit_ref,device,mode,job_name,project_name,client,embargo_until,site_name,site_gridref,date,start_time,end_time,recorder,notes,created_at,updated_at",
    "records.csv": "record_uuid,record_ref,visit_uuid,device,mode,project_name,client,site_name,date,time,species_name,species_tvk,common_name,order_name,family,taxon_rank,unidentified,unidentified_note,quantity,sex,stage,method,certainty,sub_location,trap_number,trap_entry_uuid,grid_ref,gridref_precision_m,gridref_source,lat,lon,gps_accuracy_m,vice_county,vc_number,recorder,determiner,comment,keep_flag,photo_files,created_at,updated_at",
    "photos.csv": "photo_uuid,file_name,owner_type,owner_uuid,question_name,taken_at,lat,lon",
    "deletions.csv": "item_uuid,item_type,item_ref,deleted_at",
}
COLS = {k: v.split(",") for k, v in COLS.items()}
# ---- section 3b of the file format (doc 85): the built-in forms. Written out here on purpose, not imported from the app.
STD = "entry_uuid,entry_ref,form_id,form_version,visit_uuid,device,project_name,client,site_name,date,grid_ref,gridref_precision_m,lat,lon,gps_accuracy_m,created_at,updated_at".split(",")
FORM_OWN = {
    "sample_point": "point_number,sub_location,gridref_source,photo,notes",
    "trap": "trap_type,trap_short,trap_number,trap_label,sub_location,gridref_source,set_date,photo,notes",
    "trap_emptying": "trap_uuid,trap_label,trap_type,sub_location,set_date,period_start,condition,taken_up,label,photo,notes",
}
FORM_COLS = {k: STD + v.split(",") for k, v in FORM_OWN.items()}
SAMPLE_COLS = "row_uuid,parent_uuid,row_number,method,method_short,sample_number,label,pot_label,time,photo,notes".split(",")
SHORT = {"Suction Sample": "Suction", "Beating tray": "Beating", "Hand Search": "Hand search", "Direct Search": "Direct search", "Net": "Sweep",
         "Sieving": "Sieving", "Grubbing": "Grubbing", "Pitfall Trap": "Pitfall", "Flight Interception Trap": "FIT", "Malaise Trap": "Malaise",
         "Water Trap": "Water", "Yellow Pan Trap": "Pan", "Light Trap": "Light", "Pheromone trap": "Pheromone"}
CONDITIONS = ["OK", "Flooded", "Disturbed", "Missing", "Dried out", "Eaten"]
GRIDSRC = ("GPS", "site", "typed", "map")


def short(m):
    return SHORT.get(m) or re.sub(r" (Sample|Trap|trap|tray)$", "", m)


def ddmm(iso):
    return f"{iso[8:10]}/{iso[5:7]}"


TS = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")
ISO = re.compile(r"^\d{4}-\d\d-\d\d$")
HM = re.compile(r"^\d\d:\d\d$")
OFFSET_TS = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$")


def is_uuid(s):
    try:
        uuid.UUID(s)
        return True
    except ValueError:
        return False


def check_forms(bad, ents, samples, vis, lists, scope):
    """Section 3b: labels, short names, pot labels, periods, conditions, and the photo/standard columns of each built-in form."""
    vby = {v["visit_uuid"]: v for v in vis}
    trap_by = {t["entry_uuid"]: t for t in ents["trap"]}
    point_by = {p["entry_uuid"]: p for p in ents["sample_point"]}
    seen = set()
    for fid, es in ents.items():
        for e in es:
            ref = e["entry_ref"]
            if not is_uuid(e["entry_uuid"]) or not re.fullmatch(r"[A-Z]-F\d{4,}", ref) or e["entry_uuid"] in seen:
                bad(f"{fid} {ref}: bad or duplicate uuid/ref")
            seen.add(e["entry_uuid"])
            if (e["form_id"], e["form_version"]) != (fid, "1"):
                bad(f"{fid} {ref}: form_id/form_version {e['form_id']!r} {e['form_version']!r}")
            v = vby.get(e["visit_uuid"])
            if not v:
                bad(f"{fid} {ref}: its visit is not in visits.csv")
            else:
                for k in ("device", "project_name", "client", "site_name", "date"):
                    if e[k] != v[k]:
                        bad(f"{fid} {ref}: {k} {e[k]!r} differs from its visit ({v[k]!r})")
            if not ISO.match(e["date"]) or not TS.match(e["created_at"]) or not TS.match(e["updated_at"]):
                bad(f"{fid} {ref}: date/time stamps")
            en = osgb.gridref_to_en(e["grid_ref"])
            if not en or not e["lat"] or not e["lon"]:
                bad(f"{fid} {ref}: bad grid ref/lat/lon {e['grid_ref']!r}")
            elif str(10 ** (5 - len(re.sub(r"\D", "", e["grid_ref"])) // 2)) != e["gridref_precision_m"]:
                bad(f"{fid} {ref}: precision {e['gridref_precision_m']} does not match {e['grid_ref']}")
            if e.get("gridref_source") is not None and e["gridref_source"] not in GRIDSRC:
                bad(f"{fid} {ref}: gridref_source {e['gridref_source']!r}")
            if e.get("gridref_source") == "GPS" and not e["gps_accuracy_m"]:
                bad(f"{fid} {ref}: GPS without accuracy")
            if fid == "sample_point":
                if not re.fullmatch(r"[1-9]\d*", e["point_number"]):
                    bad(f"point {ref}: point_number {e['point_number']!r}")
            elif fid == "trap":
                t = e
                if lists and (t["trap_type"] not in lists["method"] or not re.search(r"Trap|trap", t["trap_type"])):
                    bad(f"trap {ref}: trap_type {t['trap_type']!r} is not a trap method on the list")
                if t["trap_short"] != short(t["trap_type"]) or not re.fullmatch(r"[1-9]\d*", t["trap_number"]) or t["trap_label"] != f"{t['trap_short']} {t['trap_number']}":
                    bad(f"trap {ref}: trap_short/number/label {t['trap_short']!r} {t['trap_number']!r} {t['trap_label']!r}")
                if not ISO.match(t["set_date"]) or (v and t["set_date"] != v["date"]):
                    bad(f"trap {ref}: set_date {t['set_date']!r}")
            else:
                m = e
                parts = [c for c in m["condition"].split("; ") if c]
                if not parts or any(c not in CONDITIONS for c in parts) or "; ".join(parts) != m["condition"] or len(set(parts)) != len(parts):
                    bad(f"emptying {ref}: condition {m['condition']!r}")
                if m["taken_up"] not in ("", "yes"):
                    bad(f"emptying {ref}: taken_up {m['taken_up']!r}")
                if not is_uuid(m["trap_uuid"]) or not ISO.match(m["set_date"]) or not ISO.match(m["period_start"]) or m["period_start"] > m["date"] or m["period_start"] < m["set_date"]:
                    bad(f"emptying {ref}: trap_uuid/set_date/period_start {m['trap_uuid']!r} {m['set_date']!r} {m['period_start']!r}")
                if m["label"] != f"{m['trap_label']} · {ddmm(m['date'])}":
                    bad(f"emptying {ref}: label {m['label']!r} is not '<trap_label> · <dd/mm>'")
                if short(m["trap_type"]) + " " != m["trap_label"][: len(short(m["trap_type"])) + 1] or (lists and m["trap_type"] not in lists["method"]):
                    bad(f"emptying {ref}: trap_label {m['trap_label']!r} does not fit trap_type {m['trap_type']!r}")
                t = trap_by.get(m["trap_uuid"])
                if t and (t["grid_ref"], t["lat"], t["lon"], t["trap_label"], t["trap_type"], t["set_date"], t["sub_location"]) != (m["grid_ref"], m["lat"], m["lon"], m["trap_label"], m["trap_type"], m["set_date"], m["sub_location"]):
                    bad(f"emptying {ref}: place/label/type/set_date not copied from its trap")
    pts = {}
    for p in ents["sample_point"]:
        key = (p["visit_uuid"], p["point_number"])
        if key in pts:
            bad(f"point {p['entry_ref']}: point_number repeated in the visit")
        pts[key] = p
    nums = set()
    for r in samples:
        if not is_uuid(r["row_uuid"]) or not is_uuid(r["parent_uuid"]) or not re.fullmatch(r"[1-9]\d*", r["row_number"]):
            bad(f"sample {r['row_uuid']}: uuid/parent/row_number")
        if lists and r["method"] not in lists["method"]:
            bad(f"sample {r['label']}: method {r['method']!r} not on the list")
        if r["method_short"] != short(r["method"]) or not re.fullmatch(r"[1-9]\d*", r["sample_number"]):
            bad(f"sample {r['label']}: method_short/sample_number")
        if not HM.match(r["time"]):
            bad(f"sample {r['label']}: time {r['time']!r}")
        par = point_by.get(r["parent_uuid"])
        if (r["parent_uuid"], r["method"], r["sample_number"]) in nums:
            bad(f"sample {r['label']}: sample_number repeated within the method at the point")
        nums.add((r["parent_uuid"], r["method"], r["sample_number"]))
        if par:
            if r["label"] != f"{r['method_short']} {par['point_number']}.{r['sample_number']}":
                bad(f"sample {r['label']}: label is not '<method_short> <point>.<sample>'")
            if r["pot_label"] != f"{ddmm(par['date'])} {r['label']}":
                bad(f"sample {r['label']}: pot_label {r['pot_label']!r}")
        else:
            if scope.startswith("re-export"):
                bad(f"sample {r['label']}: its point is not in a re-export")
            if not re.fullmatch(re.escape(r["method_short"]) + r" [1-9]\d*\." + re.escape(r["sample_number"]), r["label"]) or not r["pot_label"].endswith(" " + r["label"]) or not re.fullmatch(r"\d\d/\d\d ", r["pot_label"][:6]):
                bad(f"sample {r['label']}: label/pot_label shape")


def main(argv):
    pack = None
    if argv and argv[0] == "--pack":
        pack, argv = argv[1], argv[2:]
    lists = json.loads(zipfile.ZipFile(pack).read("lists.json")) if pack else None
    problems, summary = [], []
    for zp in argv:
        name = Path(zp).name
        bad = lambda msg: problems.append(f"{name}: {msg}")
        zf = zipfile.ZipFile(zp)
        names = set(zf.namelist())
        if zf.testzip():
            bad("corrupt zip")
        if not re.fullmatch(r"Field_[A-Z]_\d{8}-\d{6}\.zip", name):
            bad(f"zip name not Field_<L>_<yyyymmdd-hhmmss>.zip")
        for must in ("manifest.json", "visits.csv", "records.csv", "photos.csv", "points.geojson"):
            if must not in names:
                bad(f"{must} missing")
        extra = names - set(COLS) - {"manifest.json", "points.geojson"}
        extra = {n for n in extra if not (n.startswith("photos/") and n.endswith(".jpg"))
                 and not re.fullmatch(r"forms/(sample_point|trap|trap_emptying)_v1(__sample)?\.csv", n) and not re.fullmatch(r"form_definitions/(sample_point|trap|trap_emptying)_v1\.json", n)}
        if extra:
            bad(f"unexpected files {sorted(extra)}")
        man = json.loads(zf.read("manifest.json"))
        for k, v in (("format", "flauna-field-export"), ("format_version", 1)):
            if man.get(k) != v:
                bad(f"manifest {k} is {man.get(k)!r}")
        for k in ("app_version", "device", "export_uuid", "exported_at", "scope", "uksi_pack_date", "forms", "counts"):
            if k not in man:
                bad(f"manifest lacks {k}")
        if not OFFSET_TS.match(man.get("exported_at", "")):
            bad(f"manifest exported_at {man.get('exported_at')!r} has no UTC offset")
        if not is_uuid(man.get("export_uuid", "")):
            bad("manifest export_uuid not a UUID")
        scope = man.get("scope", "")
        if not (scope == "since last export" or re.fullmatch(r"re-export of visit [A-Z]-V\d{4}", scope) or scope.startswith("re-export of")):
            bad(f"unknown scope {scope!r}")

        def rows(n, cols=None):
            cols = cols or COLS.get(n)
            if n not in names:
                return []
            raw = zf.read(n)
            if not raw.startswith(b"\xef\xbb\xbf"):
                bad(f"{n} has no BOM")
            body = raw[3:] if raw.startswith(b"\xef\xbb\xbf") else raw
            if b"\n" in body.replace(b"\r\n", b""):
                bad(f"{n} has a bare LF line end")
            if not body.endswith(b"\r\n"):
                bad(f"{n} does not end with CRLF")
            rd = csv.reader(io.StringIO(body.decode("utf-8"), newline=""))
            out = list(rd)
            if out[0] != cols:
                bad(f"{n} columns differ: {[c for c in out[0] if c not in cols]} / missing {[c for c in cols if c not in out[0]]} / order ok={out[0] == cols}")
                return []
            if any(len(r) != len(out[0]) for r in out[1:]):
                bad(f"{n} has rows with the wrong number of cells")
                return []
            return [dict(zip(out[0], r)) for r in out[1:]]

        vis, recs, ph, dels = rows("visits.csv"), rows("records.csv"), rows("photos.csv"), rows("deletions.csv")
        c = man.get("counts", {})
        if (c.get("visits"), c.get("records"), c.get("photos"), c.get("deletions")) != (len(vis), len(recs), len(ph), len(dels)):
            bad(f"manifest counts {c} do not match rows {len(vis), len(recs), len(ph), len(dels)}")
        ents = {fid: rows(f"forms/{fid}_v1.csv", FORM_COLS[fid]) for fid in FORM_COLS}
        samples = rows("forms/sample_point_v1__sample.csv", SAMPLE_COLS)
        n_ents, n_samples = sum(len(v) for v in ents.values()), len(samples)
        if (c.get("form_entries"), c.get("repeat_rows")) != (n_ents, n_samples):
            bad(f"manifest form_entries/repeat_rows {c.get('form_entries'), c.get('repeat_rows')} do not match rows {n_ents, n_samples}")
        want_forms = sorted(fid for fid in FORM_COLS if ents[fid] or (fid == "sample_point" and samples))
        if sorted(f.get("form_id") for f in man.get("forms", [])) != want_forms or any(f.get("version") != 1 for f in man.get("forms", [])):
            bad(f"manifest forms {man.get('forms')} do not match the form files {want_forms}")
        for fid in want_forms:
            dn = f"form_definitions/{fid}_v1.json"
            if dn not in names:
                bad(f"{dn} missing")
                continue
            d = json.loads(zf.read(dn))
            if (d.get("form_id"), d.get("version"), d.get("kind"), d.get("needs_location")) != (fid, 1, "point", True) or not d.get("title"):
                bad(f"{dn}: form_id/version/kind/needs_location/title wrong")
            qs = d.get("questions", [])
            top, inside, depth = [], [], 0
            for q in qs:
                if q["type"] == "begin_repeat":
                    depth += 1
                elif q["type"] == "end_repeat":
                    depth -= 1
                else:
                    (inside if depth else top).append(q["name"])
                if not q.get("label") and q["type"] != "end_repeat":
                    bad(f"{dn}: question {q.get('name')} has no label")
            if top != FORM_OWN[fid].split(","):
                bad(f"{dn}: questions {top} differ from the columns")
            if fid == "sample_point" and inside != SAMPLE_COLS[3:]:
                bad(f"{dn}: repeat questions {inside} differ from the sample columns")
            if [q["type"] for q in qs if q["type"].startswith(("begin_", "end_"))] != (["begin_repeat", "end_repeat"] if fid == "sample_point" else []):
                bad(f"{dn}: repeat markers wrong")
            for q in qs:
                if q.get("choices") and not d.get("choices", {}).get(q["choices"]):
                    bad(f"{dn}: choices list {q['choices']!r} missing")
        if (len(dels) > 0) != ("deletions.csv" in names):
            bad("deletions.csv present only when there are deletions")
        vuuids = {v["visit_uuid"] for v in vis}
        for v in vis:
            if not is_uuid(v["visit_uuid"]) or not re.fullmatch(r"(TEST|[A-Z]-V\d{4})", v["visit_ref"]):
                bad(f"visit {v['visit_ref']}: bad uuid/ref")
            if v["mode"] not in ("Personal", "Commercial"):
                bad(f"visit {v['visit_ref']}: mode {v['mode']!r}")
            if v["mode"] == "Commercial" and not v["job_name"]:
                bad(f"visit {v['visit_ref']}: Commercial without job")
            if not ISO.match(v["date"]) or (v["start_time"] and not HM.match(v["start_time"])) or (v["end_time"] and not HM.match(v["end_time"])):
                bad(f"visit {v['visit_ref']}: date/time format")
            for k in ("created_at", "updated_at"):
                if not TS.match(v[k]):
                    bad(f"visit {v['visit_ref']}: {k} {v[k]!r}")
            if v["site_gridref"] and not osgb.gridref_to_en(v["site_gridref"]):
                bad(f"visit {v['visit_ref']}: bad site grid ref {v['site_gridref']}")
        ruuids = set()
        photo_names = {p["file_name"] for p in ph}
        refs_missing = 0
        for r in recs:
            ref = r["record_ref"]
            if not is_uuid(r["record_uuid"]) or not re.fullmatch(r"[A-Z]-\d{4,}", ref):
                bad(f"record {ref}: bad uuid/ref")
            if r["record_uuid"] in ruuids:
                bad(f"record {ref}: duplicate uuid")
            ruuids.add(r["record_uuid"])
            if r["visit_uuid"] not in vuuids:
                bad(f"record {ref}: its visit is not in visits.csv")
            if r["unidentified"] == "yes":
                if r["species_name"] or r["species_tvk"]:
                    bad(f"record {ref}: unidentified but has a species")
            elif r["unidentified"] or not (r["species_name"] and r["species_tvk"]):
                bad(f"record {ref}: needs species name and TVK (or unidentified=yes)")
            if r["quantity"] and not re.fullmatch(r"[1-9]\d*", r["quantity"]):
                bad(f"record {ref}: quantity {r['quantity']!r}")
            if lists:
                for f in ("sex", "stage", "method", "certainty"):
                    if r[f] and r[f] not in lists[f]:
                        bad(f"record {ref}: {f} {r[f]!r} not on the list")
            en = osgb.gridref_to_en(r["grid_ref"])
            if not en:
                bad(f"record {ref}: bad grid ref {r['grid_ref']!r}")
            else:
                digits = len(re.sub(r"\D", "", r["grid_ref"]))
                if str(10 ** (5 - digits // 2)) != r["gridref_precision_m"]:
                    bad(f"record {ref}: precision {r['gridref_precision_m']} does not match {r['grid_ref']}")
            if r["gridref_source"] not in ("GPS", "site", "typed", "map"):
                bad(f"record {ref}: gridref_source {r['gridref_source']!r}")
            if r["gridref_source"] == "GPS" and not r["gps_accuracy_m"]:
                bad(f"record {ref}: GPS record without accuracy")
            if r["vice_county"] or r["vc_number"] or r["trap_entry_uuid"]:
                bad(f"record {ref}: vice_county/vc_number/trap_entry_uuid should be blank")
            if r["keep_flag"] not in ("", "yes"):
                bad(f"record {ref}: keep_flag {r['keep_flag']!r}")
            if not ISO.match(r["date"]) or not HM.match(r["time"]) or not TS.match(r["created_at"]) or not TS.match(r["updated_at"]):
                bad(f"record {ref}: date/time/timestamp format")
            for f in filter(None, (x.strip() for x in r["photo_files"].split(";"))):
                if f not in photo_names:
                    refs_missing += 1
                    if scope != "since last export":
                        bad(f"record {ref}: photo {f} not in this export")
        euuids = {e["entry_uuid"]: (fid, e) for fid, es in ents.items() for e in es}
        suuids = {r["row_uuid"] for r in samples}
        check_forms(bad, ents, samples, vis, lists, scope)
        for p in ph:
            if f"photos/{p['file_name']}" not in names:
                bad(f"photos.csv lists {p['file_name']} but the file is missing")
            owners = {"record": ruuids, "form_entry": set(euuids), "repeat_row": suuids}.get(p["owner_type"])
            if owners is None or p["owner_uuid"] not in owners:
                bad(f"photo {p['file_name']}: owner {p['owner_type']} not in this export")
            if (p["owner_type"] == "record") != (p["question_name"] == "") or (p["question_name"] and p["question_name"] != "photo") or not is_uuid(p["photo_uuid"]) or not TS.match(p["taken_at"]):
                bad(f"photo {p['file_name']}: owner_type/question/uuid/taken_at")
            pat = r"[A-Z]-\d{4,}" if p["owner_type"] == "record" else r"[A-Za-z0-9_]+"
            if not re.fullmatch(r"\d{4}-\d\d-\d\d_[A-Za-z0-9_]+_" + pat + r"_\d+\.jpg", p["file_name"]):
                bad(f"photo name {p['file_name']} not <date>_<site>_<ref or label>_<n>.jpg")
        jpgs = {n[7:] for n in names if n.startswith("photos/")}
        if jpgs != photo_names:
            bad(f"photo files and photos.csv differ: {sorted(jpgs ^ photo_names)}")
        for n in jpgs:
            if not zf.read(f"photos/{n}").startswith(b"\xff\xd8"):
                bad(f"photos/{n} is not a JPEG")
        for d in dels:
            if d["item_type"] not in ("visit", "record", "form_entry", "repeat_row", "photo") or not is_uuid(d["item_uuid"]) or not TS.match(d["deleted_at"]):
                bad(f"deletion {d}")
        gj = json.loads(zf.read("points.geojson"))
        located = sum(1 for r in recs if r["lat"]) + sum(1 for es in ents.values() for e in es if e["lat"])
        if gj.get("type") != "FeatureCollection" or len(gj["features"]) != located:
            bad("points.geojson does not match located records and entries")
        kinds = {"record", "sample_point", "trap", "trap_emptying"}
        for f in gj["features"]:
            if set(f["properties"]) != {"kind", "ref", "name", "grid_ref"} or f["properties"]["kind"] not in kinds:
                bad(f"points.geojson properties {sorted(f['properties'])}")
        summary.append(f"{name}: scope '{scope}', visits {len(vis)}, records {len(recs)}, entries {n_ents}, samples {n_samples}, photos {len(ph)}, deletions {len(dels)}"
                       + (f", {refs_missing} earlier-export photo name(s) listed" if refs_missing else ""))
    print("\n".join(summary))
    print("PROBLEMS:" if problems else "ALL OK", *problems, sep="\n  ")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
