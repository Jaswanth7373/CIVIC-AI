# Maps

How CivicAI's maps work: providers and keys, map versions, the explorer screens, the map APIs, licences, the
offline tile cache, and what was and was not tested.

The maps run on [MapLibre GL JS](https://maplibre.org/) 6 (BSD-3-Clause). Leaflet, react-leaflet and
leaflet.markercluster were removed, and every existing map screen was moved to MapLibre with the same props.

## Screens

| Screen | Route | What it adds |
|---|---|---|
| City map (admin) | `/admin/map` | Every complaint in view, clustered. Heatmap, wards (load or SLA colour), risk zones with a 150 m buffer, officers sharing their position, duplicate groups, a time slider, filters in the URL, a list of what is in view, PNG and CSV export, and live updates. |
| Hotspots (admin) | `/admin/hotspots` | The DBSCAN hotspots as before, plus the Layers panel (pins, nearby groups, hotspot circles). |
| Job map (officer) | `/officer/map` | Assigned jobs sorted by priority, then distance. Navigate (Google / Apple Maps) and in-app directions per job, "Plan my route" (up to 12 stops, numbered), optional position sharing, and an arrival banner within 60 m that adds a remark. |
| Map (citizen) | `/citizen/map` | The citizen's own complaints. Long-press or right-click a place, then "Report here" opens the report form with that position and its address filled in. |
| Wards (admin settings) | `/admin/settings?tab=wards` | Draw, edit and delete ward / zone boundaries on the map. |
| Unchanged screens | | The complaint maps of the officer and admin lists, the report location picker, the complaint detail mini map, the risk zone editor and the dashboard pulse map all use the same `BaseMap`. |

Every full map has these features:
- search for places, complaints, wards and landmarks, with recent searches;
- My Location: blue dot, accuracy circle, heading cone on phones with a compass, and follow mode;
- zoom, compass, 3D, fullscreen and scale controls, each a 44 px target;
- the [3D city](#3d-city): complaints as towers and models, real sunlight, and a tour of the urgent ones;
- long-press or right-click a place for its card: address, coordinates, Report here, Directions, Share, Copy,
  street photos (a link to Mapillary), and complaints within 300 m;
- directions for driving, walking and cycling, with a list of turns;
- a measure tool for distance and area;
- the whole of India as the opening view, on every visit and reload. **Back** from a complaint returns to the place you
  left, and a link made with **Share** in a place's card opens at that place. Filters stay in the query string.

## Providers and keys

`VITE_MAP_PROVIDER` (in `frontend/.env`) picks the provider. All keys are optional.

| Variable | Default | Needed for |
|---|---|---|
| `VITE_MAP_PROVIDER` | `openfreemap` | `openfreemap`, `maptiler` or `stadia`. A keyed provider without its key falls back to OpenFreeMap and logs a warning. |
| `VITE_MAPTILER_KEY` | (empty) | MapTiler styles and MapTiler satellite imagery (sharp enough to show buildings). |
| `VITE_STADIA_KEY` | (empty) | Stadia styles on a real domain. Localhost works without a key. |
| `VITE_THUNDERFOREST_KEY` | (empty) | The **Transit** version. It is hidden without a key. |
| `VITE_TOMTOM_KEY` | (empty) | The **Traffic** overlay. It is hidden without a key. |

Backend variables, in `backend/.env`, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `ROUTING_PROVIDER` | `osrm` | `osrm` or `ors` (OpenRouteService). |
| `OSRM_URL_DRIVING` / `_WALKING` / `_CYCLING` | FOSSGIS demo servers | Your own OSRM servers. |
| `ORS_URL`, `ORS_API_KEY` | `https://api.openrouteservice.org`, empty | OpenRouteService, which needs a free key. |
| `OFFICER_LOCATION_TTL_MINUTES` | `15` | Officer positions older than this are hidden. |
| `THROTTLE_GEO` | `60/min` | Map search requests per user or IP. |
| `THROTTLE_ROUTING` | `20/min` | Directions and trip planning requests per user. |

Keys used in the browser are public by nature. Restrict each one to your domains in the provider's dashboard.

## Map versions

| Version | Key-free source | Notes |
|---|---|---|
| Default | OpenFreeMap "liberty" | Vector tiles, OpenMapTiles schema. |
| Satellite | EOX Sentinel-2 cloudless | About 10 m per pixel, with zoom capped at 14. It shows districts and large roads, not buildings. For sharp imagery, use MapTiler. |
| Hybrid | EOX imagery plus OpenFreeMap labels and roads | |
| Terrain | Default plus hillshading and contours from AWS Terrain Tiles | Hyderabad is flat, so the difference from Default is small there. |
| Dark | OpenFreeMap "dark" | Chosen automatically in dark theme while "Match theme" is on. |
| Minimal | OpenFreeMap "positron" | The default for analysis screens (hotspots). |
| Transit | Thunderforest Transport | Needs a key. |
| Traffic (overlay) | TomTom flow tiles | Needs a key. |
| 3D (switch) | OpenMapTiles buildings | Extruded buildings, tilted view; real relief on Terrain. On the three explorer maps also the [3D city](#3d-city). |

Choices are remembered per screen in localStorage under `civicai.map.<screen>`. A screen passes its own default
(`defaultBase`).

**Fallback.** If several base tiles fail while none load, `BaseMap` steps down in this order:
1. the key-free provider;
2. the key-free Minimal style;
3. a blank background with a message.

Complaint data keeps showing at every step.

### Add a base layer

1. Add the source to the provider in `frontend/src/components/maps/providers.js`.
2. Add an entry to `BASE_LAYERS` in `baseLayers.js` with `available(provider)`, and handle its id in `buildStyle`.
3. Add thumbnails `frontend/public/maps/thumbs/<id>-light.webp` and `<id>-dark.webp` (about 96 × 64).
4. Put the attribution in the source. MapLibre shows it in the corner.
5. Add a case to `src/components/maps/maps.test.js`.

## 3D city

The **3D** button of the city map, job map and citizen map draws the complaints with [three.js](https://threejs.org/)
(MIT) inside the OpenStreetMap map. Code: `frontend/src/components/maps/scene/`.

| Zoom | What shows | What it means |
|---|---|---|
| Below 14.4 | One hexagonal tower per area | Height: open complaints. Colour: the highest priority among them. Number: how many are open. A low green tile: everything there is resolved. With more than 90 busy areas, towers get shorter and only the busiest are numbered. |
| From 14.4 | One small 3D model per complaint, on its street | Model and disc colour: category. Rim: priority. Grey: resolved. Red beam and ring: emergency. |
| From 15 | Building shadows | The real direction and length for the time on the **sunlight** slider (sunrise to sunset today). |

- **Click** a tower to fly into its area, or a model to open the complaint. Hovering names it.
- **Tour** flies over up to six urgent open complaints of the loaded area: emergencies, then priority, then past the
  deadline, at least 250 m apart. Dragging the map pauses it.
- **Whole country** (below zoom 8). Smaller towers, one on each city; a click flies into that city.
- **How it is drawn.** Two MapLibre custom layers share the map's WebGL context and camera, so nothing has to be kept
  in sync. Complaints are drawn over the buildings on purpose: one is never hidden behind a house. Shadows come from the
  building outlines and heights in the vector tiles (at most 5,000 buildings, the nearest ones), moved by the graphics
  card, so the slider needs no rebuild.
- **Limits.** Many buildings in OpenStreetMap have no recorded height; the tiles then use a default, so their shadows
  are approximate. Shadows fall on the ground, not on other buildings, and are off on Terrain with relief. At most
  1,200 models show at once (the most urgent in view).
- **Cost.** three.js is a separate download, fetched the first time 3D is switched on. The flat map does not load it.
- **When it cannot run** (no WebGL 2, a failed download, a driver error) the normal pins show instead.
- **Accessibility.** The List button gives the same complaints to keyboard and screen readers. With reduced motion
  nothing rises, pulses or flies, and the tour moves only when asked.

Measured on the development laptop (Radeon integrated graphics, 6 CPU threads, 1366 × 820, Edge) while dragging, with
10,000 made-up complaints put into the browser: 60 fps over the city and 58 fps at street zoom (95th percentile 17 ms per
frame). Not measured on a real phone.

## Data on the map

- **Complaints.** `GET /api/complaints/geo/?bbox=w,s,e,n&…filters` returns compact rows. One array per complaint
  keeps 10,000 pins to about 900 KB of JSON. The explorer loads the view plus half a screen around it, 350 ms after
  the map stops moving. Pins are clustered by MapLibre on the GPU, in its own layers, not as DOM markers.
- **Live updates.** The explorer listens to the WebSocket events (`useRealtimeEvents`), which fall back to polling.
  It collects new ids for 2 s, then loads them in one request (`ids=`). New complaints in view appear as an "N new in
  this area" chip. Each role only receives what its list endpoint would return.
- **Wards** come from `/api/jurisdictions/?geometry=1`. Their colour shows open complaints (load) or the share that
  is overdue (SLA).
- **Risk zones** come from the existing landmarks API. **Officers** come from `/api/officers/locations/` (admins
  only; an officer's position is shared only while the officer's switch is on).
- **Duplicates** are open complaints of the same category within 300 m of each other, grouped in the browser.

Layer ids start with `civic-`. They survive a change of map version because `useGeoJsonLayers` adds them again
after every style load.

## Map APIs

All are documented in [API_ENDPOINTS.md](API_ENDPOINTS.md):
- `GET /api/geo/suggest/`, `GET /api/geo/route/`, `POST /api/geo/trip/`;
- `GET /api/complaints/geo/`;
- `POST|GET|PATCH|DELETE /api/jurisdictions/…`;
- `GET|PUT|DELETE /api/officers/me/location/`, `GET /api/officers/locations/`.

Search and reverse geocoding go through the backend (Nominatim, cached), so the browser never calls Nominatim
directly.

## Offline tile cache

The service worker (`frontend/public/sw.js`) caches tiles, styles, fonts and elevation from the key-free hosts in
`civicai-map-tiles-v1`:
- network first, with a 4 s timeout, then the cached copy;
- at most 2,500 entries, oldest removed first.

Areas you have viewed therefore still show when offline. Keyed providers are not cached, because their terms
usually forbid it.

## Licences and attribution

- **OpenFreeMap tiles.** Data © OpenStreetMap contributors (ODbL), schema © OpenMapTiles. OpenFreeMap is a free
  public instance with no SLA. For heavy production traffic, self-host it or use a paid provider.
- **EOX Sentinel-2 cloudless.** © EOX IT Services GmbH, contains modified Copernicus Sentinel data, CC BY 4.0.
- **AWS Terrain Tiles.** Open Data on AWS, with the sources' own attributions (SRTM, GMTED, ETOPO1 and others).
- **maplibre-contour** (BSD-3-Clause) draws contour lines in the browser.
- **Routing and search.** The FOSSGIS OSRM servers and Nominatim are for light, fair use only. Run your own OSRM, or
  set `ROUTING_PROVIDER=ors` with a key, before real traffic.
- **Mapillary** is opened as a link only. No imagery is embedded.
- **Not used:** Google tiles, which are neither scraped nor embedded (Google and Apple Maps are only opened by link
  for navigation), and the public tile.openstreetmap.org server.
- The Layers panel thumbnails (`public/maps/thumbs/`) are renders of these same sources. See
  [IMAGE_CREDITS.md](IMAGE_CREDITS.md).

## Tests

| Test | What it covers |
|---|---|
| `frontend/src/components/maps/maps.test.js` (26) | Providers and fallback, versions, `buildStyle`, URL state, prefs, `/geo/` row decoding, features, geometry, ward stats, duplicates, job sorting, CSV escaping, helpers. |
| `frontend/src/components/maps/scene/scene.test.jsx` (17) | 3D city: sun position and daylight, towers, tour order, models, shadow geometry, camera move, pins as fallback. The drawing itself needs a graphics card and was checked by hand. |
| `frontend/src/components/maps/controls.test.jsx` (5) | Layers panel (versions, 3D, data layers, Escape returns focus), search box (viewport bias, keyboard, recent searches). |
| `backend/apps/core/test_maps.py` (18) | Geo rows, bbox and ids filters, role scoping; suggest per role; OSRM parsing, caching, outage back-off, ORS without key; route and trip endpoints (routing mocked); ward create/edit/delete and bad geometry; officer location share, list and stop; the two seed commands. |
| `backend/apps/core/test_api_contract.py` | Every new endpoint is documented. |
| `e2e/test_admin.py`, `e2e/test_citizen.py` | Hotspot map renders, hotspot badges are not covered, pins layer and list, citizen report. Selectors moved to `.civic-map` and MapLibre. |

**10,000-point check.** This was run by hand. `manage.py seed_map_load --count 10000 --yes` seeded a copy of the
database, a second backend ran on it, and the admin city map was measured in Edge (1440 × 900).

| | API (whole city, 10,162 rows) | Map ready | Pan and zoom | Longest task |
|---|---|---|---|---|
| Desktop CPU | 1.1 s, 895 KB | 5.4 s | 55 fps average, 95th percentile 17 ms per frame | 155 ms |
| CPU slowed 4× (low-end phone stand-in) | same | 6.8 s | 30 fps average, 95th percentile 100 ms per frame | 375 ms |

The longest tasks happen when a new area loads after panning, not while the map is dragged. Remove the load-test
complaints with `manage.py seed_map_load --delete --yes`.

## Not tested here

- **Keyed providers:** MapTiler, Stadia on a domain, Thunderforest transit, TomTom traffic, and OpenRouteService.
  No keys were available. The code paths exist and fall back when a key is missing, but they were never run against
  the real services.
- **Capacitor Android app.** There is no Capacitor project in this repository. Phone behaviour was checked in a
  412 px touch browser, not on a device or in a WebView.
- **Real GPS and compass.** The blue dot and arrival banner were tested with a simulated position. The heading cone
  needs a device compass.
- **WebSocket live updates under `runserver`.** Plain `runserver` does not serve WebSockets, so the map used the
  polling fallback. Under Daphne the same events arrive live.
- **Maps bundle size.** The maps chunk is about 1 MB (276 KB gzip), loaded only on screens with a map.
