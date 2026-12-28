# Translating Chronos

[`index.ts`](index.ts) selects the language once when the page loads. The `?lang=` query parameter takes precedence over the `chronos:language` setting in the browser’s local storage. Chronos ignores unrecognised language codes. It defaults to Russian when no supported language is set and uses Russian for standalone calculations. Selecting a language in the interface reloads the page so that metric tables, WebGL, charts and dialogs all use the same dictionary.

## Adding a language

1. Copy [`en.ts`](en.ts) to a new `.ts` file named after the language code. Use the code as the object name and keep the type `typeof ru`. Translate the values without changing the keys, function arguments or number of `{}` placeholders in each server message. Use the month forms appropriate for dates in `months`, compact chart labels in `shortMonths` and short month names for the video studio in `movieMonths`. The functions alongside these lists determine the order of the date components. Every year in the HOI4 calendar has 365 days.
2. Register the object in `languages` in [`index.ts`](index.ts). Provide the language’s native name and a BCP 47 locale tag for `Intl`. Both language selectors update automatically.
3. If HOI4 supports the language, add its code and HOI4 localisation suffix to `LANGUAGES` in [`replay/localize.py`](../../../replay/localize.py). For example, the entry `"en": "english"` corresponds to `l_english` in HOI4. New imports store the additional dictionary. Older campaigns acquire it on the first request to `labels?lang=…` with a matching game installation. If the game dictionary is unavailable, Chronos keeps the names stored at import.
4. For the video studio, add the language code and chapter title to [`web/movie/voice.py`](../../movie/voice.py). Add the film title and the three-letter language code for the audio track and subtitles to [`web/movie/assemble.py`](../../movie/assemble.py). To test the translation, set `language` in the plan to the new language code and select `preview`.
5. From `web`, run `pnpm build` and `pnpm test`. From the repository root, run `python -m unittest discover -s replay/tests`. Test both the library and the map. Insert `?lang=` and the language code before the URL fragment (`#…`).

## Adding a message

Add a named key to [`ru.ts`](ru.ts) and every translation. For messages with variables, use a function with typed parameters. For plural forms, pass `plural.select(count)`. Access the message through `msg` in the component or drawing function. Keep internal metric IDs, settings keys, API dates and CSV columns independent of the language.

Older profiles store warnings as fully rendered text. [`diagnostics.ts`](diagnostics.ts) matches whole messages against the `server` dictionary and preserves the supplied paths, mod names and unrecognised messages from external tools.
