# My Local Planner: where things stand (Dec 23, 2026)

A page that shows weather hazards for one U.S. place (ZIP, city, or the browser's location). First example: Cumming, GA 30040.
It is on this test branch only (`preview-local-hazards`). It is not on the live site.

- `docs/local.html`: the live page. `local.html?q=30040` opens a place directly (for email links).
- `preview/shoot.mjs`: tests it with live data. Each push to this branch runs it and saves pictures, a PDF and the data on `preview-local-output`.
- Review copy with saved data: the private Claude artifact "My Local Planner" (3628a4a9-ca58-42e2-9e82-5e49defe408d). It is this page plus `data.js` (saved data) and `counties-10m.json`.

Has: headline and summary, alert map, alert details, 7-day hazard grid, 3-day charts, 7-day icon forecast, detailed text, Save image, Save as PDF.

Still to do
- Decide on going live: copy `docs/local.html` to `main`, then embed it in WordPress with `allow="geolocation"`. The embed is not tested yet.
- Test the "Save as PDF" button in a browser.
- Email: ZIP field in Mailchimp and a button linking to `local.html?q=ZIP`.
- `week.mjs` on `main` reads outlook dates in UTC, so evening runs may label tonight's risk as tomorrow. Fixed in this page only.
- NWS alert text and the hourly forecast can give different rain amounts. The page shows both on purpose.
