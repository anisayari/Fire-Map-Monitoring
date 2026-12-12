# Fire Map Monitoring

Full-screen wildfire monitoring dashboard built with Next.js. It combines real
NASA FIRMS detections, Sentinel-2 imagery from Google Earth Engine, NASA GIBS,
Meteosat fire products, Copernicus EFFIS history, live ADS-B traffic and
Open-Meteo wind fields in one time-aware map.

The application does not generate demo detections or simulated satellite
images. When a provider is unavailable or has no observation for the selected
period, the interface reports that state instead of inventing data.

![Fire Map Monitoring dashboard](docs/screenshots/fire-map-dashboard.png)

## What is included

- country-focused monitoring with precise ADM0 boundary filtering;
- a cumulative view or a last-24-hours activity view;
- live NASA FIRMS points coloured by recency and intensity;
- historical burned-area polygons that remain visible in 24-hour mode and can
  be disabled independently, with a progressive FIRMS footprint before the
  consolidated EFFIS perimeter date;
- Sentinel-2 visible and SWIR acquisitions on a time slider, including cloudy
  scenes so smoke and actual cover remain observable;
- NASA GIBS and Meteosat raster layers;
- click-to-inspect fire detections;
- live ADS-B positions and observed tracks over France, split into identifiable
  firefighting/rescue aircraft, helicopters and civil fixed-wing traffic;
- an adaptive 10 m wind field with real speed, gust and direction values for
  the visible map extent;
- unread notifications for newly returned FIRMS detections;
- independent refresh preferences for NASA FIRMS, Sentinel-2, Meteosat and
  EFFIS;
- French, English, Spanish and Italian interfaces;
- an in-app source guide with access status and official links;
- responsive desktop and mobile layouts.

The default country and language are France and French. Browser preferences are
stored locally and never sent to a third-party analytics service.

## Screens

| Monitoring | Settings |
| --- | --- |
| ![Main map](docs/screenshots/fire-map-dashboard.png) | ![Country, language and refresh settings](docs/screenshots/fire-map-settings.png) |

| Live aircraft | Aircraft on mobile |
| --- | --- |
| ![Live ADS-B aircraft and selected helicopter](docs/screenshots/fire-map-aircraft.png) | <img src="docs/screenshots/fire-map-aircraft-mobile.png" alt="Live aircraft on mobile" width="280"> |

| Data guide | Mobile |
| --- | --- |
| ![Integrated data-source guide](docs/screenshots/fire-map-guide.png) | <img src="docs/screenshots/fire-map-mobile.png" alt="Mobile interface" width="280"> |

## Real data sources

| Source | Use in the app | Access | Coverage |
| --- | --- | --- | --- |
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/api/) | Structured VIIRS/MODIS active-fire detections, timestamps, confidence and FRP | Free MAP_KEY required | Countries exposed in Settings |
| [Google Earth Engine](https://developers.google.com/earth-engine/guides/service_account) | Sentinel-2 surface-reflectance visible/SWIR imagery and VIIRS collections | Earth Engine-enabled Google Cloud project and service account | Countries exposed in Settings |
| [NASA EOSDIS GIBS](https://www.earthdata.nasa.gov/data/tools/worldview) | Public daily raster imagery | Public | Global products, clipped by the map |
| [EUMETSAT LSA SAF](https://lsa-saf.eumetsat.int/en/data/map-service/) | Meteosat/SEVIRI fire-radiative-power layers | Public WMS used by the project | Provider footprint |
| [Copernicus EFFIS](https://forest-fire.emergency.copernicus.eu/) | Historical burned-area perimeters | Public endpoint used by the project | Supported European countries |
| [geoBoundaries](https://www.geoboundaries.org/) | Country outline used for precise point filtering | Public | Global ADM0 |
| [adsb.lol](https://api.adsb.lol/) | Near-real-time crowdsourced ADS-B positions, registration, type, altitude and speed | Public ODbL API; contact the provider before production-scale use | France in the current catalog |
| [Open-Meteo](https://open-meteo.com/en/docs) | Current 10 m wind speed, gusts and direction on an adaptive map grid | Public forecast API; review usage terms for production volume | All monitored countries |
| [Pyro-SDIS](https://huggingface.co/datasets/pyronear/pyro-sdis) | Camera-image dataset reference for smoke-detection research | Public dataset, not a live feed | Dataset only |
| [CNES JUFEO](https://geodes.cnes.fr/projects/jufeo/) | Listed as a relevant French fire-observation project | No open operational feed integrated | Restricted |
| [PRODALIS / SDIS 40](https://www.sdis40.fr/) | Listed as a relevant Landes camera network | No open operational feed integrated | Restricted |

Satellite anomalies are decision-support signals, not confirmation by emergency
services. Pyro-SDIS is a training/evaluation dataset; it is not presented as a
live camera. CNES JUFEO and PRODALIS remain visibly marked as restricted until
an authorised operational endpoint is supplied.

EFFIS exposes a consolidated perimeter together with its fire date and last
update date, not a historical geometry for every slider frame. Before that last
update date, the app therefore displays a progressive footprint made only from
real cumulative FIRMS detections contained inside the EFFIS reference
perimeter. This footprint is an observation proxy, not an official daily burned
area measurement. At and after the EFFIS last-update date, the complete official
geometry replaces it.

ADS-B is also not exhaustive: an aircraft appears only when it broadcasts a
position and that signal is captured by the community receiver network. Some
operational, military or privacy-filtered aircraft may therefore be absent or
delayed. The interface never invents a missing Canadair or helicopter.

## Install locally

Requirements:

- Node.js 20.9 or later;
- npm;
- optional NASA FIRMS and Google Earth Engine credentials for the complete
  experience.

```powershell
git clone https://github.com/anisayari/Fire-Map-Monitoring.git
Set-Location Fire-Map-Monitoring
npm install
Copy-Item .env.example .env.local
npm run dev
```

Open <http://localhost:3000>.

Production check:

```powershell
npm run typecheck
npm run lint
npm run build
npm start
```

## Connect NASA FIRMS

1. Request a free MAP_KEY from the
   [NASA FIRMS API page](https://firms.modaps.eosdis.nasa.gov/api/map_key/).
2. Put the key only in `.env.local`:

```dotenv
NASA_FIRMS_MAP_KEY=replace-with-your-own-key
```

The server divides long periods into provider-compatible request windows,
deduplicates the results and applies the selected country geometry. The key
stays on the server and is not exposed in browser JavaScript.

## Connect Sentinel-2 with Google Earth Engine

1. Create or select a Google Cloud project and enable it for Earth Engine.
2. Create a dedicated service account following the
   [official Earth Engine guide](https://developers.google.com/earth-engine/guides/service_account).
3. Keep the downloaded JSON key **outside this repository**.
4. Set its absolute path and the Cloud project in `.env.local`:

```dotenv
EARTH_ENGINE_SERVICE_ACCOUNT_FILE=/absolute/path/to/earth-engine-service-account.json
EARTHENGINE_PROJECT=your-google-cloud-project-id
```

On a managed host where a file secret is impractical, the server also accepts
the complete JSON document through `EARTH_ENGINE_SERVICE_ACCOUNT_JSON`. Store
that variable in the host's encrypted secret manager, never in GitHub or in a
client-side `NEXT_PUBLIC_*` variable.

The application requests `COPERNICUS/S2_SR_HARMONIZED` from Earth Engine. Its
visible mode uses native B4/B3/B2 colour and intentionally does not discard
cloudy acquisitions. The timeline advances only through real acquisition
timestamps; it does not synthesize intermediate frames.

## Country and language

Open **Paramètres / Settings** in the header:

1. choose the monitored country;
2. choose the observation window: 24 hours, 7, 14 or 30 days maximum;
3. choose Français, English, Español or Italiano;
4. close the panel—the map and requests immediately use the new settings.

French is the first-run default. Settings persist in `localStorage` for that
browser. The observation window limits FIRMS alerts, Sentinel-2 and Meteosat
frames, notifications, and EFFIS burned-area history. Country definitions,
localized names, map bounds and provider availability are declared in
[`lib/countries.ts`](lib/countries.ts). To add a country, add one validated
catalog entry with its ISO alpha-2/alpha-3 codes, bounds, centre and provider
coverage flags.

The current curated catalog includes France, Spain, Portugal, Italy, Greece,
Germany, Croatia, Slovenia, Bosnia and Herzegovina, Montenegro, Albania,
Türkiye, Morocco, Algeria, Tunisia, the United Kingdom, Ireland, Belgium and
the Netherlands.

## Refresh and notifications

Use **Settings** to choose how often the following sources refresh.

| Source | Default |
| --- | ---: |
| NASA FIRMS | 10 minutes |
| Sentinel-2 | 60 minutes |
| Meteosat | 15 minutes |
| EFFIS burned-area history | 60 minutes |
| ADS-B aircraft | 30 seconds |

Satellite and fire sources can refresh every 1 minute to 24 hours, or be disabled.
ADS-B additionally offers 15- and 30-second cadences. A source is
automatically disabled when the selected country is outside the supported
coverage declared by the catalog. Changing country or date range cancels
outdated map requests. Automatic refreshes skip overlapping requests. If
the browser blocks local storage, the map still works during the current session.

EFFIS loads perimeters at zoom level 9 and above. It refreshes the visible
area on its own schedule. Zooming out or hiding the layer cancels pending
requests. If the EFFIS or wind service fails, use **Retry** on the map to
reload the visible layers without resetting the timeline or moving the map.

The hotspot count distinguishes a successful query with zero detections
from an unavailable or unconfigured FIRMS feed. A malformed catalogue is
isolated from the other sensors. When some catalogues are unavailable,
the map shows the number of responding catalogues alongside the hotspot count.
Partial responses expire from the server cache after one minute. Zero
satellite detections cannot rule out a fire.

A stalled layer or aircraft refresh times out after 30 seconds. The dashboard
allows 150 seconds for the longest FIRMS window. Settings and Help keep
keyboard navigation inside their panels. Escape closes either panel and
returns focus to its opener.

Notifications are generated from newly observed FIRMS identifiers returned by
real refreshes. Previously seen identifiers survive a temporary feed outage
so that restored detections do not sound like new observations. The header
bell shows the unread count. Its dropdown lists the detection time, source
and location. Escape returns focus to the bell. Notifications only appear
while the tab is open.

## Live aircraft over France

The `GET /api/aircraft?country=FR` route queries four overlapping 250 NM areas,
deduplicates aircraft by ICAO hex identifier, removes ground/stale positions and
then applies the same precise French boundary filter used by fire detections.
The result is cached server-side (15 seconds by default) so multiple browser
users do not multiply upstream calls.

Every fresh coordinate is appended to an in-memory observed track retained for
up to 90 minutes. These lines contain received ADS-B positions only: the app
does not fabricate earlier flight paths and a server restart starts a new
track. Marker movement is animated between received coordinates for legibility.

Three independent map layers are available:

- **Canadair & rescue aircraft**: CL-415/CL-215/AT-802 type codes and official
  French Sécurité civile callsign/registration patterns such as PELICAN, MILAN,
  BENGALE and DRAGON;
- **All helicopters**: ADS-B emitter category `A7` plus known rotorcraft type
  codes, including rescue helicopters when their transponder is visible;
- **Civil aviation**: non-military, non-helicopter fixed-wing positions.

All three layers are enabled by default. Each aircraft is drawn as an oriented
icon with its accumulated observed track, matching the direction reported by
ADS-B.

## Wind field

The **Surface wind** layer requests `GET /api/wind` whenever the visible map
extent changes and every five minutes while the layer is visible.
The server samples a 9 × 7 grid inside the selected national
boundary and returns current Open-Meteo `wind_speed_10m`,
`wind_direction_10m` and `wind_gusts_10m` values. Grid density therefore stays
useful at both national and local zoom levels. Animated streaks point towards
the air-flow direction. Select one to inspect the model values. The vectors
show the current wind even when the fire timeline is set to a historical date.
The server skips samples without a valid model time, speed or direction and
does not cache failed requests.

Selecting a marker shows callsign, registration, ICAO type, altitude, speed and
position age. Firefighting classification is an open-data inference, not an
official mission-status feed. For a high-traffic public deployment, coordinate
usage with adsb.lol or point `ADSBLOL_API_BASE_URL` to an authorised compatible
feed.

## Timeline and layers

- **Cumulative** progressively includes detections up to the selected
  timestamp.
- **Last 24 h** limits activity points to the preceding 24 hours.
- Burned polygons stay cumulative in both modes and have their own layer
  switch. Before the EFFIS last-update date they grow from cumulative FIRMS
  detection footprints; afterwards the complete EFFIS geometry is displayed.
- Moving the time slider never forces the user's map zoom or centre.
- Selecting a point opens its source, acquisition time, confidence, FRP and
  coordinates.
- The black outside-country mask keeps the selected national footprint
  visually prominent.

## API routes

| Route | Purpose |
| --- | --- |
| `GET /api/dashboard?days=30&country=FR` | Aggregated source status, alerts, imagery frames, layers and timeline data |
| `GET /api/effis?country=FR&bbox=5.5,43,7,44.5&since=...&until=...` | Country- and observation-window-filtered EFFIS burned-area geometry |
| `GET /api/aircraft?country=FR` | Live, deduplicated and country-filtered ADS-B aircraft positions |
| `GET /api/wind?country=FR&bbox=5.5,43,7,44.5` | Current Open-Meteo 10 m wind vectors for the visible extent |
| `GET /api/health` | Service readiness without returning credentials |

Only ISO country codes in the curated catalog and bounded date windows are
accepted. Upstream data remains subject to each provider's terms, latency,
coverage and availability.

## Environment and security

- `.env.local`, service-account files, private keys, logs and build output are
  ignored by Git.
- Never commit a FIRMS key or Google service-account JSON.
- Never prefix server secrets with `NEXT_PUBLIC_`.
- Prefer a restricted, dedicated service account with only the permissions
  required by Earth Engine.
- Rotate any credential that has previously appeared in a terminal recording,
  issue, screenshot or commit.
- Review the upstream providers' licences and rate limits before public or
  commercial deployment.
- adsb.lol data is licensed under ODbL; retain attribution and contact the
  provider before production-scale traffic.

This repository contains source code and screenshots only—no personal
credentials, private camera feeds or exported user data.

## Architecture

```text
Browser (React + Leaflet)
  ├─ full-screen map, timeline, settings, translations, notifications
  └─ /api/dashboard, /api/effis, /api/aircraft and /api/wind
       ├─ NASA FIRMS / NASA GIBS
       ├─ Google Earth Engine / Sentinel-2
       ├─ Meteosat LSA SAF
       ├─ Copernicus EFFIS
       ├─ adsb.lol live aircraft
       ├─ Open-Meteo surface wind
       └─ geoBoundaries country filter
```

Next.js route handlers keep credentials server-side. Provider adapters live in
`lib/server`, shared domain types in `lib/types.ts`, and all UI translations in
`lib/i18n.ts`.

## License

Code is released under the MIT License. Satellite imagery, observations and
third-party datasets retain their respective providers' terms and licences.

### Offline dashboard and timeline checks

With Node.js 24, run `npm test`. The suite uses synthetic observations and
intercepts all provider requests. It covers FIRMS parsing and partial outages,
delayed responses after a settings change, refresh retries, historical date
cut-offs, wind grids, EFFIS outages, duplicate observations and large perimeters. No API credentials are
needed.

The observation count tracks distinct FIRMS identifiers. Nearby observations
can share one display footprint. A progressive footprint is an estimate until
the official EFFIS perimeter is available.
