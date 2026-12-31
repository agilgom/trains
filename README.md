# Terrain, population density and railways map

## Usage

The map is maintained directly as static files in `docs/` (`index.html`, `styles.css`, `app.js`, plus a redirect in `geography_railways.html`).

Preview locally (includes the built-in `/api/eu-trains` proxy for Spain, Ireland, Norway, and US Commuter Rail MBTA + SEPTA):

```bash
python server.py
```

Then open `http://127.0.0.1:8000` in your browser.

Optional $0 free-API-key feeds automatically activate when you set environment variables before running `python server.py` (or via `wrangler secret put` in `worker/`):
- `NS_API_KEY`: Netherlands (NS Virtual Train API — free key from [apiportal.ns.nl](https://apiportal.ns.nl/))
- `TRAFIKVERKET_API_KEY`: Sweden (Trafikverket TrainPosition API — free key from [api.trafikinfo.trafikverket.se](https://api.trafikinfo.trafikverket.se/))
- `ODPT_API_KEY`: Japan (ODPT Public Transportation Open Data Center — free key from [developer.odpt.org](https://developer.odpt.org/))

### Deploying to Netlify (recommended — includes `/api/eu-trains` proxy)

Connect this repository in Netlify (configuration is already in `netlify.toml`):
- **Publish directory:** `docs`
- **Functions directory:** `netlify/functions` (automatically serves `/api/eu-trains` for Spain, Ireland, Norway, and US Commuter Rail MBTA + SEPTA)
- **Optional free API keys:** Add `NS_API_KEY`, `TRAFIKVERKET_API_KEY`, or `ODPT_API_KEY` under **Site configuration → Environment variables** in Netlify.

### Deploying to GitHub Pages

Enable **Settings → Pages → Branch: `main` / `/docs`**. Direct feeds (US/CA, Finland, Central Europe) work out of the box. To also enable the proxied feeds on GitHub Pages for $0, deploy the free-tier Cloudflare Worker in `worker/`:

```bash
cd worker
npx wrangler deploy
```

Then set `PROXY_EU_TRAINS_URL` in `docs/app.js` (or pass `?proxy=https://<your-worker>.workers.dev/trains` in the URL).

## Features

- **Projection toggle (Globe / Flat map):** Built on MapLibre GL JS v5; click the
  top-left **Globe / Flat map** button to switch seamlessly between 2D Web Mercator
  and an interactive 3D globe (all base layers, population density, OpenRailwayMap
  overlays, and live trains render on both).
- **Place search & quick-jump presets:** Search any city, station, or region via
  OpenStreetMap Nominatim, or use the **US / Europe / Japan / World** buttons.
- **Shareable URL state:** Map position, zoom, Globe/Flat mode, active layers, and
  population density opacity automatically sync to the URL `#hash` for easy
  bookmarking and sharing.
- **Collapsible drawers & opacity control:** Both **Layers** and **Legends** can be
  collapsed (and auto-collapse on small screens), and **Population density** includes
  a live 0–100% opacity slider.

## Layers and limitations
- **Base layers** (choose one in the layer switcher):
  - **Terrain (Shaded Relief)** is Esri's shaded-relief basemap (default). The initial view shows the contiguous US; pan and zoom worldwide.
  - **Elevation (OpenTopoMap)** renders an elevation-tinted topographic hillshade from OpenStreetMap and SRTM data.
- **Population density** uses the global
  [WorldPop 2020 density dataset](https://www.worldpop.org/doi/10.5258/SOTON/WP00674),
  served by [WorldPop and Esri](https://worldpop.arcgis.com/arcgis/rest/services/WorldPop_Population_Density_1km/ImageServer).
  It estimates residents per km² at approximately 1 km resolution. Areas
  below 1 person/km² and areas without data are transparent; other classes
  are displayed at 65% opacity so terrain remains visible. It is an estimate,
  not a census count. The service supplies images on demand; if unavailable,
  the map shows a warning. The reference World Population Density map uses
  a different dataset (GHSL 2023), so values and appearance will differ.
  The former US-only 2025 raster, if previously downloaded, is no longer used.
- **Railway speeds** uses OpenRailwayMap's live maximum-speed tiles based on
  OpenStreetMap. Zoom in to see details; coverage and speed tags can be
  incomplete. The on-map speed legend shows OpenRailwayMap's colors in km/h
  and follows the railway overlay; the separate population legend does not
  apply to rail lines. Scroll the legend to see the individual 10 km/h bins
  through 300 km/h, 20 km/h bins through 380 km/h, and the final above
  380 km/h bin. Lower bounds are exclusive and upper bounds inclusive;
  OpenRailwayMap converts mph tags to km/h before classifying. Pale colors represent
  disused or under-construction lines, and dashed lines indicate speed
  information for one direction. Tiles are images and do not provide
  clickable speed attributes.
  Consult the [speed legend](https://www.openrailwaymap.org/legend-generator.php?zoom=12&style=maxspeed&lang=en_GB)
  (in km/h) and [OpenRailwayMap](https://www.openrailwaymap.org/) for details.
  The tile service can be unavailable or block
  access; the map warns if a tile fails to load. Follow its
  [usage policy](https://wiki.openstreetmap.org/wiki/OpenRailwayMap/API):
  it is a volunteer service, not for bulk downloads or high-traffic use.
- **Railway standard** shows track classification (branch lines, main lines, and
  high-speed lines) from OpenRailwayMap.
- **Railway electrification** shows which rail lines are electrified via overhead
  catenary or third rail, along with DC and AC voltage classes. Coverage varies
  by region; this layer is based on OpenStreetMap data.
- **Railway gauge** displays track gauge information (standard, broad, narrow,
  dual, and multiple gauge). This helps identify interoperability constraints
  across rail networks.
- **Railway signaling** displays OpenRailwayMap's signaling and train protection
  tiles (main/distant signals, ETCS/PZB/LZB/PTC, and lineside signs; zoom in to
  view icons). Only one OpenRailwayMap railway layer can be active at a time.
- **Live trains** is a single opt-in overlay combining free feeds:
  - **North America (Amtrak, VIA Rail, Brightline)** via [Amtraker v3](https://api-v3.amtraker.com/v3/trains) (keyless, direct).
  - **US Commuter Rail (MBTA Boston & SEPTA Philadelphia)** via keyless JSON feeds through `server.py` / `worker/worker.js`.
  - **Finland** via [Fintraffic Digitraffic](https://rata.digitraffic.fi/api/v1/train-locations/latest) GPS (keyless, direct).
  - **Central Europe** via Deutsche Bahn HAFAS radar ([v6.db.transport.rest](https://v6.db.transport.rest/radar)), updated automatically as you pan/zoom over Europe (keyless, direct).
  - **Spain (Renfe), Ireland (Irish Rail), and Norway (Entur)** via keyless feeds through `server.py` / `worker/worker.js`.
  - **Netherlands (NS), Sweden (Trafikverket), & Japan (ODPT)** automatically enabled if free `NS_API_KEY`, `TRAFIKVERKET_API_KEY`, or `ODPT_API_KEY` env vars (or Worker secrets) are set.
  Refreshes every 60 seconds while enabled and visible.
