# BWO Daily Weather Impacts Maps

Draws two summary images from live NOAA data and publishes them at fixed web addresses every morning:

| Image | Address |
|---|---|
| Today's impacts | `https://YOUR-GITHUB-NAME.github.io/bwo-impacts/impacts.png` |
| Days 3–7 | `https://YOUR-GITHUB-NAME.github.io/bwo-impacts/week.png` |

The week-ahead image has a map of every hazard area for the week, a day-by-day grid (one row per hazard, colored by risk level), and a short summary card for each hazard with its peak day and states.

**What today's map reads (all public NOAA/NWS data):**

| Hazard | Source |
|---|---|
| Severe storms | SPC Day 1 Convective Outlook + Tornado / Severe Thunderstorm Watches |
| Flooding | WPC Day 1 Excessive Rainfall Outlook + Flood/Flash Flood Warnings and Watches |
| Fire weather | SPC Day 1 Fire Weather Outlook + Red Flag Warnings |
| Winter, cold, heat, wind, coastal, fog, tropical | Active NWS watches, warnings and advisories |

**What the week-ahead map adds:**

| Hazard | Source |
|---|---|
| Severe storms | SPC Day 1–3 categorical outlooks, Day 4–7 probabilistic outlooks |
| Heavy rain & flooding | WPC Excessive Rainfall Outlooks Days 1–5, WPC Days 3–7 Hazards |
| Winter, cold, heat, wind | WPC Days 3–7 Hazards + NWS watches/warnings (placed on the days they start and end) |
| Fire weather | SPC Fire Weather Outlooks Days 1–7 |

**When it runs:** 4:30 AM Central (5:30 AM in summer), then again about 8:15 AM and 11:45 AM Central to pick up newer forecasts. You can also run it any time by hand.

**If NOAA is down:** the image shows a note about which data it couldn't get. If *every* source for a map fails, that map's previous image stays up.

**If the NWS alerts come back empty or missing:** the script tries again, then checks api.weather.gov. If it still can't confirm the alerts, the previous map stays up and GitHub emails you, so the map never shows a false "all clear".

---

## One-time setup (about 20 minutes)

### 1. Create a GitHub account
Go to <https://github.com/signup> and create a free account. Your username becomes part of the image address.

### 2. Create the repository
1. Click **+** (top right) → **New repository**.
2. Repository name: `bwo-impacts`
3. Choose **Public** (free GitHub Pages hosting requires a public repository).
4. Click **Create repository**.

### 3. Upload the files
1. On the new repository page, click **uploading an existing file**.
2. Unzip `bwo-impacts.zip` on your computer, open the `bwo-impacts` folder, select **everything inside it**, and drag it onto the upload page.
3. Click **Commit changes**.

> **Check that the `.github` folder uploaded.** Some computers hide folders that start with a dot. If you don't see `.github/workflows/daily.yml` in the repository afterwards:
> click **Add file → Create new file**, type `.github/workflows/daily.yml` as the name, paste in the contents of `daily.yml` from the zip (open it with Notepad or TextEdit), and click **Commit changes**.

### 4. Turn on GitHub Pages
1. In the repository, go to **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.

### 5. Run it the first time
1. Go to the **Actions** tab. If asked, click **I understand my workflows, go ahead and enable them**.
2. Click **Build daily impacts map** on the left → **Run workflow** → **Run workflow**.
3. Wait about 1–2 minutes for the green check mark.
4. Open `https://YOUR-GITHUB-NAME.github.io/bwo-impacts/` — you should see today's map and the week-ahead map.

### 6. Add it to the Mailchimp email
In the email code, replace `YOUR-GITHUB-NAME` in both image addresses (today and week ahead) with your GitHub username. The address ends in `?d=*|DATE:Ymd|*`, which Mailchimp turns into today's date so inboxes don't show yesterday's saved copy.

---

## Good to know
- **Days 4–7 are less certain.** The week-ahead image says so on the image, and those days update as NOAA refines its forecasts.
- **Cost:** free. Public repositories get free GitHub Actions minutes and Pages hosting.
- **Failure emails:** if a run fails, GitHub emails you. The previous image stays online.
- **Schedule pauses:** GitHub pauses schedules on repositories with no activity for 60 days. The workflow makes a small "keep-alive" commit on the 1st of each month to prevent this. If GitHub ever emails you that the schedule was disabled, open the Actions tab and click **Enable workflow**.
- **Timing:** GitHub's scheduler can run several minutes late at busy times. The 4:30 AM start leaves plenty of room before the 6 AM email.
- **Map areas** are drawn from the official outlook and alert shapes. The written summaries are generated automatically from those shapes; always defer to official NWS products.

## Testing locally (optional, for developers)
```
npm install
node top.mjs                             # today, live data -> docs/impacts.png
node ahead.mjs                           # Days 3-7 and 8-14, live data -> docs/week.png, docs/days8-14.png
node render.mjs --fixtures fixtures      # saved sample data from Nov 29, 2026
node week.mjs --fixtures fixtures/week
```
