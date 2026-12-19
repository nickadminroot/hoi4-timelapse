import '@fontsource-variable/manrope/index.css'
import '@fontsource-variable/roboto-condensed/index.css'
import '@fontsource/ibm-plex-mono/cyrillic-500.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
export const loadFonts = () =>
  Promise.all(
    ['800 12px "Manrope Variable"', '590 26px "Roboto Condensed Variable"', '500 12px "IBM Plex Mono"'].map(
      (s) => document.fonts.load(s, '123 АБв DEg'),
    ),
  )
