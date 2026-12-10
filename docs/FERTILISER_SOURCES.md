# Fertiliser planner: sources and status

## What works now
- **"I have a Soil Health Card"**: exact arithmetic from numbers the farmer copies from their own card: rate as kg N or kg product, per hectare / per acre / whole field, total-season vs next dose, N already applied (only subtracted from a season total), product grade (urea 46% N preset, "check the bag"), area in acres or hectares (1 acre = 0.40468564224 ha). Timing, number of doses and placement are shown only if the farmer enters them from official advice; otherwise the app says to ask the local agriculture office.
- Plausibility warnings catch N-versus-product mix-ups.
- A labelled **Demo plan** reproduces the maths example (23 kg N ÷ 0.46 = 50 kg urea).

## Verified crop rules (checked 2026-11-15 on the official pages)
| Rule | N (kg/ha) | Schedule from the source | Product | Source |
|---|---|---|---|---|
| Tamil Nadu · irrigated maize | 250 | ¼ basal before sowing, ½ on day 25, ¼ on day 45 ("136 kg urea/ha", "272 kg urea/ha", "136 kg urea/ha") | Urea (amounts imply 46% N) | TNAU Agritech, *Irrigated Maize – Application of Fertilizer*, updated May 2023: https://agritech.tnau.ac.in/agriculture/agri_maize_irrigated_maize.html |
| Tamil Nadu · transplanted rice, medium/long duration | 150 | Four equal splits: basal, tillering, panicle initiation, heading | Not named (app asks the farmer to check with the agriculture office) | TNAU Agritech, *Rice – Application of Inorganic Fertilizers*, updated Jan 2023 (blanket recommendation, used only when STCR-IPNS / LCC / SSNM cannot be followed) |
| Tamil Nadu · hybrid rice | 175 | Four equal splits as above | Not named | same page |

All three are general schedules, not soil-test-based. The app says so on the result and shows the source link.
Short-duration rice is not included because TNAU's rate depends on the agro-climatic tract (150 for Cauvery delta & Coimbatore tract, 120 elsewhere), and the district-to-tract mapping has not been verified.

## District-wise rates (all states) – added 2026-11-15
Source: *District-wise general fertilizer recommendations for major crops in India* (bulletin, 43 pages, PDF dated 2026-06-03), listed on the ICAR-Indian Institute of Sugarcane Research downloads page: https://isri.res.in/iisr/download/miscellaneous/GFRdistrictwise.pdf
- Revised district-level GFR built with the STCR targeted-yield framework, Soil Health Card data (2023–25) and district yields (bulletin background).
- Parsed from Annexure 1 into `published/gfr-districtwise.json`: 31 states, 745 districts; N for kharif/rabi rice, wheat, sugarcane, kharif/rabi maize. Every state's district count was checked against the table numbering; "-" (data not available) is kept as missing.
- Farmyard-manure notes (e.g. Andhra Pradesh rice: 5 t/ha FYM → reduce 24 kg N/ha) are applied only when the farmer says manure was added.
- The table gives rates only. Timing/product come from a verified state schedule for the same crop (TNAU for Tamil Nadu maize and rice); elsewhere the app says the source gives no schedule.
- TNAU's own rice page says to prefer STCR-based recommendations, so the district (STCR-based) rate is used ahead of TNAU's blanket rate.

## Still not verified
The Soil Health Card portal answered 403, and fert.nic.in, iiss.icar.gov.in, icar.org.in and pau.edu did not respond or were not reachable from the build environment. So the card format, the ICAR GFR and STCR documents, the Fertiliser Control Order grades and an official PMKSK link are still unverified. The urea 46% N preset in the Soil Health Card path is labelled "check the bag".

## Adding a verified rule
Add an entry to `CROP_RULES` in `src/core/fertiliser.ts` with the source URL, section, publication date and the date you checked it (`reviewed`). Rules whose sources have no `reviewed` date are ignored. Fill `splits`, `product` and placement only from the source (or another matching official source); leave them `null` otherwise. Add a unit test for the rule, then rebuild.

## Strip results and doses
The paper KNO₃ trial measures applied potassium nitrate in prepared solutions. It is not connected to field dosing. `canDriveDose` (src/core/profile.ts) requires a reviewed soil method plus evidence for nitrate selectivity, soil-extract performance, a validated reportable range, conversion under the actual extraction protocol and a local crop recommendation calibrated to that basis. None is recorded, so no strip result reaches the planner.

AI is not used: matching and maths are deterministic and work offline. A future optional AI explainer would need explicit opt-in, minimal fields and a server-side key.
