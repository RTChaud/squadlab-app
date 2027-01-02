# SquadLab

Personal Football Manager companion. Static site with no build step or backend, hosted on GitHub Pages.

## Setup
1. Create a repository named `squadlab` and upload all files, keeping the folder structure.
2. Add your logo as `icons/logo.png`.
3. Go to Settings → Pages → Source: *Deploy from a branch* → `main` / `(root)` → Save.
4. Open `https://USERNAME.github.io/squadlab/`. On iPhone, use Share → Add to Home Screen.

Imported extracts are stored only in this browser's IndexedDB. They are never uploaded.

**Copy for ChatGPT** is the only AI option. Every export (Squad, Shortlists, Tags, Lineups, Development, Staff, a staff profile, My Club's Staff overview, Comparison, the player page's Analysis, the sparkle button in its header) opens the same sheet: optional follow-up question, **Copy & Open ChatGPT** (copies the whole prompt, then opens the dedicated SquadLab conversation set in `js/config.js` as `CHATGPT_CONVERSATION_URL`; if the window can't be opened an Open ChatGPT link appears, and if copying fails nothing opens), Download .txt and Close. Nothing is sent anywhere by the app.

## Home

The club banner (crest, club name and in-game date; the rest of the banner opens My Club) and the **Manager's Dashboard** below it. **Data** is the database icon at the top right of the header; it also lists **Snapshots**.

### Manager's Dashboard

- **Snapshot:** tap the banner's date to choose which snapshot the whole dashboard shows (newest first; **Manage snapshots** at the end). It goes back to the newest after each import. Nothing after the chosen date is ever used.
- **Squad Overview:** First Team, Reserves, Youth, Entire Club (the three squads) or any lineup (First/Backup/Future XI and your own): squad size, average age, CA and PA, with the CA change since the previous snapshot (green/red). Squads are the ones recorded in each snapshot; each player counts once; missing values are left out, never counted as 0.
- **Squad Development:** average CA of First, Backup and Future XI over 6M / 1Y / 3Y / All (ending at the chosen snapshot), on a dated line chart; tap or drag for the values at a date and how many of the lineup's players had one (a point needs at least half). The legend hides lines (one always stays).
- **Lineup history:** lineups are app data, so each snapshot now keeps a record of the lineups while it is the newest one (setting `lineupHistory:<career>`, in backups). **Historical** uses each date's record (available once two dates have one); **Current** (current lineup history) uses today's lineups with the players' values at each date. Dates before this feature, or imported later, have no record and are never filled in. Squad Overview uses recorded lineups when both compared dates have one, otherwise today's for both.
- **Squad Alerts:** missing starters and backups (or the same player in both), depth gaps (starter CA − backup CA ≥ 20), backups above their starter (with Compare), ageing starters (30+, goalkeepers 33+), Reserves/Youth players aged 21 or under with CA 140+, Future XI at or above Backup XI, club players down 3+ CA over 6 months, shortlisted players not at the club up 3+ CA since the previous snapshot. Four shown, **View all** for the rest; each opens its details. Thresholds live in `ALERT_THRESHOLDS` (`js/data/dashboard.js`). Without any lineup, one setup suggestion replaces the lineup checks.
- **Top Movers:** biggest CA rises or falls since the previous snapshot, 3 months, 6 months, 1 year (closest snapshot on or before) or each player's first snapshot, for the Entire Club, a squad, the players out on loan or the shortlists (each player once).
- **Wonderkids to Watch:** club players (the three squads) aged 18/19/21/23 or under, by PA, potential remaining (PA − CA) or CA, with a 0–200 bar: CA, then the potential still to come.
- **Customise** (sliders icon): show or hide widgets, reorder by dragging the handle or with the arrows, Reset to Default. Settings are saved in the `dashboard` preference (in backups; older backups without it load the defaults).
- Code: calculations in `js/data/dashboard.js`, lineup history in `js/data/lineupHistory.js`, widgets in `js/ui/views/dashboard.js`, the chart in `js/ui/components/lineChart.js` (no library).

## Navigation

- **Bottom bar** (icons only, always at the bottom except on player pages and other detail screens such as a staff profile, the lineup slot picker, a single snapshot and Comparison opened from a player): **Club** (Squad, Staff) · **Management** (Lineups, Tactic, Successors) · **Analysis** (Development, Comparison, Squad Depth) · **Scouting** (Shortlists, Tags) · **World** (Atlas, Competitions). Nothing is lit on Home.
- **Sub-widget tabs** under the header; the header shows the section's name.
- **Chips** below them replace the category dropdowns: Squad (First Team, Reserves, Youth, Loans, All), Staff (First Team, Reserves, Youth, All; other teams' and unassigned staff are under All), Lineups (First XI, Backup XI, Future XI, your lineups, **+** for a new one), Tactic (In Possession / Out of Possession, one role column at a time), Development (the Squad chips, replacing the squads sheet), Shortlists (All then the extract's lists A–Z), Tags (A–Z), Competitions (flags, see below). Filter, View, search and sort controls are unchanged.
- **Memory** (this session, per career, nothing saved): each section reopens its last sub-widget and each sub-widget its last page and scroll; tapping the lit section goes to its first sub-widget. Search and filters keep working as before (filters, views and sort are the screens' own saved settings).
- **Shared squad:** a squad picked in Squad, Staff or Development is where the other two open while you haven't picked one there this session (Staff never takes Loans).
- `js/ui/nav.js` holds the sections (`SECTIONS`), the bottom bar, the tabs and the reusable chip row.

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

## Competitions
League tables and the Champions League from the extract's optional root `competitions` object (contract version 1: `version`, `source_game_date`, `current_season`, `clubs` keyed by club UID with `name`, `source_name`, `logo`, and `seasons[season].leagues` / `.champions_league`).

- Flag chips, one per country in the data (England, France, Spain, Germany, Italy…; Europe for the Champions League; a competition with no known country gets a trophy and its name), with a second row of that country's competitions only when it has more than one; the flags are inline SVG (`js/ui/components/flags.js`), not emoji. The competition's name sits beside a season stepper (left = older). Defaults to the managed club's domestic league and the current season; switching competition keeps the season where it exists. The last competition is remembered per career.
- Tables show Pos, Club, P, W, D, L, GF, GA, GD, Pts exactly as stored (positions, points, deductions). Past seasons, or a table where everyone has played everyone twice, are labelled *Final* with the champion marked. Club names come from `clubs[uid].name`; your club is highlighted. Stats scroll sideways on narrow screens with Pos and Club fixed.
- Tapping a club (table row, or the followed club's name above the bracket) opens its players (`#/competitions/club/<uid>`): crest and name at the top, then every player in the shown snapshot at the club (`club_uid`) or owned by it and out on loan (`loan_parent_club_uid`), in the same browser as Squad/Shortlists/Tags (search, filters, sort, columns, views; settings kept separately as the `clubs` section).
- Champions League: League phase (1–8, 9–24, 25–36 bands) and Knockouts, one continuous bracket (`js/ui/views/clBracket.js`, layout `bracketLayout` in `competitions.js`):
  - Columns Play-offs → Round of 16 → Quarter-finals → Semi-finals → Final → Winner, scrolling both ways inside one rounded container with sticky round headings; SVG connectors with rounded elbows.
  - Progression is rebuilt from club UIDs and `winner_uid` only (JSON order never decides a pairing): a line runs from a tie to the next-round row of the club that won it, so direct Round of 16 qualifiers have no incoming line, undecided ties have no outgoing line, and nothing is invented. Rounds not drawn yet in an ongoing season are empty dashed placeholders.
  - Tie cards: crest, name, 1st, 2nd, bold aggregate (final: one score), shoot-out in a separate Pen column, scores lined up by club UID, the supplied winner bright, the eliminated club dimmed, missing scores as –. Winner column: gold champion card (trophy, crest, name, Champions, season) for a decided final only.
  - Round buttons scroll the bracket to their column and follow manual swipes. Tap a club to follow it (its ties, rows and orange lines; the rest dimmed); tap again or ✕ to stop; *My Club* follows the managed club when it played in the knockouts.
  - The expand button opens a full-screen bracket (portrait or landscape) that keeps the scroll position, round and followed club. Completed seasons open at the start, ongoing ones at the latest round.
- From a player's contract sheet, the relegation release clause opens the latest league table of the club he is contracted to (his parent club when on loan), with that club marked, in view and its points showing; the row is only a link when there is a clause and a table.
- *Earlier save* appears on the current season when `source_game_date` is earlier than the snapshot that carried it. No dates are shown.
- **Storage:** the payload is removed from the extract before anything is stored and kept once per career (IndexedDB `competitions`, db v4), independent of player snapshots. An equally recent or newer source (by `source_game_date`, then the snapshot's `game_date`) replaces the whole payload in the same transaction as the snapshot; an older, missing, malformed or unsupported one never changes it (invalid data is reported after import). Reimporting a stored snapshot with a newer source updates only competitions. Backups hold it once (`competitions`); reset clears it.
- **Clubs without a logo:** the crossed-out shield next to Home (with a count) lists every club in any season's leagues or Champions League that has no crest, with UID and competitions, as a Copy for ChatGPT sheet asking for 96 × 96 PNGs named `<club_uid>.png` in a ZIP with `extra-logos.json` — the format of the earlier logo ZIPs.
- **Crests:** `assets/clubs/<club_uid>.png` (96 × 96, matched by club UID, list in `js/data/clubLogos.js`), shown at 26 px; unknown clubs or missing files use initials. `sw.js` caches only these crests for offline use; every other request is untouched. Crests are static app files, never stored in snapshots or backups.

## Data
The **Data** icon in the Home header opens:
- **Add FM snapshot**: adds a later in-game date (the file's game_date) to the active career, after showing the destination career and the incoming date. The same date offers to replace only that snapshot. An earlier date is refused here. Players are matched by the id in their `player_key` (`<career_id>:<unique_id>`), else `unique_id`, and only for a record with neither, by uid when unambiguous, so tags, lineups and history stay linked when FM changes a player's internal uid or the exporter's career_id differs. A uid is only resolved inside its own snapshot (squads, shortlists) and never stored as a player reference, so an old uid later given to someone else can't be confused with the original player. Keys are always scoped to the SquadLab career; names are never used to match. A different career_id never creates, switches or overwrites a career.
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

## Staff

Exports from the FM27 extractor (0.25+) can carry `staff`, `staff_lists` and `staff_metadata`. Snapshots are stored whole, so every staff field (including `attributes_raw`, `unknown` and anything not shown) is kept and included in backups. Snapshots without staff simply have none: the screens say so, and nothing is borrowed from another date. Code: `js/data/staff.js` (jobs, departments, teams, rows, overview calculations, history records), `js/ui/views/staff.js`, `staffColumns.js`, `staffProfile.js`, `clubStaff.js`, `js/ui/components/staffFilterSheet.js`, `js/data/staffExport.js`.

- **Identity**: FM's `unique_id` (else `u<uid>`), in its own key space (`<career>:staff:<id>`), never mixed with players. Duplicates in one snapshot are dropped (first kept).
- **Team**: from `team_slot` (0 First Team, 1 Reserve Team, 2 Youth Team, else Other Teams; `staff_metadata.teams` maps a `team_id` when the slot is missing). Never from the job. Coaching assignments (`coach_assignments`) are shown separately, by team.
- **Jobs and departments**: one mapping of FM job labels (`JOBS`) to title, short label and department (Coaching, Medical, Recruitment, Management, Other for unknown labels). A Manager / Assistant Manager of the Reserve or Youth Team reads "Youth Team Manager" etc.
- **Values**: `attributes` are shown as 1–20 ratings (never `attributes_raw`); personality is kept apart from same-named attributes. Wage is weekly: monthly = × 52 ÷ 12, annual = × 52. Missing values stay unavailable (never zero) and sort last. Preferences use a neutral scale; scouting knowledge is marked experimental, as the extractor says. FM's job-preference ratings (`job_ratings`) are kept in the snapshot but not shown. Scouting knowledge maps `nation_id` (save-local, same as players) through the nation mapping, with `nation_database_id` as fallback; unknown countries keep their ID.
- **Staff** (`#/staff`): team selector, search (accent-insensitive), Filters (team, department, job, secondary job, age/CA/PA/remaining, nationality, contract expiry/status/salary, staff and personality attributes), View (columns: general, 22 staff attributes, 8 personality), sort, Copy for ChatGPT of exactly the rows and columns shown. Settings persist as `staff`.
- **Profile** (`#/staff/<id>`): header (job, team, age, nationality flag, CA, PA), Show changes, attributes by group, personality, contract, tactical preferences, other preferences, scouting knowledge (Scouts and Chief Scouts only: his own, on the same world map and collapsible country list as My Club → Staff), coaching ratings (coaching staff: an estimated score and stars for every category he may coach — effective where assigned, subdued potential elsewhere, strongest marked; tap a category for the calculation; the human manager can enter the coaching attributes the import lacks), coaching assignments (only when he has active First Team assignments: the categories, with the attributes behind each). Show changes compares with the first or previous staff snapshot, or any earlier one where the person is present; snapshots without staff are skipped.
- **My Club → Staff**: summary by team, staff by job (teams as columns; totals reconcile to unique staff; a job opens Staff filtered to it), quality by job (team and department filters), key personnel, wages (by department, top earners), contract expiries (this season / next season: contracts end on 30 June), coaching assignments (First Team only; each assigned category with its lead coach's rating drawn as yellow stars; + shows the coaches' names, remembered), scouting knowledge (a world map of countries only — no tiles — shaded green by knowledge, zoom limited to country level; a country's knowledge is the Scouts' and Chief Scouts' knowledge added up, capped at 100%, coaches' knowledge left out; below, the countries with their %, collapsible; then Scouting gaps: the ten best FIFA-ranked nations whose knowledge is under 100%, with their rank and %, collapsible), Copy for ChatGPT. The FIFA/Coca-Cola Men's World Ranking (official release of 25 November 2026, all 211 teams) is hardcoded in `js/data/fifaRanking.js` with FM's spelling of names; update it by hand when a new ranking comes out. The map uses `data/world-countries.json`: Natural Earth 1:50m admin-0 map units (public domain), simplified; a country Natural Earth splits into parts (Belgium, Portugal with Madeira and the Azores, Serbia, Bosnia and Herzegovina, Norway…) is one shape, while nations FM keeps apart (England, Scotland, Wales, Northern Ireland, Martinique, Réunion, Zanzibar…) stay separate.
- History records for staff are built with each snapshot's metrics (`METRICS_VERSION` 6).

## Atlas
A satellite map of where the players were born (birthplace, never nationality or club). Players come from the latest snapshot: the ticked squads and shortlists (all by default) plus any ticked tags, each player once; **Advanced filters** is the same Filters sheet as Squad / Shortlists / Tags, applied on top. Atlas keeps its own selection (setting `atlas`), separate from the other pages.

The map fills the screen: the closest-out zoom is worked out from the screen size so the world (without Antarctica and the high Arctic) leaves no empty bands; one copy of the world, no panning past its edges. The compass button (top right) jumps to the World, Europe or the managed club's town (from the extract's club: a small table in `js/data/birthplace.js`, else a mapped city named in the club's name). A km scale sits bottom left.

One marker per birthplace (a number when several players were born there; tapping it names the place and opens the list of those players, sorted PA → CA → name). Each birthplace is named in orange next to its marker (below, else above, right or left; hidden where it would collide). On the vector satellite map the map leaves out its own name wherever Atlas has a dot, so a place is never named twice, and the map's other names keep clear of the dots. Nearby places group into clusters (size grows with the log of the player count) showing how many players they hold; tapping a cluster flies in, up to the maximum zoom (`ATLAS_MAX_ZOOM`, 11); a cluster still there at the maximum opens the list of its players, grouped by birthplace. One player: a card (age, nationality, club, position, CA / PA, birthplace) that opens the profile, with **Explore nearby**. Several players (a birthplace, or a cluster at the maximum zoom): a sheet with the same card for each player, an always-visible draggable scrollbar, and **Explore nearby** at the foot. Back from a profile returns to the same view, list (with its scroll), card or radius.

**From a profile:** the birthplace next to the nationality opens Atlas on that player alone (`#/atlas?player=…&from=…`), centred on the birthplace with a pulsing marker and the player's card; **Show other players** adds everyone the Atlas filters show. Tapping the card returns to the profile (at its scroll position). The Atlas filters are not changed, and the normal Atlas keeps its own view.

**Scouting radius:** a long press on the map (or a right click) sets a centre (draggable crosshair) and an orange circle, 50 km by default (10 · 25 · 50 · 100 · 250 · 500 km chips; the map zooms to fit). The map then shows only the players born within it, still under the Atlas filters, each once; the bar at the bottom ("32 players within 50 km") pulls up into the list with age, CA, PA and distance, sorted by PA, CA, Age or Distance. Distances are Haversine, on the device; the circle is a true radius at any latitude. ✕ clears it.

Birthplaces need `birth_city_id` (0 is valid), `birth_city`, `birth_country` in the extract (older extracts have none, so Atlas is empty for them). Coordinates are resolved on the device from `data/fm-city-mapping.json`: by city ID, else by an unambiguous city + country, or from `birth_latitude` / `birth_longitude` if an extract ever carries them. Players whose place can't be resolved are not on the map; the crossed-out pin beside the filter button (with their count) lists them for the current sources and filters, split into *Birthplace not on the map* and *No birthplace*.

**Extending the mapping** (when new extracts bring new birth cities): run
`node tools/build-city-mapping.mjs <cities.json> <extract.json> [more extracts…]`
with the GeoNames city list from https://github.com/lutangar/cities.json. It keeps every existing entry and adds the new IDs, matching each city by name within its country (England, Scotland, Wales and Northern Ireland within that part of the UK); a name found several times far apart is left out unless the script's HINTS table names the region. Entries can also be added by hand: `"<FM city id>": { "city", "country", "latitude", "longitude" }`.

Map: Leaflet 1.9.4 and Leaflet.markercluster 1.5.3 in `vendor/leaflet/` (built from the official sources with their licences). With `ATLAS_VECTOR_MAP` (default) and WebGL, the satellite map is MapTiler's vector style drawn by MapLibre GL JS 5.6.0 through @maplibre/maplibre-gl-leaflet (`vendor/maplibre/`, loaded only by Atlas); if the style can't load, or without WebGL, it uses the image tiles below. Base map: MapTiler satellite raster tiles (`MAPTILER_MAP_ID`: `hybrid` = Satellite Hybrid, with MapTiler's own place names in white, borders and roads, the default; `satellite` = imagery only) (free plan, © MapTiler © OpenStreetMap contributors, MapTiler logo shown) when `MAPTILER_API_KEY` is set in `js/config.js` (create it at cloud.maptiler.com and restrict it to this site's domain); otherwise CARTO Dark Matter tiles (© OpenStreetMap contributors, © CARTO) with the free key `CARTO_BASEMAPS_KEY`. If satellite tiles fail, Atlas shows the error with its HTTP status, or switches to CARTO when `ATLAS_CARTO_FALLBACK` is true. Only tile coordinates are requested; player data never leaves the device. Coordinates: GeoNames (CC BY 4.0).

## Lineups

Under the pitch, each lineup lists its players in slot order (GK, RB, … ST) in the same table as the other lists, with XI showing the slot in that lineup. Only View is offered (columns; no search, filters or sorting), plus Copy for ChatGPT in the header. Lineups remember their own columns; saved views are shared.

## Successors
On a player's page, **Successors** (the tile next to Tags) lists the players you're considering to replace him, from your squads or to buy from your shortlists: his own card on top, then each candidate as an Atlas-style card without the birthplace (age, nationality, club, positions, CA, PA, plus the transfer value — the asking price, shown as e.g. £3.7M — for a player not at your club), opening their profile. **Copy for ChatGPT** in the header exports him and the candidates (Comparison's player data, no role basis) with an optional follow-up question. **+** in the header adds from Squad and Shortlists (already chosen players and himself are greyed out); **×** removes. They are all listed together under Management → Successors (successors are no longer tagged automatically; the old automatic “Successor” tag was taken off them once). Lists are per player and per career, stored by persistent player key (`successors:<careerId>`, included in backups), follow a manual player when it is linked to an FM player and drop it when it is deleted. A candidate no longer in the latest snapshot shows "Last recorded …".

**Management → Successors** lists every successor once (by player ID), whoever he is lined up to replace: Player (name; flag · position · club; then "↳ name" for each player he'd replace, in orange), Age, CA, PA and Value (the same asking price, compact: £350K, £11.2M). A thin line on the left marks internal (green: at the club in the newest snapshot, loans included) or external (blue) successors. It reads the same relationships as the player pages, so changes there show here. Search (names, the players being replaced, club), **External only**, **Replacing** (one player being replaced), Filters (the usual Squad and Shortlists filters) and sorting (tap a column, or the Sort menu: also position, club, the player being replaced) are kept; tap a row for the successor's profile, or a "↳ name" for that player's Successors page. A successor missing from the newest snapshot keeps his relationships and shows his last recorded data. All five columns fit from 320 px wide, without sideways scrolling.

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
sw.js                  offline cache for the club crests only
assets/clubs/          club crests (<club_uid>.png)
data/fm-nation-mapping.json   nation ID → name map from the save (replace when regenerated)
data/role-catalogue.json  role catalogue (from "Roles and positions"): roles per position and phase, each with its key attributes
data/fm-city-mapping.json  FM birth city ID → latitude, longitude, city, country, FM city UID (Atlas). Compact v2 layout (countries list + rows) from the Olympique Lyonnais FM27 city lookup: IDs are that save's local birth_city_id values; coordinates from FM plus five user overrides (Iguaraçu, Itatim, Miguel Alves, Vučkovci, Orchies); place names from GeoNames (CC BY 4.0); entries with no coordinates are left out. The loader also reads the older v1 layout written by tools/build-city-mapping.mjs
data/individual_training.json  individual training focuses (id, label, applies_to, trained attributes) for the Development screen's recommendations
css/styles.css
icons/logo.png
js/app.js              shell, import flow, view dispatch
js/config.js           hand-edited settings: MAPTILER_API_KEY, CARTO_BASEMAPS_KEY (Atlas map tiles), ATLAS_CARTO_FALLBACK, ATLAS_MAX_ZOOM
js/router.js           hash routes
js/store.js            active career, snapshot history and timeline checks, career switching, backup/restore/reset
js/data/db.js          IndexedDB (snapshots, snapshotIndex, settings, metrics, competitions; upgrades keep data)
js/data/competitions.js  Competitions contract v1: validation, one-per-career record, replacement rule, table/tie helpers
js/data/clubLogos.js   club UIDs with a local crest in assets/clubs/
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
js/data/comparisonRequest.js  Comparison's Copy for ChatGPT: the structured comparison (players, position/roles, fees, benchmarks)
js/data/chatPrompt.js  Copy for ChatGPT: the comparison or player as one plain-text prompt, built locally
js/data/birthplace.js  Atlas: a player's birthplace coordinates (extract coordinates, city ID, then unambiguous city + country)
js/data/manual.js      Manual players: placeholder records, manual values in FM gaps, name matching, linking and removal (stored per career)
js/data/listExport.js  Copy for ChatGPT on Squad / Shortlists / Tags: the filtered, sorted table (displayed columns, definitions, context) as one prompt; column values and definitions come from listView.js
js/data/playerRequest.js  Copy for ChatGPT on the player page: Development / Recruitment Report data (positions, roles, lineup jobs and slot roles, history, club alternatives)
js/ui/dom.js           DOM helper + icons
js/ui/dataMenu.js      Data menu and import/export/reset flows
js/ui/components/      playerList.js, feedback.js, sheet.js, backupExport.js, devChart.js, metricPicker.js, tagSheet.js, promptSheet.js, radarChart.js, radarSection.js,
                       playerBrowser.js, playerTable.js, filterSheet.js, viewSheet.js, attributePicker.js, familiarityPitch.js,
                       attributeInfoSheet.js, playerPicker.js, radarAttributePicker.js, roleExplorer.js, contractSheet.js, trainingSection.js,
                       listExportSheet.js (the Copy for ChatGPT sheet used everywhere, header button on the player lists, Copy & Open ChatGPT),
                       manualPlayerSheet.js (Add / Edit player form, header + button), matchReview.js (Same player? review after imports)
js/ui/views/           home.js, squad.js, shortlists.js, tags.js, player.js (overview), playerScreens.js (Attributes, Training, Radar), successors.js, development.js (one player’s graph), devBoard.js (Development ranking), club.js (My Club), snapshots.js (timeline, view, compare), lineups.js, lineup.js (pitch + slot roles), lineupPicker.js, compare.js, tactic.js (position + roles → Find matching players), atlas.js (birthplace map, sources and filters, city list, player card), competitions.js (tables, league phase, knockouts)
vendor/leaflet/        Leaflet + markercluster (built from the official v1.9.4 / v1.5.3 sources) with their CSS, images and licences
tools/build-city-mapping.mjs  development tool: (re)builds data/fm-city-mapping.json from extracts + GeoNames
```

### Coaching ratings (estimates)

`js/data/coachRatings.js` estimates FM27's coaching stars from staff attributes. The formulas were worked out against the in-game screen; Sports Interactive hasn't confirmed them.

- Score /100 = coaching component (max 60) + mental component (max 40). Mental = floor(40 × (Determination + Authority + Motivating) / 60).
- Coaching component: Attacking/Defending – Tactical = 2 × Attacking/Defending + Tactical; – Technical = 2 × Attacking/Defending + Technical; Possession – Tactical = Possession + 2 × Tactical; Possession – Technical = Possession + 2 × Technical; Goalkeeping = 3 × Goalkeeping; Fitness = 3 × Fitness; Set Pieces = 2 × Set Pieces + Tactical Knowledge (the human manager: + Tactical).
- Stars by bands of 10 (90+ 5★, 80+ 4.5★ … 10+ 1★, 1–9 0.5★, 0 none), never rounded. Colours: 5★ purple, 4.5★ bright green, 4★ green, 3.5★ yellow, 3★ orange, lower red.
- Several categories (N First Team duties): effective = score − floor(floor(score / 2) × (N − 1) / N), in exact integer arithmetic (`effectiveForCount`) — the equal-time model (time% = 100 / N), a modelling assumption kept in one function.
- Lead coach of a category: the highest effective score among its coaches (never an average or sum).
- Eligibility: goalkeeping, fitness and set-piece coaches only their own category; other coaching jobs all nine; an actual assignment always counts.
- A missing attribute makes only the categories that need it N/A (never zero). The human manager's missing coaching attributes can be entered on his profile: stored per career (`coachAttrs:<career>`), kept across imports, in backups, editable and removable; imported values always win.
- Scope: only First Team assignments (`coach_assignments[].team_slot` 0) are used anywhere — profile, My Club, ratings, counts, lead coaches, exports — through `activeAssignments()` and `COACHING_TEAM_SLOTS` in `staff.js`; the imported data keeps every team. Assignments the extractor couldn't tie to a person are left out.

### Coaching Planner (`#/club/coaching-planner`)

Opened from the orange Planner button on My Club → Staff → Coaching assignments. Three tabs share one working simulation (estimates, First Team only). A notice above the tabs appears only when something needs attention (a newer snapshot, departures, invalid duties, a simulated departure or hypothetical coach).

- **Simulation**: an editable copy of the imported allocation (the snapshot is never changed). Each category shows imported → simulated lead rating, the signed change and the number of coaches; expanded, its coaches (effective rating, exclusive potential, duty count, Lead, lock) and the other eligible coaches (projected rating if added while keeping their other duties, searchable). Every edit recalculates every affected score at once, with a note when another category changes. Lock a duty, or freeze a coach's whole allocation (from his sheet). Undo, Reset (explains locks), Clear All (keeps locked duties and frozen coaches), Save Plan, Plans, View Changes.
- **View Changes**: the Steam Deck checklist — changes from the imported allocation grouped by coach (+ Add, − Remove, Keep), per-coach ticks with progress (ticks reset when that coach's changes change), hide kept duties or completed coaches, Copy Checklist.
- **Optimisation** (`data/planner/optimiser.js`): the best feasible allocation. Objectives in order: the nine lead star ratings sorted weakest first (lexicographic), total lead score /900, fewest extra duties, fewest changes from the imported allocation, then stable IDs. Settings: minimum coaches per category (default 2, per-category overrides, or Maintain current coverage), maximum duties per coach (default 3), staff included/excluded (the human manager only with valid attributes), freezes and locks; specialists keep to their category. Method: a branch and bound on which coach leads each category (the multiple-duty penalty is in the bound), coverage filled by a min-cost flow from the other coaches, starting from a local-search solution; never worse than a feasible starting simulation. It runs in a worker with progress and Cancel; results say whether they are proven best, best found within the time limit (8 s), proven impossible, or not found in time. Impossible settings are explained before searching and never relaxed silently. Results compare imported and proposed allocations (average and weakest stars, total /45, counts at 4★, 4.5★ and 5★, lead score /900, edits, coverage shortfall, leads per category); Apply to Simulation, View Changes, Save Plan, Discard.
- **Recruitment**:
  - *Recruitment priorities*: up to three hires that improve the optimised existing staff (what reallocation alone can't), with the suggested filters.
  - *Find a Coach* (`data/planner/inverse.js`): category, target (stars or exact score) and expected duties → the raw score needed, up to three sufficient sets of FM27 minimum filters (Balanced, Coaching Specialist, Strong Mental Attributes; none dominated, each checked with the forward engine), the flexible mental total per coaching level, existing staff who could reach it alone, and a filter builder (minimum/maximum per attribute, locks, what each attribute must at least be, the best attainable and what to relax when impossible). Copy Filters gives a plain-text search brief. A hired Set Pieces coach uses Tactical Knowledge.
  - *Replace a Coach* (`data/planner/analysis.js`): optimise with and without the coach (same settings; his locks and freeze dropped and reported), compare, then the lowest target per affected category that keeps the quality (Maintain) or beats it (Improve), like-for-like or conditional on another opening. Simulate Replacement removes him and adds a hypothetical “Target —” coach (rated only on that duty) to the simulation, undoably.
  - *Staff Importance*: on request, re-optimises once per coach. Essential (purple): coverage fails, the only eligible coach for a category, the weakest category drops, or a star or more lost; Important (green): half a star lost; Supporting (yellow): lead score lost or no spare coach left for a category; Replaceable (orange): no loss; Insufficient Data (grey): missing attributes or an inconclusive comparison. Coaching assignments only.
- **Plans**: the working simulation and named plans are kept per career in `coachPlanner:<career>` (in backups): allocation, locks, freezes, settings, exclusions, hypothetical coaches, checklist ticks, the snapshot date and coach names. A newer snapshot is flagged (departures, arrivals, duties no longer valid) and Rebase moves the plan onto it; attributes always come from the current snapshot.

