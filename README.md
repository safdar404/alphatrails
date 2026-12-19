# TerraFleet

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/safdar404/alphatrails)

Logistics GIS platform for dispatchers: warehouses, drop points, fleet tracking, weather and hazard areas, road closures, and delivery routes that divert around danger. Everything is shown on high-resolution Esri satellite imagery.

## Run it

**Live site:** https://safdar404.github.io/alphatrails/ is the public website: header, spinning globe with freight lanes, shipment tracking, instant estimate, contact form and footer. **Sign in** opens the dispatch console (`app.html`). Without a backend it runs in demo mode in the browser.

**Connect the live database with no card (Vercel + Neon).** Create a free PostgreSQL database on [Neon](https://neon.tech) and copy its connection string. Import this repository on [Vercel](https://vercel.com/new) (framework preset: Other, no build command) and add the environment variables `DATABASE_URL` (the Neon string), `SECRET_KEY` (a unique random secret of at least 32 characters) and `CORS_ORIGINS` (`https://safdar404.github.io`). Production startup now fails closed if `SECRET_KEY` or an explicit, non-wildcard `CORS_ORIGINS` is missing. Vercel runs the API from `api/index.py` as a serverless function and also serves the website. On Vercel, vehicle positions catch up on each request and the console refreshes every 4 seconds instead of using WebSockets. Then set `apiBase` in `frontend/js/config.js` to your Vercel address.

**Connect the live database (Render, needs a card on file).** Click **Deploy to Render** above and sign in to Render. The blueprint (`render.yaml`) creates the API and a PostgreSQL database, generates `SECRET_KEY`, allows requests from the GitHub Pages site, and loads the demo data on first start. When it is live, put its address in `frontend/js/config.js` (`apiBase: 'https://terrafleet-api.onrender.com'`) and push. The website and console then read and write the shared database: tracking, quote and contact requests, plans, users. The free Render service sleeps after 15 minutes without traffic, so the first request after a pause takes about a minute; the free database expires after 30 days unless upgraded.

**Quickest: demo mode, no install.** Open `frontend/index.html` in Chrome, Edge or Firefox. TerraFleet runs entirely in the browser with demo data and simulated live tracking. Sign in with one of the demo account buttons. You need an internet connection for the satellite tiles.

**Full stack on your computer.** Install Python 3.11 or newer, then:

- Windows: double-click `start-windows.bat`
- macOS or Linux: `./start.sh`

Then open http://localhost:8000. The backend serves the frontend, stores data in `backend/terrafleet.db` (SQLite) and loads the demo data the first time it starts.

**Production with Docker and PostgreSQL.**

```bash
cp .env.example .env      # set SECRET_KEY and POSTGRES_PASSWORD
docker compose up -d --build
```

Open http://your-server:8000. Put it behind HTTPS (nginx, Caddy or a cloud load balancer) before real use.

## Demo accounts

| Role | Email | Password |
|---|---|---|
| Admin | admin@terrafleet.io | Admin@123 |
| Dispatcher | dispatch@terrafleet.io | Dispatch@123 |
| Viewer | viewer@terrafleet.io | Viewer@123 |

These are development/demo credentials only. Never publish or reuse them in production. Production defaults to `SEED_DEMO=false`; keep it disabled and create your own admin account through a controlled setup process. This setting prevents future seed runs but does not remove demo users already stored in an existing database: manually deactivate/delete those accounts and rotate any reused passwords before exposing the service. If demo seeding is intentionally enabled for a temporary test environment, disable it and rotate all demo passwords before exposing that environment.

## What it does

- **Dashboard:** fleet status, routes on the road with progress and next-stop ETA, and alerts. Alerts cover vehicles inside a hazard area, diversions, late runs and stops inside hazards.
- **Delivery plans:** pick a warehouse, a vehicle and drop points, either from the list or by clicking pins on the map. Preview the route, save it, dispatch it, re-route it, complete it or cancel it. Stop order is optimised (nearest neighbour plus 2-opt).
- **Hazard avoidance:** high-severity weather areas and road closures block a route, which is diverted around them on the shorter side. Medium and low areas are marked as caution. Adding, editing or removing a hazard re-plans all open routes automatically. Active routes are re-planned from the vehicle's current position.
- **Live tracking:** vehicles move along their routes and send positions over a WebSocket. Labels show the vehicle code and ETA; colour shows status (green on time, amber delayed). Pins show stop status (green delivered, amber next, grey pending).
- **Map:** Esri World Imagery, with an optional roads-and-labels overlay and a pure-black basemap. Weather polygons are dashed with no fill. Routes have direction arrows. Diversions are green dashed lines, blocked segments are red dashed with a ✕ marker, and route summary and delivery-plan panels appear on the map. Warehouses and drop points cluster when zoomed out. There's also a layer switcher and global search.
- **Warehouses, drop points, fleet:** add, edit, delete and search. Set locations by clicking the map.
- **Public website:** sticky header with working navigation and mobile menu, live network figures from the database, public tracking by tracking number (status, progress, stops with ETAs, position on a satellite map), an instant estimate by lane, mode and weight, and quote and contact forms stored in the database. Requests appear in the console under **Requests**.
- **Users and roles:** admin, dispatcher and viewer, each with its own permissions, plus add, disable and delete users. The API enforces all of this, not only the screen.

## Architecture

```
frontend/            static site (no build step); libraries bundled in vendor/
  index.html         public website (globe, tracking, estimate, contact)
  app.html           dispatch console
  js/config.js       apiBase: address of the hosted backend
  js/globe.js        rotating globe with freight lanes (d3-geo, canvas)
  js/site.js         website behaviour
  js/api.js          RemoteApi (REST + WebSocket) and LocalApi (demo mode, same methods)
  js/geo.js          route planner for demo mode (mirrors backend/app/routing.py)
  js/map.js          basemaps and map layers
  js/app.js          views, forms, live updates
backend/app/
  main.py            FastAPI app, WebSocket /ws/tracking, serves the frontend
  routers/api.py     REST API under /api (auth, users, CRUD, plans, stats)
  routing.py         stop ordering, obstacle avoidance (Shapely), optional OSRM road routing
  services.py        plan computation, re-routing, alerts, ETAs
  tracking.py        background tracker (simulation; replace with your GPS feed)
  models.py          SQLAlchemy models (organisation-scoped)
  seed.json          demo data set
backend/tests/       API tests (pytest)
```

Interactive API documentation is at http://localhost:8000/docs.

## Connecting real data

- **GPS / telematics:** set `TRACKING_INTERVAL_S=0` to stop the simulation. Have your feed update each vehicle's `lat`, `lng`, `heading`, `speed_kmh` and the active plan's `progress_km`, either through the database or a small endpoint you add in `routers/api.py`. Then broadcast with `tracking.hub.send(org_id, message)`.
- **Weather:** post polygons to `POST /api/hazards`, for example from the NOAA/NWS alerts feed or your weather provider. Routes re-plan automatically.
- **Road routing:** set `OSRM_URL` to an OSRM server you host. The public demo server is for testing only. Without it, legs are straight lines between stops, which the route summary says.
- **Satellite imagery:** the Esri World Imagery tiles are free for development with attribution. Commercial use needs an ArcGIS account and API key under Esri's terms. You can switch to another provider in `frontend/js/map.js` (the `ESRI` URLs).

## Tests

```bash
cd backend
pip install -r requirements.txt
pytest -q
```

The suite covers sign-in, roles, CRUD and validation, search, user management, the plan lifecycle, live tracking ticks, re-routing when a hazard is added, and WebSocket authentication. It runs on SQLite; the Docker setup uses PostgreSQL through the same SQLAlchemy models.

## Notes and limits

- Demo mode stores its data in the browser's local storage. Use **Reset demo data** in the user menu to start over.
- Geometry is stored as GeoJSON and handled with Shapely. For very large datasets, move geometry columns to PostGIS and add spatial indexes.
- Tracking positions are simulated until you connect a GPS feed.
