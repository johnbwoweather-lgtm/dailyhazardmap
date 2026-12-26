# BWO Quality Control: 12/26/2026, 7:14:43 AM CT

## Workflows
- dailyhazardmap / Build daily impacts maps: success (1 h ago, workflow_dispatch, branch main); last success 1 h ago
- dailyhazardmap / Preview local hazards page (test branch only): success (59.5 h ago, push, branch preview-local-hazards); last success 59.5 h ago
- dailyhazardmap / Preview impacts map (test branch only): success (235.2 h ago, push, branch preview-impacts); last success 235.2 h ago
- dailyhazardmap / Quality Control: success (13 h ago, schedule, branch main); last success 13 h ago
- dailyhazardmap / Send daily email: success (0.7 h ago, workflow_dispatch, branch main); last success 0.7 h ago
- dailyhazardmap / pages-build-deployment: success (235.6 h ago, dynamic, branch main); last success 235.6 h ago
- Weather-Summary / Long Lead Outlooks: success (236.2 h ago, workflow_dispatch, branch main); last success 236.2 h ago
- Weather-Summary / Sandbox maps: success (0.9 h ago, schedule, branch main); last success 0.9 h ago
- Weather-Summary / TV forecast preview: success (184.5 h ago, push, branch tv-forecast-maps); last success 184.5 h ago
- Weather-Summary / Weather Summary: success (1.3 h ago, schedule, branch main); last success 1.3 h ago
- Weather-Summary / pages-build-deployment: success (1.5 h ago, dynamic, branch main); last success 1.5 h ago
- BWO-Weekly-Weather-Briefing / Deck preview: success (181.4 h ago, push, branch deck-preview-src); last success 181.4 h ago
- BWO-Weekly-Weather-Briefing / Build BWO Weekly Weather Briefing: success (1.3 h ago, schedule, branch main); last success 1.3 h ago
- BWO-Weekly-Weather-Briefing / pages-build-deployment: success (235.7 h ago, dynamic, branch main); last success 235.7 h ago

## Published outputs
```
{
 "impacts_map": {
  "generated": "2026-12-26T12:15:35.258Z",
  "hours_ago": 1,
  "impacts": [
   "Heavy Rain and Flooding",
   "Winter weather",
   "Strong winds",
   "Coastal flooding & high surf"
  ],
  "missing_sources": []
 },
 "email_images": {
  "run": "2026-12-26T12:15:39.265074+00:00",
  "hours_ago": 1,
  "failed": []
 },
 "weekly_map_map_tv": {
  "last_updated": "2026-12-26T11:44:48Z",
  "hours_ago": 1.5,
  "message": "Maps 2026-12-26 AM"
 },
 "weekly_map_map_forecast": {
  "last_updated": "2026-12-26T11:44:48Z",
  "hours_ago": 1.5,
  "message": "Maps 2026-12-26 AM"
 },
 "weekly_briefing": {
  "deck_date": "December 26, 2026",
  "warnings": []
 }
}
```

## BWO Monitor locations
- **Seattle** (SEW): hazards Coastal Flood Warning, Wind Advisory, Special Weather Statement; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Quincy** (OTX): hazards Winter Weather Advisory; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Columbia** (OTX): hazards Winter Weather Advisory; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Umatilla** (PDT): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Ashburn** (LWX): hazards none; NWS flags advisory: Gusts 39 mph 2026-12-28; advisory: Precip 1.1 in 2026-12-28; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Manhattan NY** (OKX): hazards Flood Watch; NWS flags advisory: Gusts 46 mph 2026-12-28; advisory: Precip 1.9 in 2026-12-28; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Round Rock** (EWX): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Laredo** (CRP): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Ardmore** (OUN): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Manhattan KS** (TOP): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Kalispell** (MSO): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **St. Charles** (LSX): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Birmingham** (BMX): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
- **Dundee MI** (DTX): hazards none; NWS flags none; Open-Meteo flags ?
  - outage: Open-Meteo forecast failed (HTTP 429): Open-Meteo flag tile would show Unavailable
