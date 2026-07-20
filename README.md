# Waypoint — iPhone-first Vercel build with working ORS proxy

Deploy every file in this folder at the root of the Vercel project. The `/api/ors.mjs` file is required.

## Required project structure

```text
index.html
vercel.json
manifest.webmanifest
apple-touch-icon.png
icon-192.png
icon-512.png
api/
  ors.mjs
```

## Deploy

1. Replace the current repository files with all files from this package.
2. Commit and push.
3. In Vercel, open the new deployment and confirm `/api/ors` returns a small JSON status response.
4. Open the main site and use Advanced Settings -> Test connection.
5. Add two map points. A successful response will draw a road-following route rather than a straight fallback line.

## API key

The supplied personal key is bundled inside `api/ors.mjs`, not in `index.html`. You may optionally add `ORS_API_KEY` in Vercel Project Settings; that environment variable will override the bundled key on the next deployment.

The server function avoids browser CORS/preflight problems by making OpenRouteService requests from Vercel.
