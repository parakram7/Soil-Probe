# IRIS judging walkthrough (works offline)

## The two entry points

| Entry point | File (offline) | Who it is for |
|---|---|---|
| **Farmer App** | `index.html` | Farmers and the public. Opens on the cover page. |
| **IRIS · Lab Studio** | `lab.html` (also on the public site; data stays in each browser) | You: calibrations, blind checks, evidence, judging view. |

Both are single self-contained files. They need no server and no internet. Fonts fall back to the system font when offline.

## Before the fair (once, with internet not needed)

1. Copy the folder `iris-demo/` to the laptop (it holds both HTML files, the KNO₃ session backup and this guide).
2. Double-click `lab.html` (or open the Farmer App and choose ☰ → IRIS · Lab Studio) . The KNO₃ IMG_6004 calibration (blue + green) is built in and opens automatically the first time. Only if you deleted it: **Saved Work → Import → Restore a backup (JSON)** → `KNO3 blue + green - full session backup.json`.
3. Open `index.html` in a second tab.
4. Turn Wi-Fi off and reload both tabs to confirm they work offline.

## Five-step walkthrough to rehearse

1. **Farmer App cover → Try an example.** Show the real control chit (*Control · 0 ppm added KNO₃*). Drag the box: Mean blue, Mean green and Pixels selected update live from the original PNG pixels. Press 3× zoom: the numbers do not change (zoom is display only). Say: "The 0 ppm comes from how the control was made; this screen only measures colour."
2. **Switch to हिन्दी**, tap **Start a test**: show step 1 labelled *Proposed kit demonstration*, the drop illustration (no timer because the method has no fixed read time yet), and the photo step with its measurement box and confirmation. Point out that an experimental profile gives *"This test is still being checked"* with the real colour values but no number.
3. **Fertiliser plan → Show a demo plan** (labelled *Demo plan*): 23 kg N for the next dose ÷ 0.46 (urea 46% N) = 50 kg urea for the field. Switch language to show the same plan in Hindi. Say clearly: the strip result is not connected to fertiliser doses; the plan uses Soil Health Card numbers.
4. **Lab Studio → Calibration** (paper KNO₃ session): show the blue and green plots side by side, every strip as a dot, level means with SD (undefined for the single control), and the two R² values: individual strips 0.42 (blue) / 0.44 (green) versus level means 0.997 / 0.977. Explain why both matter. Open **Printable judging view**.
5. **Lab Studio → Blind Checks**: show the tolerance setting, the blind-check table (error at 0 judged in absolute units), and the profile status panel: "Checked with standards" is refused until there are ≥6 blind checks at ≥3 levels, and the fertiliser link lists the missing evidence. Finish on **Sources & Protocols → Methods and evidence** to map report claims to the app.

If the newest strip calibration looks unreliable on the day, steps 1–3 still work entirely from the real control image.

## Local development

```bash
npm run build      # writes dist/soil-probe.html, dist/lab-studio.html and the public site/ folder
npm run serve      # http://localhost:8080/ (Farmer App) and http://localhost:8080/lab.html (Lab Studio)
npm test           # unit tests
npm run e2e        # end-to-end tests in headless Chromium
```

The public Netlify upload is the `site/` folder: Farmer App (index.html) and IRIS Lab Studio (lab.html). Visitors cannot change the farmer calibration; it is fixed at build time from published/profiles.json.
