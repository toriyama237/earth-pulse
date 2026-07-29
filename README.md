# Earth Pulse

Globe web live style Kaspersky Cyberthreat Map, avec zoom satellite type Google Earth et avions en temps reel (OpenSky).

## A quoi ca sert

Une page fullscreen qui empile trois lectures :

1. Vue globe sombre avec arcs "threat" animes (demo visuelle, pas un vrai feed malware)
2. Zoom bas : bascule automatique vers une imagery satellite
3. Couche avions ADS-B live via OpenSky Network

Stack : Vite + CesiumJS + proxy OpenSky.

## Lancer

```bash
cd earth-pulse
npm install
cp .env.example .env
npm run dev
```

Ouvre l'URL Vite (souvent `http://localhost:5173`).

Build prod :

```bash
npm run build
npm run preview
```

## Variables d'environnement

Copie `.env.example` vers `.env` :

| Variable | Role |
|---|---|
| `VITE_CESIUM_ION_TOKEN` | Optionnel. Terrain + imagery Cesium Ion |
| `VITE_GOOGLE_MAP_TILES_KEY` | Optionnel. Satellite Google Map Tiles (plus proche de Google Earth) |
| `OPENSKY_USER` / `OPENSKY_PASS` | Optionnel. Auth proxy OpenSky pour de meilleurs rate limits |

Sans token Ion, le projet marche quand meme avec Esri Dark Gray + Esri World Imagery.

Compte Cesium Ion gratuit : https://cesium.com/ion/signup/

Google Map Tiles : https://developers.google.com/maps/documentation/tile/2d-tiles-overview

## Layers

Dans le panneau gauche :

- **Threat arcs** : pulses simules entre hubs mondiaux (Douala inclus)
- **Live flights** : positions OpenSky, refresh ~12s, cap ~1200 avions pour rester fluide
- **Force satellite** : force l'imagery sat meme en vue large

Comportement camera :

- altitude haute = globe cyber
- altitude basse (< ~2500 km) = satellite auto

Clic sur un avion : callsign, pays, altitude, vitesse.

## Architecture

```text
Browser (Cesium)
   |-- /api/opensky/*  -->  Vite proxy  -->  opensky-network.org
   |-- imagery dark / satellite (Esri, Ion, ou Google Tiles)
```

Fichiers cles :

- `src/globe.js` : viewer, switch imagery
- `src/threats.js` : arcs cyber
- `src/flights.js` : fetch + entites avions
- `src/hud.js` : compteurs et toggles

## Limites API

- OpenSky anonyme est rate-limite. Si tu vois des 429, ajoute des credentials dans `.env` ou espace les polls.
- Le proxy Vite marche en `npm run dev`. En prod, il faudra un petit reverse-proxy / worker equivalent.
- Les arcs threat sont **simules**. Ce n'est pas Kaspersky.

## Suite possible

- Auth OpenSky OAuth2 client credentials
- Proxy de prod (Cloudflare Worker, nginx, etc.)
- Vrais feeds cyber si tu as une source licencee
- Mode mobile plus soigne
- Clustering avions a basse altitude

## Licence

Code demo personnel. Respecte les conditions OpenSky, Cesium Ion et Google Maps Platform si tu branches leurs cles.
