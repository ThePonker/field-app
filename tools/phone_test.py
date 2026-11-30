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
    check(page.locator("#site-ref, #site-gps").count() == 0, "visit form has no site grid ref field or Use GPS button")
    check(page.locator("#site-list option[value='Alsager']").count() == 1, "site suggestions come from sites.json")
    page.fill("#site", "Murrell Green test field")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    check("Murrell Green test field" in text("#screen-visits h2") and "Personal" in text("#screen-visits"), "visit W-V0001 started")
    v1row = next(v for v in page.evaluate(IDB_ALL, "visits") if v["visit_ref"] == "W-V0001")
    check(v1row["site_gridref"] == "", "new visit has a blank site_gridref")
    page.evaluate(IDB_PUT, ["visits", {**v1row, "site_gridref": "SU7453"}])      # an existing value (from an older version)
    page.click("#edit-visit")
    page.wait_for_selector("h2:has-text('Edit W-V0001')")
    page.fill("#notes", "edited visit")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    v1row = next(v for v in page.evaluate(IDB_ALL, "visits") if v["visit_ref"] == "W-V0001")
    check(v1row["site_gridref"] == "SU7453" and v1row["notes"] == "edited visit", "editing a visit keeps its existing site_gridref")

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
    check(page.locator("#trapno, #keep").count() == 0 and page.locator("#subloc").count() == 1, "record screen: no Trap no. or Keep, Sub-location kept")
    wait_fix()
    check(text("#fix") == "SU74235385", f"GPS at ±4 m gives 8-figure grid ref ({text('#fix')})")
    page.fill("#qty", "3")
    page.select_option("#sex", "Male")
    page.select_option("#method", "Net")
    page.select_option("#stage", "Adult")
    page.click("#save-other")
    page.wait_for_selector("h2:has-text('New record')")
    page.wait_for_function("document.querySelector('#same-note')?.textContent === 'Same place as W-0005'")
    check(text("#use-gps") == "Change to where I am now" and page.is_visible("#same-note"), "carried place: 'Same place as W-0005' line and 'Change to where I am now'")
    ctx.set_geolocation({"latitude": 51.2815, "longitude": -0.9310, "accuracy": 30})     # the phone has moved before the second save
    page.wait_for_function("document.querySelector('#best-note')?.textContent.includes('±30 m')", timeout=15000)
    check(page.input_value("#sex") == "Female" and page.input_value("#qty") == "" and "Carabus violaceus" in text("#sp-picked")
          and page.input_value("#method") == "Net" and text("#fix") == "SU74235385",
          "Save + other sex opens a Female form with same species/place/method and blank No.")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0001')")
    ctx.set_geolocation({"latitude": 51.27903, "longitude": -0.93702, "accuracy": 4})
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
    check(all(by[k][c] == by["W-0005"][c] for k in ("W-0006",) for c in ("grid_ref", "lat", "lon", "gps_accuracy_m", "gridref_precision_m")) and by["W-0006"]["gps_accuracy_m"] == "4",
          f"Save + other sex: identical grid_ref, lat, lon, accuracy although the phone moved ({by['W-0006']['grid_ref']}, {by['W-0006']['lat']}, {by['W-0006']['lon']}, ±{by['W-0006']['gps_accuracy_m']})")
    check(by["W-0005"]["trap_number"] == "" and by["W-0005"]["keep_flag"] == "", "trap_number and keep_flag exported blank")
    vrows = {r["visit_ref"]: r for r in t["visits.csv"]}
    check(vrows["W-V0001"]["site_gridref"] == "SU7453" and vrows["TEST"]["site_gridref"] == "", "visits.csv keeps an existing site_gridref, others blank")
    check(re.fullmatch(r"Field_W_\d{8}-\d{6}\.zip", z1path.name) is not None, f"zip name has seconds ({z1path.name})")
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
          and w10["trap_number"] == "" and w10["keep_flag"] == "", "Commercial record carries project, client, sub-location; trap_number and keep_flag blank")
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
          and any(n.endswith("__points.geojson.txt") for n in shared) and all(re.match(r"Field_W_\d{8}-\d{6}__", n) for n in shared),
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
    xb = lambda: page.locator(".maplibregl-popup-close-button").bounding_box()
    before = xb()
    check(page.locator(".maplibregl-popup-content > .pop-list").count() == 1 and page.locator(".pop-list .maplibregl-popup-close-button").count() == 0,
          "pop-up: the list is an inner scroll container, the close button is outside it")
    page.evaluate("""() => { const l = document.querySelector('.pop-list'); for (let i = 0; i < 40; i++) { const d = document.createElement('div'); d.textContent = 'W-9' + i + ' filler row'; l.appendChild(d); } l.scrollTop = 99999; }""")
    page.wait_for_timeout(300)
    after = xb()
    check(page.evaluate("(() => { const l = document.querySelector('.pop-list'); return l.scrollTop > 50 && l.scrollHeight > l.clientHeight; })()")
          and before == after and page.is_visible(".maplibregl-popup-close-button"), f"pop-up: x stays at the top-right when the list is scrolled ({before} vs {after})")
    page.evaluate("document.querySelector('.pop-list').scrollTop = 0; document.querySelectorAll('.pop-list div').forEach((d) => { if (d.textContent.includes('filler row')) d.remove(); })")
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

    # ------------------------------------------------------------ 0.2.1: best fix, grid ref lock, padlocks, wait for 8 figures
    P0 = (51.27903, -0.93702)

    def geo(dlat=0.0, acc=4, dlon=0.0):
        ctx.set_geolocation({"latitude": P0[0] + dlat, "longitude": P0[1] + dlon, "accuracy": acc})

    def kvrow(key):
        return next((r["value"] for r in page.evaluate(IDB_ALL, "kv") if r["key"] == key), None)

    def kv_keys(prefix):
        return [r["key"] for r in page.evaluate(IDB_ALL, "kv") if r["key"].startswith(prefix)]

    def has(sel, t, timeout=15000):
        page.wait_for_function(f"document.querySelector({json.dumps(sel)})?.textContent.includes({json.dumps(t)})", timeout=timeout)

    def v3_records():
        vu = next(v["visit_uuid"] for v in page.evaluate(IDB_ALL, "visits") if v["visit_ref"] == "W-V0003")
        return sorted((r for r in page.evaluate(IDB_ALL, "records") if r["visit_uuid"] == vu), key=lambda r: r["record_ref"])

    def save_new(query="lucanus"):
        pick_species(query)
        page.click("#save")
        page.wait_for_selector("h2:has-text('W-V0003')")

    tab("visits")
    page.click("#new-visit")
    page.fill("#site", "Lock test field")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0003')")
    # R0: saved before any lock, at 6 figures
    geo(0.002, 20)
    page.click("#add-rec")
    has("#best-note", "best of last 30 s: ±20 m")
    r0 = text("#fix")
    save_new()
    R0 = v3_records()[0]
    check(R0["grid_ref"] == r0 and len(r0) == 8 and R0["gridref_precision_m"] == 100 and R0["gps_accuracy_m"] == 20, f"record saved at ±20 m is a 6-figure ref ({r0})")

    # best fix, and lock at 6 figures
    page.click("#add-rec")
    has("#best-note", "±20 m")
    check(page.is_enabled("#lock") and "primary" not in (page.get_attribute("#lock", "class") or ""), "Lock enabled at 6 figures, not styled primary")
    page.click("#lock")
    has("#locked-text", "🔒 Locked: ")
    lk = kvrow(f"gridlock_{R0['visit_uuid']}")
    check(lk and lk["gridref"] == r0 and lk["precision"] == 100 and lk["acc"] == 20 and lk["source"] == "GPS" and {"lat", "lon"} <= set(lk),
          f"lock at 6 figures stored in kv gridlock_<visit> ({lk})")
    check(f"🔒 Locked: {r0} (±20 m)" == text("#locked-text") and page.is_visible("#unlock") and not page.is_visible("#lock"), "locked line shows grid ref and accuracy with an Unlock button")
    page.click("#unlock")
    page.wait_for_selector("#lock", state="visible")
    check(kvrow(f"gridlock_{R0['visit_uuid']}") is None and not page.is_visible("#locked-box"), "Unlock clears the lock")
    geo(0.002, 6)
    has("#best-note", "best of last 30 s: ±6 m")
    check(text("#fix-note").startswith("±6 m"), "best fix: the better of two readings is shown (±20 then ±6 gives ±6)")
    geo(0.002, 15)
    page.wait_for_timeout(1200)
    check("±6 m" in text("#best-note") and text("#fix-note").startswith("±6 m"), "best fix: a worse later reading does not replace it")
    geo(0.00233, 9)                                      # about 36 m away: start afresh
    has("#best-note", "±9 m")
    check(text("#fix-note").startswith("±9 m"), "best fix: resets after a 30 m move (shows ±9, not the old ±6)")
    check("primary" in (page.get_attribute("#lock", "class") or ""), "Lock styled primary at 8 figures")
    page.click("#lock")
    has("#locked-text", "(±9 m)")
    L = kvrow(f"gridlock_{R0['visit_uuid']}")
    check(L and len(L["gridref"]) == 10 and L["precision"] == 10 and L["acc"] == 9, f"lock at 8 figures stored ({L})")

    # the locked place is used by the next new records, wherever the phone is
    geo(0.0045, 4)
    pick_species("lucanus")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0003')")
    page.reload()
    page.wait_for_selector("#carry-on")
    page.click("#carry-on")
    page.click("#add-rec")
    has("#locked-text", f"🔒 Locked: {L['gridref']} (±9 m)")
    check(True, "lock survives an app reopen")
    save_new()
    page.click("#add-rec")
    pick_species("lucanus")
    page.fill("#typed", "SU7453")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0003')")
    ra, rb, rc = v3_records()[1:4]
    check(all((r["grid_ref"], r["lat"], r["lon"], r["gps_accuracy_m"], r["gridref_precision_m"], r["gridref_source"]) == (L["gridref"], L["lat"], L["lon"], L["acc"], 10, "GPS") for r in (ra, rb)),
          f"two new records use the locked place ({ra['grid_ref']}, {rb['grid_ref']}) though the phone is elsewhere")
    check(rc["grid_ref"] == "SU7453" and rc["gridref_source"] == "typed", "a typed grid ref overrides the lock for that one record")
    page.click(f"[data-rec] >> text={R0['record_ref']}")
    page.wait_for_selector("h2:has-text('Edit')")
    check(text("#fix") == r0 and page.locator("#pad-method").count() == 0 and "Locked" not in text("#fix-note"), "editing a record keeps its own saved place; no padlocks on an edit")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0003')")
    r0b = v3_records()[0]
    check((r0b["grid_ref"], r0b["lat"], r0b["gps_accuracy_m"]) == (R0["grid_ref"], R0["lat"], R0["gps_accuracy_m"]), "saving an edit does not apply the lock")

    # field padlocks
    page.click("#add-rec")
    pick_species("lucanus")
    check(all(page.locator(f"#pad-{f}").count() == 1 for f in ("sex", "stage", "method", "certainty", "sub_location", "determiner", "comment")), "padlock toggles on Sex, Stage, Method, Certainty, Sub-location, Determiner, Comment")
    page.select_option("#method", "Net")
    page.click("#pad-method")
    page.fill("#subloc", "ride 3")
    page.click("#pad-sub_location")
    page.select_option("#certainty", "Likely")
    page.select_option("#sex", "Male")
    check(text("#pad-method") == "🔒" and text("#pad-sex") == "🔓", "padlock shows locked and unlocked")
    page.click("#save")
    page.wait_for_selector("h2:has-text('W-V0003')")
    fl = kvrow(f"fieldlocks_{R0['visit_uuid']}")
    check(fl == {"method": "Net", "sub_location": "ride 3"}, f"fieldlocks stored per visit ({fl})")
    page.click("#add-rec")
    check(page.input_value("#method") == "Net" and page.input_value("#subloc") == "ride 3" and page.input_value("#certainty") == "Certain" and page.input_value("#sex") == ""
          and text("#pad-method") == "🔒" and text("#pad-sex") == "🔓", "padlocked Method and Sub-location carry on; unlocked Certainty and Sex reset")
    page.select_option("#method", "Pitfall Trap")
    page.fill("#subloc", "ride 4")
    save_new()
    check(kvrow(f"fieldlocks_{R0['visit_uuid']}") == {"method": "Pitfall Trap", "sub_location": "ride 4"}, "saving a new record updates the locked values")
    page.click("#add-rec")
    check(page.input_value("#method") == "Pitfall Trap" and page.input_value("#subloc") == "ride 4", "next record starts from the updated locked values")

    # warning when the phone stays more than 20 m from the locked point
    check(not page.is_visible("#far-warn"), "no warning while far for less than 10 s")
    page.wait_for_selector("#far-warn", state="visible", timeout=20000)
    mfar = re.fullmatch(r"You're (\d+) m from the locked point", text("#far-text"))
    check(mfar is not None and 200 < int(mfar.group(1)) < 280 and page.is_visible("#unlock-far") and kvrow(f"gridlock_{R0['visit_uuid']}") is not None,
          f"amber warning after 10 s ({text('#far-text')}) and the lock is not removed")
    geo(0.00233, 5)
    page.wait_for_selector("#far-warn", state="hidden", timeout=10000)
    check(kvrow(f"gridlock_{R0['visit_uuid']}") is not None, "warning clears when back near the point")
    geo(0.0045, 4)
    page.wait_for_selector("#far-warn", state="visible", timeout=25000)
    page.click("#unlock-far")
    page.wait_for_timeout(500)
    check(not page.is_visible("#far-warn") and not page.is_visible("#locked-box") and kvrow(f"gridlock_{R0['visit_uuid']}") is None, "Unlock on the warning removes the lock")

    # Wait for 8 figures
    tab("more")
    check(not page.is_checked("#wait8") and kvrow("wait_for_8") in (None, False), "Wait for 8 figures is off by default")
    page.check("#wait8")
    page.wait_for_timeout(300)
    geo(0.006, 14)
    tab("record")
    has("#best-note", "±14 m")
    check(text("#save") == "Waiting for 8 figures (±14 m)…" and page.is_disabled("#save") and text("#save-low") == "Save at 6 figures" and page.is_disabled("#save-other"),
          f"wait for 8 on: Save waits ({text('#save')}) and Save at 6 figures is offered")
    page.fill("#typed", "SU7453")
    check(text("#save") == "Save" and page.is_enabled("#save"), "a typed grid ref ends the waiting")
    page.fill("#typed", "")
    check(page.is_disabled("#save"), "waiting again when the typed ref is cleared")
    page.click("#lock")
    has("#locked-text", "🔒 Locked")
    check(text("#save") == "Save" and page.is_enabled("#save"), "a locked place ends the waiting")
    page.click("#unlock")
    page.wait_for_timeout(300)
    check(page.is_disabled("#save"), "waiting again after Unlock")
    geo(0.006, 8)
    has("#best-note", "±8 m")
    check(text("#save") == "Save" and page.is_enabled("#save"), "a fix within ±10 m enables Save")
    geo(0.0075, 80)
    has("#best-note", "±80 m")
    check(text("#save-low") == "Save at 4 figures", "4-figure fix: the button says Save at 4 figures")
    geo(0.0065, 14)
    has("#best-note", "±14 m")
    pick_species("lucanus")
    page.click("#save-low")
    page.wait_for_selector("h2:has-text('W-V0003')")
    rl = v3_records()[-1]
    check(len(rl["grid_ref"]) == 8 and rl["gridref_precision_m"] == 100 and rl["gps_accuracy_m"] == 14, f"Save at 6 figures saves the current fix ({rl['grid_ref']}, ±{rl['gps_accuracy_m']})")
    tab("more")
    page.uncheck("#wait8")
    page.wait_for_timeout(300)
    tab("record")
    has("#best-note", "±14 m")
    check(text("#save") == "Save" and page.is_enabled("#save") and not page.is_visible("#save-low") and kvrow("wait_for_8") is False, "wait for 8 off: Save works at ±14 m")

    # End visit clears the lock and the padlocks
    page.click("#lock")
    has("#locked-text", "🔒 Locked")
    check(len(kv_keys("gridlock_")) == 1 and len(kv_keys("fieldlocks_")) == 1, "a lock and padlocks exist before End visit")
    page.click("#back")
    page.wait_for_selector("#end-visit")
    page.click("#end-visit")
    page.wait_for_function("!document.querySelector('#end-visit')")
    check(not kv_keys("gridlock_") and not kv_keys("fieldlocks_"), "End visit clears the grid ref lock and the padlocks")
    tab("visits")                                          # the later checks need a visit open for recording
    page.click('[data-visit]:has(b:text-is("W-V0002"))')
    page.click("#add-rec")
    page.wait_for_selector("#sp-q")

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

    # ------------------------------------------------------------ 0.3.0 (stage 3a): sample points, samples, traps, emptyings
    def read_forms(z):
        return {n: list(csv.DictReader(io.StringIO(z.read(n)[3:].decode("utf-8"), newline=""))) for n in z.namelist() if n.startswith("forms/")}

    def new_visit(date, site="Trap test field", job="Hook"):
        tab("visits")
        page.click("#new-visit")
        page.select_option("#mode", "Commercial")
        page.select_option("#job", job)
        page.fill("#site", site)
        page.fill("#date", date)
        page.click("#save")
        page.wait_for_selector("#sampling")

    def add_photo(expect_imgs):
        with page.expect_file_chooser() as fc:
            page.click("#photo")
        fc.value.set_files(str(photo))
        page.wait_for_function(f"document.querySelectorAll('#photos img').length === {expect_imgs}", timeout=20000)

    def trap_names():
        return page.eval_on_selector_all("#traps-out [data-trap] b", "els => els.map((e) => e.textContent)")

    def open_visit_page(ref):
        tab("visits")
        page.click(f'[data-visit]:has(b:text-is("{ref}"))')
        page.wait_for_selector("#sampling")

    page.evaluate(IDB_PUT, ["kv", {"key": "show_site", "value": False}])
    geo(0, 4, 0.0006)
    new_visit("2026-11-20")
    VA = text("#screen-visits h2").split(" · ")[0]
    check(page.locator("#new-point").count() == 1 and page.locator("#set-trap").count() == 1 and "Sample points" in text("#sampling") and "Traps" in text("#sampling"),
          f"visit page has Sample points and Traps sections ({VA})")
    check("No traps out for this job" in text("#traps-out"), "a new job has no traps out")

    # Point 1: place from the shared place logic, a photo before Save, notes
    page.click("#new-point")
    page.wait_for_selector("h2:has-text('New sample point')")
    wait_fix()
    check(page.locator("#lock").count() == 1 and page.locator("#typed").count() == 1 and page.locator("#best-note").count() == 1 and page.locator("#subloc").count() == 1,
          "point form: best fix, Lock, typed grid ref and sub-location from the shared place block")
    page.fill("#subloc", "south edge")
    add_photo(1)
    check("Edit Point 1" in text("#screen-visits h2"), "taking a photo saved Point 1 first")
    page.fill("#notes", "first point")
    page.click("#save")
    page.wait_for_selector("#add-sample")
    check("south edge" in text("#screen-visits") and page.locator("#add-sample").count() == 1, "Point 1 page shows its sub-location and Add sample")

    # samples: Suction 1.1, Suction 1.2, Beating 1.1
    page.click("#add-sample")
    page.wait_for_selector("h2:has-text('Add sample')")
    check(page.eval_on_selector("#method", "e => e.options[0].text + ',' + e.options[1].text") == "Pitfall Trap,Net", "sample methods: usual methods first")
    page.select_option("#method", "Suction Sample")
    page.click("#save")
    page.wait_for_selector("#biglabel")
    big = page.eval_on_selector("#biglabel", "e => { const s = getComputedStyle(e); return [parseFloat(s.fontSize), +s.fontWeight, e.textContent]; }")
    check(big[2] == "20/11 Suction 1.1" and big[0] >= 32 and big[1] >= 700, f"pot label shown large and bold ({big})")
    page.check("#show-site")
    page.wait_for_function("document.querySelector('#biglabel').textContent === 'Trap test field 20/11 Suction 1.1'")
    page.wait_for_timeout(300)
    check(kvrow("show_site") is True, "Show site puts the site name in front, and is remembered")
    page.click("#another")
    page.wait_for_selector("h2:has-text('Add sample')")
    page.select_option("#method", "Suction Sample")
    page.click("#save")
    page.wait_for_selector("#biglabel")
    check(text("#biglabel") == "Trap test field 20/11 Suction 1.2" and page.is_checked("#show-site"), "second Suction sample is 1.2; Show site still on")
    page.click("#another")
    page.select_option("#method", "Beating tray")
    page.click("#save")
    page.wait_for_selector("#biglabel")
    check(text("#biglabel").endswith("20/11 Beating 1.1"), f"Beating tray sample is Beating 1.1 ({text('#biglabel')})")
    page.uncheck("#show-site")
    page.wait_for_function("document.querySelector('#biglabel').textContent === '20/11 Beating 1.1'")
    page.wait_for_timeout(300)
    check(kvrow("show_site") is False, "Show site off shows the plain pot label")
    page.click("#to-point")
    page.wait_for_selector("h2:has-text('Point 1')")
    check(all(l in text("#screen-visits") for l in ("Suction 1.1", "Suction 1.2", "Beating 1.1")), "Point 1 page lists its samples by label")
    # a photo on a sample (edit)
    page.click("[data-sample] >> text=Suction 1.1")
    page.wait_for_selector("h2:has-text('Edit Suction 1.1')")
    add_photo(1)
    alt = page.eval_on_selector("#photos img", "e => e.alt")
    check(re.fullmatch(r"2026-11-20_Trap_test_field_Suction_1_1_1\.jpg", alt) is not None, f"sample photo named from its label ({alt})")
    page.click("#save")
    page.wait_for_selector("h2:has-text('Point 1')")
    page.click("#back")
    page.wait_for_selector("#sampling")

    # Point 2 somewhere else: Suction 2.1
    geo(0.0006, 4, 0.0006)
    page.click("#new-point")
    wait_fix()
    page.click("#save")
    page.wait_for_selector("#add-sample")
    page.click("#add-sample")
    page.select_option("#method", "Suction Sample")
    page.click("#save")
    page.wait_for_selector("#biglabel")
    check(text("#biglabel") == "20/11 Suction 2.1", f"Point 2: first Suction sample there is 2.1 ({text('#biglabel')})")
    page.click("#to-point")
    page.click("#back")
    page.wait_for_selector("#sampling")
    pl = text("#points")
    check("Point 1" in pl and "Point 2" in pl and "Suction 1.1, Suction 1.2, Beating 1.1" in pl and "Suction 2.1" in pl, f"visit page lists the points with their sample labels ({pl.replace(chr(10), ' | ')})")
    pts = {e["point_number"]: e for e in page.evaluate(IDB_ALL, "entries") if e["form_id"] == "sample_point"}
    check(pts[1]["grid_ref"] != pts[2]["grid_ref"] and len(pts[1]["grid_ref"]) == 10 and pts[1]["gridref_source"] == "GPS", "the two points have their own 8-figure places")
    # a throwaway Point 3: deleting asks, with counts, and leaves nothing to export
    page.click("#new-point")
    wait_fix()
    page.click("#save")
    page.wait_for_selector("#add-sample")
    page.click("#add-sample")
    page.click("#save")
    page.click("#to-point")
    page.wait_for_selector("h2:has-text('Point 3')")
    page.click("#edit-point")
    dialogs.clear()
    page.click("#del-point")
    page.wait_for_selector("#sampling")
    check(any("Point 3" in d and "1 sample" in d for d in dialogs) and "Point 3" not in text("#points"), f"deleting a point confirms with the sample count ({dialogs[-1:]})")
    check(not [d for d in page.evaluate(IDB_ALL, "deletions") if d["item_type"] in ("form_entry", "repeat_row")], "deleting an unexported point and sample leaves no deletions rows")

    # a record in the visit at the first trap's place (for the map to centre on later)
    geo(0, 4)
    page.click("#add-rec")
    pick_species("lucanus")
    wait_fix()
    page.click("#save")
    page.wait_for_selector("#sampling")

    # traps: Pitfall 1 (with a photo before Save), Pitfall 2, FIT 1
    page.click("#set-trap")
    page.wait_for_selector("h2:has-text('Set trap')")
    topts = page.eval_on_selector_all("#type option", "els => els.map((e) => e.textContent)")
    check(topts[0] == "Pitfall Trap" and len(topts) == 7 and all("rap" in o for o in topts), f"trap types are the 'Trap'/'trap' methods, usual first ({topts})")
    page.wait_for_function("document.querySelector('#trap-label').textContent === 'Pitfall 1'")
    wait_fix()
    page.fill("#subloc", "ride 1")
    add_photo(1)
    check("Edit Pitfall 1" in text("#screen-visits h2"), "taking a photo saved the trap first")
    page.click("#save")
    page.wait_for_selector("#sampling")
    for typ, dlat, want in (("Pitfall Trap", 0.001, "Pitfall 2"), ("Flight Interception Trap", 0.002, "FIT 1")):
        geo(dlat, 4)
        page.click("#set-trap")
        page.select_option("#type", typ)
        page.wait_for_function(f"document.querySelector('#trap-label').textContent === '{want}'")
        wait_fix()
        page.click("#save")
        page.wait_for_selector("#sampling")
    check(sorted(trap_names()) == ["FIT 1", "Pitfall 1", "Pitfall 2"] and text("#traps-out").count("set today") == 3, f"three traps out, all 'set today' ({trap_names()})")
    traps = {t["trap_label"]: t for t in page.evaluate(IDB_ALL, "entries") if t["form_id"] == "trap"}
    check(traps["Pitfall 1"]["trap_number"] == 1 and traps["Pitfall 2"]["trap_number"] == 2 and traps["FIT 1"]["trap_short"] == "FIT"
          and traps["FIT 1"]["trap_type"] == "Flight Interception Trap" and traps["Pitfall 1"]["set_date"] == "2026-11-20", "trap numbers count within the type; set date is the visit date")
    check(kvrow("counter_form") >= 6 and all(re.fullmatch(r"W-F\d{4}", t["entry_ref"]) for t in traps.values()), "entries have W-F references from counter_form")
    # a trap type already used: the number goes on from the highest
    page.click("#set-trap")
    page.select_option("#type", "Pitfall Trap")
    page.wait_for_function("document.querySelector('#trap-label').textContent === 'Pitfall 3'")
    page.click("#back")
    page.wait_for_selector("#sampling")
    page.click("#end-visit")
    page.wait_for_function("!document.querySelector('#end-visit')")

    # visit B (25/11), same job: traps listed nearest first, with distances in m
    geo(0.0012, 4)
    new_visit("2026-11-25")
    VB = text("#screen-visits h2").split(" · ")[0]
    page.wait_for_function("[...document.querySelectorAll('#traps-out [data-trap] b')].map((b) => b.textContent).join() === 'Pitfall 2,FIT 1,Pitfall 1'", timeout=20000)
    tl = text("#traps-out")
    ds = [int(m.group(1)) for m in re.finditer(r"(\d+) m", tl)]
    check(trap_names() == ["Pitfall 2", "FIT 1", "Pitfall 1"] and len(ds) >= 3 and ds[:3] == sorted(ds[:3]) and 10 < ds[0] < 40 and 70 < ds[1] < 110 and 115 < ds[2] < 150,
          f"new visit on the same job lists the traps nearest first with distances ({trap_names()}, {ds[:3]} m)")
    check("set 20/11/2026" in tl and "not emptied yet" in tl and "set today" not in tl, "each trap shows its set date and last emptied; none is 'set today' in a later visit")
    # empty Pitfall 1 as Flooded, with a photo
    page.click('[data-trap]:has(b:text-is("Pitfall 1"))')
    page.wait_for_selector("h2:has-text('Empty trap')")
    check(page.is_checked("#cond-0") and not page.is_checked("#cond-1") and not page.is_checked("#taken"), "condition defaults to OK; Taken up is off")
    check(page.eval_on_selector_all(".cond", "els => els.map((e) => e.value)") == ["OK", "Flooded", "Disturbed", "Missing", "Dried out", "Eaten"], "condition choices are the agreed list")
    page.uncheck("#cond-0")
    page.click("#save")
    check("Tick at least one condition" in text("#msg"), "an emptying needs at least one condition")
    page.check("#cond-1")
    add_photo(1)
    page.click("#save")
    page.wait_for_selector("#biglabel")
    check(text("#biglabel") == "Pitfall 1 · 25/11" and page.is_checked("#show-site") is False, f"emptying label shown large ({text('#biglabel')})")
    page.check("#show-site")
    page.wait_for_function("document.querySelector('#biglabel').textContent === 'Trap test field Pitfall 1 · 25/11'")
    check(True, "Show site works on the emptying label too")
    page.uncheck("#show-site")
    page.wait_for_function("document.querySelector('#biglabel').textContent === 'Pitfall 1 · 25/11'")
    page.wait_for_timeout(300)
    page.click("#to-visit")
    page.wait_for_selector("#sampling")
    page.click('[data-trap]:has(b:text-is("FIT 1"))')
    page.check("#taken")
    page.click("#save")
    page.wait_for_selector("#biglabel")
    check(text("#biglabel") == "FIT 1 · 25/11", f"FIT 1 emptied and taken up ({text('#biglabel')})")
    page.click("#to-visit")
    page.wait_for_selector("#sampling")
    page.wait_for_function("document.querySelectorAll('#traps-out [data-trap]').length === 2")
    check(sorted(trap_names()) == ["Pitfall 1", "Pitfall 2"] and "last emptied 25/11/2026" in text("#traps-out"), f"FIT 1 left the Traps list; Pitfall 1 shows its last emptied date ({trap_names()})")
    check("FIT 1 · 25/11" in text("#emptied") and "Pitfall 1 · 25/11" in text("#emptied") and "Flooded" in text("#emptied"), "emptyings listed under 'Emptied in this visit'")
    page.click("#end-visit")
    page.wait_for_function("!document.querySelector('#end-visit')")

    # visit C (30/11): Pitfall 1 again, period starts at the first emptying
    geo(0.0012, 4)
    new_visit("2026-11-30")
    VC = text("#screen-visits h2").split(" · ")[0]
    page.wait_for_function("document.querySelectorAll('#traps-out [data-trap]').length === 2")
    check("last emptied 25/11/2026" in text("#traps-out"), "the third visit shows Pitfall 1's last emptied date")
    page.click('[data-trap]:has(b:text-is("Pitfall 1"))')
    page.uncheck("#cond-0")
    page.check("#cond-2")
    page.check("#cond-5")
    page.click("#save")
    page.wait_for_selector("#biglabel")
    check(text("#biglabel") == "Pitfall 1 · 30/11", f"second emptying label ({text('#biglabel')})")
    page.click("#to-visit")
    page.wait_for_selector("#sampling")
    ems = {e["label"]: e for e in page.evaluate(IDB_ALL, "entries") if e["form_id"] == "trap_emptying"}
    check(ems["Pitfall 1 · 25/11"]["period_start"] == "2026-11-20" and ems["FIT 1 · 25/11"]["period_start"] == "2026-11-20"
          and ems["Pitfall 1 · 30/11"]["period_start"] == "2026-11-25" and ems["Pitfall 1 · 30/11"]["condition"] == "Disturbed; Eaten"
          and ems["FIT 1 · 25/11"]["taken_up"] == "yes" and ems["Pitfall 1 · 25/11"]["taken_up"] == "",
          f"period_start: set date, then the previous emptying ({ {k: v['period_start'] for k, v in ems.items()} })")
    # taken-up traps still count for the next number
    page.click("#set-trap")
    page.select_option("#type", "Flight Interception Trap")
    page.wait_for_function("document.querySelector('#trap-label').textContent === 'FIT 2'")
    check(True, "a taken-up trap still counts: the next FIT would be FIT 2")
    page.click("#back")
    page.wait_for_selector("#sampling")
    page.click("#end-visit")
    page.wait_for_function("!document.querySelector('#end-visit')")

    # export 1: everything since the last export
    tab("export")
    page.wait_for_selector("#waiting")
    check("point/trap entr(ies)" in text("#waiting") and "sample(s)" in text("#waiting"), f"export screen counts entries and samples ({text('#waiting')})")
    check("point/trap entries" in text("#banner") and "samples" in text("#banner"), f"banner counts them too ({text('#banner')})")
    z4path = export_download("#rc")
    z, t = read_zip(z4path)
    F = read_forms(z)
    man = json.loads(z.read("manifest.json"))
    check(sorted(F) == ["forms/sample_point_v1.csv", "forms/sample_point_v1__sample.csv", "forms/trap_emptying_v1.csv", "forms/trap_v1.csv"], f"form files present ({sorted(F)})")
    check(all(f"form_definitions/{i}_v1.json" in z.namelist() for i in ("sample_point", "trap", "trap_emptying")), "form_definitions for the three built-in forms")
    check(sorted(f["form_id"] for f in man["forms"]) == ["sample_point", "trap", "trap_emptying"] and man["counts"]["form_entries"] == 8 and man["counts"]["repeat_rows"] == 4,
          f"manifest forms and counts ({man['forms']}, {man['counts']})")
    sp, sm = F["forms/sample_point_v1.csv"], F["forms/sample_point_v1__sample.csv"]
    check(sorted(r["label"] for r in sm) == ["Beating 1.1", "Suction 1.1", "Suction 1.2", "Suction 2.1"]
          and {r["label"]: r["pot_label"] for r in sm}["Suction 1.2"] == "20/11 Suction 1.2" and {r["label"]: r["method_short"] for r in sm}["Beating 1.1"] == "Beating"
          and {r["label"]: r["method"] for r in sm}["Beating 1.1"] == "Beating tray", "samples: labels, pot labels, short and full method names")
    pidx = {r["entry_uuid"]: r["point_number"] for r in sp}
    check(sorted(r["point_number"] for r in sp) == ["1", "2"] and all(r["parent_uuid"] in pidx for r in sm) and sp[0]["sub_location"] == "south edge" and sp[0]["notes"] == "first point"
          and sp[0]["gridref_source"] == "GPS" and sp[0]["site_name"] == "Trap test field" and sp[0]["client"] == "TBC", "points: numbers, sub-location, notes, source and visit context")
    tr = {r["trap_label"]: r for r in F["forms/trap_v1.csv"]}
    check(sorted(tr) == ["FIT 1", "Pitfall 1", "Pitfall 2"] and tr["FIT 1"]["trap_short"] == "FIT" and tr["FIT 1"]["trap_type"] == "Flight Interception Trap"
          and tr["Pitfall 2"]["trap_number"] == "2" and tr["Pitfall 1"]["set_date"] == "2026-11-20" and tr["Pitfall 1"]["sub_location"] == "ride 1", "traps: labels, short names, numbers, set date")
    em = {r["label"]: r for r in F["forms/trap_emptying_v1.csv"]}
    check(sorted(em) == ["FIT 1 · 25/11", "Pitfall 1 · 25/11", "Pitfall 1 · 30/11"]
          and em["Pitfall 1 · 25/11"]["condition"] == "Flooded" and em["Pitfall 1 · 25/11"]["period_start"] == "2026-11-20"
          and em["Pitfall 1 · 30/11"]["period_start"] == "2026-11-25" and em["Pitfall 1 · 30/11"]["condition"] == "Disturbed; Eaten"
          and em["FIT 1 · 25/11"]["taken_up"] == "yes" and em["Pitfall 1 · 25/11"]["taken_up"] == "" and em["Pitfall 1 · 25/11"]["trap_uuid"] == tr["Pitfall 1"]["entry_uuid"],
          "emptyings: labels, period_start, condition, taken_up, trap_uuid")
    check(em["Pitfall 1 · 25/11"]["grid_ref"] == tr["Pitfall 1"]["grid_ref"] and em["Pitfall 1 · 25/11"]["date"] == "2026-11-25" and em["Pitfall 1 · 25/11"]["visit_uuid"] != tr["Pitfall 1"]["visit_uuid"],
          "an emptying has the trap's place and its own visit and date")
    ptypes = {(p["owner_type"], p["question_name"]) for p in t["photos.csv"]}
    check({("form_entry", "photo"), ("repeat_row", "photo")} <= ptypes and em["Pitfall 1 · 25/11"]["photo"].endswith(".jpg") and tr["Pitfall 1"]["photo"].endswith(".jpg")
          and {r["label"]: r["photo"] for r in sm}["Suction 1.1"].endswith("Suction_1_1_1.jpg") and sp[0]["photo"].endswith(".jpg"),
          f"photos of points, samples, traps and emptyings ({sorted(ptypes)})")
    gj = json.loads(z.read("points.geojson"))
    check({f["properties"]["kind"] for f in gj["features"]} >= {"record", "sample_point", "trap", "trap_emptying"}, "points.geojson has the new kinds")
    check(run_checker(z4path), "check_export.py: export with points, samples, traps and emptyings is fine")

    # edit a sample, delete a sample and an emptying that were exported, export again
    open_visit_page(VA)
    page.click('[data-point]:has(b:text-is("Point 1"))')
    page.click("[data-sample] >> text=Suction 1.2")
    page.fill("#notes", "edited sample")
    page.click("#save")
    page.wait_for_selector("h2:has-text('Point 1')")
    page.click("#back")
    page.click('[data-point]:has(b:text-is("Point 2"))')
    page.click("[data-sample] >> text=Suction 2.1")
    dialogs.clear()
    page.click("#del-sample")
    page.wait_for_selector("h2:has-text('Point 2')")
    check(any("Suction 2.1" in d and "exported before" in d for d in dialogs), "deleting an exported sample asks first")
    open_visit_page(VC)
    page.click('[data-empt] >> text=Pitfall 1 · 30/11')
    page.wait_for_selector("h2:has-text('Edit emptying')")
    dialogs.clear()
    page.click("#del-empty")
    page.wait_for_selector("#sampling")
    check(any("exported before" in d for d in dialogs) and "Pitfall 1 · 30/11" not in text("#sampling"), "deleting an exported emptying asks first")
    check("last emptied 25/11/2026" in text("#traps-out"), "after deleting the latest emptying the trap's last emptied goes back one")
    tab("export")
    page.wait_for_selector("#waiting")
    check("1 visit(s), 0 record(s), 0 photo(s), 2 deletion(s), 1 sample(s)" in text("#waiting"), f"waiting: the edited sample and two deletions ({text('#waiting')})")
    z5path = export_download("#rc")
    z, t = read_zip(z5path)
    F = read_forms(z)
    man = json.loads(z.read("manifest.json"))
    check(sorted(F) == ["forms/sample_point_v1__sample.csv"] and [r["label"] for r in F["forms/sample_point_v1__sample.csv"]] == ["Suction 1.2"]
          and F["forms/sample_point_v1__sample.csv"][0]["notes"] == "edited sample", f"export 2 has only the changed sample ({sorted(F)})")
    check([f["form_id"] for f in man["forms"]] == ["sample_point"] and "form_definitions/sample_point_v1.json" in z.namelist() and "form_definitions/trap_v1.json" not in z.namelist()
          and man["counts"]["form_entries"] == 0 and man["counts"]["repeat_rows"] == 1 and man["counts"]["deletions"] == 2, f"export 2 manifest ({man['forms']}, {man['counts']})")
    dl = {(d["item_type"], d["item_ref"]) for d in t["deletions.csv"]}
    check(("repeat_row", "Suction 2.1") in dl and any(k == "form_entry" and r.startswith("W-F") for k, r in dl) and len(dl) == 2, f"deletions.csv has the sample and the emptying ({sorted(dl)})")
    check(run_checker(z5path), "check_export.py: export with only a changed sample and deletions is fine")

    # re-export of visit A: its points, samples and traps, no deletions
    tab("export")
    page.wait_for_selector("#re-visit option:has-text('%s')" % VA, state="attached")
    page.select_option("#re-visit", value=page.eval_on_selector(f"#re-visit option:has-text('{VA}')", "e => e.value"))
    z6path = export_download("#re-c")
    z, t = read_zip(z6path)
    F = read_forms(z)
    check(sorted(F) == ["forms/sample_point_v1.csv", "forms/sample_point_v1__sample.csv", "forms/trap_v1.csv"] and len(F["forms/sample_point_v1__sample.csv"]) == 3
          and len(F["forms/trap_v1.csv"]) == 3 and len(F["forms/sample_point_v1.csv"]) == 2 and "deletions.csv" not in z.namelist(), "re-export of a visit has its points, samples and traps")
    check(run_checker(z6path), "check_export.py: re-export of the visit is fine")

    # map: new markers and pop-ups
    open_visit_page(VA)
    page.click("#add-rec")                     # makes visit A the open one, so the map centres on its record
    page.wait_for_selector("#sp-q")
    tab("map")
    page.wait_for_function("document.querySelector('#map-status')?.textContent.startsWith('Map ready')", timeout=30000)
    page.wait_for_selector(".mk-point")
    page.wait_for_timeout(1500)
    colours = page.evaluate("""() => { const c = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
      return [c('.mk-point'), c('.mk-trap .mk-d'), getComputedStyle(document.documentElement).getPropertyValue('--point').trim()]; }""")
    check(page.locator(".mk-point").count() == 2 and page.locator(".mk-trap").count() == 3 and colours[0] == "rgb(44, 93, 135)" and colours[1] == "rgb(138, 75, 28)" and colours[2] == "#2c5d87",
          f"map: 2 square point markers and 3 diamond trap markers, coloured from CSS variables ({colours})")
    check(page.locator(".mk-trap .mk-lab >> text=Pitfall 1").count() == 1 and text(".mk-point >> nth=0") in ("1", "2"), "markers are labelled (point numbers, trap labels)")
    page.click(".mk-point:text-is('1')")
    page.wait_for_selector(".maplibregl-popup .pop-list")
    pt = text(".maplibregl-popup")
    check("Point 1" in pt and "Suction 1.1" in pt and "Suction 1.2" in pt and "Beating 1.1" in pt and page.locator(".maplibregl-popup a").count() >= 4, f"point pop-up lists its samples with Open links ({pt.replace(chr(10), ' | ')})")
    check(page.locator(".maplibregl-popup-content > .pop-list").count() == 1 and page.locator(".pop-list .maplibregl-popup-close-button").count() == 0 and page.is_visible(".maplibregl-popup-close-button"),
          "pop-up uses the fixed close button outside the scrolling list")
    page.screenshot(path=str(out / "map_entries.png"))
    page.locator(".maplibregl-popup a", has_text="Open sample").first.click()
    page.wait_for_selector("h2:has-text('Edit Suction 1.1')")
    check(True, "pop-up Open sample opens the sample")
    tab("map")
    page.wait_for_selector(".mk-trap")
    page.wait_for_timeout(1500)
    page.click(".mk-trap:has(.mk-lab:text-is('Pitfall 1')) .mk-d", force=True)
    page.wait_for_selector(".maplibregl-popup .pop-list")
    pt = text(".maplibregl-popup")
    check("Pitfall 1" in pt and "Pitfall 1 · 25/11" in pt and "Flooded" in pt and "Pitfall 1 · 30/11" not in pt, f"trap pop-up lists its emptyings ({pt.replace(chr(10), ' | ')})")
    page.locator(".maplibregl-popup a", has_text="Open emptying").first.click()
    page.wait_for_selector("h2:has-text('Edit emptying')")
    check(True, "pop-up Open emptying opens the emptying")

    # a later visit D (ended at once) makes sure no visit is open; then Clear exported keeps visit A (traps still out)
    geo(0.0012, 4)
    new_visit("2026-12-02")
    VD = text("#screen-visits h2").split(" · ")[0]
    page.click("#end-visit")
    page.wait_for_function("!document.querySelector('#end-visit')")
    tab("export")
    page.wait_for_selector("#arrived")
    page.click("#arrived")
    page.wait_for_selector("#kept-list")
    offered = page.locator("#clear-list ul").first.inner_text()
    check(VA not in offered and VB in offered and VC in offered and VD not in offered, f"Clear exported offers visits B and C ({offered.replace(chr(10), ' | ')[:120]})")
    check(VA in text("#kept-list") and "keeps traps still out" in text("#kept-list"), f"visit A is not offered: 'keeps traps still out' ({text('#kept-list')})")
    page.click("#clear-go")
    page.wait_for_selector("#ex-log:has-text('Cleared')")
    left = {v["visit_ref"] for v in page.evaluate(IDB_ALL, "visits")}
    check(VA in left and VB not in left and VC not in left, f"clearing removed B and C, kept A ({sorted(left)})")
    check(not [d for d in page.evaluate(IDB_ALL, "deletions") if d["item_type"] in ("form_entry", "repeat_row")], "clearing wrote no deletions")
    ents_left = page.evaluate(IDB_ALL, "entries")
    check(sorted(e["trap_label"] for e in ents_left if e["form_id"] == "trap") == ["FIT 1", "Pitfall 1", "Pitfall 2"] and not [e for e in ents_left if e["form_id"] == "trap_emptying"],
          "the traps of visit A are still on the phone; the cleared emptyings are gone")

    # after clearing: the trap list still knows Pitfall 1 was emptied on 25/11, and trap numbers are not reused
    open_visit_page(VD)
    page.wait_for_function("document.querySelectorAll('#traps-out [data-trap]').length === 2")
    check("last emptied 25/11/2026" in text("#traps-out") and sorted(trap_names()) == ["Pitfall 1", "Pitfall 2"], "after clearing, the trap list still shows the last emptied date")
    page.click("#set-trap")
    page.select_option("#type", "Pitfall Trap")
    page.wait_for_function("document.querySelector('#trap-label').textContent === 'Pitfall 3'")
    check(True, "trap numbers continue after older visits are cleared")
    page.click("#back")
    page.wait_for_selector("#sampling")
    page.click("#end-visit") if page.locator("#end-visit").count() else None

    # offline reload keeps everything
    ctx.set_offline(True)
    page.reload()
    page.wait_for_selector("#screen-visits h2:has-text('Visits')", timeout=15000)
    open_visit_page(VA)
    ot = text("#sampling")
    check("Point 1" in ot and "Point 2" in ot and "Pitfall 1" in ot and "Pitfall 2" in ot and "Suction 1.1" in ot, "offline reload keeps points, samples and traps")
    page.click('[data-point]:has(b:text-is("Point 1"))')
    page.wait_for_selector("h2:has-text('Point 1')")
    check(all(l in text("#screen-visits") for l in ("Suction 1.1", "Suction 1.2", "Beating 1.1")), "offline: a point still lists its samples")
    ctx.set_offline(False)
    real_errors = [e for e in errors if "favicon" not in e]
    check(not real_errors, f"no console errors ({real_errors[:3]})")
    browser.close()

print("\n" + "\n".join(problems) if problems else "")
print(f"\n{len(notes)} passed, {len(problems)} failed")
sys.exit(1 if problems else 0)
