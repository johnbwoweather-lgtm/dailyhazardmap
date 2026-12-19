# BWO Quality Control: 12/19/2026, 7:12:24 AM CT

## Workflows
- dailyhazardmap / Build daily impacts maps: success (0.9 h ago, workflow_dispatch, branch main); last success 0.9 h ago
- dailyhazardmap / Preview impacts map (test branch only): success (67.2 h ago, push, branch preview-impacts); last success 67.2 h ago
- dailyhazardmap / Quality Control: success (13 h ago, schedule, branch main); last success 13 h ago
- dailyhazardmap / Send daily email: success (0.7 h ago, workflow_dispatch, branch main); last success 0.7 h ago
- dailyhazardmap / pages-build-deployment: success (67.6 h ago, dynamic, branch main); last success 67.6 h ago
- Weather-Summary / Long Lead Outlooks: success (68.1 h ago, workflow_dispatch, branch main); last success 68.1 h ago
- Weather-Summary / Sandbox maps: success (0.9 h ago, schedule, branch main); last success 0.9 h ago
- Weather-Summary / TV forecast preview: success (16.5 h ago, push, branch tv-forecast-maps); last success 16.5 h ago
- Weather-Summary / Weather Summary: success (1.3 h ago, schedule, branch main); last success 1.3 h ago
- Weather-Summary / pages-build-deployment: success (13.5 h ago, dynamic, branch main); last success 13.5 h ago
- BWO-Weekly-Weather-Briefing / Deck preview: success (13.4 h ago, push, branch deck-preview-src); last success 13.4 h ago
- BWO-Weekly-Weather-Briefing / Build BWO Weekly Weather Briefing: success (1.3 h ago, schedule, branch main); last success 1.3 h ago
- BWO-Weekly-Weather-Briefing / pages-build-deployment: success (67.6 h ago, dynamic, branch main); last success 67.6 h ago

## Published outputs
```
{
 "impacts_map": {
  "generated": "2026-12-19T12:15:38.095Z",
  "hours_ago": 0.9,
  "impacts": [
   "Heavy Rain and Flooding",
   "Winter weather",
   "Strong winds",
   "Coastal flooding & high surf",
   "Fire weather"
  ],
  "missing_sources": []
 },
 "email_images": {
  "run": "2026-12-19T12:15:42.648847+00:00",
  "hours_ago": 0.9,
  "failed": []
 },
 "weekly_map_map_tv": {
  "last_updated": "2026-12-18T23:41:26Z",
  "hours_ago": 13.5,
  "message": "Maps 2026-12-18 PM"
 },
 "weekly_map_map_forecast": {
  "last_updated": "2026-12-18T23:41:26Z",
  "hours_ago": 13.5,
  "message": "Maps 2026-12-18 PM"
 },
 "weekly_briefing": {
  "deck_date": "December 19, 2026",
  "warnings": []
 }
}
```

## BWO Monitor locations
- **Seattle** (SEW): hazards none; NWS flags none; Open-Meteo flags none
- **Quincy** (OTX): hazards none; NWS flags advisory: Snow 3.7 in 2026-12-20; Open-Meteo flags advisory: Snow 3.8 in 2026-12-20; advisory: Low 7°F 2026-12-22
  - mismatch: Low temp: Open-Meteo flags it (advisory, Low 7°F 2026-12-22), NWS doesn't
- **Columbia** (OTX): hazards Winter Storm Watch; NWS flags watch: Snow 7.0 in 2026-12-20; Open-Meteo flags advisory: Snow 5.5 in 2026-12-20
  - mismatch: Snowfall: NWS watch (Snow 7.0 in 2026-12-20) vs Open-Meteo advisory (Snow 5.5 in 2026-12-20)
- **Umatilla** (PDT): hazards none; NWS flags none; Open-Meteo flags none
- **Ashburn** (LWX): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 37 mph 2026-12-23
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 37 mph 2026-12-23), NWS doesn't
- **Manhattan NY** (OKX): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 37 mph 2026-12-23
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 37 mph 2026-12-23), NWS doesn't
- **Round Rock** (EWX): hazards none; NWS flags none; Open-Meteo flags none
- **Laredo** (CRP): hazards none; NWS flags advisory: Gusts 36 mph 2026-12-23; Open-Meteo flags advisory: Gusts 36 mph 2026-12-23
- **Ardmore** (OUN): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 40 mph 2026-12-21
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 40 mph 2026-12-21), NWS doesn't
- **Manhattan KS** (TOP): hazards none; NWS flags advisory: Snow 2.0 in 2026-12-23; Open-Meteo flags advisory: Gusts 49 mph 2026-12-21
  - mismatch: Snowfall: NWS flags it (advisory, Snow 2.0 in 2026-12-23), Open-Meteo doesn't
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 49 mph 2026-12-21), NWS doesn't
- **Kalispell** (MSO): hazards Winter Storm Watch; NWS flags advisory: Snow 4.6 in 2026-12-20; advisory: Low 8°F 2026-12-23; Open-Meteo flags advisory: Snow 2.9 in 2026-12-19; watch: Low -4°F 2026-12-23
  - mismatch: Low temp: NWS advisory (Low 8°F 2026-12-23) vs Open-Meteo watch (Low -4°F 2026-12-23)
- **St. Charles** (LSX): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 39 mph 2026-12-20
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 39 mph 2026-12-20), NWS doesn't
- **Birmingham** (BMX): hazards none; NWS flags advisory: Precip 1.3 in 2026-12-23; Open-Meteo flags none
  - mismatch: Precipitation: NWS flags it (advisory, Precip 1.3 in 2026-12-23), Open-Meteo doesn't
- **Dundee MI** (DTX): hazards none; NWS flags none; Open-Meteo flags none
