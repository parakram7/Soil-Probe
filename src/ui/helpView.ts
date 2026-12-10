import { h } from './dom.js';

const q = (title: string, ...body: (HTMLElement | string)[]) => h('details', { class: 'faq' }, h('summary', null, title), h('div', { class: 'faq-body' }, ...body));
const p = (t: string) => h('p', null, t);
const ul = (items: string[]) => h('ul', null, items.map((t) => h('li', null, t)));
const ol = (items: string[]) => h('ol', null, items.map((t) => h('li', null, t)));

export function helpView(): HTMLElement {
  return h('div', { class: 'stack help' },
    h('div', { class: 'page-head' }, h('h1', null, 'Help')),
    h('section', { class: 'card quickstart' },
      h('h2', null, 'Quick start'),
      ol([
        'Calibration: upload photos of standards (including a zero-KNO₃ blank), enter each known concentration and select the liquid area.',
        'Check the curve, give the calibration a name and save it.',
        'Test Sample: choose the calibration, upload a sample photo, select the liquid area and press Estimate concentration.',
      ]),
      p('New calibrations default to paper pads. Paper: upload pad photos → review blue readings and graph → save calibration → test an unknown.'),
      p('Use the Demo / Experimental switch at the top to show the example calibration or work with your own data. The two are kept apart.')),
    h('div', { class: 'faq-list' },
      q('How does Soil Probe work?',
        p('Carbon quantum dots (CQDs) glow blue-cyan under 365 nm UV light. KNO₃ (potassium nitrate) dims (quenches) this glow. Soil Probe measures how bright the blue channel of a photo is inside the liquid, compares it with standards of known concentration, and reads the concentration off the fitted line: concentration = (brightness − intercept) ÷ slope.'),
        p('Everything happens inside this browser. Photos are not uploaded and no AI service is used.')),
      q('How does the paper-pad workflow work?',
        p('Equal-sized filter-paper squares are coated with the same CQD solution and dried. The same measured drop of each standard solution is pipetted onto the centre of each square and dried for the same time, then each pad is photographed under UV with a fixed phone setup. The 0 mg/L pads receive distilled water.'),
        ul([
          'Concentrations are those of the KNO₃ solution applied to the paper, in ppm of KNO₃ (ppm ≈ mg/L as KNO₃). A paper treated with the 30 ppm solution is entered as 30, and estimates for unknown papers are in the same unit. There is no dilution factor.',
          'Each physical square is a pad with its own ID. Repeat photos of one square are averaged first; the spread is then calculated across separate squares (up to five per level).',
          'The measurement box goes on the treated centre, away from paper edges, handwritten labels, glare and the background. With a fixed setup, save the box once and reuse it for aligned photos.',
          'All pad readings are plotted. Choose the fitting range after looking at the graph, then fit a straight line; the slope may rise or fall. If the readings are flat or too noisy, the app says so and no calibration can be saved.',
          'A saved paper calibration stays provisional until it has been checked with separate blind samples. Unknown readings outside the fitted range get no number.',
          'Phosphate (mg/L as P) uses its own paper session and calibration. A sample is only tested against a calibration for the same nutrient.',
          'If the camera saturates blue (many pixels at 255), choose the green channel under Advanced: the cyan-to-blue change then shows in green. If exposure varies between photos, put the control paper in every photo and turn on control matching, which scales each photo so its control matches a reference control.',
        ])),
      q('How do I run a blind check?',
        p('On Test Sample, tick Blind check, optionally type the known concentration into the masked box (or have a partner do it), upload the pad photo and estimate. Press Reveal known concentration afterwards to see the error. Blind checks are never used to fit the calibration and are listed under Calibration → Check with separate samples.')),
      q('How do I create a calibration?',
        ol(['Switch to Experimental and open Calibration.', 'Choose what you are measuring (KNO₃ or phosphate). The unit is fixed for that calibration.', 'For each standard: type the known final assay concentration, upload the photo(s) and drag the box onto the liquid.', 'Add at least three concentrations (ideally 5–10), each prepared separately two or three times.', 'Review the curve, fill in the experiment details, name it and save.']),
        p('If you upload several photos at once, the app asks whether they are separately prepared samples or repeat photos of one sample. Repeat photos are averaged and count as one preparation.')),
      q('What is the zero-KNO₃ blank?',
        p('A sample made exactly like the standards (same CQDs, same reagents, same volume) but with no added KNO₃. It anchors the top of the curve. It is different from a water-only control (no CQDs), which can be recorded but is never fitted, and from the background area, which is a dark spot in the photo.')),
      q('How do I take consistent photographs?',
        ul(['Same phone, camera lens, dark chamber, UV LED and container every time.', 'Use a manual camera app: fix ISO, shutter speed, focus and white balance. Turn off HDR, night mode and auto-enhance.', 'Keep the container and phone in the same position; close the chamber for every photo.', 'Upload the original photo. Do not crop, filter or screenshot it.', 'If the app reports pixels at blue = 255, the photo is overexposed: lower the exposure for all photos and retake.', 'The camera button in a browser cannot lock these settings, so take photos in the camera app and upload them.']),
        h('p', null, h('strong', null, 'UV safety: '), 'keep the chamber closed while the LED is on, do not look into the LED, and wear UV-rated eye protection and gloves as your lab requires. The app cannot judge UV safety from photos.')),
      q('What do blue brightness and R² mean?',
        p('Blue brightness is the average blue value of the selected pixels, on the photo’s own scale of 0–255 (“digital units”). It is not a physical light unit, and phone processing means it is not exactly proportional to light. It is only comparable between photos taken with the same setup and settings.'),
        p('R² describes how closely the standards follow the fitted line. It does not establish measurement accuracy, selectivity, or that the method works in real samples. Use check samples for that.')),
      q('What are detection and quantification limits?',
        p('The limit of detection (LOD) is the lowest concentration that can be told apart from the blank. The limit of quantification (LOQ) is the lowest that can be measured with acceptable precision. Soil Probe shows them only if you enter values established in your own experiments (with their source), or, if you choose, provisional values calculated from at least three separately prepared blanks: LOD = 3 × blank SD ÷ |slope|, LOQ = 10 × blank SD ÷ |slope|. Provisional values need experimental confirmation.')),
      q('How do I check an unknown?',
        p('On Test Sample, choose a saved calibration, name the sample, upload its photo, select the liquid area and press Estimate concentration. The result shows the concentration in the calibration’s units, the blue brightness, the calibration used and any warnings.'),
        ul(['Outside the fitted range: the value is an extrapolation; dilute or re-assay.', 'Negative: shown as calculated, not set to zero.', 'Changed phone, batch or chamber: the calibration may not apply.']),
        p('If the liquid was diluted before the assay, enter the dilution factor; the original liquid concentration is the estimate × factor. Soil results (mg/kg) need a separate extraction calculation that this prototype does not do, and it gives no fertiliser advice.'),
        p('To test the calibration itself, use Calibration → Check calibration with separately prepared samples of known concentration. Those results never change the calibration.')),
      q('How do I save and export my work?',
        p('Work is saved automatically in this browser on this device. On Saved work, use Download data for a complete backup (JSON), the measurements table or results (CSV), or a calibration file to use elsewhere. Use Import to restore a backup or load a calibration file. Clearing the browser’s site data deletes saved work, so keep backups.')),
      q('Limitations of this prototype',
        ul(['KNO₃ (and phosphate) only.', 'Each calibration applies only to the phone, settings, chamber, UV LED, CQD batch, container and sample matrix it was made with.', 'No automatic brightness or contrast adjustment is applied; photo orientation is corrected before measuring.', 'Pixel spread inside one photo is not assay repeatability; only separately prepared samples show repeatability.', 'Quality warnings are rules of thumb, not validated pass/fail limits.', 'The demonstration uses made-up example values and shows the calculation only.'])),
    ));
}
