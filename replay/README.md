# Chronos · Replay guide

## Starting the player

Run `./chronos` from the project root. The first time you run Chronos from source, it installs the web interface dependencies with pnpm and builds the interface. Chronos builds the parser before the first import. To build everything at once, run `./chronos --build`. The [project README](../README.md) lists the dependencies. To watch a replay, use a modern desktop browser with WebGL 2 support.

The server runs as long as the process is active. Running `./chronos` again opens the existing player on the same port with the same library. Use `python3 -m replay` to start the server without opening a browser. This example starts a separate library for a tournament final.

```bash
./chronos --library "$HOME/Replays/Final" --port 8644
```

## Player language

Choose **Русский** or **English** in the library header or under **Player settings → Language**. Russian is the default. The browser remembers your choice. When you switch languages, the page reloads and returns to the same save and map view. To open the player in English just this once, use [Chronos in English](http://127.0.0.1:8642/?lang=en). For Russian, add `?lang=ru` to the URL before the `#`.

On import, Chronos saves names from the Russian and English HOI4 localisation files in mod load order. Each country appears under its last in-game name throughout the timeline. Chronos uses the ruling party, cosmetic tag, autonomy and overlord from the last snapshot of the government in power. If a country disappears, it keeps the name it had when it last appeared.

For older campaigns, Chronos builds an updated dictionary from the archived profile or an installation with a matching fingerprint. The original dictionaries stay in the replay directory. If the profile is unavailable or has changed, the player displays a warning and keeps the original names. If a translation key is missing, the player uses the saved label. Campaign titles, names from saves and bookmark text appear as entered.

[How to add a language to the source code](../web/src/i18n/README.md)

## Your first two minutes

1. Open a campaign. Press `G`, choose a date and press Space. The distance between saves on the timeline reflects the elapsed game time. Transitions take longer when saves are further apart.
2. Click the numbers on a front. The summary shows manpower at the top, followed by guns, tanks, aircraft, [supply](#division-supply) and losses over seven days. Three charts at the bottom show cumulative losses of manpower, ground equipment and aircraft side by side. The last two charts show the industrial cost (IC) of the equipment and aircraft lost. Click the sliders in the header to [configure the summary and chart](#front-summary). Under **Configure layers → Configure labels**, choose the main number and up to three extra metrics. Show labels for all fronts, major fronts or just the selected front. Hover over a number to compare exact values on a short section. Both map styles share these settings. A country filter limits the forces shown on the map. The summary still covers all forces on the front. Expand **Front sections** to see how a detached section or pocket fits into the front.
3. The zoom level appears above the zoom buttons. The **Divisions** layer is off by default. Turn it on to see units in provinces at 6× zoom or higher. At wider scales, you can toggle **Side strength** labels, front lines, garrisons and air force icons independently. Click a province and open **Composition**. In the dossier, select a unit to trace its route from the positions recorded in the saves.
4. Select a metric in the summary and expand its chart. Click a point to jump to that snapshot. `Shift`-click the chart to set point A for comparison. Try setting A just before an offensive and comparing it with the moment the advance stopped. Turn on **Map** to follow the operation alongside the chart.
5. The player opens in **Chronicle** style. Press `T` to switch between **Chronicle** and **Neon**. Press `F` to show only the map, side strength and date. Press `F` again to restore the controls. Press `B` to add a bookmark, or download the original `.hoi4` file.

### Industry at capitals

Use **Configure layers → Geography → Industry** to hide or show the figures at each country's current capital. This layer is on by default. An I-beam under a building marks civilian factories, a spanner marks military factories and a crane marks dockyards.

In both the player and the movie, the centre of the label stays on the country's territory within 60 pixels of its capital. On a narrow peninsula, the three numbers may stack vertically. If the full label does not fit, its edge can extend over the coast or slightly onto neighbouring land. At least 75% of the points on the grid used to check placement must stay on the country's territory. Up to 10% may fall on foreign land, and only along the outer edge of the grid (about 6 pixels). Labels stay at least 9 pixels apart.

If an event, city name or troop count on a front overlaps the label, all three figures move together to a free spot near the capital. If space is tight, a single building icon appears with the total. Hover over it to see the breakdown. If even the total does not fit, the label disappears until space becomes available.

During conversion, an arrow in the label points from civilian to military factories. In a horizontal label, the arrow points right. The number above it shows how many factories the country has converted since the start of the current uninterrupted run of conversions. In a vertical label, the arrow points down and the number appears on the right. The label moves as a unit. If there is no room for the arrow, the usual figures remain. The arrow is hidden when only the total is visible. Once work stops, the final count remains visible for seven in-game days in the player and 3.5 seconds in the movie. Resuming work starts a new count.

The count increases only when a save confirms a conversion. Between consecutive saves on the same branch, the conversion queue and civilian factory count in the same state must both decrease, and the military factory count must increase. Chronos counts the smallest of the three changes in absolute terms. The owner and controller must each stay the same. Queued orders with no factories working on them and no progress do not keep a run going on their own.

The player reads the capital state from the save and anchors the label to its main city. If that city is out of view or the country has lost control of it, the label disappears and does not move to another territory. When the capital moves, the label follows. Even in **Two camps** mode, the figures refer to one country. All three icons and the total show estimates of the country's available capacity at the time of the save, as in the game's intelligence view. The `≈` symbol in the tooltip marks an estimate. Values change smoothly between saves. The metrics `capacity_civ`, `capacity_mil` and `capacity_dock` are also available in charts.

1. For each type of facility, Chronos adds up building levels in all controlled states, taking into account core states, the occupation law in force, compliance and saved local modifiers. Country and state overrides to the occupation law apply. Fractional shares are added together before the fractional part of the total is discarded.
2. Chronos adds off-map facilities, factories received for exports and licences, and capacity from hosted governments in exile based on their legitimacy and the `GIE_HOST_*` values in the campaign profile. Active ideas, dynamic modifiers and enacted decisions can grant direct bonuses to facility counts. A decision grants no bonus until the country takes it. Reparations already recorded as off-map facilities count only once.
3. Diplomatic data identifies each subject's overlord. The shares `cic_to_overlord_factor` and `mic_to_overlord_factor` depend on autonomy, ideas and active dynamic modifiers. Chronos subtracts the rounded share from the subject and adds it to the recipient. Neither factor applies to dockyards.
4. Chronos makes no deductions for consumer goods, imports or other expenses. Damage, idle time and repairs leave the facility count unchanged. Buildings by territorial control (`civilian`, `military`, `dockyards`) and production line usage (`active_*`) remain separate metrics.

The version 1.20 saves examined contained no ready-made breakdown of available capacity by type. Special effects from events, leader traits, conditional scripts and the timing of recalculations can all cause discrepancies. Use `replay.industry.reported_totals` to check the total against the daily increase in `country_reports.log` between consecutive saves on one branch within the same reporting period. The log provides a total only, so Chronos leaves it unsplit. It saves the coefficients and their sources in `rules.gz`. If an older index lacks this information, import the campaign again with the original set of mods. The labels stay hidden until then.

The broken-factory symbol marks the damaged subset of each figure, or of the combined figure when the full label does not fit. `damaged_civ`, `damaged_mil` and `damaged_dock` count unavailable levels (`level − healthy_levels`). The next level remains out of service until the game restores it, even if its repairs are almost complete. Chronos applies the same local access coefficients as for capacity, then apportions damaged capacity within each actual transfer in proportion to the facilities passed on. Fractions survive until display. A sound but unassigned factory does not count as damaged. The label shows current downtime from **all causes**. On older imports with access and building records the player can reconstruct the subset for the displayed save from the archived profile.

### Raids

In **Events → Raids**, select an operation to see the target on the map. The timestamp comes from the operation's `end_date`. The linked save is the first one that confirms its outcome. It can be later, including when the operation finished at the exact hour of the preceding snapshot. The marked point for an area-only operation is a representative province of that state. Search by country, base, destination, game date or raid type. The enclosing country in the raid registry orders the operation. An allied airfield can supply a different country flag for the launch site.

New imports keep the first resolved instance per branch in `raids`. Cancellation, cooldown, preparation and orders in AI plans do not count. Re-import an old recording with the same game profile to add missing raid history. A legacy import can also carry a verified `raids-v1.gz` sidecar together with updated timeline events. See [Strategic bombing and raids](../web/movie/README.md#strategic-bombing-and-raids) for attribution and IC units.

### Map colours

**Chronicle** and **Neon** use the game colours in `common/countries/colors.txt` and `cosmetic.txt`, including mod overrides. A country's current cosmetic tag takes precedence. In **Fronts** and **Factions** modes, members of an in-game faction take their leader's colour on the selected date. When leadership changes or you seek to a different date, the colour follows the faction's composition on that date. Older recordings without leader information use the saved faction colour. Similar shades are preserved. Text and thin chart lines appear lighter on dark backgrounds for legibility.

The player and Chronos Studio use the `GER_fascism` thumbnail with a cross from the campaign's vanilla installation. They also recognise a common modded flag with a swastika in a white circle on a red field under other tags. For older recordings without access to the game files, they use a simplified flag with a cross. The original flags in the recording and the mod files remain intact. No reimport is needed.

### Quick export

In the library, click **Quick export** for an imported campaign. You can watch the replay while the report is being generated. When it is ready, the player shows the number of PNG files and the path to a new directory under `~/Documents/Chronos/Отчёты/`. Open `index.html` to search and view the sheets. Each branch that includes a war gets a separate report. You need the `web/` dependencies and Chromium. You can export without a script, a video recording or a separate designer reconstruction step.

By default, the country with the largest military output in the war with the most casualties determines the first camp. A manually selected anchor country takes precedence if it fought on that branch. Alongside the summaries, the report covers player-versus-player (PvP) fronts lasting at least seven in-game days and designs used by players. For each player, it includes up to three distinct division families ranked by number of battles, up to three tank families and up to three aircraft families ranked by units produced. See the [full selection rules and command-line instructions](../web/movie/README.md#campaign-analysis-in-png).

On the four annual charts, Lend-Lease between camps transfers both IC and units to the recipient. The donor's colour highlights its contribution to deliveries, losses and the balance. If the value of deliveries reaches 1% of the recipient's annual output, a sheet showing annual bars and shares of IC appears before the charts. See the [Lend-Lease calculations and sources](../web/movie/README.md#lend-lease).

### Multiple camps

In the top bar, open **Factions → Multiple camps**, check membership on the date of interest and click **Apply**. The player saves your choice in `multiple-camps.json`. The previous anchor country stays in `camps.json`. Switching back to two camps or in-game factions clears the `multiple-camps.json` setting.

Chronos analyses each branch separately. Direct opponents must remain in different camps, even if they share allies. Independent factions fighting at the same time also stay separate. To establish the remaining ties, Chronos gives priority to explicit alliances, followed by common enemies in the same save and continuity of the country across saves. Changes of faction or subject status take effect on their respective dates. A local war can have its own camps. The total number of camps over a recording's history may exceed the number active on the map at any one time.

By default, a country's first camp receives its contributions from the start of the branch or from the country's first appearance, even if the country formally joins the faction later. When a country switches camps, only subsequent contributions go to the new camp. Countries that never take part in a war are excluded.

To make an exception for one recording in **Multiple camps** mode, put `camp-entries.json` next to its `campaign.sqlite`. The entry `{"AAA": {"from": 120, "with": "BBB"}}` keeps AAA outside all camps through save 119. From save 120, AAA contributes to BBB's camp. An empty camp disappears. The **Side switches** tab shows the country joining from **Unaffiliated**. Other recordings and **Two camps** mode keep their own rules.

Military output during membership determines the camp leader. Total military output determines the order of camps. Output for an interval goes to the camp the country belonged to at the start of the interval. Cumulative losses stay with the camp for the period in which they occurred.

When Germany, Britain (or the US), the Soviet Union and Japan each lead a camp, **Quick export** compares those four alliances in that order. Otherwise it compares all camps on the branch. The report covers annual output and losses, fleets, industry, construction, resources, fuel, player fronts, designs and the Hall of Fame.

For a single branch with those four leaders, the player opens the overview with the same four series when the metric is available for all of them. Local wars remain on the map. You can still add their participants to the comparison. Recordings with several branches retain the full list so the player never combines different runs into one alliance.

### Two camps

In the top bar, open **Factions → Two camps**. On a small screen, look for the flag icon next to settings. Choose an anchor country from the countries that took part in wars, check **Composition** on the selected date and click **Apply**. The map, legend, front summaries, dossier and charts all use this grouping. Under **Two camps → Side switches**, click a row to open the first save after a change of sides. To restore the original view, choose **In-game factions → Apply**.

The player analyses each branch of the recording separately. Fellow faction members are on the same side and wartime enemies are on opposite sides. Following these ties can establish which side a country was on even in local wars before the anchor country entered combat. Each country's first camp gets credit for its contributions from the start of the recording or from the country's first appearance. If the ties conflict, as in a three-way war, you can inspect the list of conflicting pairs. The front still shows the opponents separately.

On the **Fronts** and **Factions** maps, a country takes its camp's colour while it is in at least one war. Its opponent can be any country, even one outside both camps. When the country leaves its last war, it returns to a neutral fill. Chronos Studio follows the same rule.

The anchor country sets the first camp's colour. For the opposing camp, the player adds up each country's troop counts across all saves during its time on that side and picks the country with the largest sum. It makes this choice once for the whole recording. The **Composition** tab lists both countries.

To use another country's colour, add `camp-colors.json` to the recording directory. For example, `{"GER":{"F:B":"USA"}}` gives Germany's opponents the US colour only when Germany is the anchor country. The key `F:A` refers to the anchor country's own camp. The player reads this setting at startup and the studio reads it when opening the recording. Colours set in the movie script take precedence. Camp membership and in-game factions stay the same.

If a war has no ties to the two camps, its participants use their own colours in **Fronts** and **Factions** modes for the duration of the war. They appear next to crossed swords at the bottom of the map. Click a name to open that side's longest active front. If there is no land front, the camera shows the country. The colours persist when you seek through the replay. Troops and losses in this separate conflict are excluded from the two camps' totals.

Changes in faction, subject status or opponents help distinguish periods in a country's history. Capitulation alone does not establish a change of sides. The first save confirming a switch sets its date. Troop strength, equipment and stockpiles come from each save. Losses and output accumulated before the switch stay with the previous camp. Output for an interval uses membership at the start of the interval. Changes in cumulative counters use membership at the end. Dated sinkings use membership on the event date. Convoys use membership on the last known day of the month in question.

The player saves your choice in `camps.json` for this campaign. In a link, `camps=GER` selects Germany as the anchor country and `camps=off` opens the replay with in-game factions. Opening such a link leaves the saved setting unchanged. No reimport is needed.

### Controls

| Action | Keyboard and mouse |
|---|---|
| Play or pause | Space |
| Previous, next, first or last save | `←`, `→`, `Home`, `End` |
| Slow down or speed up | `[`, `]` or the speed menu next to the play button |
| Jump to an exact save | Click the timeline or a chart, or press `G` for the full list of saves |
| Browse between snapshots | Drag the playhead along the timeline. Hold `Shift` to step from save to save |
| Zoom or pan the timeline | Scroll over the timeline to zoom, or hold `Shift` and scroll to pan |
| Pan or zoom the map | Drag to pan. Scroll over the map or press `−` and `+` to zoom |
| Show Europe or the whole world | `H`, `0` |
| Map, charts, events, dossier | `1`, `2`, `3`, `4` |
| Search, bookmark, help | `/`, `B`, `?` |
| Toggle the sidebar, switch map style, hide the interface | `I`, `T`, `F` |

**Accuracy.** An `≈` next to the date marks a point between snapshots. Next to a metric, it marks an estimate. The player interpolates the numbers and shows one possible route of advance across the map. The exact route and the moment control changed hands between saves are unknown. The dossier and download use the nearest actual save. Interpolation stops at a campaign boundary or when game time rolls back. To load a save in the game, use the same game version, DLC and mods.

**Links and bookmarks.** The link button copies a local URL with the view settings and the number of the nearest save. The link opens that moment on a computer with access to this library. It does not send files to other players. Bookmarks and import templates are saved in this browser. The browser uses separate storage for each port.

## New campaign and mods

1. Click the campaign name at the top left and choose **Import campaign**. Enter a path on the computer running the server. You can import a recording directory, a `.tar.zst`, `.tar.xz` or `.zip` archive, or a single `.hoi4` file. For `saves.tar.zst`, you can leave the recorder's `SHA256SUMS` file alongside it. Chronos supports binary `HOI4bin` saves. It has been tested with game version 1.20.2.1 and save format 33.
2. Select the **vanilla game** root directory containing `map` and `common`. During import, Chronos extracts the field dictionary from the Linux x86-64 `hoi4` executable and removes the temporary table after reading it. If your installation lacks this file, prepare a [local dictionary](../README.md#quick-start) for the same game version. For multiplayer, add the unpacked mod directories in load order. Select available Workshop directories or enter their paths. The last mod takes precedence. Remove duplicate directories.
3. Click **Check profile**. Review the version, layers, overrides and sources of the figures. For repeat imports, save the profile under the tournament name. You can also copy the profile from a previous campaign.
4. If the mod's map needs a different connectivity rule or pocket threshold, set it before importing. Click **Import** and wait for the recording to appear in the library. The source files stay in place.
5. After a game update, click **Compare with installation** to check the profile against the files on disk. An imported campaign keeps its original map, localisation, settings and data. To analyse it again under different rules, add a new library entry.

You can also import from the terminal without opening the interface. For a vanilla game, omit both `--mod` options.

```bash
./chronos --import-only --source "$ARCHIVE" --game "$GAME" \
  --mod "$HISTORICAL" --mod "$BALANCE" --title 'Tournament final' \
  --land both --pocket-area 40000 --pocket-distance 1000
```

The game, mods and map must match those in use when the campaign was recorded. The importer reads file layers, `replace_path` directives for supported directories, definitions, localisation and available model data. Values stored in the save take precedence. Chronos does not fully reproduce game scripts, mod events or launcher modifiers. Check the results for new equipment types, modified maps and unknown save versions. To trace a number to its source, check the metric's tooltip and the campaign profile.

## How Chronos identifies fronts

- A front line follows the borders of provinces whose controllers are at war with each other. Faction members are grouped on the same side. A single pair of sides can have several independent theatres. The player tracks front numbers across saves by matching the geometry of the lines. Matches are approximate after a split or merger.
- For **pockets and indentations**, Chronos considers area, connectivity, the size of the main line, obstacles and the distance between the closest points. The default thresholds are 40,000 in-game km² and 1,000 in-game km. Seas, neutral countries, lakes and impassable borders can break up the visible line. Merging keeps the actual sections intact without drawing a fictitious combat boundary through a neutral country. Import settings affect both front geometry and front history.
- Each **division** counts once, on the nearest eligible line on its side of the war. By default, the division and line must be on the same connected landmass and the same continent (`both`). At import, you can require only `landmass` or only `continent`. The 1,000 in-game km limit applies to the distance to the nearest point on the line. The line itself can be any length. Change the radius in player settings to recalculate summaries and charts. The **Garrisons** tab groups unassigned units by region. The group name alone does not establish that the units had a garrison order. Manpower milestone events use the original radius.
- Each **air wing** counts at the front nearest its base, regardless of land connections or distance. Assignment by base alone does not establish that the wing flew combat missions there. See **Dossier → Air force** for details.

### Front summary

Open **Configure front metrics** in the summary header. Choose the main number, comparison rows and chart. Use the arrows to reorder rows, the × to remove a row and **Add row** to display up to ten metrics. You can bring back the division count and **Manpower fill**. Selecting a metric already in use swaps the two rows. The circular arrow restores the defaults.

Click a row to plot its metric. The browser saves these settings for all fronts and campaigns. Older recordings offer only the fields indexed at import. **For video** copies the metrics, chart and chart scale for a [scene plan](../web/movie/README.md#front-summary). Map labels have separate settings.

**Combat effectiveness and equipment**

- Organization, strength and fuel stocks are totals for the divisions assigned to the front. Changing the assignment radius changes which forces are included and their combined combat stats. Battle history stays with the line itself.
- Base soft attack, hard attack, air attack, defence and breakthrough are estimated totals across divisions. The calculation uses the battalions in each template, the actual mix of models and their modules, equipment shortages and mod rules. Equipment in excess of template requirements adds nothing to the estimate. The player's base totals exclude technologies, doctrines, commanders, terrain and the circumstances of individual battles. For each selected version, the [designers in the movie](../web/movie/README.md#designers) use a separate calculation that includes technologies, doctrines, national bonuses and design company bonuses as of the snapshot date.
- Hardness (`hardness`) is averaged across line battalions. A separate figure gives the share of mobile battalions, meaning line battalions whose templates call for tanks, armoured cars, trucks or armoured personnel carriers. Fuel consumption assumes 24 hours of stationary combat. The time units spent moving or running their engines between snapshots is unknown.

**Losses and damage**

- By default, the summary shows casualties, the IC cost of ground equipment lost and the number of aircraft lost over the last 168 in-game hours. The window includes the current snapshot and excludes its left endpoint. The count restarts after a rollback. Each of the three cumulative loss charts has its own scale. Click a chart title to expand it. Select **Cumulative losses** to restore all three. You can also choose organization damage and the IC cost of aircraft lost in the row and chart settings.
- Each line on a chart rises with its own side's losses. In rows marked `↓`, the side with fewer losses gets the longer coloured bar. If both values are zero, the bar splits evenly. A dash means data is unavailable.
- Chronos collects completed battle reports from every date on the same branch. Moving an army to another theatre or losing a log leaves previously counted losses intact. Chronos identifies duplicate reports by time, location, commanders, losses and the composition of each side, including equipment. The battle location and the two sides must identify the front unambiguously.
- The total combines **Reported** and **Unreported** losses. If an observed battle ends without an available report, Chronos takes the higher of two figures. One is the casualties recorded by the last snapshot of the battle. The other is an estimate based on strength lost and the participants' manpower per hit point. Battles that took place entirely between saves and left no log entry may be missing. The average covers the last ten battles counted, or all available battles if fewer than ten.
- Seven-day organization and strength damage come from increases in the enemy's damage counters in observed active battles. Ground and air damage appear separately. Weekly values are less precise at the start of the recording and when snapshots are infrequent.
- Air superiority is the sum of `effective_air_superiority` for wings flying missions in the front's air regions. The optional **Air region losses · 7 d** row sums the side's own aircraft losses across the full extent of those regions. A shared region can belong to several fronts. A combined front summary in a video counts each region once per side.

**Estimating losses in IC**

- Chronos uses positive increases in write-offs by model and cause from national equipment logs. Battle reports help locate losses. If a country has no log of its own, the player estimates its share from the battle report and the forces involved, counting each report only once. Recovered equipment appears separately. For supply losses, Chronos uses new daily entries for trains and trucks. Some overlap between truck logs may remain.
- If the province is unknown, Chronos allocates write-offs according to the composition of the country's units and the equipment type. It uses the original 1,000 km radius. The share attributable to distant divisions and losses on exercises stay in the national totals. As a result, the sum across fronts can be lower than the national total. The classification of losses from attrition and exercises is provisional.
- The aircraft estimate uses each side's own losses by class from air region logs. The average price is weighted by the number of aircraft of each model in wings of that class. If regional data is insufficient, Chronos uses national or worldwide data. In the standard summary, both the number and the cost of aircraft lost in a shared region are split among fronts in proportion to the number of front line segments each has in that region. A gap in the air log produces a dash for the affected weekly metrics.
- **Charts** shows weekly and cumulative losses by equipment category and cause, total cost of losses and the number of units with no known price. Infrequent snapshots and incomplete logs reduce accuracy. For countries and factions, you can also see the difference between military output and losses, and the share of output lost. The share is undefined when output is zero.

### Movement on the map

In **Chronicle** style, select **Fronts** and turn on **Terrain and rivers** and **Front lines**. On quiet sections, the front follows province borders. Where a river runs along a shared border, you can see its channel between the light edges of the line. The river stays in place as troops cross it.

The player examines neighbouring saves on the same branch. For successive captures, it looks for a shared stretch of border and draws a narrow wedge of advance through it over land. The tip moves first, then the flanks widen. The routes and speeds within an interval are approximate reconstructions. The dossier retains the original save data.

A white fill ahead of the moving line shows the next advance. The faster a section moves, the wider the band. A ground battle report highlights the line around the in-game hour recorded in the log. If both sides held their provinces, the line and fill briefly shift along part of the shared border and return by the next save. The shift is smaller near water, on narrow salients and where other provinces meet the border. Where space is too tight, only the highlight appears. Rivers, province selection and control data stay tied to their original locations.

The `combat_data` log records the report hour and province number. The display approximates the point of attack along the shared border, the depth of the advance and the duration of the battle. Repeated entries in the same province during the same hour appear only once. If the archive lacks a log, the player still shows changes of control. Recordings that already contain a log need no reimport.

In **Chronicle**, both labels on a front share the same angle. The player chooses the reading direction in advance using the front's entire uninterrupted history. Returning to a date reproduces the same angle. When you zoom in, the labels move to the visible section without flipping the text. A brief event flash leaves their positions unchanged. Even when only part of a large front is visible, the numbers still cover the entire front. At 6× zoom and above, front labels give way to individual units.

## Pockets, overruns, division losses and naval battles

In **Chronicle**, white strokes converge once around the icon at the start of an episode. The icon stays where the episode was first observed, even if the units or ships move. Flags and numbers appear immediately. The heading collapses during the first three in-game days. Select an ongoing episode to see the heading again. For a pocket, the numbers beside the flags show divisions and manpower. In a naval battle, the numbers follow the flags from left to right. Sinkings appear below the fleet sizes. If no ship sank during the entire battle, **No ships sunk** appears when the battle ends. If the exact flag is unavailable, the player shows the country tag.

On the day the episode ends, the outcome appears beside the same icon. It stays on the map for 60 in-game hours, then fades out over the next 24 hours. If only part of an encircled force escapes, the label shows both the number of divisions that escaped and the estimated losses, marked `≈`. For a battle still in progress, the player shows only information available as of the current date.

For major cities, the map marks the moment control of the city province passes between countries at war. The threshold is 30% of the highest victory point value among the labelled cities on the map. Hide these markers under **Configure layers → Pockets, overruns, division losses, battles and city captures**.

In **Neon**, the layer is called **Pockets, overruns, division losses and naval battles**. Flags identify the participants. In a naval battle, ship counts and losses follow the flags from left to right. Hover over the marker to see the country names, what the icons mean and the figures.

Click the label or marker for a pocket, overrun, division loss or naval battle to open the episode in **Events** on the selected date. The buttons above the timeline jump to the first observation and the outcome. Each segment of the timeline opens an individual save. From here you can download that save, return to the map or copy a link that includes the date. Use the **Pockets**, **Overruns**, **Division losses** and **Naval battles** tabs to search the entire recording.

### Encirclements

The player looks for closed encirclements and areas the enemy has cut off from the main territory since the previous snapshot. Both require contact with the enemy and friendly divisions inside. For a closed ring, the player checks the enclosed area against the area of all the connected provinces on the campaign map. If the ring encloses only a fragment of a province, its garrison and the troops associated with it are excluded from the encirclement. Troops cut off by land may still receive supplies by sea. Neither the front merging thresholds nor the radius for assigning troops to fronts affects which units count as being in a pocket.

Each snapshot shows the forces inside on that date. **Fate of divisions** and the outcome cover every distinct unit in the pocket over the course of the encirclement, including later reinforcements. Restoring a land connection ends the episode. If the ring closes again after a breakout, the player creates a separate entry.

The estimated number of divisions destroyed is marked **≈**. These divisions disappeared from the army while encircled and never reappeared on the same branch. Saves do not always distinguish destruction from disbandment. For example, a unit's fate remains unknown if the gap exceeds 72 in-game hours or its disappearance coincides with capitulation. A drop in manpower inside a pocket is not enough to establish how many troops were permanently lost.

### Overruns

The double chevron marks the destruction of retreating divisions. No closed ring is required. The event card shows the combat hour from the journal. The timeline and map use that hour within the interval between saves. Opening the event takes you to the snapshot covering that hour. To see overruns in a campaign imported before database version 10, reimport its original saves.

Chronos groups one-sided overrun reports by hour, province and opposing sides. It counts each distinct report once across army journals and successive saves on the same branch. The flags identify the losing countries. Some reloads add overrun flags to many historical battles, even ones where the attackers took casualties. Chronos uses the first surviving version of a report. If the same save also contains newly flagged reports with attacker losses, Chronos requires two matching flagged copies of a one-sided report to count it as an overrun. A single copy can still provide evidence of division losses.

**Total in area** includes the overrun itself and other matched losses in the same or an adjacent province in the preceding 72 game hours. The closest subsequent overrun receives the estimate. The card identifies any direct losses already counted in a pocket.

### Division losses

**Division losses** lists likely destructions outside those summaries, including battles with no observed pocket and no nearby overrun. On front sheets × marks these estimates and ▲ marks direct overruns. Open the card to compare the reported losses on both sides with the last observed strength of the matching group. Select a division to see its last position. The date is the journal's combat hour. The save containing the first report may be later than the first snapshot after the battle. The exact time and mechanism of each disappearance remain unknown.

Chronos checks both sides of each report against nearby divisions whose IDs permanently disappear in that interval on that branch. It excludes apparent ID changes, capitulations and known pocket losses from the estimates. It compares gross equipment losses before recovery with the last inventory. The percentage is the sum of matching quantities by model revision divided by the larger of the two totals. It measures agreement, not the probability that the match is correct.

- Each candidate group must match manpower within 10%, or 5% for intervals longer than three days. Ordinary estimates require at least 85% equipment agreement. The thresholds tighten as inventories age. A direct overrun remains visible even when no particular division can be identified.
- For more than twelve local candidates Chronos tests individual units and the entire stack. It avoids choosing arbitrarily between near ties. When several groups fit, only unambiguous IDs can appear. For gaps longer than two weeks a partial match is insufficient.
- The same disappearing ID cannot explain two battles. A loss estimate never adds casualties or equipment to the campaign totals. Missing journals, prolonged battles and units raised and lost between saves can leave gaps.

### Naval battles

A naval battle counts as major if it involves at least 20 warships in total with at least three on each side, or if at least five ships sink. Convoys are excluded. Each pair of numbers follows the order of the sides in the label. The opening figures show the first known order of battle. Later snapshots add reinforcements as they join. Ships still on the way do not count yet. The outcome counts each participant once and lists sinkings separately based on the ship log. Click a sunken ship's name to open the snapshot recording its loss.

Save frequency limits the precision of dates. For a naval battle fought entirely between saves, the list of losses may be all that is known. A dash means there is no information on that side's forces. Neither the end of a recording nor a rollback counts as the end of a battle or the elimination of a pocket. To recalculate events for an older import, you can reimport the original archive with the same game profile.

## Division and equipment evolution

Open **Dossier → Evolution**. Choose a country, category and line of development. Countries from the lobby appear first, including those of players who left. Click the seat count to see who shared control of a country and when a player switched countries. Selecting a period takes you to its start. All dates refer to the current branch of the recording. A link copied from the player opens the same card.

The bar shows which saves contain observations of the version. Colour highlights changes from its predecessor. Click a row to compare two successive versions. The date buttons open the first and last saves showing the version in use. Search by version number or by battalion, company or module name. A filmstrip marks versions in the automatic selection. A manually edited movie can have its own set of scenes.

**Reconstruct designers** reads the original saves and checks the game and mod profile. The first pass through a long campaign can take several minutes. You can run it in advance from the command line. If the originals, dictionary or profile are unavailable, the player still shows the indexed information. The grid appears only when the composition and coordinates match. Special formations such as headquarters may lack positions in the standard division designer. They still have a list of components.

The displayed stats include bonuses in effect on the date shown. For a division that saw combat, this is its first confirmed battle. For other units, it is the first snapshot showing them in the field. The calculation accounts for the equipment actually issued and any shortages. The same [reconstruction limits](../web/movie/README.md#designers) apply in the movie.

### Exporting data for charts

The **SVG** button saves a static chart for the selected country and category using the current method of linking versions. Each row shows the observation period, combat use and scale of deployment or production. The first version lists its components. Subsequent versions list additions and removals. **From** identifies the predecessor. **Shared units** gives the number of divisions traced through both versions. Gaps in a bar mark gaps in observations. Short segments are widened to three pixels for readability.

Use `--charts DIRECTORY` to generate these SVGs for every country with data, including AI countries. The `players` directory contains charts for countries with periods of player control and `other` contains the rest. In batch mode, combat observations determine how division templates are related.

The **JSON** button exports all countries on the current branch. To process the data without a browser, set `REPLAY` to the imported campaign directory. The movie script is optional. By default, the program processes each branch separately and writes JSON to standard output. Use `--range FIRST LAST` in place of `--frame` to select a range on a single branch.

```bash
python -m replay.evolution "$REPLAY" -o history.json
python -m replay.evolution "$REPLAY" --frame 1 --details --plan "$PLAN" --seconds 108 --charts charts -o report.json
jq '.branches[] | {run, players, movie}' report.json
```

`--plan` reads `playerPeriods`, `playerCountries`, `camps`, `language` and the time budget for the first automatic designer chapter. `--seconds` changes only the selection for the video. `--language en` enables English labels. `--details` adds designer fields. After restoring the originals, use `--refresh --details` to recalculate. Derived data is stored in `$XDG_CACHE_HOME/hoi4-replay` or `~/.cache/hoi4-replay`.

The local API endpoint `GET /api/<id>/evolution/<frame>?lang=ru` returns one branch. Pass `details=ready` to use an existing calculation or `details=1` to run it if needed. Images from the local game installation are available to the interface and excluded from JSON files.

In `schema = 1`, each element of `branches` is self-contained.

| Field | How to read it |
|---|---|
| `first`, `last`, `frames` | Inclusive bounds and rows in the form `[save number, date, game hours]`. Zero hours elapse between snapshots with the same timestamp. |
| `players.seats`, `players.assignments` | Lobby seats by country as `[first, last, seats]` and local player IDs (`number`) with periods `[first, last, tag]`. For older imports, the player checks the original saves by hash using `hoi4-roster`. The list may be empty if data is missing. Player numbers are local to one recording. |
| `players.periods`, `players.source` | Verified intervals (`reviewed`) take precedence. An explicit list (`countries`) specifies countries for the entire range. Otherwise, the source is lobby observations (`lobby`) or `unknown`. The lobby may retain players who have left. A version's `player` field indicates whether its use overlapped a period of player control. To get figures for just that period, filter `samples` by save number. Co-op results are totals for the country. |
| `versions` | A dictionary keyed by `kind:country:camp period start:revision`. Each entry includes the `tag` of the country using the equipment, its `creator`, `model`, `revision`, `line`, `support`, `modules`, production data and `samples`. Every change of camp starts a new period, even a return to a previous camp. Sum by unique key. |
| `paths`, `fieldPaths` | Chains of keys from the root to each final version. A common ancestor appears in several chains. `previous`, `link` and `shared` describe continuity in combat or the lineage of equipment. For divisions, `fieldPrevious`, `transferred` and `fieldPaths` separately trace deployed units, including in peacetime. |
| `formation`, `effects`, `slots`, `stats`, `upgrades` | With `--details`, these fields provide the division grid and stats, effects applied, equipment slots, stats and upgrades. `missingFrames` lists snapshots where modifiers could not be read, if any. |
| `movie.picks` | Each short series has an `id` for the plan, `seconds` and `stages`. Each stage contains the keys of source versions combined into one column. All source versions remain in `versions`. |

`sampleFields` gives the column order for `samples`. In a snapshot, `fielded` is the number of deployed divisions. `combat` counts participating divisions or ships, tanks in units that fought, or aircraft in wings flying missions. For a version as a whole, `combat` counts distinct divisions or ships that fought. For tanks and aircraft it gives the peak. Do not sum peaks or counts of distinct participants over time. A missing observation or `null` does not establish that the value was zero.

`factories` counts factories or dockyards in use. `ic` estimates output up to the next snapshot using the rate at the start of the interval. `produced` and `converted` distinguish new production from conversions. If the split is unknown, `converted` is `null` and `produced` holds the total number of completed units, if known. `estimated` marks estimated counts. For ships, output is dated to the appearance of a new hull. Repairs, ships already present in the first snapshot and refits are excluded. Different models can be in production and in use at the same time. A model's presence in a stockpile alone does not establish that it saw service.

The history includes templates used by active units, designs on active production lines, new hulls and equipment with confirmed use. It retains brief observations, returns to earlier versions and revisions with identical components. `sameLayout` means that the chassis and module selection match, or that the battalions and companies match. Upgrade levels, positions and bonuses can still differ.

To find a template's predecessor, Chronos looks for the same divisions at an earlier in-game hour. If the template ID changed, at least two divisions must carry over and they must account for at least half of the units observed with the new version. For equipment, Chronos checks the creator and follows the chain of parent models in the save. A shared name or chassis alone does not link versions. Designs with no evidence of use or production can serve as intermediate links in the lineage.

## Comparing the economy, output and losses

Nine charts are available at the bottom left of the map and under **Dossier → Overview**. The top chart shows cumulative military output in IC. The middle row shows division manpower, the cost of ground equipment, the number of aircraft and the naval IC value of warships on the save date. The bottom row shows cumulative losses in the same four categories and in the same order.

Warships in service and warship losses use `owned_naval_ic` and `loss_naval_ic`. Convoys have separate metrics, `owned_convoy_ic` and `loss_convoy_ic`. The ship log confirms sinkings. To estimate replacement cost, Chronos uses prices available on that date, the modular hull with its installed equipment and data for ships of a similar class. Gaps reduce the reported coverage of the estimate. If there is no data source, the chart leaves a gap instead of drawing a line at zero.

Ground equipment includes stockpiles, equipment held by divisions and equipment already issued to the deployment queue. Aircraft totals combine stockpiles and air wings. Aircraft with no known price still count towards aircraft numbers and losses. You can also select the IC value of the air force and of aircraft lost in the chart menu. Moving a model between these locations leaves the total value unchanged as long as its price stays the same. Deployment plans, repeat training orders and market offers do not add to the total. When a country changes faction, its assets move with it. Losses and output accumulated during its previous membership stay with the former faction.

The player uses the model's last known production line price as of the save date. If no such price is available, it uses the base price from the campaign profile or an estimate based on similar models. Repricing a model can therefore change the total value of equipment on hand. Units without a price are excluded from IC totals and listed under **Estimate coverage**. The first time you open an older campaign, the player reads the equipment issued to the deployment queue from stored copies of the saves and caches the result. If the archive or parser is unavailable, the overview shows **IC excl. queue**.

Click **Charts** beside the number of selected metrics. You can select several charts, keep one chart across the whole panel or restore the **Core** set. After opening an individual chart, click the grid icon to return to the overview. Drag the top or right edge of the panel on the map to resize it. Drag the corner to change both dimensions at once. Double-click an edge to restore the original size.

In **Fronts** mode, the map shows series for the selected countries or factions. **Two camps** mode compares both camps. In the default mode, the player selects up to four factions with the highest peak values, including factions formed during the campaign. If there are fewer than two factions to compare, the player shows countries. If output data is missing, it uses manpower.

Click **180 d** in a chart header to change its time scale. The player remembers the scale separately for the map chart and the summary on the right. When you expand the summary, its scale carries over to **Charts**.

- **Relative** is the default. The chart shows the last 180 in-game days up to the current hour. Choose 7, 30, 90, 180 or 365 days, or enter your own value. The window moves smoothly as the replay advances. The vertical scale fits the visible values with a small margin. For a new front, the chart begins when data becomes available.
- **Absolute** shows the history from the campaign's first save to the current hour. The value axis starts at zero and extends below it for metrics with negative values. The line begins when the front appears.

Changing the period changes the visible range and the dates of the minimum and maximum values in the table. Cumulative metrics retain the entire preceding history, and the CSV includes all saves.

Open **Charts** (`2`), choose metrics and return to **Map** (`1` or `Esc`). The same chart stays at the bottom left with the selected series, period and point A. Selecting another country on the map changes the summary on the right while the chart on the left keeps your comparison. Click the chart to seek through the replay or `Shift`-click to move point A. Click the title to configure the chart or the down arrow to collapse it to a button.

Check the header to see whether you are looking at a single front, a country or a whole faction. A front shows where forces are deployed. To compare factories, national losses and stockpiles, switch to the whole country or faction. In **Charts**, you can add sides, choose a divisor, change the interval, jump to minimum and maximum values and save a CSV. Faction membership is taken on each save date. A country's figures overlap with its faction's. A dash means data is missing.

| Metric | What it means |
|---|---|
| Manpower, tanks and guns | Actual manpower and equipment in divisions. Template requirements, stockpiles, tank destroyers and other classes are available separately. |
| Civilian factories after trade | Operational factory levels plus receipts for resources and licences, minus payments. Trades within a faction cancel out. Consumer goods and other restrictions also affect how many factories are free. |
| Military factories, dockyards and construction | Daily output in IC from the line rates in the save. The share of an individual factory is estimated from the efficiency of its slot. For dockyards, a per-line average is available. |
| Cumulative IC | For each pair of consecutive snapshots, multiply the earlier rate by the elapsed in-game hours and divide by 24, then sum over the intervals. Changes during long intervals may be missed. Counters for completed items are shown separately. |
| Manpower and equipment losses | Saved counters and the increases observed over the recording. The same log on consecutive dates counts only once. Events before the first save or between widely spaced snapshots may be missing. |
| Ships | Current fleet composition, new hull IDs and model changes are counted separately. The game's construction reports sometimes include upgrades. |

[Detailed metric descriptions and SQL examples](../README.md#reading-the-data) · [SQLite schema](../parser/schema.sql) · [Formulas and series names](../web/src/metrics.ts)

## Archiving a campaign

For long-term storage, select **Archive campaign** in the library. Check the path to the original recording and the size of the files to be removed. The figure is the sum of the file sizes. The space actually freed depends on compression and shared disk blocks. Chronos checks each save's size and SHA-256 against the database, verifies the order of the snapshots and checks `SHA256SUMS` if present. If verification fails, the database and cache stay intact.

After verification, the original recording stays at its original path. The campaign directory retains the library entry, settings and compressed profile. Chronos removes its `campaign.sqlite` database, `saves.pack`, frames, charts and other files generated during import. Click **Restore** to rebuild them under the same campaign ID and verify the sequence of saves. Allow as much time and free space as for an import. While the entry is marked **Archived**, you cannot watch the replay or download individual saves through the player.

**Game and mod profile.** For new imports, Chronos stores compressed files in `profile/` for future analysis. These include the map and strategic regions, required scripts, flags, Russian and English localisations, the save field dictionary and version information. Each mod has its own layer. Identical layers across campaigns take up space only once on file systems that support hard links. On restoration, Chronos verifies the checksums and unpacks the profile into a temporary directory. Steam updates leave the stored profile unchanged. Keep the profile files local.

For older imports without a profile copy, Chronos checks the installation fingerprint before archiving. If it matches, Chronos saves the required files. If the installation has changed or is unavailable, it is best to postpone archiving. You can explicitly confirm cleanup without a profile copy. In that case, restoring the campaign will require putting the previous files back at their recorded paths.

**Recompress original** is off by default. For a `saves.tar.zst` recording with `SHA256SUMS` from the [Windows and Linux recorder](../README.md#recording-a-campaign), you can choose Zstd level 9 with a 512 MiB window. Chronos creates a temporary archive alongside the original. It replaces the original only if the new archive is smaller and the SHA-256 hashes of the entire decompressed tar streams match. Recompression is disabled if Chronos detects shared Btrfs blocks or hard links. To read the archive, use the updated player, `python3 hoi4-watch.py --verify /path/to/recording` or `zstd -dc --long=29 saves.tar.zst | tar -tf -`. After updating the project, rebuild the interface and parser with `./chronos --build`.

To back up an archived campaign, keep both the campaign directory from the library and the original recording, along with `SHA256SUMS` if present. The library entry stores the original path.

## Division supply

The selected front's summary and the `supply_ratio` row show each side's average supply status across its divisions on the snapshot date. Each division is weighted by its template's base demand, including line battalions, support companies and regimental companies. Chronos sums the demand met across divisions and divides it by their total demand. Every chart and bar uses a scale from 0 to 100%. The final snapshot retains its own value. The overview of manpower losses across all fronts omits this row.

In game version 1.20.2.1, supply status is the higher of two values. One depends on supplies carried by the division and the other on current deliveries. Only the first is saved. Divide `army_current_supply_ratio` (hours of supplies carried) by `SUPPLY_GRACE` and cap the result at 1. `max_supply` sets storage capacity and `supply_gain` affects replenishment. Full coverage is shown as 100%. For partial coverage, `≥` marks the lower bound with the selected weights. A dash means the inputs are unknown. This percentage does not measure route throughput. A country with no reserves may still be receiving supplies right now.

The player requests supply data in the background. Older recordings require an up-to-date `hoi4-parse` with `--division-supply`, the original binary saves or `saves.pack`, typed IDs, assignments and the saved `rules.gz`. To populate the cache in advance, run `python -B -m replay.front_supply "$REPLAY" "$REPLAY/campaign.sqlite" > /dev/null`. Set `CHRONOS_SUPPLY_CACHE` to override the cache location. Changing the radius redistributes forces and demand among the fronts and the group of unassigned units.

## Storage and verification

The library defaults to `$XDG_DATA_HOME/hoi4-replay` or `~/.local/share/hoi4-replay`. For each campaign available for playback, Chronos stores the `campaign.sqlite` index, downloadable snapshots in `saves.pack`, the profile, map, time series and frames. Loading a late save reads at most two compressed snapshots. Chronos does not unpack the entire campaign to disk. To make a backup, stop the server and copy the entire campaign directory. Keep the original recording archive separately if you plan to analyse it again. Campaign files may contain player data. The server listens only on `127.0.0.1`.

Run the following checks from the project root after the [first build](../README.md#first-run-on-linux). If you haven’t imported a campaign yet, configure the parser build directory with `cmake -S parser -B parser/build -DCMAKE_BUILD_TYPE=Release`. The tests use synthetic data by default. You can leave a shared player running.

```bash
cmake --build parser/build -j 4
ctest --test-dir parser/build --output-on-failure
python3 -m unittest discover -s tests
python3 -m unittest discover -s replay/tests
python3 -m unittest discover -s web/movie
cd web
pnpm build
pnpm test
```

Some tests need a browser or a local campaign. Run these from `web`.

- `CHROMIUM=/usr/bin/chromium pnpm test` also runs browser checks that use synthetic data. Adjust the path for your system.
- `REPLAY_INDEX=/path/to/campaign pnpm test campaign.spec.ts` checks the distribution of divisions, equipment and aircraft on every date at three assignment radii using an imported campaign.
- `REPLAY_URL=http://127.0.0.1:8642 pnpm test player.spec.ts` checks navigation, charts, transitions and downloads. It needs a running server with two reference recordings under the local IDs `1936-1941` and `1936-1937`. These recordings are kept outside the repository. Point `REPLAY_URL` at a separate port if you are testing a different library. Set `CHROMIUM` to your browser path or install the Playwright browser with `pnpm exec playwright install chromium`.
