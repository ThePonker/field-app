"""Build the offline map style from OS's own Outdoor style (OGL): local fonts, no sprites, packs:// tiles."""
import json, shutil, sys
from pathlib import Path
src = Path(sys.argv[1])            # .../Vector Tiles/Mapbox GL Styles
out = Path(sys.argv[2])            # app/public/map
s = json.loads((src / "OS Open Zoomstack - Outdoor.json").read_text(encoding="utf-8"))
s["sources"] = {"composite": {"type": "vector", "tiles": ["packs://{z}/{x}/{y}"], "minzoom": 0, "maxzoom": 16,
                              "attribution": "Contains OS data © Crown copyright and database right 2026"}}
s["glyphs"] = "FONTS/{fontstack}/{range}.pbf"     # made absolute by the app at load time
s.pop("sprite", None)
fonts = set()
for lyr in s["layers"]:
    lay = lyr.get("layout", {})
    lay.pop("icon-image", None)
    for k in [k for k in lay if k.startswith("icon-")]:
        lay.pop(k)
    if "text-font" in lay:
        lay["text-font"] = [lay["text-font"][0]]
        fonts.add(lay["text-font"][0])
s["name"] = "OS Open Zoomstack - Outdoor (offline, field app)"
(out).mkdir(parents=True, exist_ok=True)
(out / "style.json").write_text(json.dumps(s, ensure_ascii=False), encoding="utf-8")
for f in sorted(fonts):
    d = out / "fonts" / f
    d.mkdir(parents=True, exist_ok=True)
    for rng in ("0-255", "256-511", "8192-8447"):
        shutil.copy(src / "fonts" / f / f"{rng}.pbf", d / f"{rng}.pbf")
shutil.copy(src.parent.parent / "LICENSE.txt", out / "OS_STYLE_LICENCE.txt")
print("fonts:", sorted(fonts), "layers:", len(s["layers"]))
