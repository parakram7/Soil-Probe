# Measurement limitations

- **Digital units, not light units.** Mean blue values are decoded 8-bit pixel values (0–255). Phone cameras apply tone curves, noise reduction, sharpening and sometimes scene-dependent processing, so JPEG values are not linear in emitted light and are not comparable across phones, apps or settings.
- **Empirical, setup-specific calibration.** A fit holds only for the phone, camera app and settings, enclosure geometry, UV LED, CQD batch, container, incubation time, temperature and matrix used to make it. Changing any of these requires a new calibration. The app warns about recorded differences but cannot detect unrecorded ones.
- **No automatic image adjustment.** No contrast enhancement, brightness normalisation, colour grading or histogram equalisation is applied. EXIF orientation is applied so that ROIs match the displayed photo. Colour-space conversion is disabled where the browser supports it. Browsers may still decode JPEGs slightly differently, so analyse a calibration and its samples in the same browser.
- **Clipping.** Pixels at blue = 255 are saturated, so true differences above that level are lost. Reduce exposure for every image if clipping is flagged.
- **Pixel SD is not repeatability.** It describes spatial variation within one ROI. Repeatability comes only from independently prepared assays. Repeated photos of one preparation are averaged before replicate statistics.
- **R² is not accuracy.** A high R² does not show accuracy, selectivity, freedom from matrix interference, or that the assay works on real samples. Use residuals, replicate scatter and independent validation samples.
- **Ranges.** The fitted range is not a validated quantitative range. Results outside the fitted range are extrapolations and are flagged. Negative estimates are reported as calculated.
- **LOD/LOQ.** Only shown when entered with a source, or as clearly labelled *provisional* values (3·s_blank/|m|, 10·s_blank/|m|) from ≥ 3 independently prepared reagent blanks in the response units of the fit. Provisional values need experimental validation.
- **Thresholds are heuristics.** The clipping, ROI size and weak-signal thresholds prompt a second look. They are not validated acceptance criteria.
- **Concentration basis.** All concentrations are final assay concentrations in the session basis. The dilution factor converts to the original liquid sample only. Conversion to mg/kg soil needs a defined extraction (soil mass, extract volume, moisture basis) and is not implemented.
- **Scope.** Ammonium (phosphate sessions supported separately). No potassium, no nutrient categories, no fertiliser advice.
- **Saturation and control matching.** When the blue channel is saturated it cannot respond; measuring green is a workaround, not a substitute for correct exposure. Control matching assumes the camera responds proportionally between photos and fails when the control itself is saturated.
- **Camera capture.** The in-browser camera option opens the phone camera app. It cannot lock exposure, ISO, focus or white balance. Use a manual camera app and upload originals for calibration work.
- **Safety.** The app cannot assess UV exposure or safety from images.
- **Storage.** Data lives in this browser's IndexedDB. Private browsing, clearing site data or switching devices loses it. Export regularly.
- **Demo data** is synthetic and illustrates the calculation only.
