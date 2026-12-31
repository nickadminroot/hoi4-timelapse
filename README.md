# Chronos · Hearts of Iron IV replays

[![CI](https://github.com/nickadminroot/hoi4-timelapse/actions/workflows/ci.yml/badge.svg)](https://github.com/nickadminroot/hoi4-timelapse/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Chronos turns a series of Hearts of Iron IV autosaves into an interactive replay. Watch a front move across the map or select a division to trace its route. See how a pocket formed, review a naval battle or pick two dates to compare forces, production and losses. Chronos is especially useful for reviewing multiplayer campaigns.

**To record a game on Windows**, [install Chronos HOI4 Recorder for Windows x64](https://github.com/nickadminroot/hoi4-timelapse/releases/latest/download/Chronos-Recorder.msi) and open it from the Start menu. A [portable ZIP](https://github.com/nickadminroot/hoi4-timelapse/releases/latest/download/HOI4-Timelapse.zip) and a [Linux script](#linux) are also available. The recorder only archives local saves. The host must enable autosaves and change the interval manually in HOI4.

**To analyse a game**, use the full Chronos project in this repository. The importer and player have only been tested on **Linux x86-64**. On Windows, we recommend [running Chronos in WSL 2](#using-chronos-from-windows-with-wsl-2). Running the full application natively on Windows would require a separate port. You can ask your coding agent to help with that port. The Windows recorder runs natively and needs no WSL installation.

Archives, the index and the saves stay on your computer. After import, open your local library in a browser that supports WebGL 2.

The player supports **Russian (RU)** and **English (EN)**. Russian is the default. Select **English** in the library header or under **Player settings → Language**. Your browser remembers the choice. For a one-time override, add `?lang=en` to the player URL before any `#` fragment.

- [Player language](replay/README.md#player-language) · [Open the local player in English](http://127.0.0.1:8642/?lang=en) once the server is running
- [Watch a replay, import mods and compare statistics](replay/README.md)
- [Follow a pocket, overrun or naval battle on the map](replay/README.md#pockets-overruns-and-naval-battles)
- [Make a movie of the war in Europe with faction charts and insets for other theatres](web/movie/README.md)
- [Export a campaign report as PNG images without a timelapse](web/movie/README.md#campaign-analysis-in-png)
- [Hall of Fame, national contributions and combat effectiveness on land and in the air](web/movie/README.md#hall-of-fame)
- [Record a new campaign on Windows](#windows-10-and-11) or [on Linux](#linux)
- [Parse HOI4bin saves in C++ or Python and export statistics](#campaign-analysis-and-statistics)

## First run on Linux

Install Git, Python 3.14+ with `compression.zstd`, Node.js 22.12+ and pnpm. For pnpm 12, use Node.js 24 or later. To import a campaign, you’ll also need CMake 3.20+, a C++20 compiler and the development headers for the required libraries. On Ubuntu, install `build-essential cmake libarchive-dev libzstd-dev libssl-dev libsqlite3-dev`. Your build of libarchive must support both zstd and xz.

```bash
git clone https://github.com/nickadminroot/hoi4-timelapse.git
cd hoi4-timelapse
./chronos
```

1. On the first run, Chronos installs the frontend dependencies, builds the interface and opens the [local player](http://127.0.0.1:8642/). Leave the terminal open. Select **English** in the library header if needed.
2. In the library, choose **Import campaign**. Enter the path to `saves.tar.zst`, a recording folder, a `.tar.xz` or `.zip` archive, or a single `.hoi4` file. To see movement over time, you’ll need several binary `HOI4bin` saves.
3. Enter the root directory of your game installation, the one containing `map` and `common`. If you played with mods, add them in load order. Click **Check profile**, then **Import**. On the first import, Chronos builds the parser. It reads the field dictionary from your local Linux x86-64 `hoi4` executable without launching the game.
4. Open the campaign. Press `Space` to play or pause, `←` and `→` to step between saves, and `?` for help. Click the campaign name in the top left to return to the library.

To start the server without opening a browser, run `./chronos --no-open`. To stop it, press `Ctrl+C` in the terminal. The default library location is `~/.local/share/hoi4-replay`, or `$XDG_DATA_HOME/hoi4-replay` if you’ve set `XDG_DATA_HOME`. Each campaign can take up several gigabytes. See [storage and backups](replay/README.md#storage-and-verification).

### Running a shared server in the background

On Linux with a systemd user instance, `./chronos start` runs the player in the background and opens your browser. For automation, use `./chronos start --no-open`. Both commands wait for the server to be ready and print its address. Running either command again from another terminal or checkout reuses the same server. `./chronos stop` stops the shared `hoi4-chronos.service` for all clients. If you started `./chronos` in a terminal, press `Ctrl+C` there before switching to the background service.

### Reading the map

Chronos traces coastlines, borders and elevation contours through points on the original map and draws rivers as splines. The territory fill and the front line follow the same contour. For each pair of opponents, the advance follows connected land from the old line to the new one. Chronos uses up to eight saves from the same branch of the campaign to model how the advance speeds up and slows down. When a country leaves a war, a change of colour marks the transfer of territory.

The position of the front between saves is a reconstruction. At a moving front, the edge of the fill may cut across a province. Clicking still selects the original province. Use `←` and `→` to check who controlled it and which troops were there on the exact date of a save. In the **Chronicle** map style, the **Cities** layer marks each city with a dot and its name.

### Updating

Stop the server and run these commands from the project root. `--build` rebuilds the interface and parser, then starts the player. Your existing library stays intact.

```bash
git pull --ff-only
./chronos --build
```

## Using Chronos from Windows with WSL 2

1. [Install WSL 2](https://learn.microsoft.com/windows/wsl/install) with a Linux distribution. Open its terminal, install the [Linux dependencies](#first-run-on-linux) and clone this repository in your Linux home directory.
2. Prepare the vanilla HOI4 folder and any mods used in the recording. To read binary saves, Chronos needs the Linux x86-64 `hoi4` executable in the game folder or a local `parser/tokens.tsv` [generated from that executable](#quick-start) for the same game version. The Windows `hoi4.exe` cannot supply this dictionary. You can use an existing Windows game folder with a matching local dictionary.
3. From the project directory in WSL, run `./chronos --no-open`. Leave the terminal open and visit [http://127.0.0.1:8642/](http://127.0.0.1:8642/) in your Windows browser.
4. Choose **Import campaign**. Enter Linux paths as seen by WSL. For example, `C:\Users\Alex\HOI4-Timelapse\SESSION_FOLDER` becomes `/mnt/c/Users/Alex/HOI4-Timelapse/SESSION_FOLDER`. Select the game and mod directories the same way.

This is a suggested setup. We tested the full import on native Linux and the standalone recorder on Windows 11.

## Recording a campaign

**Chronos does not control autosaves.** In multiplayer, run the recorder only on the host’s computer. The host must enable **local** autosaves in HOI4 and manually change the interval there. We recommend **weekly** saves before the war and **daily** saves once fighting starts. You can switch intervals without restarting the recorder.

Start recording before the first date you want to capture. The recorder waits for the **next** change to `autosave.hoi4`, skipping any save left over from a previous campaign.

On both Windows and Linux, the recorder writes **one continuous archive, `saves.tar.zst`**. Zstd compresses it as you play, taking advantage of the similarities between consecutive saves. To import or share the campaign, keep this file and the `SHA256SUMS` file alongside it. No further compression is necessary.

## Windows 10 and 11

1. [**Download the Windows x64 installer**](https://github.com/nickadminroot/hoi4-timelapse/releases/latest/download/Chronos-Recorder.msi). Double-click `Chronos-Recorder.msi`. It installs **Chronos HOI4 Recorder** for the current Windows user and creates desktop and Start menu shortcuts. No separate Python installation is needed.
2. Launch **Chronos HOI4 Recorder**. It immediately watches for the next save. The window uses Russian or English according to the Windows display language. You can switch languages during recording. The recorder remembers your choice.
3. Leave the window open or minimised. After the first autosave, check that **Saves** increases. The window also shows the local time of the last save and the compressed archive size.
4. After the last save appears in the counter, click **Finish recording**, then **Open folder**. Closing the window with **×** also finishes the archive. Each session has its own folder inside `%USERPROFILE%\HOI4-Timelapse`. Keep `saves.tar.zst` and `SHA256SUMS` together. Closing before the first save leaves no empty archive.
5. For analysis, follow the **GitHub** link in the window to get [the full Chronos project](#first-run-on-linux). Use **Import campaign** there and select the recording folder.

**Portable version.** [Download the ZIP](https://github.com/nickadminroot/hoi4-timelapse/releases/latest/download/HOI4-Timelapse.zip), extract the entire `hoi4-watch` folder and double-click `hoi4-watch.exe` inside it. Keep `_internal` beside the EXE. Both versions load their libraries directly from this folder on disk. Neither unpacks an application bundle at startup.

**Removal.** Uninstall **Chronos HOI4 Recorder** in Windows Settings → Apps, or delete the extracted portable folder. Your recordings remain in `%USERPROFILE%\HOI4-Timelapse`.

By default the recorder looks under Windows Documents, including redirected Documents folders such as OneDrive, for `Paradox Interactive\Hearts of Iron IV\save games\autosave.hoi4`. If the game saves elsewhere, click **Browse** or drag that file onto the EXE. Right-click the path or **Open folder** to copy the corresponding path.

Open Command Prompt in the portable folder or `%LOCALAPPDATA%\Programs\Chronos HOI4 Recorder`. To specify both paths, use `--gui` for the window or `--cli` for the terminal. Passing both paths without a mode still starts the terminal recorder. Use `start /wait` in `cmd` when you want to wait for the windowed executable to exit.

```bat
hoi4-watch.exe --gui "D:\HOI4\save games\autosave.hoi4" "D:\Timelapses"
start /wait "" hoi4-watch.exe --cli "D:\HOI4\save games\autosave.hoi4" "D:\Timelapses"
```

<details>
<summary>Running from source and building the EXE</summary>

Both platforms use the same [script](hoi4-watch.py). On Windows with Python 3.14 x64 and Tcl/Tk installed, run `python hoi4-watch.py` for the [window](recorder_gui.py) or `python hoi4-watch.py --cli` for a terminal. `hoi4-watch.bat` checks for a neighbouring EXE, the Python script and the installed recorder, in that order.

Build on Windows with CPython 3.14.11 x64 from python.org (including Tcl/Tk), the .NET 8 SDK and WiX 5. The .NET SDK and WiX are build tools only. Run these commands in `cmd` from the project root.

```bat
py -3.14 -m venv .venv
.venv\Scripts\python -m pip install pyinstaller==6.22.3
dotnet tool install wix --version 5.0.2 --tool-path build\wix
.venv\Scripts\python windows\build.py --wix build\wix\wix.exe
set "HOI4_WATCH_EXE=build\windows\hoi4-watch\hoi4-watch.exe"
.venv\Scripts\python -m unittest discover -s tests
```

[The build script](windows/build.py) packages one directory as `build\windows\Chronos-Recorder.msi` and `build\windows\HOI4-Timelapse.zip`. Both include `LICENSES.txt`. [CI](.github/workflows/ci.yml) builds both packages on Windows x64, tests recording and recovery with synthetic saves, and exercises the window, language switching and clean shutdown. The downloads are available in the `hoi4-watch-windows-x64` artifact.

</details>

## Linux

```bash
python3 hoi4-watch.py
```

Use Python 3.14+ with `compression.zstd` and install `fuser` from psmisc. For Python 3.9–3.13, install the `zstandard` package in your environment. The `hoi4-watch.sh` wrapper calls the Python script in the same folder. Recordings go to `~/HOI4-Timelapse`. Start HOI4 first so the recorder can detect the running game. Native Linux uses `~/.local/share/Paradox Interactive/Hearts of Iron IV/save games/autosave.hoi4` and honours `XDG_DATA_HOME`. Proton uses the same path below `drive_c/users/steamuser/Documents` in the game’s Wine prefix. If HOI4 is closed, the recorder checks the native folder and Steam libraries for the most recent game log or autosave. Press **Ctrl+C** after the last `Saved` line. You can also supply your own paths.

```bash
python3 hoi4-watch.py "$HOME/Games/HOI4/save games/autosave.hoi4" "$HOME/Timelapses"
```

## While you play

- If the file doesn’t exist yet, the recorder waits for it to appear. If the counter stays at zero or the terminal shows no `Saved` line after an autosave, check which local file the game updates.
- In the recording folder, `saves.tar.zst.part` grows with each recorded save, or frame. The whole campaign uses a single Zstd stream at level 6 with a 128 MiB window. After each frame, the recorder flushes the data to disk, then appends the frame’s checksum to `SHA256SUMS`. Inside the archive, each `.hoi4` filename starts with a six-digit sequence number followed by the file’s modification time in UTC. The in-game date is in the save itself.
- Use **Finish recording** in the window or press `Ctrl+C` in the terminal. You can also create an empty file named `STOP` with no extension in the recording folder. The recorder finishes the stream and renames the archive to `saves.tar.zst`. If you resume the campaign after a break, restart the recorder and keep both folders. The recorder never deletes old recordings automatically.
- The recorder opens the source file for reading only. It checks for changes every 200 ms, waits for 400 ms without changes and compares the file metadata before and after reading. On Windows, it checks that all write handles are closed. On Linux, it uses `fuser` to wait for all visible processes, including readers, to close the file. If the game closes and reopens the file between writes, the recorder may capture an intermediate state. It skips consecutive saves with identical contents. Several rapid overwrites during compression can cause it to miss intermediate versions.
- For long-term storage, choose [**Archive campaign**](replay/README.md#archiving-a-campaign) in the library. Chronos verifies the originals before removing derived data. For a completed recording, you can also select **Recompress original** to use Zstd at level 9 with a 512 MiB window.

### Verification and recovery

`--verify` checks every frame listed in `SHA256SUMS`. Add `--extract` to extract those frames to a new or empty folder without overwriting existing files. Both options also work with `saves.tar.zst.part` while recording or after an interruption. Keep `SHA256SUMS` alongside the archive. The standard `zstd` utility may report `premature end` until the stream is complete.

Open Windows Command Prompt (`cmd`) in the program folder. Replace `SESSION_FOLDER` with the name of the session directory shown by **Open folder** or the terminal’s `Output` line.

```bat
set "SESSION=%USERPROFILE%\HOI4-Timelapse\SESSION_FOLDER"
start /wait "" hoi4-watch.exe --verify "%SESSION%"
start /wait "" hoi4-watch.exe --verify "%SESSION%" --extract "%SESSION%\unpacked"
```

On Linux, the Python script accepts the same options.

```bash
session="$HOME/HOI4-Timelapse/SESSION_FOLDER"
python3 hoi4-watch.py --verify "$session"
python3 hoi4-watch.py --verify "$session" --extract "$session/unpacked"
```

### Older ZIP recordings

Chronos can still import a folder of numbered ZIP files or a single ZIP containing nested ZIP files. To save storage space, you can repack an old recording folder once on Linux.

```bash
python3 hoi4-pack.py "$HOME/HOI4-Timelapse/SESSION_FOLDER"
```

You’ll need Python 3 with `lzma` and about 2 GiB of free RAM. The folder should contain only ZIP files, each holding one `.hoi4` save. The script creates a single `.tar.xz` archive with a 128 MiB dictionary alongside the folder. It leaves the original ZIP files in place.

## Campaign analysis and statistics

The [C++20 library](parser/hoi4.hpp) reads local binary `HOI4bin` saves. It has been tested with unmodded Operation Postern 1.20.2.1, save format version 33. The `hoi4tl` Python module lets you inspect a single frame or scan a whole campaign without creating a database on disk. For the local player, [importing a campaign](replay/README.md) builds the index once and prepares the original saves for quick download.

| Task | Tool or API | What stays on disk |
|---|---|---|
| Watch a replay and explore the map, events, charts and dossier | `./chronos` from the project root | A campaign folder in the local library |
| Compare versions of division templates and equipment designs across all players | [Dossier → Evolution](replay/README.md#division-and-equipment-evolution) or `python -m replay.evolution` | JSON with branches and chart series |
| Find a field in a save | `hoi4-inspect` | Nothing |
| Parse a single snapshot | `Parser.read()` | Nothing |
| Compare dates or calculate a new metric | `Parser.scan()` or `hoi4::analyze()` | Only what your callback writes |
| Generate charts repeatedly | [stats_csv.py](parser/stats_csv.py) and [chart.py](parser/chart.py) | Compressed time series by country and side, plus a standalone HTML file |
| Inspect unit composition, a specific battle or map geometry without decompressing the saves again | `hoi4-parse --output` | An optional SQLite database with [documented tables and views](parser/schema.sql) |

### Building on Linux

You’ll need CMake 3.20+, a C++20 compiler, libarchive with xz support, libzstd, OpenSSL and SQLite. On Arch, install `base-devel cmake libarchive zstd openssl sqlite`. For the Python bindings, also install `python` with development headers and `uv`. The build script gets pybind11 from the uv cache. It builds the module for the active `python` interpreter. Set `PYTHON` to use a different interpreter. Run all the parser commands below from `parser`.

```bash
cd parser
./build-python.sh
export PYTHONPATH="$PWD/build${PYTHONPATH:+:$PYTHONPATH}"
ctest --test-dir build --output-on-failure
```

To build without Python, run `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DHOI4_PYTHON=OFF` followed by `cmake --build build -j 4`. To use the library in your own CMake project, use `add_subdirectory` and `target_link_libraries(my_app PRIVATE hoi4)`. See [pipeline.hpp](parser/pipeline.hpp), [hoi4.hpp](parser/hoi4.hpp) and [binary.hpp](parser/binary.hpp) for the APIs to scan a whole campaign or read the bytes yourself.

### Quick start

For the standalone `hoi4-parse` and `hoi4-inspect` tools and the `hoi4tl` module, create a local `parser/tokens.tsv` once per game version. Run the commands below from `parser` with your own game and session paths. The first step leaves an existing `tokens.tsv` untouched. When you import through `./chronos` on Linux, Chronos does this automatically in a temporary directory.

```bash
export GAME='/path/to/Hearts of Iron IV'
export SESSION="$HOME/HOI4-Timelapse/SESSION_FOLDER"
export INPUT="$SESSION/saves.tar.zst"
test -f tokens.tsv || python3 refresh_tokens.py "$GAME/hoi4" tokens.tsv

# Print a summary in recording order and verify all SHA-256 checksums without a database.
build/hoi4-parse "$INPUT" --game "$GAME" --manifest "$SESSION/SHA256SUMS"

# Export 50 metrics and build a standalone chart with date and side selectors.
python stats_csv.py "$INPUT" "$SESSION/stats.csv.gz" --game "$GAME" --manifest "$SESSION/SHA256SUMS"
python chart.py "$SESSION/stats.csv.gz" "$SESSION/industry.html" F:1 F:2 GER FRA ENG ITA SOV USA --language en

# Optionally save the details and cross-check them against an independent Python scan.
build/hoi4-parse "$INPUT" --game "$GAME" --manifest "$SESSION/SHA256SUMS" --output "$SESSION/campaign.sqlite"
python verify.py "$SESSION/campaign.sqlite" --csv "$SESSION/stats.csv.gz"
```

Exports create new files. Choose new filenames if you run the commands again. For a Windows or Linux recording, set `INPUT` to the path to `saves.tar.zst` or its containing folder. Omit `--manifest` if you don’t have `SHA256SUMS`. The parser also accepts a single `.hoi4` file, a folder of `.hoi4` files, a folder of numbered ZIP files, one ZIP containing nested ZIP files, or a `.tar.xz` archive from `hoi4-pack.py`. It reads folders in filename order and archives in entry order. Avoid mixing copies from different sources in the same folder. The in-memory limit is 512 MiB per file. Text saves (`HOI4txt`) are unsupported.

By default, the parser processes up to four saves in parallel and returns the results in sequence. Use `--jobs 1` to reduce memory use. To filter a CSV export, pass `--code` once per selection, for example `--code GER --code F:1`. Full verification with `--csv` expects an unfiltered export. Faction IDs vary by campaign. Look them up in `frame.factions` or the `factions` table. Use codes that exist in your campaign when you build a chart. Use `--language en` for an English chart or `--language ru` for Russian (the default). If the campaign has multiple runs, pass `--run 2` to `chart.py` to select the second one.

### Working in memory with Python

```python
import os
from pathlib import Path
import hoi4tl as h

parser = h.Parser(os.environ['GAME'])
archive = Path(os.environ['INPUT'])
frame = parser.read(archive, index=1)
print(frame.timestamp, [(f.id, f.name, f.members) for f in frame.factions])
print(frame.nation('GER').as_dict())
control = frame.control(parser.world)  # province ID -> tag
palette = frame.palette(parser.world)  # tag -> 0xRRGGBB
for (front, side), totals in frame.front_totals.items():
    print(front, side, totals.people, totals.tanks, totals.planes)
for line in frame.industry('GER').lines:
    if line.kind == 'M':
        print(line.id, line.model, line.ic_per_day, line.estimated_factory_ic)

# Keep only the time series you need. The frames themselves can be released.
rows = []
def visit(source, frame):
    s = frame.nation('GER')
    rows.append((source.index, frame.run, frame.timestamp, frame.delta_hours,
                 s.mil_ic, s.est_mil_ic, s.ships, s.observed_casualties))

parser.scan(archive, visit, jobs=4)  # You can also pass manifest=Path(...).
print(rows[-1])
```

Frames are numbered from 1. To reach a later frame in `.tar.zst` or `.tar.xz`, the parser must decompress the stream from the beginning. `read` parses only the requested snapshot, so its `observed_*` and `est_*` fields are zero. For a time series, call `scan` once. `frame.nation(tag)`, `frame.alliance('F:1')` and `frame.industry(tag)` return only the selected record. Accessing a large container such as `frame.models` converts it to Python objects, so fetch it just once per frame.

`Stock.amount`, `Line.speed`, `Line.cost`, `Line.progress` and `Change.amount` hold raw integers. Divide by `h.SCALE` (100,000) to get the actual values. `Stats`, `FrontTotals`, `Line.ic_per_day`, `Line.average_ic` and the CSV export already account for this scale. Integer counts of personnel and factories need no conversion.

### Reading the data

**Time.** In both C++ and Python, `date` stores the number of in-game hours. Python exposes the in-game date as `timestamp`. In C++, use `hoi4::game_date(frame.date)`. The corresponding columns in the database and CSV are `hours` and `date`. Every year has 365 days. If game time goes backwards or `game_id` changes, a new `run` starts with its own history. Real-world pauses have no effect on totals integrated over game time. Charts use dashed lines for gaps longer than one in-game day and add no intermediate frames.

**Sides and the map.** `country` identifies a country by its tag. `side` identifies a faction as `F:<id>` or, for a country outside a faction, uses the country tag. These groupings overlap, so don’t add their totals together. Faction statistics include everyone who belongs to the faction on that date, even members who haven’t joined the war.

Neutral countries appear in grey. Countries at war use the faction colour from the save or their national colours, including those of the active cosmetic tag where available. War statistics use the direct relationship between each pair of countries. For state ownership, state control and exceptions at the province level, query `states` and `overrides` separately or use the combined `control` view.

**Division IDs.** Two divisions in the same save can share a number. In Python, use the pair `(unit.id_type, unit.id)`. In SQLite, Chronos assigns each pair a stable `units.unit` key for the duration of the import. If numbers collide, the first pair keeps the original number and subsequent pairs receive keys starting at 2³². For divisions (`kind='D'`), use `JOIN division_ids USING(unit)` to retrieve the original type and number in `id_type` and `raw_id`. The same key appears in `personnel.division` and `stock.unit`.

Since schema version 7, `deployment_stock` records equipment already issued to divisions in the deployment queue. Its key consists of `frame`, `tag` and `model`. Divide `amount_raw` by 100,000 to get the quantity. Repeat orders on a line and planned requirements don’t increase the amount issued. To calculate [total industrial cost (IC)](replay/README.md#comparing-the-economy-output-and-losses), the player also includes equipment held by divisions and air wings in `stock` and positive balances in `stockpiles`. Aircraft have no deployment queue.

Since schema version 6, `land_combat` stores snapshots of ongoing land battles. Damage is recorded against the side that took it. Join `land_participants` to `division_ids` on `(id_type, raw_id)`. Completed battles from the logs are stored separately in `battles` and `battle_sides`. At import time, the [front summary](replay/README.md#front-summary) draws on reports from every save in the branch, including reports that later disappeared.

**Fronts.** A front follows shared land borders between provinces controlled by countries at war with each other. The parser joins adjacent segments for the same pair of sides at shared vertices. It checks separate components for pockets, indentations and gaps along lakes, coastlines, neutral borders and impassable terrain. The [algorithm](parser/pockets.cpp) preserves the original sections. A `front` ID is local to a frame. The [player](replay/identity.py) matches lines across dates and assigns them numbers within the recording. `lines` gives segments as `(x, y) → (x+dx, y+dy)` in map pixels measured from the top left. In Python, each pair in `front.edges` contains an index into `parser.world.borders` and the province on the side identified by `front.a`.

For each division, the parser finds the nearest point on an eligible segment on its side of the front. It measures straight-line distance, allowing for the map to wrap at its edges, and stores the result before applying a distance cut-off. The player’s [distance index](replay/postings.py) lets you adjust the radius and count the remaining divisions separately by region. The default radius is 1,000 in-game km.

By default, the division and the front must be on the same continent and the same connected landmass. To check only the continent, use `--land continent` or `land=h.Land.CONTINENT`. To check only the landmass, use `--land landmass` or `land=h.Land.LANDMASS`. The calculation measures geometric proximity and ignores supply routes and access through neutral countries.

An air wing’s position is its airfield or the province where its carrier is located. Continent and landmass restrictions don’t apply to air wings. Assignment also ignores mission area and flight range. Unassigned units retain a `reason` code. If the unit’s country is at war but the unit has no eligible front, the code is `no_eligible_front`.

The national breakdown uses the unit’s home country. Front assignment uses the side it fights for, accounting for volunteers (`tag`, `logical`, `combat_tag`). Personnel counts reflect current strength. `required` gives the authorised strength. Aircraft counts cover aircraft in wings, and tank counts cover only models classified as tanks in divisions. Stockpiles may hold additional vehicles. Self-propelled artillery, tank destroyers, self-propelled anti-aircraft guns and other models are available separately. For custom equipment from mods, check the `category()` heuristic in [statistics.cpp](parser/statistics.cpp). The parser preserves the original `type`, `model`, `creator` and `modules`. You can refine aircraft classification using the wing’s role, the airframe and its modules.

**Industry.** `civilian`, `military` and `dockyards` count building levels by the country controlling each state and include off-map facilities. `offsite_*` gives the off-map portion already included in these totals. `healthy_*` counts undamaged levels. `active_*` counts occupied slots in production and construction queues. For factories paid in exchange for resources, the parser credits the exporter once using `lent_cic` and debits the buyer by the same amount. Licence payments work the same way.

```text
civ_after_trade = healthy_civ + trade_in - trade_out + license_in - license_out
```

Transactions between members of the same faction cancel out in the faction total. `civ_after_trade` can differ from the free factory count in the game UI. Chronos doesn’t separately simulate consumer goods, occupation restrictions, subject autonomy or other modifiers to factory availability. For civilian factories actually assigned to construction, see `active_civ`. Market contracts, payments in CIC and the `cic_bank` reserve are stored separately. Never add factory counts and CIC points together.

In `national_resources`, `produced` gives domestic production and `available` gives the amount available from `to_use[0]` after trade and transfers. The amount reserved for export can exceed actual sales. To assess shortages, use `amount` and `need` in `line_resources` and `extra_line_resources`. The latter records resource allocations for railway guns (`M`) and ship refits (`N`). In that table, `line` is the order’s position in the country’s railway gun or refit queue at that frame. Positions start at 1 and include inactive orders. The two tables number lines independently. Use these allocations to refine raw material consumption figures. For factory use and IC, use the country summary totals without adding the extra queues again.

**Resource consumption and trade balance.** Open Dossier → Economy to follow a country, faction or camp on the current branch. The quick report and `trade` film chapter use the same observations. Each material has one consumption curve across military lines, dockyards, railway guns and refits. Energy conversion is separate. For each material, divide the total unmet need by the total requested (`amount + need`). Only materials short by at least 50 units qualify. The largest remaining fraction sets the background. It stays clear below 10%, turns yellow at 10% and reaches red at 30%. Selecting a material in the player restricts the shading to that material.

The middle chart shows resources delivered outside the group above zero and purchases from outside below zero. Follow the seller and buyer at each save, including deals with neutral countries. The bottom chart is the net number of civilian factories received minus those paid on these contracts (`trade.lent_cic`). Use actual payments even if delivery failed. A positive balance means a net gain in factories. Licences, market purchases and subject transfers are separate. Numbers below the factory curves give the current readings in the film and the time-weighted means in the PNG. Each snapshot applies up to the next save on the same branch.

**Industrial output.** `mil_ic`, `naval_ic` and `civ_ic` each sum the saved `speed` values of the corresponding lines in IC per in-game day. `civ_ic` already includes `repair_ic`. In the game’s [production formula](https://hoi4.paradoxwikis.com/Production), each military factory has its own production efficiency. Dockyards don’t build up efficiency. Chronos uses the saved rate without reapplying the effects of power supply, bonuses or penalties. [Trade](https://hoi4.paradoxwikis.com/Trade) affects the resources available and the balance of factories. In `output_rates`, `speed`, `cost` and `progress` use unscaled IC values. `units_per_day` gives the output rate at the current unit cost, including fractional units. In a midnight snapshot, progress may still reflect the previous game update.

`military_factories` gives the recorded efficiency of each active slot (`efficiency_raw / 32768` as a percentage) and the average output per factory on the line. It estimates each factory’s contribution using `estimated_factory_ic = speed × efficiency / sum of efficiencies of active slots`. If the data is insufficient, the estimate is left blank. A slot doesn’t identify a specific building in a state. For dockyards, the line average gives output per active dockyard.

For cumulative output over the recording, `est_*_ic` sums the **previous** rate multiplied by `delta_hours / 24` for each interval. Each faction accumulates output from its own time series. When a country joins, its earlier output stays out of the faction total. The longer the interval between saves, the less we know about changes to production lines. `reports` stores separate counters for completed items by category. To calculate output over an interval, subtract the previous value for the same country and account for any counter resets.

**Losses.** `war_casualties` sums a country’s casualty counters across active pairs of opponents. `unknown_casualties` is reported separately. `observed_casualties` tracks increases since the first frame by pair of opponents and war start date. Ending a war leaves the accumulated total intact.

`logged_equipment` totals the country’s own equipment losses in the current log. `observed_equipment` tracks changes by country, group, cause, date and model. Seeing the same log in another snapshot adds no losses. Corrections retain their sign, and an old entry disappearing from the log doesn’t count as equipment recovered. A count across all models mixes rifles, tanks and other equipment. For comparisons by class, use `equipment_losses`. `equipment_log` keeps recovered equipment and enemy losses separate. Adding battle totals and the rolling supply log to these figures would double-count losses.

`manpower_log` preserves three raw counters without assigning unverified meanings to them. Log entries expire and can disappear between snapshots, as can information about a war that has ended. Losses before recording began or during gaps like these may be incomplete.

**Navy.** `ships` counts existing ship objects and `sailors` counts their crew. The `ships_built` figure from production reports includes refits. `observed_hulls` counts ship IDs first seen after the initial frame. `observed_refits` counts changes of model for an existing ID. Allow for ships granted by scripted events and ships transferred between countries. `ships_lost` and `convoys_lost` reflect the owner’s loss history. Don’t sum cumulative histories across dates. To compare events across factions whose membership changes, first calculate the differences for each country, then group them by faction membership on the date of each event.

### Querying a replay database

```sql
-- Map snapshot with the actual colour of each province.
SELECT province, owner, controller, side, printf('#%06x',rgb) AS color
FROM control WHERE frame=101 AND controller='GER';

-- Two rows per component. Look up segments in lines by (frame,front).
SELECT front, side, enemy, people, tanks, planes FROM timeline
WHERE frame=101 ORDER BY front,side;

-- Breakdown by model, including captured equipment and air wing roles.
SELECT front, side, kind, role, type, model, name, creator, amount
FROM front_equipment WHERE frame=101 AND side='F:1' ORDER BY front,amount DESC;

-- Line output in IC and estimated output per active slot.
SELECT line, slot, efficiency_percent, line_ic, estimated_factory_ic
FROM military_factories WHERE frame=269 AND tag='GER' ORDER BY line,slot;

-- The faction's active dockyards and naval output in IC.
SELECT date, active_dock, naval_ic, est_naval_ic, observed_hulls, observed_refits
FROM side_stats WHERE code='F:1' AND run=1 ORDER BY frame;

-- Losses since the first frame. Earlier log entries are already excluded.
SELECT e.tag,e.type,sum(e.amount) AS lost FROM equipment_losses e
JOIN frames f USING(frame) WHERE f.run=1 GROUP BY e.tag,e.type ORDER BY lost DESC;
```

### Patches and mods

Specify unpacked mod directories in load order with one `--mod` per directory or use `h.Parser(game, mods=[mod1, mod2])`. Later mods override earlier ones. The loader reads `map/default.map`, `definition.csv`, the 24-bit `provinces.bmp`, `adjacencies.csv`, `unitstacks.txt`, `buildings.txt`, `history/states` and `common/countries/colors.txt`. For state files, it honours `replace_path` in `descriptor.mod`. It checks all state IDs and rejects unknown or duplicate province IDs. Some saves omit provinces that have no recorded data. For these sparse lists, Chronos uses the state owner as the default controller. A save with empty province entries still has to list the entire map. Two maps with different geometry can pass the ID check. For multiplayer, keep the exact versions of the game and mods with the campaign. Chronos doesn’t replicate the full launcher or process every mod script.

```bash
# Inspect keys without loading a map or exporting data. * matches any key and @0 selects the first item.
build/hoi4-inspect "$INPUT" 'countries/GER/production/military_lines' --frame 1 --limit 5 --depth 2
build/hoi4-inspect "$INPUT" 'faction/members' --frame 1

# Refresh the dictionary from the local Linux x86-64 game executable.
python refresh_tokens.py "$GAME/hoi4" tokens.new.tsv
diff -u tokens.tsv tokens.new.tsv
```

The inspector preserves duplicate keys and displays unknown IDs as numbers prefixed with `#`. The refresh command runs without launching the game or overwriting `tokens.tsv`. If the codes for core fields change, review [keys.hpp](parser/keys.hpp), [navy.cpp](parser/navy.cpp) and [losses.cpp](parser/losses.cpp). Test a new campaign with `--tokens tokens.new.tsv` or `h.Parser(game, tokens=...)` before replacing `parser/tokens.tsv`. Once you’ve checked the results, replace the file. The tools will read it the next time they run. If the game installation you specify has no `hoi4` executable, the player also uses this local dictionary. It must match the game version.

## Contributing

English is the language of documentation and development. You can talk to coding agents in whatever language you prefer.

Use [Issues](https://github.com/nickadminroot/hoi4-timelapse/issues) to report bugs or suggest ideas. For a bug report, include the game version, operating system, recording format, mods and steps to reproduce the problem. Check the report and logs for personal paths and player data before posting.

To contribute a change, create a branch in your fork, add a test and open a pull request against `main`. The [local test commands](replay/README.md#storage-and-verification) cover the C++ parser, Python server and web interface. GitHub Actions runs the checks that work without the game. Run tests that use real campaigns locally. Keep saves, archives, game dictionaries, mod files and the contents of your library on your own computer.

## Licence

Chronos code and documentation are available under the [MIT licence](LICENSE). Third-party libraries, icons and fonts retain their respective licences.

Chronos is an independent community project. Paradox Interactive has no role in its development. Hearts of Iron IV and its game assets belong to their respective rights holders. The MIT licence does not cover them.
