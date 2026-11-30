"""Stage-1 checks in headless Chrome with phone emulation (workspace only).

Usage: python3 tools/phone_test.py <base url> <phone pack zip> <map pack .pmtiles> <out dir>
"""
import json
import sys
import zipfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

base, phone_pack, map_pack, out = sys.argv[1], sys.argv[2], sys.argv[3], Path(sys.argv[4])
out.mkdir(parents=True, exist_ok=True)
problems, notes = [], []


def check(ok, what):
    (notes if ok else problems).append(("PASS " if ok else "FAIL ") + what)


photo = out / "test_photo.jpg"
Image.new("RGB", (4000, 3000), (90, 130, 70)).save(photo, quality=90)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
    ctx = browser.new_context(**p.devices["Pixel 7"], geolocation={"latitude": 51.27903, "longitude": -0.93702, "accuracy": 4},
                              permissions=["geolocation"], accept_downloads=True)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto(base)
    page.wait_for_selector("text=Stage 1 phone test")
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=20000) if False else None
    page.wait_for_timeout(1500)
    page.reload()
    page.wait_for_selector("text=Stage 1 phone test")
    check(page.evaluate("!!navigator.serviceWorker.controller"), "service worker controls the page (offline ready)")
    check("TG51401317" in page.inner_text("#screen-status"), "grid ref self-test shows TG51401317")

    # Packs: phone pack + map pack through the file chooser
    page.click("button[data-screen=packs]")
    with page.expect_file_chooser() as fc:
        page.click("#open-packs")
    fc.value.set_files([phone_pack, map_pack])
    page.wait_for_selector("text=Zoomstack_Hook", timeout=60000)
    txt = page.inner_text("#screen-packs")
    check("taxa" in txt and "113291" in txt, "phone pack loaded with 113,291 taxa")
    check("Zoomstack_Hook" in txt, "map pack stored in private file space")

    # Record: species search, GPS fix, save, photo
    page.click("button[data-screen=record]")
    page.fill("#sp-q", "pter mad")
    page.wait_for_selector(".hit")
    first = page.inner_text(".hit >> nth=0")
    timing = page.inner_text("#sp-time")
    check("Pterostichus madidus" in first, f"'pter mad' finds Pterostichus madidus first ({timing})")
    page.fill("#sp-q", "black clock")
    page.wait_for_selector(".hit")
    check("Pterostichus madidus" in page.inner_text(".hit >> nth=0"), "common name 'black clock' finds P. madidus")
    page.fill("#sp-q", "violet ground")
    page.wait_for_selector(".hit")
    page.click(".hit >> nth=0")
    page.wait_for_function("document.querySelector('#fix').textContent.startsWith('SU')", timeout=15000)
    fix = page.inner_text("#fix")
    check(fix == "SU74235385", f"GPS at ±4 m gives 8-figure grid ref ({fix})")
    page.click("#save")
    page.wait_for_selector("text=Saved W-0001")
    with page.expect_file_chooser() as fc:
        page.click("#photo")
    fc.value.set_files(str(photo))
    page.wait_for_selector("text=Photo saved", timeout=20000)
    log = page.inner_text("#rec-log")
    check("2000×1500" in log, f"photo resized to 2000 px ({log})")

    # Approximate location guard
    ctx.set_geolocation({"latitude": 51.28, "longitude": -0.94, "accuracy": 2500})
    page.click("button[data-screen=status]")
    page.click("button[data-screen=record]")
    page.wait_for_function("document.querySelector('#fix-note').textContent.includes('Approximate')", timeout=40000)
    check(page.inner_text("#fix") == "no grid ref", "approximate location: grid ref refused")
    ctx.set_geolocation({"latitude": 51.27903, "longitude": -0.93702, "accuracy": 30})

    # Survives a reload, and works offline
    ctx.set_offline(True)
    page.reload()
    page.wait_for_selector("text=Stage 1 phone test", timeout=15000)
    page.click("button[data-screen=record]")
    page.wait_for_selector("#screen-record >> text=W-0001", timeout=10000)
    check("W-0001" in page.inner_text("#screen-record"), "record still there after an offline reload")
    page.fill("#sp-q", "lucanus")
    page.wait_for_selector(".hit")
    check("Lucanus cervus" in page.inner_text("#sp-hits"), "species search works offline after reload")
    btn = page.locator("#photo")
    check(btn.is_enabled() and "W-0001" in btn.inner_text(), f"after a reload the photo button is ready ({btn.inner_text()})")
    check(page.locator("#photos img").count() == 1, "after a reload the record's photo is still shown")
    ctx.set_geolocation({"latitude": 51.27903, "longitude": -0.93702, "accuracy": 8})
    page.wait_for_function("document.querySelector('#fix-note').textContent.startsWith('±8 m')", timeout=15000)
    fix = page.inner_text("#fix")
    check(fix == "SU74235385", f"GPS at ±8 m gives 8-figure grid ref ({fix})")
    ctx.set_geolocation({"latitude": 51.27903, "longitude": -0.93702, "accuracy": 12})
    page.wait_for_function("document.querySelector('#fix-note').textContent.startsWith('±12 m')", timeout=15000)
    fix = page.inner_text("#fix")
    check(fix == "SU742538", f"GPS at ±12 m gives 6-figure grid ref ({fix})")

    # Offline map from the pack
    page.click("button[data-screen=map]")
    page.wait_for_function("document.querySelector('#map-status').textContent.startsWith('Map ready')", timeout=30000)
    page.wait_for_timeout(1500)
    page.screenshot(path=str(out / "map.png"))
    check(True, "offline map drawn: " + page.inner_text("#map-status"))

    # Export route C (download) while offline
    page.click("button[data-screen=export]")
    with page.expect_download() as dl:
        page.click("#rc")
    zpath = out / dl.value.suggested_filename
    dl.value.save_as(zpath)
    z = zipfile.ZipFile(zpath)
    names = z.namelist()
    rec = z.read("records.csv")
    check(rec.startswith(b"\xef\xbb\xbf") and b"\r\n" in rec, "records.csv has BOM and CRLF")
    header = rec[3:].split(b"\r\n")[0].decode()
    check(header.startswith("record_uuid,record_ref,visit_uuid"), "records.csv columns as doc 85")
    check(b"Carabus violaceus" in rec and b"SU74235385" in rec, "exported record has species and grid ref")
    check(any(n.startswith("photos/") for n in names), "photo in the export")
    man = json.loads(z.read("manifest.json"))
    check(man["format"] == "flauna-field-export" and man["format_version"] == 1, "manifest format v1")
    page.click("button[data-screen=status]")
    page.screenshot(path=str(out / "status.png"), full_page=True)
    ctx.set_offline(False)
    real_errors = [e for e in errors if "favicon" not in e]
    check(not real_errors, f"no console errors ({real_errors[:3]})")
    browser.close()

print("\n".join(notes + problems))
print(f"\n{len(notes)} passed, {len(problems)} failed")
sys.exit(1 if problems else 0)
