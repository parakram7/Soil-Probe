# Soil Probe

One codebase, two entry points:

- **Farmer App** (`index.html`, single file `dist/soil-probe.html`, public site `site/`): bilingual English / हिन्दी cover page, guided four-step paper-strip test (prepare → add sample → photo with measurement box → result), My Results (local, exportable, deletable), Help with a printable bilingual kit guide and optional read-aloud, **Try an example** (real 0 ppm KNO₃ control chit, live pixel means), and a source-based nitrogen **Fertiliser plan** (Soil Health Card maths; crop-rule matching ready but no verified rules yet).
- **Lab Studio** (`lab.html`, single file `dist/lab-studio.html`, local only): Calibration (paper KNO₃, liquid ammonium, liquid phosphate; blue and green plots side by side with individual-strip and level-mean R²), Blind Checks (all estimates, errors, failures, adjustable tolerance, profile status gating, export for the farmer app), Saved Work (backups, imports), Sources & Protocols (protocol records, report-to-app evidence map, fertiliser sources, evidence gallery). The calibration simulator (editable synthetic points, brightness slider, manual value) is the "Simulated example" mode.

The farmer build receives only `published/profiles.json` (bundled at build time). The public site cannot edit or publish calibrations. See `docs/IRIS_WALKTHROUGH.md`, `docs/FERTILISER_SOURCES.md`, `docs/HINDI_REVIEW.md`.

---

## Earlier notes (Lab Studio)

A browser app for the Soil Probe smartphone fluorescence assay. New sessions default to **ammonium paper pads**; phosphate paper sessions and liquid (cuvette) ammonium sessions are also supported. It:

- has a Demo / Experimental switch: a labelled example calibration for teaching, kept separate from real data,
- reads the blue channel of original JPEG/PNG photos inside a selected liquid area (region of interest),
- fits an empirical ordinary-least-squares calibration from blank and known standards,
- estimates final assay ammonium concentration in unknowns and independent validation samples,
- stores everything locally and exports CSV/JSON.

All image decoding and calculation happen **locally in the browser**. Nothing is uploaded, and no AI service is used.

> Prototype. Calibration is empirical and specific to one phone, enclosure, CQD batch, setting and matrix. No coefficients, ranges or detection limits from the research report are built in.

## Run it

Needs Node.js 18+ (for building/serving only; the app itself is static files).

```bash
npm install          # only installs TypeScript; skip if `tsc` is already on PATH
npm run build        # compiles src/ → dist/
npm run serve        # http://localhost:8080
```

Open `http://localhost:8080` on a computer, or `http://<computer-ip>:8080` on a phone on the same network. Any static web server works (the page needs to be served over http(s), not opened as a `file://` URL, because it uses ES modules).

### Install on an Android phone (installable web app)

`npm run build` also writes `site/`, a ready-to-host folder with an app manifest, icons and offline support.

1. Upload the `site` folder to any HTTPS static host. The quickest is Netlify Drop: open https://app.netlify.com/drop and drag the `site` folder onto the page. GitHub Pages or school web space also work.
2. On the Android phone, open the link in Chrome, then tap **Install app** in Soil Probe's top bar (or Chrome menu ⋮ → **Install app** / **Add to Home screen**).
3. Soil Probe then opens from its own icon, full-screen, and works offline. Data stays on that phone.

To update, rebuild and upload `site/` again; phones pick up the new version the next time the app is opened online.

There is no server-side backend: analysis, storage and export run entirely on the device. A Google Play release (via a Capacitor Android build) is a planned next step.

### Sharing a copy (no server needed)

`npm run build` also writes `dist/soil-probe.html`, a single self-contained file (about 230 KB) with all code and styles embedded. Send it by email, WhatsApp or Drive and open it in Chrome, Edge, Firefox or Safari. It works offline. Each person's data stays in their own browser.

For a link that opens on any phone, upload the folder to any static host (GitHub Pages, Netlify Drop, etc.).

### Checks

```bash
npm test             # 42 unit tests (node:test) for the analysis core
npm run e2e          # 87 end-to-end checks in headless Chromium (needs the `playwright` package)
```

The e2e script drives the real UI: demo graph, slider and inverse prediction; experimental photo upload with known blue values, repeat-photo vs. separate-preparation handling, exclusion with reasons, method changes, saving and reopening a calibration, testing a sample, check samples, CSV/JSON export, opening older saved data, phone layout, HEIC rejection and EXIF orientation. Screenshots go to `e2e-output/`.

## Project layout

```
index.html, styles.css      page shell and styling
src/core/                   analysis logic — pure TypeScript, no DOM
  types.ts                  data model (sessions, rows, snapshots)
  pixels.ts                 ROI statistics from RGBA pixel arrays
  roi.ts                    preview ↔ original-pixel coordinate mapping
  response.ts               background correction, blank normalisation, value kinds
  stats.ts                  mean/SD, OLS regression
  calibration.ts            preparation aggregation, fit, checks, provisional LOD/LOQ, snapshots
  predict.ts                inverse prediction, range/LOD flags, dilution, sample analysis
  quality.ts                heuristic image/acquisition warnings
  validation.ts             bias, MAE, RMSE, percentage error (zero refs excluded)
  io.ts, csv.ts             CSV/JSON export and import with compatibility checks
  demo.ts                   synthetic demonstration dataset
  fileFormat.ts             JPEG/PNG detection from file bytes
src/ui/                     browser UI (vanilla TypeScript, SVG charts, IndexedDB storage)
  calibrationView.ts        demo calibration and the 3-step liquid calibration
  paperView.ts              paper-pad calibration (levels, pads, measurement box, fit on request)
  sampleView.ts             Test Sample and Check calibration
  savedView.ts, helpView.ts Saved Work and Help
tests/                      unit tests
scripts/                    static server, e2e test, PNG encoder, post-build
docs/                       user guide, limitations, demo script
```

### Reusing the logic on Android

Everything under `src/core/` is dependency-free and DOM-free. Functions take plain numbers, arrays and objects (`computeRoiStats(rgba, width, height, roi)` takes the same RGBA byte layout as an Android `Bitmap.copyPixelsToBuffer` after ARGB→RGBA conversion). It can be ported line by line to Kotlin, run in a WebView, or bundled for a JS engine. The unit tests in `tests/` give the expected values to check a port against.

## Data storage

Sessions (JSON) and original photos (Blobs) are kept in the browser's IndexedDB on that device. Clearing site data deletes them. Use **History** to export:

- Measurements CSV: every photo row with filename, image size, ROI and background ROI coordinates, pixel count, mean R/G/B, blue pixel SD, % clipped, background blue, signal, method, exclusion history and warnings.
- Results CSV: unknown and validation results with calibration ID, response, estimate, dilution, flags and warnings.
- Session JSON: full session, re-importable (images are not embedded).
- Calibration profile JSON: frozen coefficients, method, acquisition metadata, limits and the standards behind them, re-importable with compatibility checks.

See `docs/USER_GUIDE.md` for the workflow and `docs/LIMITATIONS.md` for what the numbers do and do not mean.
