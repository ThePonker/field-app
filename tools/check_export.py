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
        if not re.fullmatch(r"Field_[A-Z]_\d{8}-\d{4}\.zip", name):
            bad(f"zip name not Field_<L>_<yyyymmdd-hhmm>.zip")
        for must in ("manifest.json", "visits.csv", "records.csv", "photos.csv", "points.geojson"):
            if must not in names:
                bad(f"{must} missing")
        extra = names - set(COLS) - {"manifest.json", "points.geojson"}
        extra = {n for n in extra if not (n.startswith("photos/") and n.endswith(".jpg"))}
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

        def rows(n):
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
            if out[0] != COLS[n]:
                bad(f"{n} columns differ: {[c for c in out[0] if c not in COLS[n]]} / missing {[c for c in COLS[n] if c not in out[0]]} / order ok={out[0] == COLS[n]}")
                return []
            if any(len(r) != len(out[0]) for r in out[1:]):
                bad(f"{n} has rows with the wrong number of cells")
                return []
            return [dict(zip(out[0], r)) for r in out[1:]]

        vis, recs, ph, dels = rows("visits.csv"), rows("records.csv"), rows("photos.csv"), rows("deletions.csv")
        c = man.get("counts", {})
        if (c.get("visits"), c.get("records"), c.get("photos"), c.get("deletions")) != (len(vis), len(recs), len(ph), len(dels)):
            bad(f"manifest counts {c} do not match rows {len(vis), len(recs), len(ph), len(dels)}")
        if c.get("form_entries") != 0 or c.get("repeat_rows") != 0:
            bad("form_entries/repeat_rows should be 0 in stage 2")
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
        for p in ph:
            if f"photos/{p['file_name']}" not in names:
                bad(f"photos.csv lists {p['file_name']} but the file is missing")
            if p["owner_uuid"] not in ruuids:
                bad(f"photo {p['file_name']}: owner record not in this export")
            if p["owner_type"] != "record" or p["question_name"] or not is_uuid(p["photo_uuid"]) or not TS.match(p["taken_at"]):
                bad(f"photo {p['file_name']}: owner_type/question/uuid/taken_at")
            if not re.fullmatch(r"\d{4}-\d\d-\d\d_[A-Za-z0-9_]+_[A-Z]-\d{4,}_\d+\.jpg", p["file_name"]):
                bad(f"photo name {p['file_name']} not <date>_<site>_<ref>_<n>.jpg")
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
        if gj.get("type") != "FeatureCollection" or len(gj["features"]) != sum(1 for r in recs if r["lat"]):
            bad("points.geojson does not match located records")
        for f in gj["features"]:
            if set(f["properties"]) != {"kind", "ref", "name", "grid_ref"}:
                bad(f"points.geojson properties {sorted(f['properties'])}")
        summary.append(f"{name}: scope '{scope}', visits {len(vis)}, records {len(recs)}, photos {len(ph)}, deletions {len(dels)}"
                       + (f", {refs_missing} earlier-export photo name(s) listed" if refs_missing else ""))
    print("\n".join(summary))
    print("PROBLEMS:" if problems else "ALL OK", *problems, sep="\n  ")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
