# BWO Quality Control: 1/1/2027, 9:42:21 PM CT

## Workflows
- dailyhazardmap / Build daily impacts maps: success (1.5 h ago, schedule, branch main); last success 1.5 h ago
- dailyhazardmap / Preview local hazards page (test branch only): success (217.9 h ago, push, branch preview-local-hazards); last success 217.9 h ago
- dailyhazardmap / Preview top-threat maps (test branch only): success (10.8 h ago, push, branch preview-top-threats); last success 10.8 h ago
- dailyhazardmap / Preview impacts map (test branch only): success (393.7 h ago, push, branch preview-impacts); last success 393.7 h ago
- dailyhazardmap / Probe key messages (test branch only): success (10.5 h ago, push, branch probe-km); last success 10.5 h ago
- dailyhazardmap / Quality Control: success (7.5 h ago, schedule, branch main); last success 7.5 h ago
- dailyhazardmap / Send daily email: success (15.2 h ago, workflow_dispatch, branch main); last success 15.2 h ago
- dailyhazardmap / pages-build-deployment: success (394.1 h ago, dynamic, branch main); last success 394.1 h ago
- Weather-Summary / Long Lead Outlooks: success (394.6 h ago, workflow_dispatch, branch main); last success 394.6 h ago
- Weather-Summary / Sandbox maps: success (0.9 h ago, schedule, branch main); last success 0.9 h ago
- Weather-Summary / TV forecast preview: success (343 h ago, push, branch tv-forecast-maps); last success 343 h ago
- Weather-Summary / Weather Summary: success (0.1 h ago, schedule, branch main); last success 0.1 h ago
- Weather-Summary / pages-build-deployment: success (4 h ago, dynamic, branch main); last success 4 h ago
- BWO-Weekly-Weather-Briefing / Deck preview: success (339.9 h ago, push, branch deck-preview-src); last success 339.9 h ago
- BWO-Weekly-Weather-Briefing / Build BWO Weekly Weather Briefing: success (15 h ago, schedule, branch main); last success 15 h ago
- BWO-Weekly-Weather-Briefing / pages-build-deployment: success (394.1 h ago, dynamic, branch main); last success 394.1 h ago

## Published outputs
```
{
 "impacts_map": {
  "generated": "2027-01-02T02:10:35.614Z",
  "hours_ago": 1.5,
  "impacts": [
   "Flash Flooding",
   "Heavy Snow",
   "Damaging Wind"
  ],
  "missing_sources": []
 },
 "email_images": {
  "run": "2027-01-02T02:10:13.654095+00:00",
  "hours_ago": 1.5,
  "failed": []
 },
 "weekly_map_map_tv": {
  "last_updated": "2027-01-01T23:40:28Z",
  "hours_ago": 4,
  "message": "Maps 2027-01-01 PM"
 },
 "weekly_map_map_forecast": {
  "last_updated": "2027-01-01T23:40:28Z",
  "hours_ago": 4,
  "message": "Maps 2027-01-01 PM"
 },
 "weekly_briefing": {
  "deck_date": "December 26, 2026",
  "warnings": []
 }
}
```

## BWO Monitor locations
- **Seattle** (SEW): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 35 mph 2027-01-03; advisory: Precip 1.3 in 2027-01-04
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 35 mph 2027-01-03), NWS doesn't
  - mismatch: Precipitation: Open-Meteo flags it (advisory, Precip 1.3 in 2027-01-04), NWS doesn't
- **Quincy** (OTX): hazards none; NWS flags none; Open-Meteo flags advisory: Snow 3.6 in 2027-01-04
  - mismatch: Snowfall: Open-Meteo flags it (advisory, Snow 3.6 in 2027-01-04), NWS doesn't
- **Columbia** (OTX): hazards none; NWS flags advisory: Snow 2.8 in 2027-01-04; Open-Meteo flags advisory: Snow 3.7 in 2027-01-04
- **Umatilla** (PDT): hazards none; NWS flags none; Open-Meteo flags none
- **Ashburn** (LWX): hazards none; NWS flags none; Open-Meteo flags none
- **Manhattan NY** (OKX): hazards none; NWS flags none; Open-Meteo flags none
- **Round Rock** (EWX): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 38 mph 2027-01-02
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 38 mph 2027-01-02), NWS doesn't
- **Laredo** (CRP): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 37 mph 2027-01-02
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 37 mph 2027-01-02), NWS doesn't
- **Ardmore** (OUN): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 41 mph 2027-01-03
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 41 mph 2027-01-03), NWS doesn't
- **Manhattan KS** (TOP): hazards Dense Fog Advisory; NWS flags none; Open-Meteo flags advisory: Gusts 38 mph 2027-01-03
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 38 mph 2027-01-03), NWS doesn't
- **Kalispell** (MSO): hazards Winter Weather Advisory; NWS flags none; Open-Meteo flags none
- **St. Charles** (LSX): hazards none; NWS flags none; Open-Meteo flags advisory: Gusts 41 mph 2027-01-03
  - mismatch: Wind gust: Open-Meteo flags it (advisory, Gusts 41 mph 2027-01-03), NWS doesn't
- **Birmingham** (BMX): hazards none; NWS flags none; Open-Meteo flags none
- **Dundee MI** (DTX): hazards none; NWS flags none; Open-Meteo flags none
