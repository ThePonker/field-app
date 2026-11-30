"""Stage-2 checks in headless Chrome with Pixel 7 emulation (workspace only).

Usage: python3 tools/phone_test.py <base url> <phone pack zip> <map pack .pmtiles> <out dir>
"""
import csv
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

base, phone_pack, map_pack, out = sys.argv[1], sys.argv[2], sys.argv[3], Path(sys.argv[4])
out.mkdir(parents=True, exist_ok=True)
HERE = Path(__file__).parent
problems, notes = [], []


def check(ok, what):
    (notes if ok else problems).append(("PASS " if ok else "FAIL ") + what)
    print(notes[-1] if ok else problems[-1], flush=True)


photo = out / "test_photo.jpg"
Image.new("RGB", (4000, 3000), (90, 130, 70)).save(photo, quality=90)

SEED = """async () => {
  const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 30;
  canvas.getContext('2d').fillRect(0, 0, 40, 30);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg'));
  const open = indexedDB.open('field_app', 10);       // Dexie version 1 = IndexedDB version 10
  open.onupgradeneeded = () => {
    const d = open.result;
    d.createObjectStore('kv', { keyPath: 'key' });
    d.createObjectStore('records', { keyPath: 'record_uuid' }).createIndex('created_at', 'created_at');
    d.createObjectStore('photos', { keyPath: 'uuid' }).createIndex('owner_uuid', 'owner_uuid');
    d.createObjectStore('results', { keyPath: 'test' });
  };
  const db = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
  const V = 'aaaaaaaa-0000-4000-8000-000000000001';
  const visit = { visit_uuid: V, visit_ref: 'TEST', device: 'W', mode: 'Personal', site_name: 'Stage 1 test', date: '2026-11-29',
    created_at: '2026-11-29T10:00:00', updated_at: '2026-11-29T10:00:00' };
  const names = ['Carabus violaceus', '', 'Pterostichus madidus', 'Lucanus cervus'];
  const recs = names.map((n, i) => ({ record_uuid: `bbbbbbbb-0000-4000-8000-00000000000${i + 1}`, record_ref: `W-000${i + 1}`, visit_uuid: V,
    device: 'W', mode: 'Personal', site_name: 'Stage 1 test', date: '2026-11-29', time: `10:0${i}`, species_name: n,
    species_tvk: n ? `NBNSYS000000000${i}` : '', common_name: '', order_name: 'Coleoptera', family: 'Carabidae', taxon_rank: 'Species',
    unidentified: n ? '' : 'yes', unidentified_note: n ? '' : 'stage 1 test', quantity: '', sex: '', stage: 'Adult',
    method: 'Field Observation', certainty: n ? 'Certain' : '', grid_ref: 'SU74235385', gridref_precision_m: 10, gridref_source: 'GPS',
    lat: 51.27903, lon: -0.93702, gps_accuracy_m: 4, recorder: '', determiner: '', comment: 'stage 1 test record', keep_flag: '',
    photo_files: '', created_at: `2026-11-29T10:0${i}:00`, updated_at: `2026-11-29T10:0${i}:00`, _visit: visit }));
  const tx = db.transaction(['kv', 'records', 'photos'], 'readwrite');
  recs.forEach((r) => tx.objectStore('records').put(r));
  [[recs[0], 'a'], [recs[2], 'b']].forEach(([r, k]) => tx.objectStore('photos').put({ uuid: `cccccccc-0000-4000-8000-00000000000${k === 'a' ? 1 : 2}`,
    owner_uuid: r.record_uuid, blob, w: 40, h: 30, bytes: blob.size, original_bytes: blob.size, taken_at: '2026-11-29T10:05:00.000Z' }));
  tx.objectStore('kv').put({ key: 'device', value: 'W' });
  tx.objectStore('kv').put({ key: 'counter_record', value: 4 });
  tx.objectStore('kv').put({ key: 'test_visit', value: V });
  await new Promise((res) => { tx.oncomplete = res; });
  db.close();
  return recs.length;
}"""

IDB_ALL = """async (store) => {
  const db = await new Promise((res, rej) => { const o = indexedDB.open('field_app'); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
  const rows = await new Promise((res) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); });
  db.close();
  return rows.map((r) => ({ ...r, blob: undefined }));
}"""

IDB_PUT = """async ([store, row]) => {
  const db = await new Promise((res, rej) => { const o = indexedDB.open('field_app'); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
  await new Promise((res) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(row); tx.oncomplete = res; });
  db.close();
}"""


def read_zip(path):
    z = zipfile.ZipFile(path)

    def rows(n):
        return list(csv.DictReader(io.StringIO(z.read(n)[3:].decode("utf-8"), newline=""))) if n in z.namelist() else []
    return z, {n: rows(n) for n in ("visits.csv", "records.csv", "photos.csv", "deletions.csv")}


def run_checker(*zips):
    r = subprocess.run([sys.executable, "-I", str(HERE / "check_export.py"), "--pack", phone_pack, *map(str, zips)],
                       capture_output=True, text=True)
    print(r.stdout + r.stderr, flush=True)
    return r.returncode == 0 and "ALL OK" in r.stdout


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
    ctx = browser.new_context(**p.devices["Pixel 7"], geolocation={"latitude": 51.27903, "longitude": -0.93702, "accuracy": 4},
                              permissions=["geolocation"], accept_downloads=True)
    ctx.add_init_script("""window.__shareMode = null; window.__shared = null;
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => window.__shareMode !== null && !!d.files });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { if (window.__shareMode === 'cancel') throw new DOMException('cancelled', 'AbortError');
        window.__shared = d.files.map((f) => f.name); } });""")
    page = ctx.new_page()
    errors, dialogs = [], []
    page.on("console", lambda m: errors.append(m.text + " @ " + str(m.location.get("url"))) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    ctx.on("response", lambda r: print("HTTP", r.status, r.url, flush=True) if r.status >= 400 else None)
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))

    def tab(name):
        page.click(f"button[data-screen={name}]")

    def text(sel):
        return page.inner_text(sel)

    def pick_species(query):
        page.fill("#sp-q", query)
        page.wait_for_selector(".hit")
        page.click(".hit >> nth=0")
        page.wait_for_function("document.querySelector('#sp-picked')?.textContent.includes('Picked')")

    def wait_fix(prefix="SU"):
        page.wait_for_function(f"document.querySelector('#fix')?.textContent.startsWith('{prefix}')", timeout=15000)

    def export_download(button):
        with page.expect_download() as dl:
            page.click(button)
        path = out / dl.value.suggested_filename
        dl.value.save_as(path)
        page.wait_for_selector("#ex-log:has-text('Exported Field_')")
        return path

    # ------------------------------------------------------------ stage-1 data first, then the upgrade
    page.goto(base + "icons/icon-192.png")
    check(page.evaluate(SEED) == 4, "stage-1 style database seeded (4 records, 2 photos, counter 4)")
    page.goto(base)
    page.wait_for_selector("#screen-visits h2:has-text('Visits')", timeout=20000)
    page.wait_for_timeout(1500)
    page.reload()
    page.wait_for_selector("#screen-visits h2:has-text('Visits')")
    check(page.evaluate("!!navigator.serviceWorker.controller"), "service worker controls the page (offline ready)")
    vtxt = text("#screen-visits")
    check("TEST" in vtxt and "4 records, 2 photos" in vtxt, f"stage-1 data opens after the upgrade as visit TEST ({vtxt.splitlines()[3:5]})")
    check("Not yet exported: 4 records, 2 photos" in text("#banner"), f"banner counts what is not exported ({text('#banner')})")
    check(text("button[data-screen=more]") == "More" and [b.inner_text() for b in page.query_selector_all(".tabs button")]
          == ["Visits", "Record", "Map", "Export", "More"], "bottom bar: Visits, Record, Map, Export, More")

    # ------------------------------------------------------------ packs under More
    tab("more")
    page.click("#go-packs")
    with page.expect_file_chooser() as fc:
        page.click("#open-packs")
    fc.value.set_files([phone_pack, map_pack])
    page.wait_for_selector("#screen-more >> text=Zoomstack_Hook", timeout=60000)
    txt = text("#screen-more")
    check("taxa" in txt and "113291" in txt, "phone pack loaded with 113,291 taxa (More > Packs)")
    check("Zoomstack_Hook" in txt, "map pack stored in private file space")
    page.click("#back")
    page.fill("#def-rec", "Heeney, Wil")
    page.press("#def-rec", "Tab")
    page.select_option("#add-method", "Pitfall Trap")
    page.wait_for_selector("#usual .row")
    page.select_option("#add-method", "Net")
    page.wait_for_function("document.querySelectorAll('#usual .row').length === 2")
    check("Heeney, Wil" == page.input_value("#def-rec") and page.inner_text("#usual").startswith("Pitfall Trap"), "default recorder and usual methods set")

    # ------------------------------------------------------------ new Personal visit, site suggestions
    tab("visits")
    page.click("#new-visit")
    check(page.input_value("#recorder") == "Heeney, Wil", "recorder defaults to the phone setting")
    page.fill("#site", "Aston Rowant")
    page.press("#site", "Tab")
    check(page.input_value("#site-ref") == "SU7279", "site from sites.json brings its grid ref")
    check(page.locator("#site-list option[value='Alsager']").count() == 1, "site suggestions come from sites.json")
    page.fill("#site", "Murrell Green test field")
    page.wait_for_function("document.querySelector('#site-gps-note')?.textContent.includes('SU')", timeout=15000)
    page.click("#site-gps")
    check(page.input_value("#site-ref") == "SU74235385", "site grid ref from 'Use GPS now'")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check("Murrell Green test field" in text("#screen-visits h2") and "Personal" in text("#screen-visits"), "visit W-V0001 started")

    # ------------------------------------------------------------ record 1: species ranking, Male, Save + other sex
    page.click("#add-rec")
    page.fill("#sp-q", "pter mad")
    page.wait_for_selector(".hit")
    first, timing = text(".hit >> nth=0"), text("#sp-time")
    check("Pterostichus madidus" in first, f"'pter mad' finds Pterostichus madidus first ({timing})")
    page.fill("#sp-q", "black clock")
    page.wait_for_selector(".hit")
    check("Pterostichus madidus" in text(".hit >> nth=0"), "common name 'black clock' finds P. madidus")
    page.fill("#sp-q", "violet ground")
    page.wait_for_selector(".hit")
    page.click(".hit >> nth=0")
    page.wait_for_function("document.querySelector('#sp-picked')?.textContent.includes('Carabus violaceus')")
    check("Carabus violaceus" in text("#sp-picked"), "species picked")
    check(page.eval_on_selector("#method", "e => e.options[0].text + ',' + e.options[1].text") == "Pitfall Trap,Net", "usual methods listed first")
    wait_fix()
    check(text("#fix") == "SU74235385", f"GPS at ±4 m gives 8-figure grid ref ({text('#fix')})")
    page.fill("#qty", "3")
    page.select_option("#sex", "Male")
    page.select_option("#method", "Net")
    page.select_option("#stage", "Adult")
    page.click("#save-other")
    page.wait_for_selector("h2:has-text('New record')")
    page.wait_for_function("document.querySelector('#fix-note')?.textContent.includes('same place as W-0005')")
    check(page.input_value("#sex") == "Female" and page.input_value("#qty") == "" and "Carabus violaceus" in text("#sp-picked")
          and page.input_value("#method") == "Net" and text("#fix") == "SU74235385",
          "Save + other sex opens a Female form with same species/place/method and blank No.")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    vt = text("#screen-visits")
    check("W-0005" in vt and "W-0006" in vt and "No. 3 · Male" in vt and "present · Female" in vt, "visit page lists W-0005 (No. 3 Male) and W-0006 (Female, present)")

    # ------------------------------------------------------------ blank No.
    tab("record")
    pick_species("pter mad")
    check(page.input_value("#method") == "Net", "method defaults to the one used last")
    wait_fix()
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check("W-0007" in text("#screen-visits"), "record with blank No. saved as W-0007 (counter continues from stage 1)")

    # ------------------------------------------------------------ unidentified with note and two photos
    page.click("#add-rec")
    page.check("#unident")
    page.fill("#un-note", "small black beetle")
    wait_fix()
    for i in (1, 2):
        with page.expect_file_chooser() as fc:
            page.click("#photo")
        fc.value.set_files(str(photo))
        page.wait_for_function(f"document.querySelectorAll('#photos img').length === {i}", timeout=20000)
    check("2000×1500" in text("#rec-log"), f"photo resized to 2000 px ({text('#rec-log')})")
    check("Edit W-0008" in text("#screen-record h2"), "taking a photo saved the record first (now editing W-0008)")
    alts = page.eval_on_selector_all("#photos img", "els => els.map(e => e.alt)")
    check(len(alts) == 2 and re.fullmatch(r"\d{4}-\d\d-\d\d_Murrell_Green_test_field_W-0008_[12]\.jpg", alts[0]), f"photo names fixed at capture ({alts})")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check("unidentified" in text("#screen-visits") and "2 photos" in text("#screen-visits"), "unidentified record shows with its 2 photos")

    # ------------------------------------------------------------ typed grid ref (bad one rejected)
    tab("record")
    pick_species("lucanus")
    page.fill("#typed", "ZZ99")
    page.click("#save")
    page.wait_for_selector("#typed-msg:has-text('Not a')")
    check("Fix the grid ref" in text("#msg") and "New record" in text("#screen-record h2"), "bad typed grid ref rejected, form kept")
    page.fill("#typed", "SU 7453")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check("W-0009" in text("#screen-visits") and "SU7453" in text("#screen-visits"), "typed grid ref record saved (W-0009)")

    # ------------------------------------------------------------ edit a record (not yet exported)
    page.click("[data-rec] >> text=W-0007")
    check("Edit W-0007" in text("#screen-record h2"), "record opens for editing")
    page.fill("#qty", "2")
    page.fill("#comment", "edited before export")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check("No. 2" in text("#screen-visits"), "edit saved (W-0007 now No. 2)")

    # ------------------------------------------------------------ export 1 (route C download)
    tab("export")
    check("2 visit(s), 9 record(s), 4 photo(s), 0 deletion(s)" in text("#waiting"), f"export screen counts what is waiting ({text('#waiting')})")
    z1path = export_download("#rc")
    z, t = read_zip(z1path)
    man = json.loads(z.read("manifest.json"))
    check(man["scope"] == "since last export" and man["counts"] == {"visits": 2, "records": 9, "form_entries": 0, "repeat_rows": 0, "photos": 4, "deletions": 0},
          f"export 1: scope and counts {man['counts']}")
    by = {r["record_ref"]: r for r in t["records.csv"]}
    check(by["W-0005"]["quantity"] == "3" and by["W-0005"]["sex"] == "Male" and by["W-0006"]["sex"] == "Female" and by["W-0006"]["quantity"] == ""
          and by["W-0005"]["species_tvk"] == by["W-0006"]["species_tvk"] and by["W-0005"]["grid_ref"] == by["W-0006"]["grid_ref"] == "SU74235385",
          "W-0005 Male No. 3 and W-0006 Female (blank No.) share species and place")
    check(by["W-0005"]["mode"] == "Personal" and by["W-0005"]["site_name"] == "Murrell Green test field" and by["W-0005"]["recorder"] == "Heeney, Wil"
          and by["W-0005"]["determiner"] == "Heeney, Wil" and by["W-0005"]["gridref_source"] == "GPS", "visit context and people filled in records.csv")
    check(by["W-0008"]["unidentified"] == "yes" and by["W-0008"]["unidentified_note"] == "small black beetle" and by["W-0008"]["species_name"] == ""
          and len(by["W-0008"]["photo_files"].split("; ")) == 2, "unidentified record with note and 2 photo names")
    check(by["W-0009"]["gridref_source"] == "typed" and by["W-0009"]["grid_ref"] == "SU7453" and by["W-0009"]["gridref_precision_m"] == "1000"
          and by["W-0009"]["lat"] != "", "typed record: source typed, 1 km, point derived")
    check(by["W-0007"]["quantity"] == "2" and by["W-0007"]["comment"] == "edited before export", "edited record exported with its edit")
    check({r["visit_ref"] for r in t["visits.csv"]} == {"TEST", "W-V0001"}, "TEST visit exported with the stage-1 records")
    check(all(r["file_name"].endswith(".jpg") for r in t["photos.csv"]) and len(t["photos.csv"]) == 4, "4 photos with names")
    check(run_checker(z1path), "check_export.py: export 1 is fine")
    page.wait_for_selector("#clear-box:has-text('Have the files arrived in OneDrive?')")
    check("Have the files arrived in OneDrive?" in text("#clear-box") and page.locator("#banner.show").count() == 0, "after export: arrival question shown, banner gone")
    check("0 visit(s), 0 record(s), 0 photo(s), 0 deletion(s)" in text("#waiting"), "nothing waiting after the export")

    # ------------------------------------------------------------ visit 2 (Commercial), site suggested from visit 1
    tab("visits")
    page.click("#new-visit")
    page.wait_for_selector("#site")
    check(page.locator("#site-list option[value='Murrell Green test field']").count() == 1, "site suggestion from an earlier visit")
    page.select_option("#mode", "Commercial")
    page.select_option("#job", "Hook")
    page.fill("#site", "Murrell Green test field")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0002')")
    check("Commercial" in text("#screen-visits") and "Hook" in text("#screen-visits"), "Commercial visit W-V0002 with job Hook")
    # GPS precision follows accuracy, approximate location refused
    page.click("#add-rec")
    pick_species("lucanus")
    ctx.set_geolocation({"latitude": 51.28, "longitude": -0.94, "accuracy": 2500})
    page.wait_for_function("document.querySelector('#fix-note')?.textContent.includes('Approximate')", timeout=40000)
    check(text("#fix") == "no grid ref", "approximate location: grid ref refused")
    page.click("#save")
    check("No grid ref yet" in text("#msg"), "cannot save without a grid ref")
    ctx.set_geolocation({"latitude": 51.27903, "longitude": -0.93702, "accuracy": 12})
    page.wait_for_function("document.querySelector('#fix-note')?.textContent.startsWith('±12 m')", timeout=15000)
    check(text("#fix") == "SU742538", f"GPS at ±12 m gives 6-figure grid ref ({text('#fix')})")
    ctx.set_geolocation({"latitude": 51.27903, "longitude": -0.93702, "accuracy": 8})
    page.wait_for_function("document.querySelector('#fix-note')?.textContent.startsWith('±8 m')", timeout=15000)
    check(text("#fix") == "SU74235385", f"GPS at ±8 m gives 8-figure grid ref ({text('#fix')})")
    page.fill("#subloc", "north ride")
    page.fill("#trapno", "T4")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0002')")
    check("W-0010" in text("#screen-visits"), "W-0010 saved in the Commercial visit")

    # ------------------------------------------------------------ edits and deletes after export 1, then export 2
    page.click("button[data-screen=visits]")
    page.click("[data-visit] >> text=W-V0001")
    page.wait_for_selector("[data-rec]")
    page.click("[data-rec] >> text=W-0005")
    page.fill("#comment", "changed after export")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    page.click("[data-rec] >> text=W-0006")
    dialogs.clear()
    page.click("#del-rec")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check(any("W-0006" in d and "exported before" in d for d in dialogs), f"deleting an exported record asks first ({dialogs[-1:]})")
    page.click("[data-rec] >> text=W-0008")
    dialogs.clear()
    page.click("[data-del-photo] >> nth=1")
    page.wait_for_function("document.querySelectorAll('#photos img').length === 1")
    check(any("Remove photo" in d and "exported before" in d for d in dialogs), "removing an exported photo asks first")
    page.click("#back")
    page.click("#end-visit")
    page.wait_for_function("!document.querySelector('#end-visit')")
    tab("export")
    check("2 visit(s), 3 record(s), 0 photo(s), 2 deletion(s)" in text("#waiting"), f"waiting: visits, changed + new records, 2 deletions ({text('#waiting')})")
    z2path = export_download("#rc")
    z, t = read_zip(z2path)
    man = json.loads(z.read("manifest.json"))
    refs = sorted(r["record_ref"] for r in t["records.csv"])
    check(refs == ["W-0005", "W-0008", "W-0010"], f"export 2 has only edited/new records, not unchanged ones ({refs})")
    dels = {(d["item_type"], d["item_ref"]) for d in t["deletions.csv"]}
    check(len(dels) == 2 and ("record", "W-0006") in dels and any(k == "photo" and "W-0008_2" in r for k, r in dels), f"deletions.csv has the record and the photo ({sorted(dels)})")
    check(man["counts"]["deletions"] == 2 and not t["photos.csv"] and {r["visit_ref"] for r in t["visits.csv"]} == {"W-V0001", "W-V0002"}, "export 2 manifest, visits and no repeated photos")
    w8 = next(r for r in t["records.csv"] if r["record_ref"] == "W-0008")
    check(len(w8["photo_files"].split("; ")) == 1 and "W-0008_1" in w8["photo_files"], "records.csv photo_files lists the record's remaining photo")
    w10 = next(r for r in t["records.csv"] if r["record_ref"] == "W-0010")
    check(w10["mode"] == "Commercial" and w10["project_name"] == "Hook" and w10["client"] == "TBC" and w10["sub_location"] == "north ride"
          and w10["trap_number"] == "T4", "Commercial record carries project, client, sub-location and trap no.")
    v1 = next(v for v in t["visits.csv"] if v["visit_ref"] == "W-V0001")
    check(v1["end_time"] != "", "visit end time exported")
    check(run_checker(z2path), "check_export.py: export 2 is fine")

    # ------------------------------------------------------------ re-export of visit W-V0001
    page.select_option("#re-visit", value=page.eval_on_selector("#re-visit option:has-text('W-V0001')", "e => e.value"))
    z3path = export_download("#re-c")
    z, t = read_zip(z3path)
    man = json.loads(z.read("manifest.json"))
    refs = sorted(r["record_ref"] for r in t["records.csv"])
    check(man["scope"] == "re-export of visit W-V0001" and refs == ["W-0005", "W-0007", "W-0008", "W-0009"] and len(t["photos.csv"]) == 1
          and [v["visit_ref"] for v in t["visits.csv"]] == ["W-V0001"] and not t["deletions.csv"], f"re-export of the visit has everything ({refs})")
    check(run_checker(z3path), "check_export.py: re-export is fine")

    # ------------------------------------------------------------ Clear exported visits (no deletions rows)
    tab("visits")
    page.click('[data-visit]:has(b:text-is("TEST"))')
    page.wait_for_selector("[data-rec]")
    page.click("[data-rec] >> text=W-0001")
    page.fill("#comment", "touched after export")
    page.click("#save")
    tab("export")
    page.wait_for_selector("#arrived")
    check(len(page.evaluate(IDB_ALL, "deletions")) == 2, "two (exported) deletions rows before clearing")
    page.click("#arrived")
    page.wait_for_selector("#clear-go")
    lst = text("#clear-list")
    check("W-V0001" in lst and "TEST" not in lst and "W-V0002" not in lst, f"only visits fully exported and unchanged are offered ({lst.splitlines()[1:3]})")
    dialogs.clear()
    page.click("#clear-go")
    page.wait_for_selector("#ex-log:has-text('Cleared 1 visit')")
    check(any("not a deletion" in d for d in dialogs), "clearing asks first and says it is not a deletion")
    check(len(page.evaluate(IDB_ALL, "deletions")) == 0, "clearing added no deletions rows (exported ones removed)")
    check("1 visit(s), 1 record(s), 0 photo(s), 0 deletion(s)" in text("#waiting"), f"only the touched test record is waiting ({text('#waiting')})")
    recs_left = {r["record_ref"] for r in page.evaluate(IDB_ALL, "records")}
    check(recs_left == {"W-0001", "W-0002", "W-0003", "W-0004", "W-0010"} and len(page.evaluate(IDB_ALL, "photos")) == 2,
          f"W-V0001 records and photo gone from the phone, others kept ({sorted(recs_left)})")

    # ------------------------------------------------------------ route B (share) incl. a cancelled share
    page.evaluate("window.__shareMode = 'cancel'")
    page.click("#rb")
    page.wait_for_selector("#ex-log:has-text('Share cancelled')")
    check("1 visit(s), 1 record(s)" in text("#waiting"), "a cancelled share marks nothing as exported")
    page.evaluate("window.__shareMode = 'ok'")
    page.click("#rb")
    page.wait_for_selector("#ex-log:has-text('Exported Field_')")
    shared = page.evaluate("window.__shared")
    check(any(n.endswith("__manifest.json.txt") for n in shared) and any(n.endswith("__records.csv") for n in shared)
          and any(n.endswith("__points.geojson.txt") for n in shared) and all(re.match(r"Field_W_\d{8}-\d{4}__", n) for n in shared),
          f"route B shares files with prefixed names, json as .txt ({shared[:3]})")
    check("0 visit(s), 0 record(s)" in text("#waiting"), "after a successful share nothing is waiting")

    # ------------------------------------------------------------ map: records, open visit highlighted, tap for ref
    tab("map")
    page.wait_for_function("document.querySelector('#map-status')?.textContent.startsWith('Map ready')", timeout=30000)
    page.wait_for_timeout(2500)
    box = page.locator("#map").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.wait_for_selector(".maplibregl-popup", timeout=10000)
    check("W-0010" in text(".maplibregl-popup"), f"tapping a point lists its record refs ({text('.maplibregl-popup').replace(chr(10), ' | ')})")
    page.screenshot(path=str(out / "map.png"))
    page.click("div:has(> b:text-is('W-0010')) >> a")
    page.wait_for_selector("h2:has-text('Edit W-0010')")
    check(True, "popup link opens the record")

    # ------------------------------------------------------------ photo after the app was closed with the camera open
    rec10 = next(r for r in page.evaluate(IDB_ALL, "records") if r["record_ref"] == "W-0010")
    page.evaluate(IDB_PUT, ["kv", {"key": "camera_pending", "value": {"owner": rec10["record_uuid"], "at": int(page.evaluate("Date.now()"))}}])
    page.reload()
    page.wait_for_selector("h2:has-text('Edit W-0010')", timeout=15000)
    check(page.locator("#photo").is_enabled(), "after a reload during the camera the same record reopens")
    page.set_input_files("#camera-input", str(photo))
    page.wait_for_function("document.querySelectorAll('#photos img').length === 1", timeout=20000)
    ph = [x for x in page.evaluate(IDB_ALL, "photos") if x["owner_uuid"] == rec10["record_uuid"]]
    check(len(ph) == 1, "photo taken after the reopen goes to the right record")

    # ------------------------------------------------------------ Clear test data
    tab("more")
    page.click("#go-storage")
    page.wait_for_selector("#clear-test")
    check("Records:" in text("#screen-more") and "Photos:" in text("#screen-more") and "Map packs:" in text("#screen-more"), "storage split into records, photos and map packs")
    dialogs.clear()
    page.click("#clear-test")
    page.wait_for_selector("#st-log:has-text('Test data cleared')")
    vis = {v["visit_ref"] for v in page.evaluate(IDB_ALL, "visits")}
    recs = {r["record_ref"] for r in page.evaluate(IDB_ALL, "records")}
    check(vis == {"W-V0002"} and recs == {"W-0010"} and len(page.evaluate(IDB_ALL, "photos")) == 1 and not page.evaluate(IDB_ALL, "results")
          and not page.evaluate(IDB_ALL, "deletions"), f"test visit, records, photos and results gone; real visit kept ({vis}, {recs})")
    check(any("4 record(s), 2 photo(s)" in d for d in dialogs), "clear test data asks first, stating counts")
    page.click("#back")
    check(page.input_value("#def-rec") == "Heeney, Wil", "settings kept")
    page.click("#go-packs")
    page.wait_for_selector("#open-packs")
    check("Zoomstack_Hook" in text("#screen-more") and "113291" in text("#screen-more"), "packs kept")

    # ------------------------------------------------------------ offline after reload
    ctx.set_offline(True)
    page.reload()
    page.wait_for_selector("#screen-visits h2:has-text('Visits')", timeout=15000)
    check("W-V0002" in text("#screen-visits"), "visits still there after an offline reload")
    tab("record")
    page.fill("#sp-q", "lucanus")
    page.wait_for_selector(".hit")
    check("Lucanus cervus" in text("#sp-hits"), "species search works offline after reload")
    tab("map")
    page.wait_for_function("document.querySelector('#map-status')?.textContent.startsWith('Map ready')", timeout=30000)
    check(True, "offline map drawn: " + text("#map-status"))
    tab("export")
    page.wait_for_selector("#waiting")
    check("0 visit(s)" in text("#waiting") or "visit(s)" in text("#waiting"), "export screen works offline")
    ctx.set_offline(False)
    real_errors = [e for e in errors if "favicon" not in e]
    check(not real_errors, f"no console errors ({real_errors[:3]})")
    browser.close()

print("\n" + "\n".join(problems) if problems else "")
print(f"\n{len(notes)} passed, {len(problems)} failed")
sys.exit(1 if problems else 0)
