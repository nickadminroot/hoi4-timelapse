# Chronos Studio · Europe

The main scene is a single continuous shot stretching from the Atlantic to Baku. After the map, you can add [animated campaign results](#campaign-results) for each camp and compare the two sides. The date, time, a short comment and nine charts sit over the ocean on the left, leaving the bottom edge of the map clear. During battles outside Europe, a second map fades in over the top five charts. The four loss charts remain visible. Both maps show the same in-game hour.

The studio uses the replay player’s Chronicle style, fonts, event markers and calculations. By default it produces a silent H.264 MP4 at 1920 × 1080 and 60 fps.

## Campaign analysis in PNG

After a standard import, click **Quick export** in the library. You do not need FFmpeg or a video render. There is no need to open the designer catalogue or identify players manually. The player saves PNGs, `images.json` and a local table of contents (`index.html`) in a new folder under `~/Documents/Chronos/Отчёты/`. Search the table of contents by country name in a sheet title, by the geographical name of a front or by section. Use the arrow keys to browse the sheets and click an image to zoom in. You can move the entire folder. The player saves each branch separately if it includes a war and spans more than one point in game time.

- **Overall statistics** include the camp comparison, the economy and the Hall of Fame. The player respects a saved anchor country if it fought on this branch. With no saved anchor it prefers the four-alliance report when the Axis, Allies, Comintern and Japan are active. The Allies can have Britain or the US as their economic leader. The fleet sheet puts the Allies opposite the Axis and Japan. This selection only affects the report. Other recordings use the war with the most casualties and the participant with the highest military output over the branch, measured in industrial cost (IC). Calculations use the actual time elapsed between saves. For recordings with bilateral relations, wars are grouped when they share participants fighting at the same time. The calculation takes the maximum of each directional counter, accounting for the war’s start date. If casualties are tied, the conflict with more participants takes precedence. Export leaves the player settings unchanged.
- **Player vs. player (PvP) fronts** require at least 168 consecutive in-game hours of confrontation and a battle in which human players’ divisions fought on both sides. Quiet days count as long as the line holds. Separate short engagements cannot be added together. AI-only fighting at either end of the period and an extra save for the final battle report do not extend the qualifying period. There is no manpower threshold, ranking of fronts or limit on the number of maps.
- **Automatic theatre sheets** group qualifying sectors that share the same original opponents and the same two reporting camps. Each sector contributes its distinct contact provinces during PvP periods. For each strategic region, take the smaller of the two province counts. Their sum must cover at least 20% of the smaller sector. If a province lacks a region, use its state. The strongest matches are combined first. Every sector on a sheet must share at least one region with all the others, so a chain of contacts cannot join distant wars. Sectors without usable geography or with changing camps remain separate. Each qualifying sector appears on one sheet. A shared pocket appears once, starting when its own sector first shows it. The player map, authored selections and films retain their existing front breakdown.
- **Encirclements and cut-offs** on front PNGs show the in-game flags and group composition on the indicated date. Where present, tank divisions appear in parentheses in both the encircled and destroyed counts. For encircled divisions the calculation uses the template at the time of the group snapshot. For destroyed divisions it uses the division’s last snapshot. Both PNGs and films count a division if at least one line battalion requires tanks, amphibious tanks or tank destroyers. Support companies, headquarters, towed anti-tank guns, self-propelled artillery and self-propelled anti-aircraft guns alone do not qualify.
- **Overruns** use one-sided reports from the battle journal. Repeated entries are counted once. When daily saves allow it, the event lists destroyed divisions and other losses in the same area over the preceding 72 hours separately. A nearby disappearance alone does not prove an overrun.
- **Group losses** are estimated from decreases in manpower and in the value of equipment issued to each division between consecutive saves during isolation. Both inventories are valued at the same day’s prices. Intervals with a change of owner or template are skipped. For destroyed divisions the estimate also includes the manpower and equipment remaining in the last save. Reinforcements can mask some losses. A ≥ sign marks partial data. If there are no observations, the sheet reads “Losses unknown”. These estimates are kept separate from the front’s total losses.
- **Players** are identified from the lobby in each save, taking signs of AI control into account. The filter checks for army groups and orders to account for a lag in the AI flag. The import schema stores anonymised `army_orders` counters. For older imports these are read once from the original saves if the recording is available. Players sharing a country in co-op get a single set of designs. A player who switches countries but keeps the same lobby slot retains the same quota.
- **Designers** use the original saved game profile and the game’s icons. Headquarters have their own grid dimensions. Export from the library folder directly. A symbolic link to a profile archive can fail validation and prevent recovery of the grids. The exporter checks for missing layouts and artwork before publishing the sheets. Designers show up to three division families, three tank families and three aircraft families per player. Division families are ranked by confirmed battle count. Several units or versions of one family in the same battle count as one battle. Equipment is ranked by newly produced units, with estimates from production lines where logs are insufficient. Each version must have been both produced and used. A tank must have been in a division in combat and an aircraft must have flown a combat mission. Starting stocks, imports alone, conversions, training and paper designs do not qualify. Ships require new hulls and participation in combat, with no separate quota.
- **Design evolution** groups edits to the original template and links equipment variants through their parents, including intermediate drafts. Only versions that saw use appear on the sheet. Within a family, the same hull with the same modules in the same slots appears once, even if the player later reverts to that build. Production and IC are summed, with conversions listed separately. Peak factory and vehicle counts are calculated by first summing simultaneous values at each save. Ships are counted by unique hull. The stats reflect the date the configuration first appeared. The quota places no limit on the number of upgrades. Long series continue on subsequent rows and sheets. Battle counts use active participants in recorded snapshots. If a battle ended between snapshots, country totals alone cannot identify which template fought in it.

To compare several factions, select [Multiple camps](../../replay/README.md#multiple-camps) in the player or set `"camps": "multi"` in the short plan for quick export. The overall comparison uses a ring chart to show each faction’s share of total military output in IC. The chart, sectors and rows with the leaders’ flags all show cumulative output on the same in-game date. Each sheet has room for 12 camps. The rest share a single sector so that every sheet accounts for the full total. Each camp’s sheet combines production by year and by type. The remaining sheets cover annual comparisons of output, losses and net balance, battle fleets (one sheet), the economy, front histories, designs and the Hall of Fame. The resource charts show only domestic production. Each branch uses only its own camps in the order of the overall table. A chart compares up to four camps. Searching `index.html` for a camp’s name shows its own sheet and the comparison pages that include it. In a scripted movie, annual comparisons and Industry show two camps by default. With `"camps": "multi"`, these chapters use the selected branch’s factions in the same order as the PNGs.

Annual charts show output above the dark zero line and losses below it. A red cross on a silhouette marks lost equipment. The bottom of the sheet shows output minus losses. Equipment sheets give the units once in the header. Column height represents cost in IC, or naval IC for ships. The numbers under the icons are unit counts. The overall output sheet gives totals in IC. On PNGs, icons and numbers for short segments sit outside the column.

To run the export directly, install the dependencies and Chromium as described in the [quick start](#quick-start). On Linux you can use the system Chromium. Quick export automatically accelerates map rendering when `vulkaninfo` is available and hardware WebGL works. Set `CHRONOS_GPU=software` to keep software rendering. Run these commands from `web/`, supplying the path to the campaign directory.

```bash
export REPLAY="$HOME/.local/share/hoi4-replay/CAMPAIGN_ID"
export OUT="$HOME/Documents/Chronos/Отчёты/My campaign/PNG"
node movie/render.mjs "$REPLAY" movie/report.json "$OUT" images
```

The [short plan](report.json) with `quick: true` covers one branch. To select a specific branch, set `scene.from` and `scene.to` within that branch. The plan can specify the anchor country (`camps`), language (`language`), player roster and list of fronts. For a report based on a movie, pass its `plan.json`. If the `frontHistory` chapter has a `fronts` list, each entry gets its own overview sheet. The order, names, periods and sectors come from the script. This also applies to theatres with several lines when `quick: true`. Without a list, quick export shows all qualifying PvP fronts. The following commands generate a full report, then update two chapters in the same directory.

```bash
export PLAN="$HOME/Documents/Chronos/Сценарии/My campaign/plan.json"
node movie/render.mjs "$REPLAY" "$PLAN" "$OUT" images all 2
node movie/render.mjs "$REPLAY" "$PLAN" "$OUT" images 2,4 2
```

- PNGs are numbered consecutively in table of contents order, starting with `001`, `002`, `003` and so on. Each sheet gets its own number, even when a chapter spans several sheets. To rebuild selected chapters, use the movie chapter numbers from the `chapter` field in `images.json`. The exporter skips chapter 1, the map. The first `finale` entry is chapter 2. If the number of sheets in a chapter changes, the exporter updates subsequent PNG filenames and the links in the table of contents.
- Each PNG is limited to 20 MB (20 000 000 bytes). The exporter first applies lossless compression to larger sheets. If the file is still too large, it scales the image down proportionally and checks again. The same limit applies to existing sheets during a selective rebuild. The table of contents and `images.json` record the final dimensions.
- The default density of `2` produces a standard chart 3840 pixels wide. For a quick check, use `images all 1`. The exporter scales both axes of large sheets equally to keep the image within about 48 megapixels, with neither side exceeding 16 000 pixels. Use a separate directory for a different plan or language.
- Stage mini-maps show the front line and territorial control on each indicated date at the same scale and within the same bounds. The colours and numbers of successive front lines on the overview map match the manpower table. If there are more than 20 encirclements, cut-offs and overruns, separate maps appear above the corresponding columns of the list. Each map shows up to 14 episodes in order of onset. The background and front line are from the first day in the group of episodes. Each row gives the date and composition of the force involved.
- If a front has more than 36 episodes spanning several months, separate stage sheets follow the overview. Years with more than 18 episodes are split into half-years. The same rule can split a half-year into quarters and a quarter into months. Each stage map retains up to three dated front lines. Encirclements, cut-offs and overruns are numbered consecutively, with their maps next to the list. Each episode appears in full on the sheet for the stage in which it began, even if it ended later.
- A triangle marks an overrun. The entry gives the number of divisions and the manpower loss recorded in the journal. **Total in area** includes the overrun and estimated nearby losses within the selected interval. A separate note identifies divisions already counted in an encirclement.
- On a continuous stretch of the front, the last save of one stage serves as the starting point for the next. Battles, damage and losses are counted afresh from that save. You can sum battles and losses across stages. Exclude the overview and avoid counting losses from the encirclement list a second time. Overall totals are computed before the figures on the sheets are rounded.
- Averages for manpower, equipment quantities and costs, guns, armoured vehicles and aircraft are weighted by the duration of the intervals between saves. Supply is also weighted by division demand. Average daily losses and damage dealt are calculated from the increases over the period and the number of in-game days on the line. Gaps between PvP episodes are excluded and repeated hours add no time. Both sides share a scale on each chart. The lower charts show cumulative losses. New imports store damage in `front-damage-v1.gz`. For older imports it is reconstructed from the database and frames. When sectors are combined, damage is summed once per side for each interval. Simultaneous battles count only once towards the theatre’s duration. The movie keeps a seven-day window for losses. Front summaries derive equipment counts and costs by model from the divisions and wings involved. Lost unit counts use the same write-offs and the same shares for each front as the IC calculation. Fractional shares are summed before rounding the label.
- Designer pages show versions side by side, with in-game positions, modules, icons and stats for each column. If the game installation has changed, the studio checks the player’s saved catalogue for the same profile, snapshot and language, verifying revisions and dates.
- Subsequent runs use the local cache. Selecting chapters on the first run lets you skip unnecessary calculations. Updates to the database, campaign rules, analysis plan or calculation code change the cache key. The cache for designer graphics is checked separately.

## Strategic bombing and raids

Add `{"compare":"bombing","seconds":38,"title":"Strategic bombing and raids"}` after Industry. Allow 18 seconds for the attack overview and 20 seconds for the downtime charts. When only one page has data, use its duration. Quick export includes the corresponding sheets automatically. Use the widths of the ribbons to compare industrial damage between attackers and countries controlling the sites. Both ends use the same construction IC scale. The coloured strip divides the total among civilian factories, military factories and dockyards. The region ranking shows up to six of the affected air regions. The lower diagram counts completed operations of all types, including non-air raids. Symbols show the outcome of each attempt. Large groups use a stacked bar. The counts do not enter the IC total.

* For two consecutive saves on the same branch, measure the drop in health as `100 × (previous healthy levels − current healthy levels) + previous partial health − current partial health`. One full level is 100 health points. Count positive losses only, at unchanged installed level and controller. Multiply the drop divided by 100 by construction IC per level. The base cost must be consistent across the campaign's non-conversion orders in the period or present on that state's matching repair line. Skip unknown prices. The estimate measures lost health at reconstruction cost. Repair IC actually allocated appears in Construction. Industry shows all damaged capacity, hatched within the existing bars. The percentage divides damaged facility-hours by total capacity-hours in the same period.
* Match the affected controller to positive building damage received in the same air region and save interval. Region attribution requires an unambiguous state-to-region mapping. Also consider successful nuclear operations at their target state. Count a drop once even if both journals record an attack. A source is identified only when the evidence points to a single attacker. Keep joint and unidentified attacks separate. Collapse small destinations and origins into the residual group without dropping their values.
* The air journal records damage to many types of sites together. It cannot identify the exact cause of every drop. Combat and sabotage can coincide with bombing. Repairs completed between saves can hide part of a strike. Exclude airfields, infrastructure, railways and other non-industrial buildings from the industrial comparison. The player and movie use archived campaign prices and regional boundaries.

The second page follows the six countries with the most offline facility-hours after their first observed industrial damage coinciding with an attack. Each country’s lines begin at its first such observation. On each save, divide the number of damaged levels by all installed levels of the same type on territory under that country’s control. Use whole levels before occupation, subject transfers, trade and other capacity adjustments. This differs from the national capacity estimates on the map and annual bars. Each peak gives its own date and the numerator and denominator from that save. No sites or missing health means a gap. Mark successful nuclear strikes by date. Changes in control and construction can change a share as well as repairs. Damage from all causes is included after the start, even on dates with no new attack. The charts measure observed downtime and do not attribute it all to air action.

Resolved raids appear automatically at the logged hour. To direct a raid into an inset, include `raid-ATTACKER-ID-FRAME` in its events. This suppresses the automatic main-map duplicate. The `lowerRight` slot can carry an additional map during simultaneous actions. Check that the inset leaves other outcomes visible. Use the `hold` parameter to adjust the time a result remains readable.

## Lend-Lease

Quick export includes this sheet automatically if deliveries to any recipient were worth at least 1% of its military output in IC in any year shown. For a movie, add the chapter `{"compare":"lendLease","title":"Lend-Lease between factions","seconds":14}` to `finale`. Each direction of delivery gets its own page. On the left, the height of each coloured segment represents IC, the numbers on it show unit counts and the percentage below the year gives the share of the recipient’s output. On the right, a pie chart breaks down IC by type over the entire period.

On the annual `production` charts, each transfer moves both cost and unit counts from one side to the other exactly once. Each delivery is deducted from the sender and added to the recipient in the year it was observed. Camp membership is determined at that save. Aid within a camp is skipped. Country and factory production figures retain their original meaning. On the recipient’s chart, the sender’s colour marks deliveries, their share of the recipient’s own losses and the difference between the two. Drawing on the previous year’s stocks can give a negative contribution even when the overall balance is positive. IC sets the scale for all columns.

- **Diplomacy.** In `lend_lease_to_allies_history`, an `ic_given` entry and the matching `ic_received` entry describe a single delivery. Its value is the increase in the highest total recorded so far. Quantities and models are reconstructed from the agreement’s `total_delivered`. If IC history is unavailable, the models can provide the cost. For an agreement that ended between saves, only the total cost may be known. In that case it appears only on the overall chart. Equipment awaiting shipment and fuel are excluded.
- **Origion.** `replay/origion_lend_lease.py` handles the `allies_ll` decision mechanics separately. The global log stored under the United Kingdom defines deliveries to the Soviet camp only when the mod’s distinctive counters are present. The increase in the aggregate counter gives the quantity, including simultaneous shipments. Pricing uses revisions of the relevant type held by the recipient and in the senders’ stockpiles. If both samples are available, the one closest in quantity to the recorded delivery is used. A standard game without this log uses diplomacy.
- **Losses.** The calculation attributes a share of the owner’s already recorded losses to deliveries. For ground equipment it matches received revisions against the loss log. For aircraft it estimates the decrease in these models in stockpiles and wings, taking new deliveries into account. The estimate cannot exceed either the owner’s recorded losses by role or the number of delivered units yet to be counted as lost. The game provides no exact identifier for an individual transferred item. Both the allocation of losses and their valuation at model prices are estimates.

The first save of the branch establishes the opening balance. If you select a time range, earlier deliveries count only towards the remaining stock. For an older database, Chronos reads the same fields from the recording on the first run and leaves the import unchanged. Without the original saves, the history cannot be recovered for an old index.

## Language and aircraft

The [sample movie](example.json) and the [command-line PNG example](report.json) use `"language": "en"` at the root of the plan. Set `"language": "ru"` for Russian. Plans without a language still default to Russian. Quick export from the player follows the selected interface language. The studio takes UI translations from the player’s dictionary and in-game names from the campaign dictionary. The language controls dates, number formatting, automatic captions and the labels for narration and subtitle tracks. If matching game and mod files are unavailable for an older campaign, the original in-game names are retained.

Each country’s name reflects its last active government in the recording, including changes to its cosmetic tag and autonomy status. You can set camp names and colours for a specific campaign. For example, place `camp-names.json` containing `{"GER":{"F:A":"Axis","F:B":"Allies"}}` next to `campaign.json` in the replay directory to set the labels when `GER` is the anchor country. With the same anchor, `camp-colors.json` containing `{"GER":{"F:B":"USA"}}` takes the second camp’s colour from the US in-game palette. For multiple camps, add a `multi` section to the same files using the codes from the overall table in descending order of output, for example `{"multi":{"F:M1":"Axis","F:M2":"Allies"}}` for labels. After a rollback, numbering still covers the entire recording. The player and quick export use these settings. Explicit `scene.legend` and `colors` in a movie script take precedence.

For automatic labels, omit `legend`, the city name after its number, `front.title` or the `label` for each side. Supply custom labels, comments, narration text and voice recordings in the desired language. Use a separate output directory for each language version of the movie.

In the timelapse’s left panel, the line height and the number beside it both show IC on three charts. Military output and equipment losses are cumulative. “Ground equipment · IC” shows the current replacement cost of equipment in divisions, in stockpiles and already issued for deployment (`owned_ground_ic`). “Equipment lost · IC” uses `loss_ground_ic`. On the aircraft and warship charts, the line height represents cost and the adjacent number shows the unit count. The cumulative number of warships lost uses the same events as naval IC. Each sinking counts once and convoys are excluded. `owned_aircraft` adds aircraft in wings and stockpiles, while `loss_aircraft` shows cumulative losses. The `week_aircraft` row compares losses on both sides over seven in-game days. For the IC cost of losses in a custom summary, use `week_air_ic` and `loss_air_ic`.

## Quick start

[Import the recording](../../replay/README.md#new-campaign-and-mods). Use the replay directory containing `campaign.json`, `meta.gz`, `atlas.gz` and `frames/`. Run the commands from `web/` on Linux. The full workflow requires Python 3.14+, Node.js 24+, pnpm, FFmpeg with libx264 or h264_nvenc, and ffprobe. The UI dependencies include the fonts. For in-game icons and blueprints in the designers, install Pillow with DDS support in the same Python environment the studio uses. Run `cmake --build parser/build --target hoi4-parse hoi4-inspect` from the project root to enable reading positions and modules from the original saves. The replay server can stay off.

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
export REPLAY="$HOME/.local/share/hoi4-replay/CAMPAIGN_ID"
export STORY="$HOME/Documents/Chronos/Сценарии/My campaign"
export FILM="$HOME/Videos/Chronos/My campaign"
mkdir -p "$STORY/director" "$FILM"
git init -b main "$STORY"
cp -n movie/example.json "$STORY/plan.json"
git -C "$STORY" add plan.json
git -C "$STORY" commit -m 'Initial plan'
ln -s "$STORY/plan.json" "$FILM/plan.json"
node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/stills" preview 0,0.5,1
```

Each campaign has its own local Git repository in `$STORY`. The plan lives at its root. Keep commentary, analysis, small tables and selected reference frames in `director/`. Save each revision in a separate commit. Run `git -C "$STORY" log --oneline -- plan.json` to see the history. When working on an existing project, use its `plan.json`.

Keep clips, music, bulk previews and exports in `$FILM`. For assembly, `plan.json` in the video directory is a symlink to the original. After clearing the video directory, simply recreate the directory and the link. Edit the original in `$STORY`.

The [example](example.json) uses the first five snapshots of the standard map, compares two camps and shows an inset of East Africa. Replace the tags, dates and coordinates for your campaign. To show an entire single-branch recording with automatic side selection, all you need is `{"scene":{"seconds":300}}`.

## Map scene

Set `scene` at the top level, along with optional `fps`, [`resolution`](#4k-export), `camps` and `colors`. The fields below belong to `scene`.

| Field | Description |
| --- | --- |
| `seconds` | Duration of the map in seconds, excluding the final chapters. |
| `from`, `to` | First and last saves, inclusive, numbered from 1. The default is the entire campaign. After a rollback, choose a range within a single branch. |
| `pace` | Pairs of `[fraction of scene, save number]` between the start and end. Within each segment, time advances in proportion to in-game hours. Repeating a save number at consecutive points creates a pause. To give viewers time to read the result at the last save, reach it a little before the movie ends. |
| `view` | Fixed camera `[x, y, zoom]` from the player link. The initial position `[3014, 591, 1.565]` works for Europe on the standard map. You can set a different view for a modded map. |
| `title` | First chapter title in the MP4 metadata. No title appears on screen. |
| `chapters` | Optional `[second, title]` pairs for additional MP4 chapter marks within the map. Place them in increasing order after zero and before the end of the scene. Assembly writes the markers without cutting the clip or changing the map clock. |
| `comments` | `[save number, text, seconds on screen, offset, heading]`. Only the first two fields are required. A single-line heading replaces the in-game date and clock for the duration of the comment. While the map is paused, you can use it to give the date of the match or a result announced by the organisers after the last save. The underlying timeline stays the same. The offset is in seconds of movie time relative to the in-game event. For example, `-1.5` shows the comment a second and a half early and `2` shows it two seconds late. The text appears below the date, then fades out to free up space. Up to four lines fit at a time. Insert `\n` for exact line breaks. Otherwise the studio wraps the text automatically. |
| `rosters` | Team rosters in the free space to the right of the left column. Give each team its own page in an array of `{start, end, title, countries}` objects. `start` and `end` are in seconds on the movie timeline. The optional `title` is a single-line team name. Each `countries` entry contains the country tag `tag`, a short country name `name`, the main player’s nickname `player` and a list of additional players sharing the country in `generals`. English rosters label one additional player **COOP** and several **COOPS**. Use `generals: []` when the main player plays alone. Names come from the local plan and flags match the current in-game date. A long nickname for the main player can wrap after a hyphen or underscore. The space check accounts for the heading and wrapped lines. Schedule roster pages and insets in the same area at different times. |
| `industry` | [Industry labels at capitals](../../replay/README.md#industry-at-capitals) on the main map and insets. Enabled by default. Set to `false` to hide them in this scene. An arrow appears during conversions between civilian and military factories. The number of factories converted in the current run appears above a right-pointing arrow or to the right of a downward arrow. Industry figures move aside to make room for events and front manpower labels. If even the total will not fit, the label is temporarily hidden. |
| `cities` | A list of entries of the form `[id]` or `[id, name, dx, dy]`. Offsets are in pixels. A negative `dx` puts the label on the left. Earlier cities take priority if labels overlap. An empty name leaves only the capture marker and flag. |
| `legend` | One to four chart series in display order. Keys are country tags, faction codes or camp codes. Values are their short names. In camp mode the main map and insets also colour combatants outside this selection. Flags beside the clock identify other sides on visible fronts. |
| `plotScale` | Chart scale. The default is `{"mode":"relative","days":180}`. `{"mode":"absolute"}` shows history from the start of the campaign and includes zero on the vertical axis. |

The studio calculates the time of each save from `pace`, adds the offsets to the comment times and sorts the comments by start time. Each comment ends when the next one begins. An offset leaves map playback, battle times, markers and insets unchanged. Each comment must start within the scene.

### Intermediate map frames

If you know what happened between consecutive saves, you can define intermediate steps for the movie in `scene.reconstruction`. These steps apply to the main map and insets. The player, event log, original saves and final calculations retain their original data. This example uses placeholder IDs for an interval of more than 60 in-game hours.

```json
{
  "reconstruction": [
    {
      "after": 42,
      "steps": [
        { "hours": 12, "soldiers": { "F:M1": 250000 } },
        { "hours": 35 },
        { "hours": 36, "diplomacy": true, "provinces": [123, 124] },
        { "hours": 60, "provinces": [125] }
      ]
    }
  ]
}
```

`after` identifies the earlier save. `hours` counts whole in-game hours from that save. Values must increase strictly and fall inside the interval on a single branch. In `provinces`, list the land provinces that take on the controller and owner recorded in the next save at this step. Each province can appear only once. All remaining transitions finish at the later save. An entry containing only `hours` holds the previous position until the next movement begins. `diplomacy` switches to the new list of wars. `soldiers` sets points on the left-hand manpower chart for selected codes from `legend`.

To place a marker within the interval, set `marker.hours` relative to `marker.frame`. For an inset with explicit bounds, set `fromHours` relative to `from` and `toHours` relative to `to`. If you know the hour an episode ended, `resultLeadHours` specifies how many in-game hours before the save recording the outcome to show that outcome. It must remain between the same two saves. `hold` is still measured in seconds of movie time.

### Multiplayer analysis

The [multiplayer director skill](../../skills/hoi4-mp-director/SKILL.md) helps you connect players’ decisions to their consequences. For example, after a redeployment, show who occupied the vacated sector and how long the reserves took to arrive. Use the first comment to give the match format, mod, date played and server. Allow time to understand the camps’ line-ups, preparations and production orders. Run the map at a steady pace or slow it down once as preparations give way to full-scale war. Adjust comment timing to give viewers time to read. A short comment below the date needs only one idea. The map can show the scale of the decision.

The [save reference](../../skills/hoi4-mp-director/references/saves.md) explains how to check country control, co-op play, production, air missions and reinforcements. Run the commands below from the **project root**. You need the original recording for the lobby data. Both tools work with a campaign you have already imported.

```bash
cmake -S parser -B parser/build -DCMAKE_BUILD_TYPE=Release
cmake --build parser/build --target hoi4-roster --parallel 2
python web/movie/roster.py "$REPLAY" --language en --csv "$STORY/director/orders.csv" > "$STORY/director/lobby.md"
python -m replay.movie_matchups "$REPLAY" 1 5 > "$STORY/director/pairs.jsonl"
```

The `--language` flag selects English (`en`) or Russian (`ru`, the default) for the Markdown report. CSV columns stay the same. `roster.py` checks each save against the database and assigns anonymous numbers to lobby slots in the output. Use `--recording` to specify another path to the original recording and `--tag` to add a country without a lobby slot. The lobby may still list players who have left. If the mod marks AI-controlled countries, check the conditions for granting the idea and how often it is granted, then pass its ID via `--bot-idea`. A spike in orders just before the idea appears warrants a manual check. Keep the reports local.

`movie_matchups` estimates each side’s ground equipment losses in IC for battles between one country on each side. The example counts reports that first appeared after save 1 and up to and including save 5. `reports` gives the number of reports included and `unpriced` the number excluded for incomplete pricing. `ground_ic` contains each country’s own losses at replacement cost. The calculation excludes duplicate reports, battles involving several countries on either side, aircraft and records of recovered equipment. It does not measure the contribution of allied air support separately.

### Factions and camps

For [two camps](../../replay/README.md#two-camps), the studio reads the campaign setting. Set `"camps": "GER"` to fix the anchor country for the movie. `F:A` is its camp and `F:B` its opponents. On the main map and insets, only countries at war with at least one opponent on that date take the camp’s colour. Members at peace remain in the statistics. Wars outside the camps keep their own colours, with flags for visible local fronts next to the clock. Their forces and losses are counted separately. `"camps": false` enables in-game factions. Without an explicit legend the studio uses the two camps or up to three of the largest factions by manpower in the scene’s last save. If no factions exist, it uses countries.

Colours follow the country or faction leader on the date of the frame. You can override individual colours for the movie with `"colors": {"F:A":"#706f60", "F:B":"#7298dc"}`.

Charts follow the same order as in the [player overview](../../replay/README.md#comparing-the-economy-output-and-losses). The top charts show cumulative military output, manpower, ground equipment in IC, aircraft and warships. Below them are cumulative losses of manpower, equipment, aircraft and ships. With a relative scale the time window moves as the game progresses. It includes any available history from before the scene began. Data gaps and branch boundaries appear as breaks in the lines. Numbers follow the line ends. When points get close together, the labels move apart and short strokes connect them to their points. A dash indicates missing data.

## Insets and events

Use `scout.py` to find episodes, coordinates and save numbers. Each line of output is a separate JSON object. Use `--language en` to search for cities by their English names in `labels-en.gz`. The default is `ru`. If an older import has only `labels.gz`, the search uses the original names. Province IDs work in either language.

```bash
python movie/scout.py "$REPLAY" --kind naval_battle --kind pocket_siege --kind overrun > "$FILM/events.jsonl"
python movie/scout.py "$REPLAY" --language en --place Paris --place 587 --first 1 --last 5 \
    --view 2880 531 5 > "$FILM/sector.jsonl"
```

`place` gives the city ID and coordinates. `control` records changes in the controlling country. Check why territory changed hands before writing a comment. [Pockets, overruns and naval battles](../../replay/README.md#pockets-overruns-and-naval-battles) have an `episodeKey` and `x`, `y` coordinates. Copy the entire key because battle numbers can repeat.

In `scene.insets`, give each inset its own camera `view` and one way to set its timing. Substitute values from your campaign.

```json
{
  "insets": [
    { "track": 12, "view": [3425, 1230, 2.35] },
    { "from": 75, "to": 96, "view": [4613, 843, 1.1], "cities": [[7014]] },
    {
      "event": "sea-57-812-63",
      "view": [4910, 810, 1.6],
      "events": [{ "key": "sea-57-812-63", "hold": 4 }]
    }
  ],
  "events": [{ "key": "ring-51-284", "offset": [-240, -110] }]
}
```

- `track` opens the map when a front appears and restores the charts after its last observation. Use the persistent `fronts[].track` from a snapshot.
- `from` and `to` set the start and return manually by save number.
- `event` opens the map when a battle begins. Its icon is added automatically. To customise the label, include the same key in the inset’s `events`.

`slot` sets the inset position. You can switch cameras in sequence in one slot. Insets that overlap in time must occupy different slots.

| `slot` | Size at 1080p | Position |
| --- | --- | --- |
| `top` (default) | 308 × 447 | Replaces the five upper charts |
| `bottom` | 308 × 356 | Replaces the four lower charts |
| `upperLeft` | 384 × 556 | On the left of the main map, next to the legend |
| `lowerLeft` | 384 × 474 | On the left of the main map, below `upperLeft` |

Using `upperLeft` and `lowerLeft` together keeps all nine charts in place. Before rendering, check that both camera views leave important parts of the main map visible. The inset fades in over 0.48 seconds and takes just as long to fade out. It stays on screen for at least three seconds if there is enough of the movie left. A battle result can extend the display time.

To switch cameras at an exact boundary, set `"clip": true` together with `from` and `to`. The next inset in the same slot can open at that same `to` save. If this is the scene’s last save, the inset stays on screen during the final pause. Check the time available to read markers with `audit`, since `clip` cuts them short too.

`scene.events` displays episodes on the main map and `insets[].events` on the corresponding inset map. Each object requires a `key`. `offset` sets the preferred label offset from the event location, `sides` supplies shorter side names in their original order and `hold` sets how many seconds to display the confirmed outcome. Each episode appears on one map.

White strokes converge once when the event appears. The icon stays at the location of the first observation. For a naval battle, the composition row shows the participating ships and the sinkings row shows confirmed losses in the same order. For a pocket, check `samples[].ring` to see whether the ring closed, look for reinforcements and review the final `roster`. Units cut off on the coast may still be able to retreat through a port. If the episode is unresolved, no outcome is assumed.

In the label `7 (4 arm.) div.`, four of the seven divisions have a line tank battalion. For divisions still inside the pocket, the studio checks their templates on the snapshot date. For losses, including likely cut-offs between saves, it uses each division’s last snapshot before it disappeared. For divisions that escaped, it uses the first snapshot outside the pocket. Parentheses are omitted when the count is zero or the composition is ambiguous.

### Required episodes involving losses of player divisions

Set `playerPeriods` at the root of the plan, for example `{"AAA":[[1,25],[44,220]],"BBB":[[14,110]]}`. Each interval includes both boundary snapshots and confirms that at least one human controlled the country. The `playerCountries` list for ranking eligibility and the `playerFronts` list for direct PvP sectors serve other purposes. For older imports you can build the inventory from indexed positions and IDs. The original replay stays unchanged.

```bash
python movie/pockets.py "$REPLAY" "$STORY/plan.json" > "$FILM/pockets.json"
```

Cross-check `summary`, `review`, `events`, `superseded` and `continuedBy`. Distinguish a closed ring, a cut-off inland or on the coast, and a likely cut-off between snapshots. Do not count divisions still in an unresolved pocket as confirmed losses. Copy `pocketEvents` from the inventory to the root of the plan. Place each `required` key exactly once across `scene.events` and `scene.insets[].events`. Plan for simultaneous episodes in different areas of the map and insets. Offset individual labels where they overlap. Regenerate the inventory if the source intervals, set of events or recording changes.

```bash
node movie/render.mjs "$REPLAY" "$STORY/plan.json" "$FILM/audit" audit
python movie/pockets.py "$REPLAY" "$STORY/plan.json" --audit "$FILM/pockets.json" \
  --visibility "$FILM/audit/001.json" --min-seconds 3 > "$FILM/coverage.json"
```

Without `--visibility`, the audit checks all required keys, the data source, intervals and duplicates. With it, the audit also checks the longest uninterrupted period for which the final numbers are visible in `resultSpans`. Adjust `--min-seconds` to the amount of text. The example checks for three seconds. The `spans` log also includes time before the outcome, so total duration alone is insufficient. Inspect reference frames where several labels appear at once.

### Custom markers

For decisions outside the battle log, you can add a marker directly to `scene.events` or to an inset’s `events`. Adapt this example’s placeholder data to your map.

```json
{
  "key": "cue-reserves",
  "marker": { "frame": 42, "province": 123, "tag": "AAA", "icon": "division", "text": "12 divisions" },
  "hold": 4
}
```

Supply a unique `key` starting with `cue-`, a save number, province ID, country tag, [icon](../src/symbols.ts) and one line of text in the movie’s language. Here `hold` sets the marker’s full duration in seconds and defaults to 4. If the text will not fit, the flag and icon remain. You can use `offset`. To open an inset with a marker, put its `key` in `event` and the marker itself in the same inset’s `events`. The studio excludes it from the campaign log and loss calculations. Check readability with `audit` and in `preview` frames.

## Front summary

`scene.front` replaces the overall charts with a comparison for as long as the selected front exists. List the persistent `tracks`, including sectors created by a split. A local `id` is valid only within a single snapshot. Combining sectors for a movie leaves the original campaign analysis intact.

```json
{
  "front": {
    "title": "Southern sector",
    "tracks": [12, 37],
    "primary": "soldiers",
    "rows": ["field_artillery", "tanks", "planes", "supply_ratio", "week_casualties", "week_ground_ic", "week_aircraft"],
    "chart": "loss_charts",
    "chartScale": {"mode": "relative", "days": 180},
    "sides": [
      {"tag": "FRA", "label": "France", "near": [2860, 525]},
      {"tag": "GER", "label": "Germany"}
    ]
  }
}
```

`primary`, `rows`, `chart` and `chartScale` are optional. To customise the summary, open [front settings](../../replay/README.md#front-summary) in the player and click **For video**. Paste the copied fields inside `front`. `rows` specifies up to ten rows. Use `[]` to leave just the large headline number. `week_*` denotes losses over seven in-game days. On rows marked `↓`, a longer bar means lower losses. `≈` marks an estimate.

`loss_charts` shows three cumulative loss charts side by side. You can specify a single metric such as `front_losses` or turn charts off with `"chart": false`. `chartScale` uses the same fields as `plotScale`. For a combined front, shares are based on the combined forces and each air region is counted once. A closed sector’s cumulative losses are retained if the sides and branch match.

The coalition of the country identified by `tag` on the snapshot date determines the side. For an exact selection, set `codes`, for example `["F:A"]`. `near` specifies a preferred point near the troops. The manpower label follows the visible section of the line and covers the entire selected front.

### Troops in an area

In `scene.plot`, specify up to three country tags from the legend. The manpower chart replaces the top chart or appears below the front summary. When using `plot`, set `front.chart` explicitly to enable the front’s own charts.

`plotArea` is a short name for the area. `plotView` is a rectangle `[x,y,z]` that defaults to `view`. As with `soldiers` in `scout.py --view`, the calculation sums `stacks[][5]` by the unit’s country. Distances from the centre are limited to `960/z` and `450/z` in atlas coordinates. Units without a province are excluded. A division leaving the area does not by itself indicate a loss.

## Campaign results

In two-camp mode, add `finale` to the root of the plan. Each entry creates a separate MP4 chapter. You choose the order, titles and duration. The calculation requires Python 3.12 or later, the replay database and at least two snapshots from the same branch with different in-game dates.

```json
{
  "finale": [
    {"side":"F:A", "title":"Axis", "seconds":16},
    {"side":"F:B", "title":"Allies", "seconds":16},
    {"compare":"production", "category":"all", "title":"Output and losses", "seconds":14},
    {"compare":"production", "category":"air", "title":"Aircraft", "seconds":14},
    {"compare":"production", "category":"tanks", "title":"Armoured vehicles", "seconds":14},
    {"compare":"production", "category":"general", "title":"Other equipment", "seconds":14},
    {"compare":"casualties", "title":"Casualties", "seconds":14},
    {"compare":"navalProduction", "title":"Ships and convoys by year", "seconds":14},
    {"compare":"naval", "title":"Battle fleets", "seconds":18},
    {"compare":"industry", "title":"Industry", "seconds":13},
    {"compare":"bombing", "title":"Strategic bombing and raids", "seconds":38},
    {"compare":"construction", "title":"Construction IC", "seconds":13},
    {"compare":"resources", "title":"Resource production", "seconds":10},
    {"compare":"trade", "title":"Resource consumption and trade balance", "seconds":24},
    {"compare":"fuel", "title":"Fuel", "seconds":13},
    {"compare":"fronts", "title":"Casualties by front", "seconds":9, "fronts":[[12,"North"],[37,"South"]]},
    {"compare":"frontHistory", "title":"Fronts", "seconds":24, "fronts":[[12,"North"],[37,"South"]]},
    {"compare":"honours", "title":"Hall of Fame", "seconds":50}
  ]
}
```

`seconds` stretches or compresses the chapter animation. A standard camp chapter lasts 16 seconds, split equally between production by year and production by type. Quick export places these two pages side by side on one sheet.

### Overview based on quick export

Set `quick: true` and `camps: "multi"` in the movie plan. The studio uses the same participants as the PNG quick export and, by default, the same list of PvP fronts. Supply an explicit `finale` list with durations in `seconds`. Keep `scene` with the recording range and set `resolution: "1080p"`, `fps: 60` or the values for your project. To render a separate clip for each chapter, run this command from `web`.

```bash
node movie/render.mjs "$REPLAY" "$PLAN" "$WORK/clips" finale
```

Start with `compare: "camps"` followed by one `side` chapter per alliance you want to compare, in display order. The movie uses that selection for the comparison, annual charts, Lend-Lease, fleet and economy, including when you render a single clip. If you omit `scene.legend`, the map charts use the same selection. The map retains independent local wars. The selection does not change when a member starts contributing to its alliance. See [camp membership](../../replay/README.md#multiple-camps).

Then add the annual comparisons, fleet and economy. Allow 18 seconds for `naval`, 10 seconds for `resources` and 24 seconds for `trade`. Use a `frontHistory` chapter for the fronts. Its `fronts` field lets you select, order and combine sectors for the movie and its static report. Close the main overview with `honours`.

For assembly, set `resolution` and `fps` in `$WORK/plan.json` and list the `finale` chapters in `shots` in clip order. Run `python3 movie/assemble.py "$WORK" "$WORK/film.mp4"`. During assembly, each front in `frontHistory` gets its own MP4 chapter marker.

### Production, losses and net balance

A contribution or combat loss chart starts at the first nonzero value for any country shown. The ring chart, table and lines use the same date. Annual loss charts begin with the first such year. If output and losses share an axis, the earlier of the two starting points determines the start of the chart. Subsequent quiet periods remain visible. Campaign totals are preserved.

The movie shows metric names, units and legends. The static sheets also explain log coverage, cost estimates and data reconstruction. Both formats use the same calculation rules and handle gaps in the same way.

For `production` without a `category`, allow 56 seconds for all four comparisons. To show all six annual charts in a single chapter, omit `side` and `compare`, allow 84 seconds and add time for fronts if needed. The old keys `aircraft`, `equipment` and `navalLoss` open the combined comparisons with output. Remove duplicate chapters from older plans.

Output extends upwards and losses downwards. The lower chart subtracts each type’s annual losses from its output. Positive changes stack above zero and negative changes below. Opposing changes remain visible even when the net result is zero. Each comparison uses the same cost scale for output, losses and net balance. On a mixed column, a small horizontal tick marks the total in IC. The total for the period appears at the bottom.

The `all` summary gives totals in IC. In the three detailed comparisons and the fleet charts, the numbers show unit counts. Segment labels show unit counts, either next to the icon or in a callout. When a closed Lend-Lease agreement leaves a recorded cost without model counts, the overall chart shows that transfer separately with a question mark and an IC label. The sender keeps the known equipment segments at their recorded costs. A short line marks the total after the deduction. The balance includes the debit on the negative side and the recipient's credit on the positive side. Transfers from older stocks can also leave a negative contribution for a known type. In the net balance, the sign indicates the change in unit count. It can be negative even with a positive balance in IC if more cheap vehicles were lost than expensive ones were built. Cost includes work on unfinished orders. The balance includes observed cross-camp Lend-Lease. It excludes other stock transfers and gains from captured equipment.

In camp overviews, the ring chart, table and lines are recalculated for the same in-game date. The static sheet shows the entire period and the final breakdown.

- On “Production by year”, all totals are in IC. The inner ring and flags on the columns show each country’s contribution. The outer ring distinguishes the years.
- On “Production by type”, the lines, shares and sector areas are based on IC. The table and ring show the number of units produced.

### Battle fleets

The four-alliance quick export uses the three-fleet layout described below. Other `naval` chapters default to two fleets, one on each side of the silhouettes. With multiple factions, the studio excludes the Comintern and selects the two largest fleets by combined naval IC of surviving and sunk ships. It uses the order of the faction list. To select and order the sides explicitly, set `"navalSides": ["F:M1", "F:M2"]` in this chapter.

To compare a fleet against two opponents, supply three distinct codes. If the Allies are `F:M2`, the Axis `F:M1` and Japan `F:M4`, use `{"compare":"naval","title":"Battle fleets","seconds":21,"navalSides":["F:M2","F:M1","F:M4"]}`. For each ship class, two rows face the Allies, each with its own figures. The Axis appear above Japan. When history is incomplete, hatching covers only recorded sinkings. Any discrepancy in the balance appears separately. The participants in the other chapters, including the annual balance of ships and convoys, stay the same.

The starting fleet comes from the first save of the selected period. Construction counts new hulls. Refitting a ship preserves its ID. For deliveries to allies, the studio checks the design in the dockyard queue and the increase in the construction counter. Ships belonging to countries that joined later and transfers from outside the camp appear below the main table. Classes follow a fixed order, independent of naval IC. Destroyers come first, followed by light cruisers, heavy cruisers, battlecruisers, battleships and carriers. Submarines and convoys occupy the last two rows. The convoy row shares the ship scale and contributes to the totals. In the “All classes” row, the combined bar divides total known naval IC between the selected fleets. The middle tick marks 50%. The left fleet faces the other fleets together. Each fleet’s red hatching shows its share spent on ships and convoys that sank. A label inside the hatching gives the loss in IC when it fits. Its starting and final counts come from the transport pools on the corresponding dates. The construction counters and sinking logs supply deliveries and losses. Convoys have no individual ship IDs. The annual `navalProduction` chart also includes them.

The studio checks missing hulls against the sinking log and the final fleet roster to distinguish losses of starting and newly built ships from losses of reinforcements. The coloured part of the bar shows the cost of surviving ships and hatching shows the cost of sunk ships. All classes share a naval IC scale. If the log and snapshots disagree, the table shows all confirmed losses and the actual final fleet. A dash indicates an unknown value. If only the cost of sinkings is known, the hatched bar still appears and ≥ marks the lower bound.

### Economy

Each chart shows up to four factions together. With four factions the construction and fuel tables use a single header row. Up to five countries fit under each side’s total. `navalSides` has no effect on the participants in the economy chapters.

- `industry` shows three annual bar charts for available civilian factories, military factories and dockyards. Each camp has one column per year. Segments with flags show each country’s contribution. Each interval between saves uses the capacity and camp membership at the start of the interval. Intervals spanning 1 January are split by in-game hour. Each country’s contribution is divided by the duration of the part of the year shown, including any time before the country joined the camp. The total above the column is rounded after summation.
- `construction` shows IC invested in construction and lists repairs separately. The disappearance of a queue entry alone does not prove that construction finished.
- `resources` shows daily domestic production and the date of each side’s peak. Eight resources fit on the first screen. If there is an odd number of charts, the last one spans the full row. This chapter omits the comparison of imports and domestic production.
- `trade` puts up to four alliances on one sheet or screen. Read down a column to compare consumption, external contracts and net civilian factories on the same dates. The top chart shows direct allocations to the production queues. For each material with positive demand, calculate the unmet share across the members on that date. Discard materials short by fewer than 50 units. Use the largest remaining share to shade the interval up to the next save. Below 10% the background stays white. The colour runs from yellow at 10% to red at 30% and above.
- On the middle chart, the thickness of each band is the delivered amount of one material. Sales extend up and purchases extend down. Internal contracts are excluded on both sides, even during a change of membership. Each factory plot uses the same symmetric scale. The three numbers under it are civilian factories earned from exports, factories paid for imports and their difference. Count `lent_cic` independently of delivery. The film advances all three plots with the same clock. The PNG weights the factory readings by observed in-game hours between saves.
- `fuel` compares stockpiles, inflow and consumption over time. Distinguish the amount in storage, the storage capacity and the daily change.

### Designers

Create a [separate video](#overview-based-on-quick-export) with its own `plan.json`, clips directory and table of contents. Copy the recording settings, `scene` and periods of player control from the main script. In the supplementary video’s `finale`, keep only `designs` chapters. Numbering starts with the first series. Quick export still includes the designers alongside the other PNG sheets.

```json
{
  "finale": [
    {"compare":"designs", "title":"Division templates and equipment", "seconds":108}
  ]
}
```

For separate MP4 chapter markers, give each series its own chapter with a single ID in `series`. In a long quick export series, the table shifts when the fourth version appears, keeping the previous two versions in view for comparison.

The [full history in the player](../../replay/README.md#division-and-equipment-evolution) and the movie use the same observations. The `designs.series` list is intended for short comparisons. For reports covering all players, use `python -m replay.evolution "$REPLAY" --details -o "$WORK/history.json"`. Add `--plan "$PLAN" --range "$FIRST" "$LAST"` to apply the verified periods of player control and the movie’s start and end points.

Without `series`, automatic selection uses the chapter duration in `seconds` as the time available for reading. The default is 108 seconds. The studio first discards temporary templates and designs with insufficient evidence. It keeps up to three representative configurations per design history. Division stages must share units that took part in battle. When periods of player control are known, there must be evidence for each stage during one of those periods. The studio compares peak use, cumulative output and hull count, each relative to the leader in its category. `prominence` is the largest of these shares. The 5% threshold applies only to automatic selection. Priority goes to series that show changes over time, followed by diversity of camps and countries. Slots go to divisions, tanks, aircraft and ships in turn, with one series per country in each category. The next series must fit entirely within the remaining time. Use `series` to select manually.

For precise control, add one `compare: designs` chapter to the supplementary plan, generate the catalogue and replace `series` in the plan with IDs from `designs.series[].id` in display order. From the project root, set `PLAN` to the script path and `WORK` to the output directory. In this example `FIRST` and `LAST` identify the first and last saves of the scene.

```bash
python -B -m replay.movie_stats "$REPLAY/campaign.sqlite" "$(jq -r '.camps // empty' "$PLAN")" \
  "$FIRST" "$LAST" "$REPLAY" "$PLAN" | jq '.designs | del(.art)' > "$WORK/catalog.json"
```

Use the same anchor tag as the renderer. If the plan omits camps, replace the `jq` substitution with the tag from `camps.json`. Divide the selection into divisions, tanks, aircraft and ships. A series lasts `6 + 3 × number of versions` seconds. For example, three versions of a division take 15 seconds and two aircraft models take 12. A template requires participation in battle. Equipment requires construction, production or confirmed use. Exclude temporary saves from the designer. Check the variant designer, manufacturer and period of human control separately.

On the division page, line battalions appear on the left, support companies on the right and regimental companies at the bottom. Positions come from the snapshot of that revision’s first battle. The equipment designer shows installed modules, empty slots on the hull or airframe and saved upgrade levels. Periods of use appear on the left and the calculation date on the right of each column. For divisions this is the first confirmed battle. For equipment it is the first confirmed appearance of the selected model in the series.

Below the designer, the number of completed units of this version appears next to total output in `IC` for the same period. A note at the bottom explains the precision of the data. The studio calculates peak factory count and peak number of vehicles in combat separately.

- For tanks and aircraft, the studio compares the increase in the country’s cumulative production in `country_reports.equipment_production` with the production lines active at the start of the interval. If only one line produced that class, the studio uses the increase in the report. For several lines, it estimates output from each line’s rate, unit cost and change in work in progress. The campaign’s `rules.gz` determines class membership. A flame tank can appear in two reports but counts only once towards the output of its model.
- Switching models never transfers unfinished work to another vehicle. Repairs are excluded. If a line switched to conversion, new vehicles (`produced`) and conversions (`converted`) appear separately. IC output includes both operations. On older imports the studio reconstructs `is_converting` from the originals on the first run and caches the result by save hash. If originals are unavailable, “Completed” includes all completed operations and the breakdown remains unknown. A dash means the studio could not determine output.
- For ships, “New ships” counts new hulls between snapshots. The starting fleet, repairs and changes of model during refits do not increase the count. Naval IC may already have gone into an unfinished design.

Each column corresponds to `stage.first` on its branch. The studio checks the country and completed research in the index against the original save and the rules for the campaign profile. Both parser tools, `hoi4-parse` and `hoi4-inspect`, are required. `stage.effects` lets you inspect the snapshot number, active sources of modifiers and individual combat multipliers. To verify selected series, compare `effects.frame`, the division’s `formation.frame` and `first`. Some modifiers may be missing if the original, rules or fields are unavailable. Do not carry them over from another date.

- For each country, the calculation includes active ideas, appointed advisers, leader traits, decisions still in effect and available dynamic modifiers. For doctrines it uses the actual choices, number of rewards already earned and completed stages. Research in progress and progress towards the next reward add no bonus.
- The studio first calculates stats for the specific model using the chassis, modules, upgrades, applicable equipment modifiers and the design company bonus saved with the model. Estimates for ships and aircraft also include applicable service branch effects for units in that country’s service. If a standard production line is running on that date, the studio takes its price without applying discounts twice. Repair and conversion lines are excluded.
- For a division, the studio recalculates stats for the models actually issued on the day of the battle. Their contribution depends on the mix of models and shortages of each equipment type. Battalion and support company effects include their impact on other units in the same template. The table shows template stats on the calculation date and an estimate based on issued equipment. Manpower is shown at full strength. Hit points and organization are maximum values with the available modifiers applied. The current values for the divisions that fought remain in the data for verification. If a maximum is unknown, the studio leaves it unknown even when a current value is available.
- Army-wide and unit-specific combat multipliers appear separately. The forces in a particular battle, opponent, commander, terrain, weather and course of the operation affect the actual in-game result. The designer’s reconstruction does not model those conditions. The main player also provides aggregate base stats for comparison.

To display recognisable modules and blueprints, the studio uses local GFX and GUI files from the verified game and mod profile. Keep textures and the generated catalogue containing `art` out of Git. The studio uses generic symbols if the profile or Pillow is unavailable. Before releasing a video, check a reference frame for each type and restore the matching profile if in-game icons are missing. Avoid substituting files from an unrelated newer version of the game.

### Hall of Fame

The final chapter, `honours`, gives two independent summaries covering `scene.from` through `scene.to` on a single branch. Use the first and last snapshots for the entire campaign. Each summary opens with a ring chart, a contribution table and a time series, followed by countries in descending order of efficiency. Allow 10 seconds for the contribution page and another 10 seconds per 10 table rows. For example, 50 seconds is enough for 14 participants on land and 6 in the air. The centre of the ring shows the combined share of player countries that qualified. A gold arc marks them on the outer edge. The ring, rankings and shares in the table change with the save date. The lines on the right show a single observed metric in absolute terms, either casualties inflicted on the enemy before the air adjustment or the cost in IC of aircraft shot down. The full contribution formula includes other components as well. At the end, the values in the ring and table match the final sheet.

You can set `playerCountries`, `playerMinShare` and `botMinShare` at the root of the plan.

```json
{
  "playerCountries": ["GER", "ENG", "SOV", "SWE"],
  "playerMinShare": 0.005,
  "botMinShare": 0.03
}
```

The sole selection criterion is a country’s share of total contribution in the relevant type of combat. The default threshold is 0.5% for a player and 3% for a bot. A country exactly at the threshold qualifies. Shares are calculated separately for land and air, each time relative to all countries. The number of places is unlimited. Force size, number of battles and duration of participation do not affect eligibility. Hidden shares remain in “Others”. Changing the filter preserves each country’s index. The overall camp list includes participants who qualified in at least one category. When a country switches camps, its previous output and losses stay with its former side. The Hall of Fame compares countries over the entire period, including separate wars and periods of AI control.

`playerCountries` takes precedence. The `replay.movie_pvp` command populates it from the verified roster, including countries without direct PvP fronts. If the list is missing, a new import uses occupied lobby slots from `player_seats` without player names. Co-op produces a single row. A slot can remain occupied after a disconnect. For an older import, the studio knows only the recording country and the participants in `playerFronts`. Supply a verified list of tags for an accurate roster in such a movie.

#### Land contribution

Each country’s contribution is the sum of half its share of enemy casualties inflicted and half its share of the cost of enemy ground equipment destroyed. The estimate of direct damage by aircraft is excluded. The table shows enemy and own losses before adjustments. Casualties are measured in people and combat equipment losses at replacement cost in IC.

“Average army” shows the time-weighted number of troops and the replacement cost in IC of equipment issued to field divisions. Reserves away from the front count. Stockpiles and the training queue are excluded. Divide `soldierDays` and `icDays` by `days` over the same intervals as the land index. If equipment prices are missing or no interval qualifies, the equipment cell shows a dash. The film and PNG tables use the same calculation.

- Casualties come from increases in war counters for each pair of countries. The snapshot at the start of the period establishes the baseline. Duplicate reports, temporary decreases in a counter and changes in the order of sides do not generate new losses.
- The IC calculation uses the owner’s combat write-offs from the overall loss calculation, reconstructing them from unique reports when the log is missing. It excludes attrition, exercises and logistics. To allocate losses among opponents, the studio first uses equipment prices from the reports. In a joint battle it estimates shares from casualties for each pair of countries in the interval, splitting them equally if those figures are missing. It allocates the remainder by casualties, then by observed strength damage, then by reports. Total credit cannot exceed the owner’s write-offs. If the opponent is unknown, the loss counts only against the owner.
- For each direction of combat, the calculation subtracts the share of losses given by the report’s `air_factor`. It weights reports by casualties for manpower and by IC for equipment. Applying this share to equipment is an estimate. Increases in `air_str` and `ground_str` from ongoing battles help when a report is missing. They refine the aircraft share without counting the losses themselves twice.

#### Air adjustment

The calculation takes into account both ends of the interval, the strategic region containing the battle province and allied wings on active missions. It uses `superiority` for air superiority and interception, and `effective_planes` for close air support. For each of these two forms of support, `a` and `b` are the opposing sides’ strengths over the region. The typical scale `m` is the median nonzero combined strength across regions and snapshots in the period. The advantage multiplier is `1 + k × |a − b| / (a + b + m)`. With zero forces it is 1. For air superiority, `k` is the absolute value of `ENEMY_AIR_SUPERIORITY_IMPACT`. For close air support it comes from `AIR_SUPPORT_BASE` in the campaign profile.

The calculation multiplies the two factors, taking the reciprocal of each factor for which the enemy has the advantage. To calculate the index, divide land damage by the square root of the geometric mean of the multipliers at the two ends of the interval. Under enemy air superiority (red air), the same damage inflicted on land earns more credit and own losses incur a smaller penalty. Friendly air superiority (green air) has the opposite effect. If the region, combat contact or required parameters are missing, the indirect adjustment is neutral. `Δ air` shows the change in index points after both adjustments relative to the original exchange of losses. This is an estimate based on available snapshots. The save cannot show how the same battle would have played out without air power.

#### Air contribution

For each outcome, the calculation takes the country’s share of the total for that outcome. Aircraft, damage to divisions and damage to buildings use different units. The weights determine how much each outcome contributes to the final score.

| Air combat outcome | Weight |
| --- | ---: |
| Enemy aircraft shot down in air combat | 50% |
| Damage to divisions | 38% |
| Damage to buildings | 5% |
| Damage to ships | 2% |
| Trucks | 2.5% |
| Trains | 2% |
| Railway guns | 0.5% |

Only the `enemy` side of the air log is used for contribution. Kills count only under `air_combat`. Anti-aircraft fire and enemy accidents earn no kills. A country’s own aircraft losses include all causes. The Transport column sums the last three rows. If a category has no results for the entire period, the remaining weights are normalised to 100%. This also applies to land categories. The weights and index coefficients are parameters of the Chronos model. Even a small air force can gain a noticeable advantage by accounting for a large share of damage to a rare target category.

The air contribution ring shows the number of aircraft shot down beside the percentage. In the efficiency table, “On mission” shows the average number of aircraft. “Kills, IC” and the line on the right of the contribution page use the cost to the owners of replacing the aircraft shot down. “Lost, IC” includes the cost of the country’s own losses from all causes. The estimate uses the same prices by wing and class as the annual balance. Damage to other targets remains in the units used by the game log.

To estimate kills, the studio matches opposing `air_combat` entries for the same interval, region and aircraft class. Total kills and losses must match. If one country accounts for one whole side of the exchange, all the other countries’ kills are aircraft from that country and vice versa. When several allocations are possible, the studio uses `air_victories` entries for enemy wing losses in the victor’s log (`enemy`, `receiver.type=4`). For older imports it reads the same entries from the original saves for the relevant regions only. At the boundary between two snapshots, only the increase counts. Each entry must fit within both counters. The remainder counts only when there is a unique allocation. Without confirmation, IC totals remain incomplete. Changes to labels and lines leave contribution and index values unchanged.

#### Efficiency index

For each metric, `D` is the share of damage dealt, `L` the share of own losses and `F` the share of resources committed, weighted by in-game time. The formula gives a score from 0 to 200 points. An even exchange with output proportional to the resources committed scores 100. Country size alone earns no points.

```text
index = 100 × (0.65 × 2D / (D + L) + 0.35 × 2D / (D + F))
```

The formula appears at the top right of the efficiency pages. On the land page the top line shows the score before adjustment. The bottom line adds `Δ air` from the table to the mean of the available manpower and equipment (IC) scores. The delta is the final index minus the original index, in points. A negative delta lowers the score. Never add it again to an already adjusted index. On the air page the numerators use air contribution.

For land combat, the studio calculates the index separately for manpower and IC after the air adjustment and then averages the available components. Within each component, both sides of the exchange are divided by total damage dealt. The resources are person-days and IC-days of the field army over intervals in which the country suffered losses or dealt damage. For air combat, `D` is air contribution, `L` the share of aircraft lost and `F` the share of aircraft-days on active missions, excluding training. Force size is integrated over consecutive snapshots, accounting for the time between them. The table shows average strength over the intervals included.

The game’s regional log sometimes reports negative damage to divisions. `air_damage` preserves the sign of this field. Aircraft losses and other targets are checked separately. The short sortie history provides a second source of damage data. The importer counts positive hits by the country’s own wings (`friend`, `sender.type=2`) and subtracts hits already counted at snapshot boundaries. `air_strikes` stores their totals. For each interval, country and region, `air_impact` takes the greater of confirmed hits and the regional total, with a floor of zero. The dossier and ranking use the same calculation. This preserves hits in intervals with a negative total while counting a strike confirmed by both sources only once.

The importer accepts signed corrections in historical slots. For each interval it checks the total and causes together for each aircraft class on each side. If they disagree, fall below zero or contain fractional aircraft, it skips that record. A decrease in another target counter affects only that target. The revised counters form the next baseline, even when the game carries a correction into a monthly or annual slot. A malformed queue still requires a new baseline. Reimport older recordings to recover records skipped by the previous parser.

An asterisk marks an air index computed from incomplete logs. The formula uses the available observations without extrapolation. Missing losses or damage can move the index in either direction. A dash remains when there are no aircraft-days or neither contribution nor losses are recorded. Missing equipment prices still preclude a land index. Infrequent saves can miss some short battles and sorties. The replay directory stores an observation cache in `combat-observations-v1-*.gz`. Changing the player roster or thresholds recalculates the tables without parsing saves again.

### Front history

In `frontHistory`, the rectangular map, date and charts share an in-game timeline. The camera covers the full path of the front line over the selected period. At the end of each episode, the summary pauses at the front’s last snapshot. “Ongoing” means the front still exists at `scene.to`.

- **Forces.** The percentages show each side’s share of total manpower on the current date. At the end, each side’s peak manpower appears beside the chart. The peaks can fall on different dates. “Equipment · IC” gives the total cost of ground equipment issued. Guns, armoured vehicles and aircraft are shown in units. “Armour” includes all tank chassis variants, including tank destroyers, self-propelled guns, self-propelled anti-aircraft guns, flame tanks and amphibious vehicles. “Guns” excludes self-propelled guns. Counts and IC use the same models issued to divisions. Vehicles with unknown prices count towards the number of units. Cost in IC determines bar lengths, ratios and line heights. If the price is missing, the unit count for that equipment type remains visible.
- **Supply across divisions.** Above weekly losses, each side has its own chart and value for that date. Both scales run from 0 to 100%. Each division is weighted by its template’s base supply need. The last values remain visible during the final pause. The `fronts` summary contains only casualties. `supply_ratio` is also available in `scene.front`. See [what ≥ means](../../replay/README.md#division-supply).
- **Damage dealt.** A similar comparison below the map shows ground damage to organization and strength over the last 168 in-game hours. The player measures increases in the enemy’s counters in observed battles. Infrequent snapshots can miss some battles.
- **Losses in 7 days.** The numbers and charts at the edges show each side’s own losses over the last 168 in-game hours from all causes covered. For ground equipment, both the number and the chart use `week_ground_ic`. As in the player, the side with lower losses gets more space on a bar marked `↓`. The weekly window ends at the snapshot time, even if part of the week predates the scene.
- **Cumulative losses.** The figures above the three lower charts show casualties, the cost of ground equipment lost in IC and the number of aircraft lost. For ground equipment, the number and the curve show the increase in `loss_ground_ic` over the selected front intervals. The PNG total matches the last frame. The daily average is the unrounded total divided by the number of in-game days covered by the displayed intervals. If the price is unknown, the IC row shows a dash. Aircraft curves, scales and ratios use IC, while the labels give unit counts. Beneath each chart is the ratio of losses on the left to losses on the right. The ratio is omitted if the denominator is zero, a value is missing or only a lower bound is known. Each metric has a fixed scale starting at zero, shared by both sides.

To select fronts, the studio examines all fronts between `scene.from` and `scene.to`, including completed campaigns and wars outside the camps. It ranks them on four measures, combining both sides for each. The first two are peak simultaneous manpower and peak simultaneous cost of division equipment in IC. The other two are cumulative casualties and cumulative equipment losses in IC. The studio takes up to five leaders from each list with a result of at least 5% of the maximum in that category, then removes duplicates.

Closed fronts come first in order of their last snapshot, followed by ongoing fronts. Ties on the same date are ordered by increasing total casualties. The sides in a separate war keep their own names and colours. Camp flags identify up to three leading participants, each accounting for at least 6% of that side’s person-hours on the front. For a single snapshot, the calculation uses manpower at that snapshot. A country’s flag appears from its first participation.

`seconds` sets the duration of the whole chapter. At 12 seconds per front, the animation runs for 7.25 seconds and leaves about three seconds to read the results. Set `fronts` for a fixed selection, order and short names. This list replaces automatic selection. If every front has a name, the assembler adds a separate MP4 chapter marker at the start of each summary. The entire comparison remains a single clip.

```json
{
  "compare": "frontHistory",
  "title": "Results by front",
  "seconds": 24,
  "fronts": [[12, "North"], [[37, 41], "South"]]
}
```

Here, lines 37 and 41 share one map, 12 seconds and one MP4 chapter marker. Group only sectors with the same pair of sides. Each number can appear only once. The camera covers the paths of both lines. Forces and equipment costs on each date are summed across active sectors. Supply is calculated from the combined needs of the divisions. Battle counts and cumulative losses retain the contributions of sectors that have already closed. Weekly losses and damage for the group include events from the selected periods within the last 168 in-game hours. When no sector is shown, the charts leave a gap.

#### Theatre with a fixed area

By default, a front defines its own theatre for the lifetime of its line. For a series of landings or short battles, you can give them a common area and period. In `frontHistory`, supply an object in place of a number or array of numbers. Keep the same `fronts` list in the assembly plan for the MP4 chapter markers.

```json
{
  "compare": "frontHistory",
  "title": "Campaigns",
  "seconds": 24,
  "fronts": [
    [12, "North"],
    [{"tracks": [37, 41], "regions": [5], "states": [19, 20], "from": 100, "to": 190, "radius": 1000}, "South"]
  ]
}
```

- `tracks` specifies sectors with a single pair of sides. Each sector keeps its own dates, lines, battles and losses. `from` and `to` are inclusive save numbers within the scene. They default to the first and last selected contacts. You can extend the period in either direction.
- `regions` lists strategic region IDs and `states` lists state IDs. One list is sufficient. The calculation uses the union of their land provinces. Distance to the area is measured to its nearest point and is zero inside it.
- At each save, each division is assigned to the closest of the eligible front lines and its side’s theatre areas. Ordinary lines retain the import’s restrictions on movement over land. Distance to an area is independent of continent and land connections. For divisions, `radius` sets the maximum distance in game kilometres. The default is 1,000 inclusive. Air wings are assigned to the line or area nearest their base, with no range limit. Ties favour a line, then the first theatre in the list.
- Each unit counts once, together with its issued equipment and supply. Fronts outside the frame also affect assignments. Total theatre forces include the active sectors and all other units assigned to the theatre. “In contact, div.” shows only divisions on the line of contact. Counters above the map include pockets and land cut-offs, including episodes that have ended. The map itself shows the advance of spearheads, the flanks catching up and changes of control between saves.
- Between contacts, forces are recalculated at each save. Cumulative combat figures are retained and the weekly window advances with the in-game clock, hour by hour. Several lines can be active on the same map at once.

For a movie with `quick: true`, an explicit `playerFronts` field in the plan lets you include verified short episodes. Keep at least one interval with players for each selected number. Quick export of static sheets retains individual fronts and its own seven-day threshold.

The automatic name comes from states along the line. Time and values are interpolated between saves. If the front already existed at the first snapshot of the excerpt, losses and battles accumulated by that snapshot are subtracted. Otherwise, counting starts when the front appears. For an ordinary front, the chart line ends after the last contact. A single snapshot appears as a point.

### Player vs. player fronts

From the project root, apply the [campaign roster](#multiplayer-analysis) to a plan with a `frontHistory` chapter. This check requires the original saves to build the roster and data on land battle participants in the import. Save the result separately from the original plan.

```bash
python -m replay.movie_pvp "$REPLAY" "$STORY/director/orders.csv" "$FILM/plan.json" > "$FILM/pvp.json"
```

Before rendering, check for players changing seats or leaving. If the verified AI marker appears late, add `--away TAG 35 42` to the command, substituting the tag and inclusive bounds of the uncertain interval. You can repeat this option. An unknown slot, an absent country or an AI marker excludes the country at that snapshot. Several people playing the same country count together.

- The country must have troops on the front within 1,000 in-game km. Each continuous period with players present on both sides must include at least one battle in which their divisions fought each other. For volunteers, the check uses the division owner. Proximity, camp membership and two separate battles against the AI are insufficient. Widely spaced saves can miss a battle.
- At the start of the segment, battles against the AI alone are skipped until the first direct clash. If the segment ends with battles against the AI alone, one snapshot is retained to close the battle while both sides are still present. The segment ends when all players on one side leave. Charts show a gap between segments. Weekly values are hidden as long as an excluded snapshot falls within the last 168 in-game hours.
- The new plan’s `playerFronts` field gives eligible periods by `track` number. Automatic selection by scale considers only these periods. Explicit `fronts` lists retain qualifying fronts in their original order. The duration of `frontHistory` is reduced in proportion to the number of pages remaining. If the scene range or participants change, repeat the selection using the original plan.
- The summary and table add up increases in losses for each selected segment, including both endpoints. For a front already open when the scene starts, the original rule of subtracting the first snapshot applies. Flags are chosen from player countries that met in battle. Forces, damage and losses cover all units on the front on those dates, including allied support troops.

### Reading the figures

- `scene.from` and `scene.to` set the period. The axis marks the boundaries of partial years. If a country switches sides, its cumulative contribution stays with its former side.
- Output in IC is estimated from military factory production lines. The daily output rate at a snapshot applies until the next snapshot. Intervals spanning New Year are split by in-game hour. For aircraft, the calculation uses the role recorded by air wings when it is unambiguous for the model. Otherwise it uses the design type.
- Annual losses are assigned according to the snapshot that closes the observation interval. Midnight on 1 January closes December. If the year changes between snapshots, losses for the interval go to the year in which it ends. A dash indicates missing data. Gaps in logs and unknown prices are handled separately for counts and cost. Incomplete loss records can understate losses and overstate the net balance. A note below the chart explains the issue.
- Country casualties come from increases in war counters for each pair of opposing countries. Previous losses at the first snapshot are excluded. After a counter drops, only growth beyond its previous maximum counts.
- The number of completed units is checked against cumulative country counters and daily queues for ground equipment and aircraft in the original saves. The daily breakdown is accepted if it matches the increase across all roles over the same period. An unfinished day is excluded. Repeated observations of the same day count once. Conversions and repairs are excluded from new vehicle production.
- Ground losses come from owners’ logs, unique battle reports and supply write-offs. A country’s stale log can persist after updates stop. To identify recipients of new battle reports, the studio checks `combat_data_index` references in the original save and verifies the reference count. For ongoing battles, it checks write-offs already counted. For trains and trucks in an open supply record, only the increase counts.
- The air log gives total losses by cause, including aircraft with unknown prices. Damage received from `strategic_air` and wing composition help identify the aircraft type. New imports store these records in `air_receipts`. For older imports, the studio reads the original recording and caches verified data separately from the replay. When only the role is known, the studio brings production and losses for that group to a common level of detail for the year and camp in question. Reuse of a tag by another country is checked separately from gaps in the log.
- Losses by front come from land battle logs and estimates for battles with no final report. All fronts in the `fronts` comparison share a scale. Their sum can differ from country totals.
- The “Equipment · IC” row under Forces shows the replacement cost of equipment issued to divisions on that front within 1,000 in-game km, inclusive. The sum excludes stockpiles, deployment and air wings. The studio estimates replacement cost from production lines known by the snapshot date, saved campaign rules and prices of comparable models. After a rollback, the price history starts afresh. Values are cached in the replay directory by the original sides in the battle.
- For `frontHistory`, ground write-offs and aircraft losses use the same allocations to fronts as the player. Each write-off uses the same shares for its unit count and cost. Rounding follows summation. Estimated casualties do not determine equipment prices. If only transport write-offs in logistics are visible for estimated battles, the recorded cost gives a lower bound. A dash means no total is available. Sides fighting outside the two camps are excluded from the camps’ annual totals.

## Verification and export

```bash
node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/audit" audit
node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/stills" preview 0.15,0.55,0.9
node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/clips" render
python movie/assemble.py "$FILM" "$FILM/film.mp4" --title 'Campaign chronicle'
```

`preview` saves JPEGs at the specified fractions of each chapter. `audit` checks the visibility of expanded event labels on both maps. In `audit/001.json`, the `spans` array contains zero-based frame intervals with the right endpoint excluded. Frames count at 50% opacity or higher. For custom markers, the audit excludes frames where the icon overlaps the side column or a front label. If this happens, refine the province selection using the troop or airfield location. Visibility of less than two seconds triggers a warning. Adjust timing, inset zoom, `hold` or `offset` and review the relevant frames again.

`render` writes the map to `clips/001.mp4`. If `finale` is set, it then adds `002.mp4`, `003.mp4` and subsequent chapters. The exporter starts a temporary local server. `CHROMIUM` sets the browser executable.

If you change only `finale`, you can keep the map clip you have already rendered. `proof` outputs frames at the specified fractions of the statistics chapters and `finale` overwrites those chapters. For a smooth transition, the studio reconstructs the last map frame from the same plan.

```bash
node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/stills" proof 0.08,0.19,0.35,0.62,0.75,0.95
node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/clips" finale
python movie/assemble.py "$FILM" "$FILM/film.mp4" --title 'Campaign chronicle'
```

`assemble.py` reads `plan.json` and all the clips listed in it, checks resolution, frame rate and frame count, joins the chapters without re-encoding and writes `chapters.txt`. The options `--music score.wav --gain -2` add the music once, with gain in dB. Passing `--voice` explicitly uses the tracks and subtitles prepared with `voice.py`.

The studio still supports older plans with a single static entry in `shots`. Replace camera movements specified by `camera` and `end` with insets. You can still assemble previously rendered clips with `assemble.py`.

### Selected clips and reference frames

From `web/`, run `stills` for individual frames and `clips` for individual clips. Both modes use Full HD at the plan’s frame rate, even in a 4K project. Chapter numbering starts at 1 for the map. The next chapter corresponds to `finale[0]`. Specify times in seconds from the start of the chapter. Clips exclude the right endpoint `to`. Omit both bounds for a whole chapter. You can request several parts of one chapter. Files are numbered in request order.

```bash
printf '%s\n' '[{"chapter":1,"at":3.8},{"chapter":2,"at":8}]' > "$FILM/frames.json"
printf '%s\n' '[{"chapter":1,"from":2,"to":7},{"chapter":2}]' > "$FILM/clips.json"
node movie/render.mjs "$REPLAY" "$STORY/plan.json" "$FILM/stills" stills "$FILM/frames.json"
node movie/render.mjs "$REPLAY" "$STORY/plan.json" "$FILM/silent" clips "$FILM/clips.json"
python movie/excerpts.py "$STORY/plan.json" "$FILM/clips.json" \
  "$FILM/silent" "$FILM/score.wav" "$FILM/scored"
```

The last command is needed only for music. It extracts audio from a finished 48 kHz stereo mix using the plan’s overall timeline, adds short fades at both ends, encodes AAC and copies the video stream. You can watch `001.mp4`, `002.mp4` and subsequent files separately. This process skips rendering the full movie. The studio reproduces movement from the first moment of the excerpt using the original timeline. `audit` checks the entire map without producing video.

## 4K export

Set `"resolution": "2160p"` at the root of the plan for 3840 × 2160. The default `"1080p"` gives 1920 × 1080. When switching to 4K, keep your cameras, sizes, label offsets and timing. The studio redraws the map, text, charts and insets at twice the density on both axes. After changing the resolution, run a full `render` so that all chapters have the same dimensions.

For 4K, the studio sends NV12 frames to FFmpeg without an intermediate JPEG. For upload to YouTube, it uses H.264 High Profile with SDR BT.709, 4:2:0, up to two consecutive B-frames and a keyframe interval of about half a second. The target bitrate is 60 Mbit/s at 50–60 fps and 40 Mbit/s at 24–30 fps. If the movie includes audio, `assemble.py` encodes it as AAC with a target bitrate of 384 kbit/s in 4K and 224 kbit/s in Full HD.

You can configure rendering and encoding independently at either resolution. The defaults are software WebGL and `libx264`. On Linux, `CHRONOS_GPU=vulkan` enables hardware rendering through Chromium. `CHRONOS_ENCODER=h264_nvenc` requires an NVIDIA GPU with NVENC and compatible driver and FFmpeg versions. The script runs the first `ffmpeg` in `PATH`.

```bash
CHRONOS_GPU=vulkan CHRONOS_ENCODER=h264_nvenc \
  node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/clips" render
python movie/assemble.py "$FILM" "$FILM/film.mp4" --title 'Campaign chronicle'
```

If the system FFmpeg requires a newer NVENC API, you can render clips with a local FFmpeg 7.1.2 built with NVENC 12.2. If this build is available in the Chronos tools, change `PATH` for a single run. Assembly with audio still uses the system FFmpeg.

```bash
PATH="$HOME/.local/share/chronos/tools/nvenc-12.2:$PATH" \
  CHRONOS_GPU=vulkan CHRONOS_ENCODER=h264_nvenc \
  node movie/render.mjs "$REPLAY" "$FILM/plan.json" "$FILM/clips" render
```

You can run the tests without game data using `python -m unittest discover -s movie` and `pnpm test` from `web/`. Keep campaign-specific scripts, recordings and exports outside the player repository.
