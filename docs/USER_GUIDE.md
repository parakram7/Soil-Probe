# Soil Probe: user guide

The top bar has a **Demo / Experimental** switch. Demo shows an example calibration made of illustrative values; Experimental is for your own photos. The two never share data or calibrations.

The workflow is **Create calibration → upload a sample photo → see the estimated concentration.** New calibrations default to **paper pads**; liquid (cuvette) ammonium sessions remain available and older liquid sessions open unchanged.

## Paper pads (default)

1. **Set up.** On Calibration (Experimental), the new calibration is a paper session measuring **ammonium**, prefilled with the planned levels 0, 10, 20, 30, 40, 300, 600, 800 and 1,200 (edit or remove any). Choose the unit your standards were made in (mg/L as NH₄⁺ or as NH₄–N); phosphate (mg/L as P) has its own sessions. Under Advanced you can measure the **green** channel when blue is saturated, and turn on **control matching** so each photo is scaled until its control paper matches a reference control. Fill in **Session details** (CQD batch, paper type, pad size, drop volume, drying time, camera settings, phone, chamber, UV wavelength).
2. **Upload pad photos.** Concentrations are those of the *solution applied to the paper*, before pipetting (a pad treated with the 200 mg/L solution is 200). Press **Upload** on a level and choose the photos. If you pick several, say whether each is a different pad or repeat photos of one pad. Up to five pads per level, each with a pad ID (Pad 1–5, editable). Repeat photos of one pad are averaged before the spread across pads is calculated.
3. **Place the measurement box** on the treated centre, away from paper edges, labels, glare and background. The first saved box becomes the reusable placement; with aligned photos, tick *Measure new photos with this box automatically* and check them under **Pads**. The table shows pads per level, mean blue (digital units, 0–255) and SD across pads.
4. **Review the graph.** Every pad and each level mean are plotted. Choose the fitting range, then press **Fit straight line to this range**. Points outside the range stay on the graph (hollow). The slope may rise or fall. If the readings are flat or too noisy (the slope's 95% interval includes zero), the app says so and the calibration cannot be saved.
5. **Save** with a name. Paper calibrations are labelled **provisional** until checked with separate samples.
6. **Test Sample.** Choose the nutrient, then the saved paper calibration, upload the unknown pad photo, confirm the box and press **Estimate concentration**. The result is in the applied-solution unit (no dilution factor). Readings outside the fitted range get **no number**.
7. **Blind checks.** Tick *Blind check*, optionally type the known concentration into the masked box, estimate, then press **Reveal known concentration** to see the error. Blind checks never enter the fit; they are summarised under *Check with separate samples*.
8. **Export** from Saved Work: *Pad readings (CSV)*, *Blind-check results (CSV)*, every photo measurement, or a complete backup.

Clipping notes, background subtraction, normalisation, regression details and LOD/LOQ are under **Advanced**.

## Liquid (cuvette) sessions

## Calibration (Experimental)

**Step 1: Add standards**
- Type the known *final assay* concentration (0 for the zero-ammonium blank), check the units (mg/L as NH₄–N or mg/L as NH₄⁺, fixed once standards exist) and press **Upload photo(s)**.
- For each photo, drag the box onto the liquid (avoid the container edge, meniscus, reflections and the LED) and press **Save this standard**. The blue brightness is measured from the full-resolution original.
- If you select several photos at once, the app asks whether they are *separately prepared samples* or *repeat photos of one prepared sample*. Repeat photos are averaged and count as one preparation.
- Sample and preparation names are assigned automatically (Blank, Std 2, Prep 1 …). **Details** on each row shows and lets you edit them, and shows pixel count, mean red/green, blue pixel SD, clipped pixels, background reading, area position and exclusion status. You can adjust the liquid area, exclude an entry from the fit (a reason is required and kept), include it again, or delete a mistaken entry.
- **Import measured values (CSV)** accepts already-measured values with their units and value type.

**Step 2: Review curve** shows the graph, the fitted equation, R² and the fitted range, with the active method as a short label.

**Step 3: Save calibration**: give it a name (e.g. "Ammonium — Batch A"), fill in **Experiment details** (CQD batch, phone/camera, dark chamber, UV wavelength, camera settings, date, incubation, matrix), and press **Save calibration**. Missing details are flagged and recorded with the calibration; nothing is filled in for you.

**Check calibration** (collapsed): test separately prepared samples of known concentration. You get a predicted-vs-known table, bias, mean absolute error, RMSE and mean % error (zero-concentration samples excluded from the % error). These results never change the calibration.

**Advanced analysis** (collapsed): background subtraction, fitting to brightness relative to the blank, fitting range, regression details and residual plot, repeated-preparation summary, quality-check thresholds, ranges, and LOD/LOQ (entered with a source, or provisional from ≥ 3 separately prepared blanks). Changing the method recalculates the curve at once. Saved calibrations keep the method they were saved with.

## Test Sample
Choose a saved calibration, name the sample, **Upload photo**, select the liquid area, and press **Estimate concentration**. The result card shows the estimated concentration with units, the blue brightness, the calibration name, Demo/Experimental status and any important warnings (outside the fitted range, negative, clipped photo, changed conditions, invalid calibration). **Dilution and notes**, **Experiment details for this photo** and **Full calculation** are collapsible. The dilution factor defaults to 1. No soil (mg/kg) conversion or fertiliser advice is given.

## Saved Work
Cards for each calibration with name, date, Demo/Experimental label and sample counts. **Open**, **Download data** (complete backup JSON, measurements CSV, results CSV, calibration file JSON) and **More options → Delete**. **Import** restores a backup or loads a calibration file. Work is stored only in this browser on this device.

## Help
A quick start plus short answers on how it works, the blank, consistent photography, UV safety, blue brightness and R², detection limits, testing unknowns, exporting, and the prototype's limitations.
