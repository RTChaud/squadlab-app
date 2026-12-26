# SquadLab

Personal Football Manager companion. Static site with no build step or backend, hosted on GitHub Pages.

## Setup
1. Create a repository named `squadlab` and upload all files, keeping the folder structure.
2. Add your logo as `icons/logo.png`.
3. Go to Settings → Pages → Source: *Deploy from a branch* → `main` / `(root)` → Save.
4. Open `https://USERNAME.github.io/squadlab/`. On iPhone, use Share → Add to Home Screen.

Imported extracts are stored only in this browser's IndexedDB. They are never uploaded. The one exception is **AI Analysis**, on Comparison and on the player page: tapping it sends that comparison, or that player with his positions, roles, lineup places and the relevant club players, to the SquadLab Worker, which forwards it to the AI provider. On the player page, the club's own players get a Development Report and anyone else a Recruitment Report. The Worker asks for its access code once per device; the code stays in that browser and isn't part of app backups. **Copy for ChatGPT** sends nothing: it only puts the comparison or player on your clipboard.

## Home

Twelve tiles (3 × 4): Squad · Squad Depth · Lineups, Tactic · Shortlists · Tags, Comparison · Development · Snapshots, Atlas · Recruitment · Data. Above them, the club banner shows the crest, club name and in-game date; the date opens Snapshots.

**My Club** (tap the club banner): a dashboard for the active career, driven by one squad selector (All club players, First Team, Reserves, Youth, Out on loan; club players only, one per player ID). It shows:
- **Header:** crest, club, in-game date and *Manager since* with time in charge, from the earliest in-game date recorded for the career. This date is stored per career (`careerMeta:<careerId>`), only moves earlier, survives snapshot deletion and is part of app backups.
- **Squad statistics:** CA, PA and headroom (PA − CA), monthly salary and age, with record holders and ties.
- **Development:** periods shared with Development; actual dates are shown, and shorter history is labelled. The cohort is the squad's current members, compared only where they were at the club with a CA at both dates.
- **Distributions:** age, CA, PA and salary bands, each tappable.
- **Squad evolution:** across snapshots, using each date's own squad.
- **Other sections:** nationalities (every nationality a player holds; nations with one player grouped as Others), contract outlook (cumulative 6/12/24-month windows), wage concentration, position coverage on the pitch (familiarity 16+, also the default in filters), and snapshot changes (Transfers in / Transfers out with the month first recorded; squad moves are listed separately).

Salaries are monthly, from the weekly wage of a contract with your club. A player on loan at your club keeps his parent club's contract, so his salary counts as unknown. Missing values are left out and counted, never treated as 0.

**Club crest and colours** (`data/clubs.json`): one entry per club, keyed by the club's FM `unique_id` (the extract's `club.unique_id`; the club name is used as a fallback match):

```json
{ "clubs": { "865": { "name": "Olympique Lyonnais", "colours": ["#da1f26", "#1b3f94"], "crest": "icons/crests/865.png" } } }
```

- `colours`: one or two hex colours, used as faint accents in the banner (one colour is used for both). Leave it out for neutral accents.
- `crest`: path to an image in the repo (a transparent PNG or SVG works best), or `null`. Without a crest, or if the file can't be loaded, the SquadLab logo is shown.

- **Development** (Development Centre): how players developed between two stored snapshots. **From / To** (in-game dates; defaults first → latest snapshot) with shortcuts (Last month, 3, 6, 12 months, Since start of season, Since first snapshot, Custom); a shortcut uses the closest snapshot on or before its target date (else the earliest one after it) and shows it in From. Shared search, **Squads** (multi-select; default First Team), the Squad **Filters** (values at To) and **Change** filters (CA change, remaining potential, status, *Require full comparison period*), across five tabs:
  - **Overview**: Name, XI, Age, Start, CA, ΔCA, PA, Rem. (PA − CA), with a summary (improved / unchanged / declined, average ΔCA over comparable players). Default ΔCA high → low.
  - **Attributes**: one attribute (Start, Now, Δ) or a group (gained, lost, net, average, comparable count; ▸ shows each attribute, optionally only changed ones). Only values recorded at both dates count; injury proneness, dirtiness and controversy are coloured in reverse, tendencies and mixed groups neutrally.
  - **Roles**: position, In / Out of possession roles and minimum familiarity (at To); IP / OOP scores at both dates from each date's own attributes (the shared role score), and their change from unrounded scores; ▸ shows the key attributes.
  - **Positions**: recorded familiarity at both dates per position (All positions = changes only), versatility and milestones (reached 15 / 16, natural, lost natural, below 16).
  - **Alerts**: stagnating, breakthrough (six-month checks: the player's latest record at least six months before To), regressing, personality decline, position acquired / natural / lost (comparison period), approaching potential (at To). Thresholds in `ALERTS` (`js/data/devCentre.js`).

  The population is decided at To (its squads). Each player is matched only by his FM unique ID; his baseline is his record at From, or his first record after it (shorter period, marked *); with no earlier record his development is unavailable, never zero. Nothing after To is read. Values come from the compact per-snapshot records (`players.js` metrics, v5 adds familiarity; older stored ones are rebuilt automatically). The share icon copies the active tab for ChatGPT, with an optional question.
- **Snapshots**: the career's snapshots by in-game season (July–June), newest first, with club player counts, Latest and Pinned markers and the stored snapshot data size (an estimate). View a snapshot read-only, compare two dates (joined, left, biggest CA gains, by club membership and player identity), pin milestones, and delete snapshots one at a time or several together. The latest snapshot cannot be deleted, pinned snapshots must be unpinned first, and tags and lineups are never touched.

## Data
The **Data** tile on Home opens:
- **Add FM snapshot**: adds a later in-game date (the file's game_date) to the active career, after showing the destination career and the incoming date. The same date offers to replace only that snapshot. An earlier date is refused here. Players are matched by FM unique_id, with uid as a fallback only when unambiguous, so tags, lineups and history stay linked even when the exporter's career_id differs. A different career_id never creates, switches or overwrites a career.
- **Restore older snapshot**: adds an earlier in-game date to the active career; the newest snapshot stays selected.
- **Start new career**: starts a separate career from a snapshot; existing careers stay on this device. **Switch career** appears when there is more than one.
- **Import app backup**: restores a SquadLab backup and replaces the current data, after you confirm.
- **Export app backup**: saves one JSON file containing every snapshot and setting. On iPhone, use Save to Files.
- **Reset app data**: clears every career stored on this device.

One career is active at a time, and backups cover the active career. Restoring a backup replaces every career on the device. If your browser data is cleared, the export is your only copy, so keep backups in iCloud Drive.

To test locally, run `python3 -m http.server` in the folder and open `http://localhost:8000/`. ES modules won't load if you open the file directly with `file://`.

## Squad Depth

How many players of a chosen population can play each position, on the familiarity pitch (ST (C) at the top, GK at the bottom). Each tile shows the position and, centred below it, the number of eligible players, coloured by that number: 0 red, 1 orange, 2 yellow, 3 light green, 4 or more dark green (the same scale for every position).

- **Population**: the latest snapshot's players in the selected **Squads** (First Team, Reserve Team, Youth Team, Out on Loan — the extract's squad membership, not lineups; any combination, Select all), once each, narrowed by the Squad **Filters** (all eight panels). Defaults: First Team only, minimum familiarity 16, no other filters.
- **Eligible at a position**: recorded familiarity there (the extract's `positions` value) ≥ **Minimum familiarity** (1–20). Nothing else counts. A player can count at several positions, never twice at one.
- **Reset filters** (beside Filters) returns to the defaults. Squad Depth's settings are its own (setting `depth`).
- **A position** (`#/depth/<pos>`): exactly the players counted on its tile — Name, XI (lineup slots, coloured by lineup), Age, CA, PA, sorted by CA (high → low) then name; every column sorts both ways, missing values last. **In possession** / **Out of possession** pickers (no role at first; roles of that position and phase) add an IP and/or OOP column with the shared role score (one decimal, never combined, unavailable shown as —). Under each picker, in italics, the roles set in Lineups for that position's slots (e.g. RCB … · LCB … at D (C)). The × on a row removes the player from that position: he no longer counts or shows there (other positions unchanged); **Removed players** at the top lists them, to add back one by one or all at once (setting `depthRemoved`). Roles, sort and scroll are kept while you visit a profile and come back; another position starts afresh.

## Recruitment

`#/recruitment` compares shortlisted players with the First XI, Backup XI and Future XI holder of each of the 11 Lineups slots (GK, RB, RCB, LCB, LB, RDM, LDM, RW, CAM, LW, ST), using the In / Out of Possession roles saved in Lineups. One engine (`js/data/recruitment.js`) feeds every tab and export.

- **Candidates**: players of the selected imported shortlists (all by default; FM's hidden Default shortlist excluded) in the latest snapshot, once each by persistent player id, without the managed club's players (squads and owned players out on loan). Then search, the shared filter sheet, and the recruitment filters: minimum familiarity at the slot (default 16, inclusive), remaining potential, minimum IP / OOP score, minimum IP / OOP improvement (decimals, e.g. +0.5), minimum CA / PA difference, and quick filters.
- **Scores**: the shared role score for both players with the same position and roles; IP and OOP never combined, no familiarity / CA / PA adjustment. Differences are candidate − incumbent on unrounded values; anything missing stays unavailable (never 0) and sorts last. Role scores are cached per snapshot (role × player).
- **Overview**: lineup selector, 4-2-3-1 pitch (holder, IP | OOP, number of both-phase upgrades — strictly higher in both phases; unavailable when a role or score is; eligible count at a vacant slot), filters and a sortable summary. A slot opens Targets.
- **Targets**: slot, benchmark, temporary IP / OOP roles (Reset to Lineup roles; Lineups is never changed), the three holders (tap one to make it the benchmark), and candidates in Ability / Roles / Financial mode, default order ΔIP ↓, ΔOOP ↓, value ↑, name. Each row: Compare (opens Comparison with benchmark A, candidate B, the slot's position and roles) and details (club, positions, familiarity, traits, contract and release clauses with conditions, deltas against all three holders, hidden / personality, key attribute comparison).
- **Opportunities**: all slots with the saved roles: First / Backup XI upgrades, Future XI upgrades (≤ 21, higher PA), immediate + long-term, high-potential prospects, contract opportunities, affordable upgrades (value below £20m) and vacant positions; thresholds configurable. One row per player, slot and benchmark, categories as badges.
- **Retraining**: candidates at most 15 familiar with the slot's position (Versatility minimum optional), scored on their attributes for its roles; goalkeeper ↔ outfield excluded unless ticked. No retraining time or probability is implied.
- **Copy for ChatGPT**: Recruitment Overview, Filtered Targets (top 5 / 10 / 20 / all, current order) and, from a candidate's details, an Individual Assessment, each with the optional follow-up question.

Saved settings: `recruitment` (shortlists, filters, recruitment filters, thresholds). Tab, slot, benchmark, temporary roles, mode, sorting and scroll are kept for the session.

## Atlas
A satellite map of where the players were born (birthplace, never nationality or club). Players come from the latest snapshot: the ticked squads and shortlists (all by default) plus any ticked tags, each player once; **Advanced filters** is the same Filters sheet as Squad / Shortlists / Tags, applied on top. Atlas keeps its own selection (setting `atlas`), separate from the other pages.

The map fills the screen: the closest-out zoom is worked out from the screen size so the world (without Antarctica and the high Arctic) leaves no empty bands; one copy of the world, no panning past its edges. The compass button (top right) jumps to the World, Europe or the managed club's town (from the extract's club: a small table in `js/data/birthplace.js`, else a mapped city named in the club's name). A km scale sits bottom left.

One marker per birthplace (a number when several players were born there; tapping it names the place and opens the list of those players, sorted PA → CA → name). Each birthplace is named in orange next to its marker (below, else above, right or left; hidden where it would collide). On the vector satellite map the map leaves out its own name wherever Atlas has a dot, so a place is never named twice, and the map's other names keep clear of the dots. Nearby places group into clusters (size grows with the log of the player count) showing how many players they hold; tapping a cluster flies in, up to the maximum zoom (`ATLAS_MAX_ZOOM`, 11); a cluster still there at the maximum opens the list of its players, grouped by birthplace. One player: a card (age, nationality, club, position, CA / PA, birthplace) that opens the profile, with **Explore nearby**. Back from a profile returns to the same view, list (with its scroll), card or radius.

**From a profile:** the birthplace next to the nationality opens Atlas on that player alone (`#/atlas?player=…&from=…`), centred on the birthplace with a pulsing marker and the player's card; **Show other players** adds everyone the Atlas filters show. Tapping the card returns to the profile (at its scroll position). The Atlas filters are not changed, and the normal Atlas keeps its own view.

**Scouting radius:** a long press on the map (or a right click) sets a centre (draggable crosshair) and an orange circle, 50 km by default (10 · 25 · 50 · 100 · 250 · 500 km chips; the map zooms to fit). The map then shows only the players born within it, still under the Atlas filters, each once; the bar at the bottom ("32 players within 50 km") pulls up into the list with age, CA, PA and distance, sorted by PA, CA, Age or Distance. Distances are Haversine, on the device; the circle is a true radius at any latitude. ✕ clears it.

Birthplaces need `birth_city_id` (0 is valid), `birth_city`, `birth_country` in the extract (older extracts have none, so Atlas is empty for them). Coordinates are resolved on the device from `data/fm-city-mapping.json`: by city ID, else by an unambiguous city + country, or from `birth_latitude` / `birth_longitude` if an extract ever carries them. Players whose place can't be resolved are simply not shown.

**Extending the mapping** (when new extracts bring new birth cities): run
`node tools/build-city-mapping.mjs <cities.json> <extract.json> [more extracts…]`
with the GeoNames city list from https://github.com/lutangar/cities.json. It keeps every existing entry and adds the new IDs, matching each city by name within its country (England, Scotland, Wales and Northern Ireland within that part of the UK); a name found several times far apart is left out unless the script's HINTS table names the region. Entries can also be added by hand: `"<FM city id>": { "city", "country", "latitude", "longitude" }`.

Map: Leaflet 1.9.4 and Leaflet.markercluster 1.5.3 in `vendor/leaflet/` (built from the official sources with their licences). With `ATLAS_VECTOR_MAP` (default) and WebGL, the satellite map is MapTiler's vector style drawn by MapLibre GL JS 5.6.0 through @maplibre/maplibre-gl-leaflet (`vendor/maplibre/`, loaded only by Atlas); if the style can't load, or without WebGL, it uses the image tiles below. Base map: MapTiler satellite raster tiles (`MAPTILER_MAP_ID`: `hybrid` = Satellite Hybrid, with MapTiler's own place names in white, borders and roads, the default; `satellite` = imagery only) (free plan, © MapTiler © OpenStreetMap contributors, MapTiler logo shown) when `MAPTILER_API_KEY` is set in `js/config.js` (create it at cloud.maptiler.com and restrict it to this site's domain); otherwise CARTO Dark Matter tiles (© OpenStreetMap contributors, © CARTO) with the free key `CARTO_BASEMAPS_KEY`. If satellite tiles fail, Atlas shows the error with its HTTP status, or switches to CARTO when `ATLAS_CARTO_FALLBACK` is true. Only tile coordinates are requested; player data never leaves the device. Coordinates: GeoNames (CC BY 4.0).

## Lineups

Under the pitch, each lineup lists its players in slot order (GK, RB, … ST) in the same table as the other lists, with XI showing the slot in that lineup. Only View is offered (columns; no search, filters or sorting), plus Copy for ChatGPT in the header. Lineups remember their own columns; saved views are shared.

## Manual players

Squad, Shortlists and Tags have a + in the header to add a player who isn't in a snapshot yet (only the name is required). Manual players can be tagged, shortlisted and put in lineups, and carry a "Manual" badge. Adding from Squad (or choosing a planned squad) marks a planned arrival until a snapshot shows the player at the club.

When an imported snapshot has a player with the same name (ignoring case, accents and extra spaces), SquadLab offers to link them: Same player (confirmed before linking), Different player (not suggested again) or Decide later (Data → Review player matches). Linking keeps the tags, lineup slots, planned arrival and shortlist memberships on the imported player; values entered by hand only fill what the snapshot doesn't have and are labelled "Manual". Development history starts at the first real snapshot, and My Club dates the transfer in from the first snapshot showing him at the club. Manual players are stored with the career (key `manual:<careerId>`), so they are in app backups.

## Individual training configuration
The Development screen recommends up to five individual training focuses for the selected position and roles. Every focus comes from `data/individual_training.json`; no focus is named in the code.

- `schema_version` is the file format (the app supports 1). `data_version` names the mapping revision: change it whenever focuses or attributes change.
- Each entry in `training_focuses` has a stable `id`, a display `label`, `applies_to` (`all`, `outfield` or `goalkeeper`) and `trained_attributes` (attribute ids such as `first_touch`, `jumping_reach`, `work_rate`).
- `provisional`, `notes`, `sources` and any other extra fields are ignored by the calculation.
- Adding, removing, renaming (same `id`), reordering, or changing a focus's attributes or `applies_to` needs no code change.
- An attribute id the app doesn't record, an unknown `applies_to` or a duplicate `id` leaves that focus out. When testing locally, each problem is listed under the recommendations and logged in the browser console as "[SquadLab training] …". If an id needs translating to the app's name, add it to `CANONICAL_ATTRIBUTE_ALIASES` in `js/data/training.js`.

To replace it:
1. Keep the file name `individual_training.json` and the same structure, and update `data_version`.
2. Optional: run `python3 -m http.server`, open a player's Development screen at `http://localhost:8000/` and check that no issue list appears under the recommendations.
3. Upload it to `data/` in the repository, replacing the old file. GitHub Pages redeploys automatically; reopen the app.

## Structure
```
index.html, manifest.webmanifest
data/fm-nation-mapping.json   nation ID → name map from the save (replace when regenerated)
data/role-catalogue.json  role catalogue (from "Roles and positions"): roles per position and phase, each with its key attributes
data/fm-city-mapping.json  FM birth city ID → city, country, latitude, longitude (Atlas; built by tools/build-city-mapping.mjs)
data/individual_training.json  individual training focuses (id, label, applies_to, trained attributes) for the Development screen's recommendations
css/styles.css
icons/logo.png
js/app.js              shell, import flow, view dispatch
js/config.js           hand-edited settings: MAPTILER_API_KEY, CARTO_BASEMAPS_KEY (Atlas map tiles), ATLAS_CARTO_FALLBACK, ATLAS_MAX_ZOOM
js/router.js           hash routes
js/store.js            active career, snapshot history and timeline checks, career switching, backup/restore/reset
js/data/db.js          IndexedDB (snapshots, snapshotIndex, settings, metrics; upgrades keep data)
js/data/importer.js    snapshot + backup parsing and validation
js/data/snapshot.js    model building (incl. the deduplicated pool behind Shortlists → All), team_slot squad linking, player summary values
js/data/positions.js   FM-style position formatting
js/data/attributes.js  attribute groups/labels, colour bands, value direction, traits
js/data/attributeInfo.js  short attribute explanations + source (SI FM24 manual), bundled offline
js/data/changes.js     "Show changes" preferences and change colouring rules
js/data/players.js     persistent player identity (player_key), metrics (incl. club membership and squad per snapshot), history
js/data/clubIdentity.js Home banner crest and colours from data/clubs.json
js/data/clubDashboard.js My Club calculations (statistics, development, distributions, evolution, contracts, wages, positions, changes)
js/data/development.js Development ranking rules, season grouping, snapshot comparison
js/data/nations.js     reads data/fm-nation-mapping.json to show nationalities
js/data/flags.js       nation → flag emoji
js/data/tags.js        player tags (app data, kept in backups)
js/data/lineups.js     4-2-3-1 slot definitions, default/custom lineups, Squad slot ranks, saved role pair per slot (shared by First / Backup / Future XI)
js/data/radar.js       radar overviews, selectable attributes, radar preferences
js/data/roles.js       role catalogue loading/validation, position + attribute mapping, role score (equal-weight mean of the role's key attributes, 1–20; unavailable if one is missing), saved-role resolution
js/data/training.js    individual training: loads and validates data/individual_training.json, maps its attribute ids to the app's (one adapter), ranks focuses for the selected roles
js/data/listView.js    Squad/Shortlists columns, filters (incl. Tactic → filters), sorting, change columns, role attribute columns (View), built-in and saved views
js/data/money.js       GBP formatting (two decimals, display rounded up: next £1,000 below £1m, next £100,000 from £1m), weekly → monthly salary, typed amounts
js/data/contract.js    Contract data shared by the Contract sheet, table columns and filters: expiry, salary, value, clauses (FM26 codes 0, 27, 1 and 55 read only in the tested FM26 format)
js/data/comparisonRequest.js  AI Analysis: builds the structured comparison (players, position/roles, fees, benchmarks) sent to the Worker
js/data/aiClient.js    AI Analysis: Worker URL, the /compare call, response checks, report wording
js/data/chatPrompt.js  Copy for ChatGPT: the comparison or player (and its report) as one plain-text prompt, built locally
js/data/birthplace.js  Atlas: a player's birthplace coordinates (extract coordinates, city ID, then unambiguous city + country)
js/data/manual.js      Manual players: placeholder records, manual values in FM gaps, name matching, linking and removal (stored per career)
js/data/listExport.js  Copy for ChatGPT on Squad / Shortlists / Tags: the filtered, sorted table (displayed columns, definitions, context) as one prompt; column values and definitions come from listView.js
js/data/playerRequest.js  AI Analysis on the player page: Development / Recruitment Report data (positions, roles, lineup jobs and slot roles, history, club alternatives)
js/ui/dom.js           DOM helper + icons
js/ui/dataMenu.js      Data menu and import/export/reset flows
js/ui/components/      playerList.js, feedback.js, sheet.js, backupExport.js, devChart.js, metricPicker.js, tagSheet.js, promptSheet.js, radarChart.js, radarSection.js,
                       playerBrowser.js, playerTable.js, filterSheet.js, viewSheet.js, attributePicker.js, familiarityPitch.js,
                       attributeInfoSheet.js, playerPicker.js, radarAttributePicker.js, roleExplorer.js, contractSheet.js, trainingSection.js,
                       aiAnalysis.js (AI Analysis + Copy for ChatGPT buttons, report sheet), playerReport.js (Development / Recruitment Report views),
                       listExportSheet.js (header Copy for ChatGPT button and sheet on the player lists),
                       manualPlayerSheet.js (Add / Edit player form, header + button), matchReview.js (Same player? review after imports)
js/ui/views/           home.js, squad.js, shortlists.js, tags.js, player.js (overview), playerScreens.js (Attributes, Training, Radar), development.js (one player’s graph), devBoard.js (Development ranking), club.js (My Club), snapshots.js (timeline, view, compare), lineups.js, lineup.js (pitch + slot roles), lineupPicker.js, compare.js, tactic.js (position + roles → Find matching players), atlas.js (birthplace map, sources and filters, city list, player card)
vendor/leaflet/        Leaflet + markercluster (built from the official v1.9.4 / v1.5.3 sources) with their CSS, images and licences
tools/build-city-mapping.mjs  development tool: (re)builds data/fm-city-mapping.json from extracts + GeoNames
worker/worker.js       Cloudflare Worker (paste into the dashboard's Edit code): POST /compare with access code, rate limit, fixed analyst instructions, report checks
```
