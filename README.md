# coastline-ai-plugin

AI coastline detection for the [OHM coastline editor](https://github.com/OpenHistoricalMap/ohm-coastline-editor), as a plugin. The editor imports `plugin.js` from a url and calls `activate(api)`. The model (SlimSAM / SAM via transformers.js) runs in a web worker in the browser.

## Run alone

```bash
npm install
npm run dev     # http://localhost:5174, a small fake editor (index.html + src/dev/host.ts)
```

Click **Detect in view**, then click on water (shift+click on land). Enter adds the lines, Esc cancels, Ctrl+Z undoes a point.

## Run inside the editor

With the editor on `http://127.0.0.1:5173`:

```
http://127.0.0.1:5173/?plugin=http://localhost:5174/src/index.ts
```

A built copy: `npm run build && npm run preview`, then `?plugin=http://localhost:5174/plugin.js`.

## Add a model

Add one line to `src/models.ts` with the Hugging Face id. A model of another kind (not SAM, for example one that gives the water mask directly) needs a new `kind` in `models.ts` and a branch for it in `src/seg/worker.ts`.

## Files

- `src/api.ts` the contract with the editor. Keep it the same in both repos and change `API_VERSION` when you break it.
- `src/index.ts` plugin entry
- `src/detect.ts` detect mode (capture, encode, points, preview, add)
- `src/panel.ts` the AI tab
- `src/seg/` image capture, model worker, mask to lines (from the first coastline AI editor)
- `public/_headers` CORS for Cloudflare Pages: the editor imports the plugin from another origin

## Deploy

```bash
npm run deploy  # Cloudflare Pages project coastline-ai-plugin → https://coastline-ai-plugin.pages.dev/plugin.js
```
