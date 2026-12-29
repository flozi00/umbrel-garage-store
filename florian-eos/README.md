# EOS (Akkudoktor) on Umbrel

[Akkudoktor EOS](https://eos.akkudoktor.net) plans when your battery charges,
your car charges and your heat pump runs — based on PV forecast, consumption
and electricity price. EOS only plans; Home Assistant or Node-RED does the
switching.

## Endpoints

| Endpoint | URL | Purpose |
|---|---|---|
| EOSdash dashboard | Umbrel app tile (port `8504`) | Setup wizard, config, plan view |
| REST API | `http://umbrel.local:8503` | Home Assistant integration, Node-RED, Swagger UI |

## Home Assistant (Docker, not HAOS)

1. Install the EOS Home Assistant integration (HACS / Marketplace).
2. Set the EOS server URL to `http://umbrel.local:8503` (or the Umbrel's IP).
3. Keep `ems.mode` on `OPTIMIZATION` (EOSdash → Config → EMS).

## Data

Persistent data lives in `~/umbrel/app-data/florian-eos/data` (EOS config,
cache, output). Back up that folder before upgrades.

## Notes

- The image is pinned by digest; bump `version:` in `umbrel-app.yml` and the
  digest in `docker-compose.yml` to ship an update.
- `EOS_SERVER__EOSDASH_SESSKEY` is set to the Umbrel app password (session
  signing key only — the dashboard itself has no login).
