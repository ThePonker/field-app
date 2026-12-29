"""Excursio 0.4.x checks: headless Chrome with Pixel 7 emulation against `vite preview`.

One command, from the repo folder (builds the app and the fixtures first, takes a few minutes):

    npm run build && python3 tools/phone_test.py

Options: python3 tools/phone_test.py [--url http://host:port/]   use a server already running
Needs: Python with playwright and pillow, and Google Chrome (CHROME=/path to use another one).
Everything it writes goes to a new folder under the system temp folder (printed at the start and end).
Covers brief 134 section 3 (and 4, 5) and file format doc 85 sections 3 and 3b; the exports it makes are
checked with tools/check_export.py. Exit code 0 = everything passed.
"""
import csv
import datetime
import io
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
APP_VERSION = json.loads((HERE.parent / 'package.json').read_text())['version']
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "fixtures"))
import make_fixtures  # noqa: E402

out = Path(tempfile.mkdtemp(prefix="excursio_test_"))
fx = make_fixtures.make(out / "fixtures")
passed, failed = [], []
TODAY = datetime.date.today()
DDMM = TODAY.strftime("%d/%m")
HOME = {"latitude": 51.27903, "longitude": -0.93702, "accuracy": 4}
FAR = {"latitude": 51.28083, "longitude": -0.93702, "accuracy": 4}      # 200 m north


def check(ok, what):
    (passed if ok else failed).append(what)
    print(("PASS " if ok else "FAIL ") + what, flush=True)


photo = out / "camera.jpg"
Image.new("RGB", (3000, 2000), (90, 130, 70)).save(photo)
gallery = out / "gallery.jpg"                      # a picture with its own time and position
exif = Image.Exif()
exif[0x8769] = {0x9003: "2025:06:14 11:22:33"}
exif[0x8825] = {1: "N", 2: (52.0, 30.0, 0.0), 3: "W", 4: (1.0, 15.0, 0.0)}
Image.new("RGB", (800, 600), (40, 60, 90)).save(gallery, exif=exif)

# a phone as 0.3.0 left it (Dexie version 3 = IndexedDB version 30)
SEED = """async () => {
  const open = indexedDB.open('field_app', 30);
  open.onupgradeneeded = () => {
    const d = open.result;
    const make = (n, k, idx = []) => { const s = d.createObjectStore(n, { keyPath: k }); idx.forEach((i) => s.createIndex(i, i)); };
    make('kv', 'key'); make('visits', 'visit_uuid', ['created_at']); make('deletions', 'item_uuid');
    make('records', 'record_uuid', ['created_at', 'visit_uuid']); make('photos', 'uuid', ['owner_uuid']); make('results', 'test');
    make('entries', 'entry_uuid', ['visit_uuid', 'form_id', 'created_at', 'trap_uuid']); make('rows', 'row_uuid', ['parent_uuid']);
  };
  const db = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
  const at = '2026-12-01T10:00:00', common = { created_at: at, updated_at: at, mod: 1, exported_at: null, device: 'W' };
  const put = {
    visits: [{ ...common, visit_uuid: 'v-old', visit_ref: 'W-V0001', mode: 'Personal', job_name: '', site_name: 'Old test site', date: '2026-12-01', start_time: '10:00', end_time: '' }],
    records: [1, 2].map((i) => ({ ...common, record_uuid: `r-old${i}`, record_ref: `W-000${i}`, visit_uuid: 'v-old', date: '2026-12-01', time: '10:00', species_name: 'Old beetle', lat: '', lon: '' })),
    entries: [{ ...common, entry_uuid: 'e-pt', entry_ref: 'W-F0001', form_id: 'sample_point', visit_uuid: 'v-old', point_number: 1, lat: '', lon: '' },
      { ...common, entry_uuid: 'e-tr', entry_ref: 'W-F0002', form_id: 'trap', visit_uuid: 'v-old', trap_type: 'Pitfall Trap', trap_number: 1, trap_label: 'Pitfall 1', set_date: '2026-12-01', sub_location: '', lat: '', lon: '' }],
    rows: [{ ...common, row_uuid: 'row-old', parent_uuid: 'e-pt', method: 'Net', label: 'old' }],
    photos: [{ uuid: 'p-old', owner_uuid: 'r-old1', blob: new Blob(['x']), seq: 1, exported_at: null }],
    deletions: [{ item_uuid: 'd-old', item_type: 'record', item_ref: 'W-0009', deleted_at: at, exported_at: null }],
    results: [{ test: 'grid ref sums', ok: true, detail: '', at }],
    kv: [['device', 'W'], ['counter_visit', 1], ['counter_record', 2], ['counter_form', 2], ['open_visit', 'v-old'], ['default_recorder', 'Heeney, W.J.']]
      .map(([key, value]) => ({ key, value })),
  };
  const tx = db.transaction(Object.keys(put), 'readwrite');
  for (const [store, rows] of Object.entries(put)) rows.forEach((r) => tx.objectStore(store).put(r));
  await new Promise((res) => { tx.oncomplete = res; });
  db.close();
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


class Phone:
    def __init__(self, page):
        self.page = page
        self.answer = True          # what window.confirm gets
        self.dialogs = []
        page.on("dialog", self.on_dialog)

    def on_dialog(self, d):
        self.dialogs.append(d.message)
        d.accept() if self.answer else d.dismiss()

    def __getattr__(self, name):
        return getattr(self.page, name)

    def tab(self, name):
        self.page.click(f"button[data-screen={name}]")

    def text(self, sel):
        return self.page.inner_text(sel)

    def seen(self, sel):
        return self.page.is_visible(sel)

    def until(self, js, arg=None, timeout=15000):
        self.page.wait_for_function(js, arg=arg, timeout=timeout)

    def has(self, sel, part, timeout=15000):
        self.until("([s, p]) => document.querySelector(s)?.textContent.includes(p)", [sel, part], timeout)

    def rows(self, store):
        return self.page.evaluate(IDB_ALL, store)

    def records(self):
        return sorted(self.rows("records"), key=lambda r: r["record_ref"])

    def shot(self, name):
        self.page.wait_for_timeout(250)
        self.page.screenshot(path=str(out / f"screen_{name}.png"))

    def fixed(self):
        self.until("/SU ?\\d/.test(document.querySelector('#where-line, #ref')?.textContent || '')")

    def files(self, button, *paths):
        with self.page.expect_file_chooser() as fc:
            self.page.click(button)
        fc.value.set_files([str(p) for p in paths])

    def add(self, query, button=".hit >> nth=0"):
        n = len(self.records())
        self.page.fill("#sp-q", query)
        self.page.wait_for_selector(button)
        self.page.click(button)
        for _ in range(100):
            recs = self.rows("records")
            if len(recs) > n:
                break
            time.sleep(0.05)
        r = max(recs, key=lambda x: x["record_ref"])
        self.has("#toast", "Added")
        self.has("#records", r["time"])
        return r

    def lock(self, chip, value=None, typed=None):
        self.page.click(f"#chip-{chip}")
        self.page.wait_for_selector("#pick-clear")
        if typed is not None:
            self.page.fill("#pickin", typed)
            self.page.click("#pick-use")
        elif value is None:
            self.page.click("#pick-clear")
        else:
            self.page.click(f'#picker [data-v="{value}"]')


def read_zip(path):
    z = zipfile.ZipFile(path)

    def rows(n):
        return list(csv.DictReader(io.StringIO(z.read(n)[3:].decode("utf-8"), newline=""))) if n in z.namelist() else []
    names = {"visits": "visits.csv", "records": "records.csv", "photos": "photos.csv", "deletions": "deletions.csv",
             "points": "forms/sample_point_v1.csv", "samples": "forms/sample_point_v1__sample.csv",
             "traps": "forms/trap_v1.csv", "emptyings": "forms/trap_emptying_v1.csv"}
    return z, {k: rows(v) for k, v in names.items()}


def run_checker(*zips):
    r = subprocess.run([sys.executable, "-I", str(HERE / "check_export.py"), "--pack", str(fx / "pack_new.zip"), *map(str, zips)],
                       capture_output=True, text=True)
    print(r.stdout + r.stderr, flush=True)
    return r.returncode == 0 and "ALL OK" in r.stdout


def download(ph, button):
    with ph.expect_download() as dl:
        ph.click(button)
    path = out / dl.value.suggested_filename
    dl.value.save_as(path)
    ph.wait_for_selector("#done-note")
    return path


def open_packs(ph, *files):
    ph.tab("more")
    ph.click("#go-packs")
    ph.files("#open-packs", *[fx / f for f in files])


def run(ph, ctx, base):
    # ------------------------------------------------------------------ 0.3.0 data, then the upgrade (brief 5)
    ph.goto(base + "icons/icon-192.png")
    ph.evaluate(SEED)
    ph.goto(base)
    ph.wait_for_selector("#old-box")
    old = ph.text("#old-box")
    check(all(t in old for t in ("1 visit", "2 records", "1 sample point", "1 sample", "1 trap", "1 photo", "1 phone-check result")),
          f"old test data offered with counts: {old.splitlines()[1]}")
    check(ph.title() == "Excursio" and [b.inner_text() for b in ph.query_selector_all(".tabs button")] == ["Visits", "Record", "Map", "Export", "More"],
          "app is Excursio with tabs Visits, Record, Map, Export, More")
    man = ph.evaluate("async () => (await fetch('manifest.webmanifest')).json()")
    check(man["name"] == "Excursio" and man["short_name"] == "Excursio" and man["display"] == "standalone" and any("maskable" in (i.get("purpose") or "") for i in man["icons"]) and len(man["icons"]) == 3,
          "web manifest: name Excursio, standalone, 192 and 512 icons plus a maskable one (installable)")
    if ph.seen("#not-now"):
        ph.click("#not-now")
    ph.answer = False
    ph.click("#clear-old")
    time.sleep(0.5)
    check(len(ph.rows("records")) == 2 and "Clear test data?" in ph.dialogs[-1], "nothing is cleared when the confirmation is refused")
    ph.reload()
    ph.wait_for_selector("#old-box")
    if ph.seen("#not-now"):
        ph.click("#not-now")
    check(len(ph.rows("visits")) == 1, "nothing is cleared without a tap (offered again after reopening)")
    ph.answer = True
    ph.click("#clear-old")
    ph.wait_for_selector("#old-box", state="detached")
    left = {s: len(ph.rows(s)) for s in ("visits", "records", "entries", "rows", "photos", "deletions", "results")}
    check(not any(left[s] for s in ("visits", "records", "entries", "rows", "photos", "deletions")), f"Clear test data removes the old data ({left})")
    ph.wait_for_selector("text=No visits yet")

    # ------------------------------------------------------------------ today's pack (no new keys), map pack, device letter
    open_packs(ph, "pack_old.zip", "Test.pmtiles")
    ph.wait_for_selector("#overlay [data-l=K]")
    check(True, "device letter asked when the first phone pack is opened")
    ph.click("#overlay [data-l=W]")
    ph.wait_for_selector("text=Test.pmtiles")
    ph.has("#screen-more", "Made ")
    check("6 taxa" in ph.text("#screen-more"), f"old-style phone pack and map pack load ({ph.text('#screen-more')[:300]!r})")
    ph.tab("visits")
    ph.click("#new-visit")
    check(ph.get_attribute("#m-commercial", "class") == "on" and ph.seen("#weather-box"), "New visit opens in Commercial with weather")
    ph.select_option("#client", label="Client A")
    ph.select_option("#job", label="Hook")
    time.sleep(0.3)
    check(ph.input_value("#vno") == "1" and "starts at 1" in ph.text("#trip-hint"), "old pack: Visit no. starts at 1")

    # ------------------------------------------------------------------ the new-style pack
    open_packs(ph, "pack_new.zip")
    ph.wait_for_selector("text=4 open jobs")
    check(not ph.seen("#overlay [data-l=W]"), "device letter is asked once only")
    ph.click("#back")
    ph.wait_for_selector("#go-packs")
    check(ph.locator("#go-packs, #storage, #clear-test, #go-check").count() == 4 and f"Version {APP_VERSION}" in ph.text("#screen-more"),
          f"More: Packs, Storage, Clear test data, Phone check, version {APP_VERSION} ({ph.text('#screen-more')!r})")
    more = ph.text("#screen-more")
    check(not any(w in more for w in ("Pinned", "Theme", "8 figures", "Check for update", "Clear exported")), "More has none of the removed items")
    check(ph.input_value("#def-rec") == "Heeney, W.J.", "default recorder kept from before")
    ph.click("#go-check")
    ph.wait_for_selector("text=Phone check")
    ph.wait_for_selector(".checks li")
    check(ph.locator(".checks li").count() >= 6, "Phone check runs")

    ph.tab("visits")
    ph.click("#new-visit")
    check(ph.input_value("#date") == TODAY.isoformat() and re.fullmatch(r"\d\d:\d\d", ph.input_value("#start")), "date and start default to now")
    ph.click("#save")
    check("job" in ph.text("#msg").lower(), "Commercial: a client and job are needed")
    ph.select_option("#client", label="Client A")
    jobs_a = ph.locator("#job option").all_inner_texts()
    check(jobs_a[1:] == ["Hook"], f"only the client's jobs are listed ({jobs_a[1:]})")
    ph.select_option("#job", label="Hook")
    ph.has("#trip-hint", "Last visit: visit 2")
    check(ph.input_value("#vno") == "2" and "2–3 Jan" in ph.text("#trip-hint"), f"Visit no. filled from the pack with dates ({ph.text('#trip-hint')[:40]})")
    check("New trip? Tap ▲" in ph.text("#trip-hint") and "warnbox" in (ph.locator("#trip-hint").get_attribute("class") or ""),
          "0.4.1: last visit over a week ago → amber 'New trip? Tap ▲' reminder, number unchanged")
    check(ph.seen("#site-more"), "0.4.1: ▾ shown once the job has sites")
    ph.click("#site-more")
    picks = ph.locator("#site-pick button").all_inner_texts()
    check(picks == ["Hook Common", "Murrell Green"], f"0.4.1: ▾ lists this job's sites ({picks})")
    ph.click("#site-pick button:has-text('Hook Common')")
    check(ph.input_value("#site") == "Hook Common" and not ph.seen("#site-pick"), "0.4.1: tapping a site fills the box")
    ph.fill("#site", "")
    ph.click("#v-up")
    time.sleep(0.3)
    check("New trip?" not in ph.text("#trip-hint"), "0.4.1: the reminder goes once ▲ is pressed")
    up = ph.input_value("#vno")
    ph.click("#v-down")
    ph.click("#v-down")
    ph.click("#v-down")
    check((up, ph.input_value("#vno")) == ("3", "1"), "▼ ▲ change the Visit no., never below 1")
    ph.fill("#vno", "5")
    ph.press("#vno", "Tab")
    check(ph.input_value("#vno") == "5", "Visit no. can be typed")
    ph.shot("newvisit")
    ph.click("#not-listed")
    ph.fill("#nname", "Hook, second site")
    time.sleep(0.3)
    check(ph.input_value("#vno") == "1" and ph.seen("#nname"), "Job not listed: one typed name, Visit no. 1")
    ph.click("#not-listed")
    ph.click("#siwind") if ph.seen("#siwind") else None
    check("Beaufort wind scale" in ph.text("#sswind"), "(i) shows the Beaufort scale")
    ph.click("#sicloud")
    check("oktas" in ph.text("#sscloud"), "(i) shows the okta scale")
    check(ph.locator("#swind option").count() == 9 and ph.locator("#scloud option").count() == 10, "Beaufort 0-7 and oktas 0-8")
    ph.click("#m-personal")
    ph.fill("#site", "Home wood")
    ph.has("#trip-hint", "visit 3")
    check(ph.input_value("#vno") == "3" and not ph.seen("#weather-box"), "Personal: number by job + site; no weather")
    check(ph.locator("#pjob, #pjobs").count() == 0 and not ph.seen("#client"), "0.4.3: Personal asks for no Data Entry job")
    ph.click("#m-commercial")
    ph.fill("#site", "murrell  green")  # 0.4.1: saved as the known spelling
    ph.has("#trip-hint", "visit 2")
    ph.click("#rec-btn")
    ph.fill("#recorder", "Potts, K.")
    check("Potts, K." in ph.text("#rec-text"), "recorder can be changed for this visit")
    ph.fill("#recorder", "Heeney, W.J.")
    ph.fill("#stemp", "12")
    ph.select_option("#swind", "2")
    ph.select_option("#scloud", "4")
    ph.fill("#swnotes", 'ground wet, "very" wet')
    ph.click("#save")
    ph.wait_for_selector("#new-point")

    # ------------------------------------------------------------------ quick entry
    visit = ph.rows("visits")[0]
    head = ph.text(".head")
    check(all(t in head for t in ("Murrell Green", "Commercial", "Hook", "today", "visit 2")) and visit["visit_ref"] == "W-V0002", f"visit page heading ({head.splitlines()[-2:]})")
    ph.fixed()
    check(ph.seen("#help"), "help text shows before the first record")
    r = ph.add("pter mad")
    check(r["species_name"] == "Pterostichus madidus" and r["gridref_source"] == "GPS" and r["gridref_precision_m"] == 10 and r["grid_ref"].startswith("SU"),
          f"tap saves at once with its own fix ({r['grid_ref']})")
    check(ph.input_value("#sp-q") == "" and not ph.seen("#help"), "box clears and help hides after the first record")
    check((r["sex"], r["stage"], r["method"], r["determiner"], r["sub_location"], r["quantity"]) ==
          ("Not recorded", "", "Hand Search", "Heeney, W.J.", "", ""), "unlocked defaults: Not recorded, blank stage, Hand Search, recorder")
    ph.click("#toast [data-sex=Male]")
    ph.until("document.querySelector('#toast [data-sex=Male]')?.classList.contains('on')")
    check(ph.records()[-1]["sex"] == "Male" and ph.locator("#toast [data-sex]").count() == 3, "Added line: ♂ ♀ Mixed change that record")
    check(ph.locator("#toast :text('+1')").count() == 0 and ph.locator("text=+5").count() == 0, "no +1 / +5")
    ph.files("#toast-photo", photo)
    ph.has("#toast-photo", "1")
    check(len(ph.rows("photos")) == 1, "📷 on the Added line puts a photo on the record")
    row = f".rec[data-ref={r['record_ref']}]"
    ph.fixed()
    ph.click(f"{row} [data-step='1']")
    ph.click(f"{row} [data-step='1']")
    ph.until("s => document.querySelector(s).value === '3'", f"{row} input[data-no]")
    ph.click(f"{row} [data-step='-1']")
    time.sleep(0.3)
    check(ph.records()[-1]["quantity"] == "2", "No. steps with ▲ ▼")
    ph.fill(f"{row} input[data-no]", "0")
    ph.press(f"{row} input[data-no]", "Tab")
    time.sleep(0.3)
    zero = (ph.input_value(f"{row} input[data-no]"), ph.records()[-1]["quantity"])
    ph.fill(f"{row} input[data-no]", "14")
    ph.press(f"{row} input[data-no]", "Tab")
    time.sleep(0.3)
    check(zero == ("2", "2") and ph.records()[-1]["quantity"] == "14", "No. can be typed; 0 is not accepted")
    ph.files(f"{row} [data-cam]", photo)
    ph.has(f"{row} [data-cam]", "2")
    check(True, "📷 on a row adds a photo and shows the count")
    again = [ph.add("Carabus viol"), ph.add("Carabus viol")]
    check(again[0]["record_ref"] != again[1]["record_ref"] and len(ph.records()) == 3, "same name twice makes two records")

    # lock chips
    check([b.inner_text().split(":")[0] for b in ph.query_selector_all("#chips .chip")] == ["Sex", "Stage", "Method", "Sub-location", "Determiner"],
          "lock chips: Sex, Stage, Method, Sub-location, Determiner")
    check(ph.evaluate("(() => { const s = getComputedStyle(document.querySelector('#chips')); return s.flexWrap === 'nowrap' && s.overflowX !== 'visible'; })()"),
          "chips are one sideways-scrolling row")
    ph.click("#chip-method")
    used = ph.locator("#pick-used [data-v]").all_inner_texts()
    check(used[:2] == ["Pitfall Trap", "Net"], f"Most used group from the pack's usage ({used[:3]})")
    check(ph.evaluate("document.querySelector('.vlist').getBoundingClientRect().height") >= 200, "record list does not shrink to nothing with a picker open")
    ph.click("#pick-close")
    ph.lock("sex", "Female")
    ph.lock("stage", "Adult")
    ph.lock("method", "Beating tray")
    ph.click("#chip-sub_location")
    ph.wait_for_selector("#pick-all [data-v]")
    check(ph.locator("#pick-all [data-v]").all_inner_texts() == ["Comp 1", "Comp 2"], "sub-location list comes from the job")
    ph.click("#pick-close")
    ph.answer = False
    ph.lock("sub_location", typed="Comp 9")
    time.sleep(0.4)
    check("Comp 9" not in ph.text("#chip-sub_location") and "Comp 9" in ph.dialogs[-1], "a new sub-location asks to be confirmed")
    ph.answer = True
    ph.click("#pick-close")
    ph.lock("sub_location", "Comp 1")
    ph.lock("determiner", typed="Falk, S.J.")
    ph.has("#chip-determiner", "Falk")
    ph.fixed()
    r = ph.add("Lucanus")
    check((r["sex"], r["stage"], r["method"], r["sub_location"], r["determiner"]) == ("Female", "Adult", "Beating tray", "Comp 1", "Falk, S.J."),
          "a new record takes the locked values")
    ph.shot("visit")
    for chip in ("sex", "stage", "method", "determiner"):
        ph.lock(chip)
        time.sleep(0.2)

    # lock here
    ph.fixed()
    ph.click("#lock-here")
    ph.has("#where-line", "Locked at")
    ctx.set_geolocation(FAR)
    ph.wait_for_selector("#far-warn:not([hidden])", timeout=25000)
    r = ph.add("Rhagium")
    check(r["gridref_source"] == "locked" and r["grid_ref"] == ph.records()[0]["grid_ref"], "Lock here: records use the locked point (and a far warning shows)")
    ph.click("#unlock-far")
    ctx.set_geolocation(HOME)
    ph.lock("sub_location")

    # unidentified, row actions, details
    ph.fill("#sp-q", "small black weevil")
    ph.wait_for_selector("#add-unident:not([hidden])")
    check("No match" in ph.text("#add-unident"), "no match offers Save as unidentified")
    n = len(ph.records())
    ph.click("#add-unident")
    ph.has("#records", "Unidentified: small black weevil")
    u = ph.records()[-1]
    check(len(ph.records()) == n + 1 and u["unidentified"] == "yes" and u["species_name"] == "" and u["unidentified_note"] == "small black weevil", "unidentified record")
    ph.click(f".rec[data-ref={u['record_ref']}] .recmain")
    ph.wait_for_selector("[data-askdel]")
    check(ph.seen("[data-details]"), "tap a row shows Details and Delete")
    ph.click("[data-askdel]")
    ph.click("[data-del]")
    ph.wait_for_selector(f".rec[data-ref={u['record_ref']}]", state="detached")
    check(len(ph.records()) == n, "Delete removes the record")

    target = ph.records()[1]
    ph.click(f".rec[data-ref={target['record_ref']}] .recmain")
    ph.click("[data-details]")
    ph.wait_for_selector("#save")
    check(ph.locator("#lock, .padlock, #certainty").count() == 0 and ph.locator("text=other sex").count() == 0 and ph.locator("#save").count() == 1,
          "Details: no padlocks, certainty or other-sex button; one Save")
    check(ph.locator("#method optgroup[label='Most used']").count() == 1, "Details lists have a Most used group")
    ph.shot("details")
    ph.select_option("#sex", "Mixed")
    ph.select_option("#stage", "Larva")
    ph.select_option("#method", "Sieving")
    ph.fill("#subloc", "comp 2")
    ph.fill("#comment", 'under bark, "north" side')
    ph.fill("#det", "Falk, S.J.")
    ph.click("#on-map")
    ph.wait_for_selector("#pin-use:not([disabled])", timeout=30000)
    ph.click("#pin-use")
    ph.has("#ref-note", "Placed on the map")
    check("10 m square" in ph.text("#ref-note"), "On map: place a pin, 8 figures when zoomed in")
    ph.click("#type-ref")
    ph.fill("#typed", "SU 7460 5390")
    ph.click("#use-typed")
    ph.has("#ref-note", "Typed")
    ph.files("#take-photo", photo)
    ph.has("#item-log", "Photo saved")
    ph.files("#gallery", gallery)
    ph.has("#item-log", "Photo saved")
    ph.until("document.querySelectorAll('.thumb').length === 2")
    ph.click("#save")
    ph.wait_for_selector("#new-point")
    d = next(x for x in ph.records() if x["record_uuid"] == target["record_uuid"])
    others = [x for x in ph.records() if x["record_uuid"] != target["record_uuid"]]
    check((d["sex"], d["stage"], d["method"], d["sub_location"], d["determiner"], d["grid_ref"], d["gridref_source"]) ==
          ("Mixed", "Larva", "Sieving", "Comp 2", "Falk, S.J.", "SU74605390", "typed") and all(x["method"] != "Sieving" for x in others),
          "Details changes that record only")
    g = next(p for p in ph.rows("photos") if p.get("gallery"))
    check((g["taken_at"], g["lat"], g["lon"]) == ("2025-06-14T11:22:33", 52.5, -1.25), "gallery picture keeps its own time and position")

    # ------------------------------------------------------------------ sample points
    ph.click("#new-point")
    ph.wait_for_selector("#methods button")
    ph.fixed()
    names = ph.locator("#methods button b").all_inner_texts()
    check(len(names) == 6 and names[:2] == ["Sweep", "Hand search"], f"sample buttons, short names, most used first ({names})")
    check("point 1" in ph.text(".headsub") and len(ph.rows("entries")) == 0, "a point is not saved until it holds something")
    ph.fill("#subloc", "Comp 2")
    ph.press("#subloc", "Tab")
    ph.click("#methods [data-add=Net]")
    ph.wait_for_selector("#biglabel")
    check(ph.text("#biglabel") == "Comp 2, 2.1 Sweep" and ph.text(".bigdate") == DDMM, f"label {ph.text('#biglabel')!r} shown large with the date")
    ph.shot("label")
    ph.click("#close-label")
    ph.click("#methods [data-add=Net]")
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "Comp 2, 2.1 Sweep", "second pot of a method has the same label")
    ph.click("#close-label")
    ph.has("#pots", "(pot 2)")
    ph.click("#more-btn")
    ph.click('#more [data-add="MV Light"] >> nth=0')
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "Comp 2, 2.1 MV Light", "More methods: full list")
    ph.click("#close-label")
    ph.files("#point-photo", photo)
    ph.has("#item-log", "Photo saved")
    ph.wait_for_selector(".thumb")
    check(ph.locator("#point-photo").count() == 0, "one point photo")
    ph.fill("#notes", "damp flush")
    ph.press("#notes", "Tab")
    ph.wait_for_selector("#pots [data-pot]")
    ph.click("#pots [data-pot] >> nth=0")
    ph.click("[data-show]")
    check(ph.seen("#biglabel"), "Show label on a pot")
    ph.click("#close-label")
    ph.click("#pots [data-pot] >> nth=0") if not ph.seen("[data-askdel]") else None
    ph.click("[data-askdel]")
    ph.click("[data-del]")
    ph.until("document.querySelectorAll('#pots [data-pot]').length === 2")
    check(len(ph.rows("rows")) == 2, "Delete on a pot")
    ph.shot("point")
    ph.click("#next-point")
    ph.has(".headsub", "point 2")
    ph.fixed()
    ph.click("#methods [data-add='Suction Sample']")
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "2.2 Suction", "Next point: point 2; no sub-location in the label")
    ph.click("#close-label")
    ph.click("#del-point")
    ph.click("#del-go")
    ph.wait_for_selector("#new-point")
    ph.click("#new-point")
    ph.has(".headsub", "point 3")
    check(True, "a deleted point number is not used again")
    ph.fixed()
    ph.click("#methods [data-add='Hand Search']")
    ph.wait_for_selector("#biglabel:visible")
    ph.click("#close-label")
    ph.click("#done")
    ph.wait_for_selector("#new-point")
    check("Point 1" in ph.text("#points") and "Point 3" in ph.text("#points"), "points listed on the visit")

    # ------------------------------------------------------------------ traps
    ph.click("#set-trap")
    ph.wait_for_selector("#types button")
    check(ph.locator("#types button b").all_inner_texts() == ["Pitfall", "FIT", "Malaise", "Water", "Pan"], "trap buttons: Pitfall, FIT, Malaise, Water, Pan")
    check(ph.locator("#trap-name, #show-site").count() == 0, "no own trap names or site-on-label switch")
    ph.shot("trap")
    ph.fixed()
    ph.fill("#subloc", "Comp 1")
    ph.press("#subloc", "Tab")
    ph.click("#types [data-type='Pitfall Trap']")
    ph.wait_for_selector("#cups", state="visible")
    ph.fill("#cups", "3")
    ph.click("#set")
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "Comp 1, Pitfall 1", "trap tag text")
    ctx.set_geolocation(FAR)
    ph.click("#next-trap")
    ph.has("#trap-tag", "Comp 1, Pitfall 2")
    ph.until("document.querySelector('#ref').textContent.includes('5')")
    time.sleep(1)
    ph.fill("#cups", "2")
    ph.click("#set")
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "Comp 1, Pitfall 2", "Next trap: same type, next number")
    ph.click("#done")
    ph.click("#set-trap")
    ph.wait_for_selector("#types button")
    ph.click("#types [data-type='Flight Interception Trap']")
    ph.has("#trap-tag", "FIT 1")
    check(not ph.seen("#cups"), "no cups for other trap types")
    ph.fixed()
    ph.click("#set")
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "FIT 1", "numbering per sub-location and type")
    ctx.set_geolocation(HOME)
    ph.click("#done")
    ph.wait_for_selector("#traps-out [data-trap]")
    ph.until("document.querySelector('#traps-out').textContent.includes('m away')")
    ph.until("document.querySelector('#traps-out [data-trap]').textContent.includes('Comp 1, Pitfall 1')")
    order = ph.locator("#traps-out [data-trap] b").all_inner_texts()
    check(order[0] == "Comp 1, Pitfall 1" and len(order) == 3, f"traps out, nearest first ({order})")
    ph.click("#set-trap")
    ph.click("#on-job")
    ph.wait_for_selector("#traps-out [data-trap]")
    check(True, "On this job opens the traps-out list")

    # empty
    ph.click("#traps-out [data-trap]:has-text('Pitfall 1')")
    ph.wait_for_selector("#cond-0")
    check(ph.text("#biglabel") == f"Comp 1, Pitfall 1 · {DDMM}", f"pot label {ph.text('#biglabel')!r}")
    check(ph.get_attribute("#cond-0", "aria-pressed") == "true", "condition starts as OK")
    ph.shot("empty")
    ph.click("#cond-0")
    ph.click("#cond-1")
    ph.click("#cond-2")
    ph.fill("#cr", "2")
    ph.files("#take-photo", photo)
    ph.has("#item-log", "Photo saved")
    ph.click("#save")
    ph.wait_for_selector("#new-point")
    ph.click("#traps-out [data-trap]:has-text('Pitfall 2')")
    ph.wait_for_selector("#cond-0")
    ph.click("#taken")
    ph.click("#save")
    ph.wait_for_selector("#new-point")
    ph.until("document.querySelectorAll('#traps-out [data-trap]').length === 2")
    ems = sorted((e for e in ph.rows("entries") if e["form_id"] == "trap_emptying"), key=lambda e: e["trap_label"])
    check(ems[0]["condition"] == "Flooded; Disturbed" and ems[0]["cups_recovered"] == 2 and ems[1]["taken_up"] == "yes",
          "conditions (several), cups recovered, Taken up (leaves the list)")

    ph.click("#traps-out [data-trap]:has-text('Pitfall 1')")
    ph.wait_for_selector("#edit-trap")
    check("Comp 1, Pitfall 1 · " in ph.text("#screen-visits"), "earlier emptyings are listed")
    ph.click("#edit-trap")
    ph.wait_for_selector("#types button")
    ph.click("#type-ref")
    ph.fill("#typed", "SU 7425 5380")
    ph.click("#use-typed")
    ph.click("#set")
    ph.wait_for_selector("#new-point")
    ents = ph.rows("entries")
    p1 = next(e for e in ents if e["form_id"] == "trap" and e["trap_label"] == "Pitfall 1" and e["sub_location"] == "Comp 1")
    m1 = next(e for e in ents if e.get("trap_uuid") == p1["entry_uuid"])
    check(p1["grid_ref"] == m1["grid_ref"] == "SU74255380", "correcting a trap's place carries to its emptying")

    n = len(ph.records())
    ph.fixed()
    ph.fill("#sp-q", "abax")
    ph.click(".pencil >> nth=0")
    ph.wait_for_selector("#save")
    check(len(ph.records()) == n + 1 and "Abax" in ph.input_value("#sp-q"), "✎ adds the species and opens Details")
    ph.evaluate("""async () => {                       // as if Android had closed the app with the camera open
      const db = await new Promise((res) => { const o = indexedDB.open('field_app'); o.onsuccess = () => res(o.result); });
      const uuid = await new Promise((res) => { const q = db.transaction('records').objectStore('records').getAll(); q.onsuccess = () => res(q.result[0]); });
      await new Promise((res) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ key: 'camera_pending',
        value: { owner: uuid.record_uuid, at: Date.now(), screen: 'details', params: { record_uuid: uuid.record_uuid } } }); tx.oncomplete = res; });
      db.close(); }""")
    ph.reload()
    ph.wait_for_selector("#take-photo")
    check(True, "reopens the same screen if the app was closed with the camera open")
    ph.evaluate(IDB_PUT, ["kv", {"key": "camera_pending", "value": None}])
    ph.click("#back")
    ph.wait_for_selector("#new-point")

    ph.click("#del-visit")
    ph.wait_for_selector("#del-cancel")
    check("can't be deleted" in ph.text("#del-box") and ph.locator("#del-go").count() == 0, "a visit with traps set on it can't be deleted")
    check(ph.seen("#del-recs"), "its records can be deleted")
    ph.click("#del-cancel")

    # ------------------------------------------------------------------ map
    ph.tab("map")
    ph.wait_for_selector("#map .mk-point", state="attached", timeout=40000)
    check(ph.locator("#map .mk-point").count() == 2 and ph.locator("#map .mk-trap").count() == 3 and ph.locator("#map .mk-empty").count() == 2,
          "map: points, traps and emptyings drawn")
    check(ph.locator("#map-filters [data-f]").count() == 6, "map filters")
    ph.shot("map")
    ph.click("#map-filters [data-f=pts]")
    check(ph.evaluate("[...document.querySelectorAll('.mk-point')].every((m) => m.hidden || getComputedStyle(m).display === 'none')"), "filter hides sample points")
    ph.click("#map-filters [data-f=pts]")
    ph.locator("#map .mk-trap").first.dispatch_event("click")
    ph.wait_for_selector(".maplibregl-popup [data-open=trap]")
    check(ph.locator(".maplibregl-popup [data-open]").count() >= 1, "map pop-up of a trap has Open links")
    ph.locator("#map .mk-point").first.dispatch_event("click")
    ph.click(".maplibregl-popup [data-open=point]")
    ph.wait_for_selector("#methods")
    check(True, "Open point from the map")

    # ------------------------------------------------------------------ one open visit; End visit
    ph.tab("visits")
    ph.wait_for_selector("#carry-on")
    check("Not yet exported" in ph.text("#banner"), f"not-exported banner ({ph.text('#banner')[:40]})")
    ph.click("#new-visit")
    check("still open" in ph.text("#ask-new"), "only one visit open: + New visit asks to end it")
    ph.click("#end-it")
    ph.wait_for_selector("#end-save")
    check("still out on this job" in ph.text("#trap-note") and re.fullmatch(r"\d\d:\d\d", ph.input_value("#et")), "End visit: end time and traps-out reminder")
    ph.fill("#etemp", "15")
    ph.select_option("#ewind", "3")
    ph.select_option("#ecloud", "8")
    ph.click("#end-save")
    ph.wait_for_selector("#new-visit")
    check(ph.locator("#carry-on").count() == 0, "visit ended")

    # ------------------------------------------------------------------ Record tab: Personal visit, no fix, no grid ref
    ctx.clear_permissions()
    ph.reload()                                   # forget the fix held from the last screens
    ph.wait_for_selector("#new-visit")
    ph.tab("record")
    ph.wait_for_selector("#sp-q")
    pv = next(v for v in ph.rows("visits") if not v["end_time"])
    check((pv["mode"], pv["site_name"], pv["date"], pv["job_id"]) == ("Personal", "", TODAY.isoformat(), ""), "Record tab starts a Personal visit, no site name, no job (0.4.3)")
    empty_rt = lambda: [v for v in ph.rows("visits") if v["mode"] == "Personal" and not v["site_name"] and not v["end_time"]]
    ph.tab("visits")
    time.sleep(0.6)
    check(not empty_rt(), "0.4.4: an empty Record-tab visit is dropped when Visits opens")
    ph.tab("record")
    ph.wait_for_selector("#sp-q")
    ph.click("#end-visit")
    ph.wait_for_selector("#new-visit")
    check(not empty_rt() and not ph.seen("#esite"), "0.4.4: End visit on an empty Record-tab visit drops it, no site name asked")
    ph.tab("record")
    ph.wait_for_selector("#sp-q")
    r = ph.add("Nebria")
    ph.wait_for_selector(".rec.noref", timeout=20000)
    check(ph.records()[-1]["grid_ref"] == "" and ph.evaluate("getComputedStyle(document.querySelector('.rec.noref .bad')).color") != "", "no fix and no site ref: no grid ref, shown in red")
    check((r["sex"], r["method"]) == ("Not recorded", "Hand Search") and "–" in ph.text("#chip-sub_location"), "locks cleared at the new visit")
    ph.click("#end-visit")
    ph.click("#end-save")
    check("site name" in ph.text("#end-msg").lower(), "End visit needs the typed site name")
    check(ph.locator("#etemp").count() == 0, "no weather for a Personal visit")
    ph.fill("#esite", "Fingle Woods")
    ph.click("#end-save")
    ph.wait_for_selector("#new-visit")
    ctx.grant_permissions(["geolocation"])

    # "No position yet" on a sample point, with a site ref to fall back on
    ph.click("#new-visit")
    ph.select_option("#client", label="Client A")
    ph.select_option("#job", label="Hook")
    ph.fill("#site", "Murrell Green")
    ph.has("#trip-hint", "visit 2")
    ctx.clear_permissions()
    ph.click("#save")
    ph.wait_for_selector("#new-point")
    ph.reload()
    ph.wait_for_selector("#new-visit")
    ph.click("#carry-on")
    ph.wait_for_selector("#new-point")
    ph.add("Nebria")
    ph.until("document.querySelector('#records').textContent.includes('(site)')", timeout=20000)
    r = ph.records()[-1]
    check((r["grid_ref"], r["gridref_source"], r["gridref_precision_m"]) == ("SU7453", "site", 1000), "record with no fix falls back to the site ref")
    ph.click("#new-point")
    ph.has(".headsub", "point 4")
    check(True, "point numbers carry on through the trip")
    ph.click("#methods [data-add=Net]")
    ph.wait_for_selector("#asking:not([hidden])")
    check("No position yet" in ph.text("#asking"), "No position yet")
    ph.click("#add-anyway")
    ph.wait_for_selector("#biglabel:visible")
    pt = max((e for e in ph.rows("entries") if e["form_id"] == "sample_point"), key=lambda e: e["point_number"])
    check((pt["grid_ref"], pt["gridref_source"]) == ("SU7453", "site"), "Add anyway uses the site ref")
    ph.click("#close-label")
    ph.click("#done")
    ph.wait_for_selector("#new-point")
    ctx.grant_permissions(["geolocation"])

    # ------------------------------------------------------------------ a visit left open from an earlier day
    open_v = next(v for v in ph.rows("visits") if not v["end_time"])
    yesterday = (TODAY - datetime.timedelta(days=1)).isoformat()
    ph.evaluate(IDB_PUT, ["visits", {**open_v, "date": yesterday, "created_at": yesterday + "T09:00:00"}])
    ph.reload()
    ph.wait_for_selector("#end-now")
    check("still open" in ph.text("#overlay"), "a visit left open from an earlier day asks to be ended on opening")
    ph.click("#not-now")
    ph.tab("record")
    ph.wait_for_selector("#end-save")
    check(ph.locator("#sp-q").count() == 0, "records made today never join an earlier visit")
    ph.click("#end-cancel")
    ph.evaluate(IDB_PUT, ["visits", open_v])

    # ------------------------------------------------------------------ export
    ph.tab("export")
    ph.wait_for_selector("#waiting")
    counts = {k: ph.text(f"#w-{k}") for k in ("visits", "records", "points", "traps", "photos", "deletions")}
    check(counts["visits"] == "3" and counts["records"] == str(len(ph.records())) and counts["traps"] == "3 · 2", f"waiting to go: {counts}")
    check("no grid ref" in ph.text("#no-ref"), "no-grid-ref warning")
    ph.shot("export")
    ph.click("#show-noref")
    ph.wait_for_selector(".rec.noref")
    check(True, "Show them opens the visit with the record")
    ph.tab("export")
    ph.evaluate("window.__shareMode = 'cancel'")
    ph.click("#rb")
    ph.has("#ex-log", "cancelled")
    check(all(r["exported_at"] is None for r in ph.records()), "cancelled share marks nothing exported")
    zip1 = download(ph, "#rc")
    check(re.fullmatch(r"Excursio_W_\d{8}-\d{6}\.zip", zip1.name) is not None, f"zip name {zip1.name}")
    check(run_checker(zip1), "check_export passes on the downloaded zip")
    z, t = read_zip(zip1)
    man = json.loads(z.read("manifest.json"))
    check((man["format"], man["format_version"], man["app_version"], man["device"], man["scope"], man["uksi_pack_date"][:4]) ==
          ("excursio-export", 1, APP_VERSION, "W", "since last export", str(TODAY.year)), "manifest fields")
    v = {x["visit_ref"]: x for x in t["visits"]}
    a, b, c = v["W-V0002"], v["W-V0003"], v["W-V0004"]
    check((a["job_id"], a["job_name"], a["project_name"], a["client"], a["embargo_until"], a["site_name"], a["site_gridref"], a["job_visit_number"]) ==
          ("11", "Hook", "Hook", "Client A", "2027-06-01", "Murrell Green", "SU7453", "2"), "Commercial visit row: job from the pack, number 2")
    check((a["weather_temp_start"], a["weather_wind_start"], a["weather_cloud_start"], a["weather_temp_end"], a["weather_wind_end"], a["weather_cloud_end"], a["weather_notes"]) ==
          ("12", "2", "4", "15", "3", "8", 'ground wet, "very" wet') and a["end_time"], "weather start and end, bare numbers")
    check((b["mode"], b["job_id"], b["job_name"], b["project_name"], b["client"], b["site_name"], b["weather_temp_start"]) == ("Personal", "", "", "", "", "Fingle Woods", "") and c["end_time"] == "",
          "Personal visit row: blank job id, job name, project, client, weather (0.4.3)")
    recs = {r["record_ref"]: r for r in t["records"]}
    check(all(r["certainty"] == r["trap_number"] == r["trap_entry_uuid"] == r["keep_flag"] == r["vice_county"] == r["vc_number"] == "" for r in t["records"]),
          "certainty, trap, keep and vice-county columns are blank")
    check({"GPS", "locked", "site", "typed", ""} <= {r["gridref_source"] for r in t["records"]}, "grid ref sources GPS, locked, site, typed, none")
    check(recs[target["record_ref"]]["comment"] == 'under bark, "north" side' and len(recs[target["record_ref"]]["photo_files"].split("; ")) == 2, "comment and photo_files")
    pts = {p["point_number"]: p for p in t["points"]}
    check(sorted(pts) == ["1", "3", "4"] and pts["1"]["sub_location"] == "Comp 2" and pts["1"]["notes"] == "damp flush" and pts["1"]["photo"].endswith(".jpg"),
          "sample_point rows: point numbers, sub-location, notes, photo")
    labels = sorted((s["label"], s["sample_number"], s["method"], s["method_short"], s["photo"]) for s in t["samples"])
    check(("Comp 2, 2.1 Sweep", "1", "Net", "Sweep", "") in labels and ("2.3 Hand search", "1", "Hand Search", "Hand search", "") in labels
          and ("2.4 Sweep", "1", "Net", "Sweep", "") in labels and all(s["pot_label"] == f"{DDMM} {s['label']}" for s in t["samples"]),
          f"sample labels and pot labels ({[x[0] for x in labels]})")
    traps = {x["trap_label"] + "|" + x["sub_location"]: x for x in t["traps"]}
    p1 = traps["Pitfall 1|Comp 1"]
    check((p1["trap_type"], p1["trap_short"], p1["trap_number"], p1["trap_name"], p1["cups"], p1["set_date"]) ==
          ("Pitfall Trap", "Pitfall", "1", "", "3", TODAY.isoformat()) and traps["FIT 1|"]["cups"] == "", "trap rows")
    em = {x["trap_label"]: x for x in t["emptyings"]}
    check((em["Pitfall 1"]["trap_uuid"], em["Pitfall 1"]["period_start"], em["Pitfall 1"]["condition"], em["Pitfall 1"]["cups_recovered"], em["Pitfall 1"]["taken_up"],
           em["Pitfall 1"]["label"], em["Pitfall 1"]["grid_ref"]) == (p1["entry_uuid"], TODAY.isoformat(), "Flooded; Disturbed", "2", "", f"Comp 1, Pitfall 1 · {DDMM}", p1["grid_ref"])
          and em["Pitfall 2"]["taken_up"] == "yes", "emptying rows")
    ph_rows = t["photos"]
    gal = next(p for p in ph_rows if p["taken_at"].startswith("2025"))
    check((gal["taken_at"], gal["lat"], gal["lon"]) == ("2025-06-14T11:22:33", "52.5", "-1.25"), "photos.csv keeps the gallery picture's time and position")
    check({p["owner_type"] for p in ph_rows} == {"record", "form_entry"}, "photo owners")
    geo = json.loads(z.read("points.geojson"))["features"]
    check({f["properties"]["kind"] for f in geo} == {"record", "sample_point", "trap", "trap_emptying"}, "points.geojson has the four kinds")
    check(not t["deletions"] and "deletions.csv" not in z.namelist(), "no deletions.csv when nothing exported was deleted")

    # deletions, re-export, share, clear
    ph.tab("visits")
    ph.click(f"[data-visit='{a['visit_uuid']}']")
    ph.wait_for_selector(".recmain")
    gone = ph.records()[0]
    ph.click(f".rec[data-ref={gone['record_ref']}] .recmain")
    ph.click("[data-askdel]")
    ph.wait_for_selector("[data-del]")
    check("exported before" in ph.text("#records"), "deleting an exported record says so")
    ph.click("[data-del]")
    ph.wait_for_selector(f".rec[data-ref={gone['record_ref']}]", state="detached")
    ph.click("#points [data-point] >> nth=0")
    ph.click("#pots [data-pot] >> nth=0")
    ph.click("[data-askdel]")
    ph.click("[data-del]")
    ph.click(".thumb")
    ph.click("#photo-remove")
    ph.wait_for_selector("#point-photo")
    ph.click("#done")
    ph.click("#emptied [data-empt] >> nth=0")
    ph.click("#del-empty")
    ph.click("#del-go")
    ph.wait_for_selector("#new-point")
    ph.tab("export")
    ph.wait_for_selector("#waiting")
    ph.evaluate("window.__shareMode = 'ok'")
    ph.click("#rb")
    ph.wait_for_selector("#done-note")
    sent = ph.evaluate("window.__shared")
    shared = [n for n, _ in sent]
    stem = shared[0].split("__")[0]
    check(re.fullmatch(r"Excursio_W_\d{8}-\d{6}", stem) and all(n.startswith(stem + "__") for n in shared) and f"{stem}__deletions.csv" in shared,
          f"Share: files with the export stem, deletions included ({len(shared)} files)")
    kinds = {d["item_type"] for d in ph.rows("deletions")}
    check({"record", "repeat_row", "photo", "form_entry"} <= kinds, f"deleting exported things leaves deletions rows ({sorted(kinds)})")
    (out / "shared").mkdir()                      # the shared files, put back together as a zip and checked
    rebuilt = out / "shared" / f"{stem}.zip"
    with zipfile.ZipFile(rebuilt, "w") as z3:
        for name, data in sent:
            inner = re.sub(r"^(forms|form_definitions|photos)__", r"\1/", name[len(stem) + 2:])
            z3.writestr(inner[:-4] if inner.endswith(".txt") else inner, bytes(data))
    check(run_checker(rebuilt), "check_export passes on the shared files (with deletions)")
    ph.tab("export")
    with ph.expect_download() as dl:
        ph.click(f"[data-down='{a['visit_uuid']}']")
    zip2 = out / "reexport" / dl.value.suggested_filename
    dl.value.save_as(zip2)
    check(run_checker(zip2), "check_export passes on a re-exported visit")
    _, t2 = read_zip(zip2)
    check(len(t2["visits"]) == 1 and len(t2["traps"]) == 3 and len(t2["records"]) == len([r for r in ph.records() if r["visit_uuid"] == a["visit_uuid"]]),
          "re-export holds the whole visit")

    ph.wait_for_selector("#clear-go")
    check("keeps traps still out" in ph.text("#kept-list"), "visits with traps out are kept")
    ids = ph.eval_on_selector_all("#clear-list [data-id]", "els => els.map(e => e.dataset.id)")
    check(a["visit_uuid"] not in ids and b["visit_uuid"] in ids and ph.is_disabled("#clear-go"), "Clear waits for 'files arrived'")
    ph.click("#arrived")
    ph.click("#clear-go")
    ph.has("#clear-log", "Cleared")
    check([v["visit_ref"] for v in ph.rows("visits") if v["visit_uuid"] == b["visit_uuid"]] == [], "cleared visit removed")
    check(not [d for d in ph.rows("deletions") if d["exported_at"] is None], "clearing adds no deletions")

    # ------------------------------------------------------------------ the second phone
    ph.tab("more")
    ph.wait_for_selector("#device")
    ph.answer = False
    ph.select_option("#device", "K")
    time.sleep(0.3)
    refused = ph.input_value("#device")
    ph.answer = True
    ph.select_option("#device", "K")
    time.sleep(0.3)
    check(refused == "W" and "Change this phone" in ph.dialogs[-1], "changing the device letter after the first visit warns")
    ph.tab("visits")
    ph.wait_for_selector("#new-visit")
    open_left = ph.locator("#carry-on").count()
    if open_left:
        ph.click("#carry-on")
        ph.click("#end-visit")
        ph.click("#end-save")
    ph.click("#new-visit")
    ph.click("#m-personal")
    ph.fill("#site", "Home wood")
    ph.has("#trip-hint", "visit 3")
    ph.click("#save")
    ph.wait_for_selector("#new-point")
    ph.click("#new-point")
    ph.fixed()
    ph.click("#methods [data-add=Net]")
    ph.wait_for_selector("#biglabel:visible")
    check(ph.text("#biglabel") == "K3.1 Sweep", f"second phone: K in front of the visit number ({ph.text('#biglabel')})")
    ph.click("#close-label")
    ph.click("#done")
    ph.tab("export")
    ph.wait_for_selector("#waiting")
    zip3 = download(ph, "#rc")
    check(zip3.name.startswith("Excursio_K_") and run_checker(zip3), "check_export passes on the K export")

    # ------------------------------------------------------------------ offline
    ph.tab("visits")
    ctx.set_offline(True)
    ph.reload()
    ph.wait_for_selector("#new-visit")
    ph.tab("map")
    ph.wait_for_selector("#map .mk-point", state="attached", timeout=40000)
    check(True, "works offline after install (app and map)")
    ctx.set_offline(False)


def main():
    url = sys.argv[sys.argv.index("--url") + 1] if "--url" in sys.argv else None
    server = None
    if not url:
        if not (ROOT / "dist" / "index.html").exists():
            sys.exit("Run `npm run build` first.")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        server = subprocess.Popen(["node", str(ROOT / "node_modules/vite/bin/vite.js"), "preview", "--port", str(port), "--strictPort", "--host", "127.0.0.1"],
                                  cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        url = f"http://127.0.0.1:{port}/"
        for _ in range(100):
            try:
                urllib.request.urlopen(url, timeout=1)
                break
            except OSError:
                time.sleep(0.1)
    print("output folder:", out)
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"),
                                        args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
            ctx = browser.new_context(**p.devices["Pixel 7"], geolocation=HOME, permissions=["geolocation"], accept_downloads=True)
            ctx.add_init_script("""window.__shareMode = window.__shareMode || null;
              Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => window.__shareMode !== null && !!d.files });
              Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { if (window.__shareMode === 'cancel') throw new DOMException('cancelled', 'AbortError');
                window.__shared = await Promise.all(d.files.map(async (f) => [f.name, Array.from(new Uint8Array(await f.arrayBuffer()))])); } });""")
            page = ctx.new_page()
            page.set_default_timeout(15000)
            page.on("pageerror", lambda e: errors.append(f"{e} {e.stack}"))
            page.on("console", lambda m: errors.append(f"{m.text} @ {m.location.get('url')}") if m.type == "error" else None)
            try:
                run(Phone(page), ctx, url)
            except Exception:
                traceback.print_exc()
                page.screenshot(path=str(out / "failure.png"))
                check(False, "the run stopped early (see failure.png and the traceback)")
            errors = [e for e in errors if "favicon.ico" not in e]      # asked for only by the bare icon page used to seed
            check(not errors, f"no page or console errors ({errors[:5]})")
            browser.close()
    finally:
        if server:
            server.terminate()
            server.wait()
    print(f"\n{len(passed)} passed, {len(failed)} failed. Output: {out}")
    for f in failed:
        print("  FAIL", f)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
