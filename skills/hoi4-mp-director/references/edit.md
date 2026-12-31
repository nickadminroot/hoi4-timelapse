# From analysis to a Chronos plan

See the [movie guide](../../../web/movie/README.md) for the full specification. Run the commands below from the project root and write the output to a separate local directory, `$WORK`. Set `$REPLAY` to the imported campaign directory and `$PLAN` to `plan.json` in the script’s local Git repository. Keep `$WORK` outside that repository. Check `scene.from`, `scene.to`, `scene.seconds`, `fps`, `camps`, `language`, `view`, `pace`, `legend`, `insets`, `events`, `comments` and `finale`. Preserve decisions already agreed with the user.

```bash
python web/movie/scout.py "$REPLAY" --kind naval_battle --kind pocket_siege > "$WORK/events.jsonl"
python web/movie/scout.py "$REPLAY" --place "$CITY" > "$WORK/control.jsonl"
```

## Staging the map scene

1. Locate each city by `province` on this campaign’s map. Check `control`, `states`, `overrides` and which divisions were physically present. A peaceful transfer, occupation by an ally and an assault can all produce the same colour change. The controller’s tag alone cannot tell you whose troops won the battle.

   Look separately for territorial gains, including peaceful ones. Compare `states.owner` and `states.controller` in adjacent saves on the same branch. Check for exceptions in `overrides` and review wars and battles. Group related states by date, recipient and territory. If a partition happened in stages, retain each date. Place a `marker` in the transferred area itself with the `flag` icon, the recipient’s tag and a short name. A change of ownership alone is no evidence of an assault. Check the markers against transfers across the entire visible map. Let the front line show routine changes in control as the front moves.

2. Copy the entire `episodeKey`. For a pocket, check `samples[].ring`, `roster`, which units entered and left, and why the episode ended. Distinguish a land cutoff, complete encirclement, relief of the pocket and destruction of divisions. Compare unit lists in adjacent episodes so a single moving pocket does not count as two successes. In naval battles, distinguish participants from confirmed sinkings. Time the inset to the same in-game hour as the action. Show each marker on just one map.

3. If a turning point is missing from the log, highlight it with a `marker` in `scene.events` or `scene.insets[].events`. Choose the province where the decision or action took place. The flag identifies the country taking action. Pick an icon from [`web/src/symbols.ts`](../../../web/src/symbols.ts). If there is no identifiable location, use a short line of commentary instead. A marker leaves the log, losses and score unchanged.

   In this example `scene` fragment, the commentary explains the cost of redeployment and the marker shows its scale. The data is fictional.

   ```json
   {
     "comments": [[42, "With the mountaineers redeployed, infantry hold the pass.", 4.6]],
     "events": [{
       "key": "cue-move-north", "hold": 4,
       "marker": {"frame": 42, "province": 123, "tag": "AAA", "icon": "division", "text": "12 divisions"}
     }]
   }
   ```

4. Set a steady map speed first. A single speed or one change of pace when the main war starts is usually enough. Compare in-game days per second over long stretches. Avoid speeding through gaps or pausing the map to let viewers read individual lines. You can hold the first and last saves for a few seconds to accommodate the opening title and closing line.

   Keep each line tied to the save number that supports its claim. The fourth element in a `comments` entry shifts only the text by the specified number of seconds of film time. Use a negative offset to set up an event and a positive one to discuss it afterwards. Match the tense to the action on screen. Save the outcome for the moment it becomes clear. Keep battle markers and insets on their actual in-game dates.

   In the timelapse, omit `scene.cities` and the city lists in insets. In `preview`, check industry labels around capitals before the war, on entry into the war and after changes in control. Each new line of commentary cuts the previous one short. After sorting the lines, check the actual reading time. Allow for 12–14 characters per second plus time for the text to fade in and the viewer to shift their gaze. Check wrapping within four lines, clearance from the charts and pauses without text.

5. For a standard review, use **Chronicle** with text over the map and only the labels you need. Check the coordinates in the main camera view before adding an inset. Use an inset only for action outside the shot. Keep the nine charts visible, especially when the commentary refers to them. For each pocket, check the counts of tank divisions inside, lost and escaped separately. Beside each total, put the corresponding number of tank divisions in parentheses only if it is positive. In the finale, retain figures, units and recognisable flags or silhouettes. Omit repeated headings, page numbers, explanatory lines and dates above the charts. Write custom text in the language selected for the film in the plan.

## Verification

```bash
node web/movie/render.mjs "$REPLAY" "$PLAN" "$WORK/audit" audit
python - "$PLAN" "$WORK/map.json" <<'PY'
import json, pathlib, sys
p = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'))
p.pop('finale', None)
pathlib.Path(sys.argv[2]).write_text(json.dumps(p, ensure_ascii=False), encoding='utf-8')
PY
node web/movie/render.mjs "$REPLAY" "$WORK/map.json" "$WORK/stills" preview 0,0.3,0.5,0.98,0.995
```

Read [the full commentary](../SKILL.md#read-the-finished-script-before-rendering) before the full render. Include the opening, each return to a subject and the last line in the visual check.

`audit` checks event visibility on the map. Compare the list of keys and the number of fully visible frames with the plan. Review warnings and check for gaps in `spans` and short display times even if there are no warnings. If an icon overlaps a front’s troop count, choose another province confirmed as part of the event. `offset` moves only the label.

Check an independent war outside the comparison on both the main map and an inset when available. Sample peace, the first front and its resolution. Look for the two territorial fills, their current flags and colour keys, front figures and the return to neutral colours. Recheck these in the encoded video. A readable front number and a successful event audit can both coincide with missing territory colours. Keep the selected chart series unchanged.

`preview` takes fractions of each chapter’s duration. Add frames around the appearance of important markers, changes in their figures, their collapse to compact form and their disappearance. Watch both maps in motion and check the pause before the statistics. Frame checks do not create an MP4. If the user requests an export, follow the [standard export procedure](../../../web/movie/README.md#4k-export) and verify the duration, chapters and last frame. Keep working files, player reports and videos out of public Git repositories.

## Workflow for the next film

1. Open the script’s local Git repository. For a new campaign, create one alongside the other Chronos scripts. Save the original plan and the verified boundary of the final branch. Review the lobby, participation periods, co-op and handovers to the AI. At the root of the plan, set `playerCountries` for ranking eligibility, `playerFronts` for periods when players faced each other on each front and `playerPeriods` to check losses. Each pair of save numbers in `playerPeriods` includes both endpoints.

2. Verify events against the original saves and the index. From the project root run `python web/movie/pockets.py "$REPLAY" "$PLAN" > "$WORK/pockets.json"`. Check `review`, replacements (`superseded`) and continuations (`continuedBy`). Copy `pocketEvents` to the plan root. Place every `required` key, including small losses and simultaneous encirclements. Place a given episode’s marker just once. Allow any number of **distinct** episodes at the same time. Use the main map and both inset positions. Retain escapes, uncertain outcomes and probable cutoffs, with appropriate qualifications.

3. Time the commentary to in-game events. Look for the economic reasons behind decisions. Where the saves support it, trace at least one order from the resources it needed through actual production to combat use. Check all nine map charts. An upper inset may temporarily hide five and a lower inset four. See the [save analysis guide](saves.md) for details on what the figures mean.

4. Run `audit` as described under [Verification](#verification). Then run `python web/movie/pockets.py "$REPLAY" "$PLAN" --audit "$WORK/pockets.json" --visibility "$WORK/audit/001.json" --min-seconds 3 > "$WORK/coverage.json"`. Three seconds is a guide to how long viewers need to read the outcome. Inspect crowded frames manually, both paused and in motion. Check the highlight and label after the outcome appears. For episodes visible in the main shot, resolve overlaps with `offset` on the main map. Keep every player loss visible even when another marker competes for space. Save an episode index with the time each outcome is visible.

5. After the map, break down both sides by country, with a separate page for dockyards. Compare military output, dockyard output and four types of losses by year. Follow with `naval`, `industry`, `construction`, `resources`, `trade` and `fuel`. Reserve `fronts` for casualties alone. In `frontHistory`, check both supply curves above the weekly losses. When playback stops, the displayed value is the average across divisions on that date. In a finale that includes `designs`, cover divisions, tanks, aircraft and ships, then finish with `honours`. For the [standard review](../SKILL.md#film-structure), keep the designs in the supplementary video. Check the running order against the [movie guide](../../../web/movie/README.md). Skip chapters without confirmed material.

6. Build the design catalogue as described in the [movie guide](../../../web/movie/README.md). Choose representative series from `designs.series`. Confirm front-line use or production on the original dates. Check the occupied slots and spot-check several changes in the figures. Open a still of every revision with `stills`. Viewers rely on familiar module and battalion icons from the local modded profile. Check the companies in the right column and bottom row. Highlight exactly the slots that changed.

7. Place music from the local game soundtrack on a single timeline from the first frame to the last. Time transitions to shifts in the war, key battles, fronts and the results. Save the mixing script and cue points. Keep the recordings out of Git. Use music and on-screen commentary unless the user specifically asks for voice-over. Check the length of the 48 kHz mix against the frame count. At 60 fps, each frame spans 800 samples per channel.

8. To review excerpts, put an array in `clips.json`. For example, `[{"chapter":1,"from":32,"to":48},{"chapter":2}]` selects 16 seconds of the map and the entire next chapter. Run `node web/movie/render.mjs "$REPLAY" "$PLAN" "$WORK/clips" clips "$WORK/clips.json"`, then `python web/movie/excerpts.py "$PLAN" "$WORK/clips.json" "$WORK/clips" "$WORK/score.wav" "$WORK/scored"`. This produces separate Full HD files. If the user asked only for excerpts, stop rendering here. For the full film, use the agreed settings, typically 4K60 on the GPU, and the studio’s standard assembly process. Check the audio, titles, duration and edges of the frame in the MP4 itself.

9. Keep the current chapters, text tied to dates and saves, reference frames, methodology, audit and editing sources with the project. Commit the finished revision locally. Publication requires a separate instruction and a check of the final file, title, thumbnail, chapters and description. If the user asks for a preview, do not upload anything.
