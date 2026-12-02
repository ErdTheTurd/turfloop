# Turfloop

An original territory-claiming browser game. Steer your head, draw a loop outside your land, and claim everything inside. Cut enemy trails to knock them out. Score is the share of the map you own.

## Play

Serve the repo over HTTP (ES modules will not load from `file://`):

```bash
python3 -m http.server 8765
```

Then open `http://localhost:8765/`. Or use the GitHub Pages deploy from this repo.

**Controls**

- Keyboard: arrow keys or WASD
- Touch: drag / virtual stick

## Tests

```bash
npm test
```

Headless, deterministic gameplay checks (spawn separation, idle safety, claim loops, cuts, freeze input, opening distance).

## Stack

Static HTML, CSS, and canvas JavaScript modules. No build step, no server backend, no analytics.

Layout is structured so a later peer-to-peer (WebRTC) multiplayer layer could drive the same simulation (`Game` / `Player` snapshots) without rewriting the core loop.

## Deploy (GitHub Pages)

This repo includes `.github/workflows/pages.yml`. In the GitHub repo set **Settings → Pages → Source** to **GitHub Actions** (required once).
