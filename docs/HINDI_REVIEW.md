# Hindi text: review needed

All Farmer App strings are in `src/farmer/i18n.ts` (English and Hindi side by side, one key each).
The Hindi was drafted for this build in plain, conversational Hindi. **It has not yet been reviewed by a fluent speaker.**
Before release, ask a fluent Hindi speaker (ideally someone who talks with farmers) to read every `hi` string and check:

- the words a farmer would actually use (e.g. खाद, बोरी, सॉइल हेल्थ कार्ड, कृषि विज्ञान केंद्र);
- short sentences and no unnecessary English;
- units kept next to numbers (kg, ppm, mg/L, हेक्टेयर, एकड़);
- the control label "कंट्रोल · 0 ppm मिलाया गया पोटैशियम नाइट्रेट" (fixed by request).

Change the strings in `i18n.ts`, then `npm run build`. The unit test fails if a key is missing in either language.
