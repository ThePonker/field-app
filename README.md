# Field app (Flauna Ecology) – stage 1 phone test

An installable, offline web app for recording invertebrates in the field on Android (Chrome).
This is the **stage-1 test build**: install, offline use, storage, camera, GPS grid refs,
species search, export routes and the offline map. Recording screens and survey forms follow.

**This repository holds the app code only.** It contains no records, species list, sites,
names or map data. Those reach the phone in files made on the owner's PC (the phone pack and
map packs) and never go on the web.

## Build
    npm ci
    npm run build        # output in dist/
    npm run preview      # local test at http://localhost:4173/

`.github/workflows/pages.yml` publishes `dist/` to GitHub Pages on every push to `main`.

## Credits and licences
- Map style, fonts (Source Sans Pro glyphs) and the map data the packs are cut from: Ordnance Survey,
  OS Open Zoomstack and its stylesheets, Open Government Licence v3.0
  (`public/map/OS_STYLE_LICENCE.txt`). Contains OS data © Crown copyright and database right.
- Libraries: MapLibre GL JS (BSD-3), PMTiles (BSD-3), Dexie (Apache-2.0), fflate (MIT),
  geodesy (MIT), Vite and vite-plugin-pwa (MIT).
