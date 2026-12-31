// Ink silhouettes in a common 24 x 20 grid for counters and the panel.
export const signs = {
  damaged: 'M0 20V9l7-5v5l6-4-4 8h4l-3 7Zm14 0 5-11h-5l4-9h4l2 20Z',
  radiation:
    'M12 7.7a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 1 1 0-4.6ZM2 10a10 10 0 0 1 5-8.66L10 6.54A4 4 0 0 0 8 10ZM17 1.34A10 10 0 0 1 22 10H16A4 4 0 0 0 14 6.54ZM17 18.66a10 10 0 0 1-10 0L10 13.46a4 4 0 0 0 4 0Z',
  raid: 'M12 0h7l-2 3 2 3h-4l-1 3a7 5-45 1 1-6-2l3-1V2h3ZM0 0l7 5-1 1ZM17 14l6 6-8-4ZM18 11l6 1-6 1Z',
  fuel: 'M12 0C9 5 5 8 5 12a7 7 0 1 0 14 0c0-4-4-7-7-12ZM7 12h2a3 3 0 0 0 3 3v2a5 5 0 0 1-5-5Z',
  gauge: 'M1 16a11 11 0 1 1 22 0h-3a8 8 0 1 0-16 0ZM10 14l7-6-3 8a2.5 2.5 0 1 1-4-2Z',
  rifle: 'M0 16l9-7-1-1 2-2 1 1 3-2 2 .5 6-5 1 1.5-6 5-1 2-3 2 3 3-2 2-3-4-3 2-1-1-4 7Z',
  truck: 'M1 4h13v10H1Zm14 3h5l3 5v4h-2a3 3 0 1 1-6 0H9a3 3 0 1 1-6 0H1v-1h14Zm2 2v3h4l-2-3Z',
  apc: 'M1 7h12V4h3V2h2v2h5v1h-5v2l5 4-1 3H2Zm2 8h4v3H3Zm5 0h4v3H8Zm5 0h4v3h-4Zm5 0h3v3h-3Z',
  crate: 'M2 4h7V1h6v3h7v4H2Zm0 6h5v8H2Zm7 0h6v8H9Zm8 0h5v8h-5ZM11 3v1h2V3Z',
  wing: 'M12 5l2 6 9-7-1 4-8 6h-4L2 8 1 4l9 7ZM4 12l6 4h4l6-4-1 3-5 3h-4l-5-3Z',
  anchor:
    'M12 0a4 4 0 0 0-1.5 7.7V9H6v2.5h4.5v5.1a9 9 0 0 1-5.7-4L7 12 1 8 0 15l2.1-1.1A12 12 0 0 0 12 20a12 12 0 0 0 9.9-6.1L24 15l-1-7-6 4 2.2.6a9 9 0 0 1-5.7 4v-5.1H18V9h-4.5V7.7A4 4 0 0 0 12 0Zm0 2.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 1 1 0-3Z',
  flag: 'M4 0h3v1h14l-4 5 4 5H7v9H4Z',
  battle:
    'M2 0l4 1 12 12 2-2 1.5 1.5-2 2 3 3-2 2-3-3-2 2L14 17l2-2L3 4ZM22 0l-1 4-6 6-2-2 5-7ZM9 10l2 2-3 3 2 2-1.5 1.5-2-2-3 3-2-2 3-3-2-2L4 11l2 2Z',
  sunk: 'M1 3l15 8-6 1-7-4Zm5 1 2-4 3 1.5-1 2 4 2-1 2ZM15 6h3V0h3v6h3l-4.5 6ZM1 16l4-2 4 2 4-2 4 2 4-2 2 1v3l-2-1-4 2-4-2-4 2-4-2-4 2Z',
  ring: 'M12 0a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm0 2.8a7.2 7.2 0 1 1 0 14.4 7.2 7.2 0 1 1 0-14.4Zm0 4a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 1 0 0-6.4Z',
  overrun: 'M0 2h6l7 8-7 8H0l7-8Zm11 0h6l7 8-7 8h-6l7-8Z',
  isolated:
    'M21 5a10 10 0 1 0 0 10l-2.6-1.4a7.3 7.3 0 1 1 0-7.2ZM12 6.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 1 0 0-6.4Z',
  escaped: 'M19 3a10 10 0 1 0 0 14l-2-2a7.2 7.2 0 1 1 0-10Zm-9 5.5h8L16 6h3l5 4-5 4h-3l2-2.5h-8Z',
  lost: 'M5 1l7 7 7-7 2 2-7 7 7 7-2 2-7-7-7 7-2-2 7-7-7-7Z',
  unknown: 'M6 6a6 6 0 1 1 9.5 4.9l-2 1.6v1.4h-3V11l3-2.3A3.1 3.1 0 1 0 9 6Zm4.2 10h3.6v3.5h-3.6Z',
  soldier:
    'M2 19v-3l1.6-2L9 12v-1L7.5 9.5 7 7H4.8L5 5l1.4-.6C7 1 9 0 12 0s5 1 5.6 4.4L19 5l.2 2H17l-.5 2.5L15 11v1l5.4 2 1.6 2v3H2Z',
  tank: 'M1 9h3l1-1h12l3 2h2l1 2H1V9Zm10-7 4 1 1 1h8v2h-8l-1 1H5V4l1-1h3V1h2v1ZM1 13h22v2l-4 4H5l-4-4v-2Zm4 2 1 2h12l2-2Z',
  plane: 'M10.6 2 12 0l1.4 2 .5 5 9 5v2l-9-2 .1 4 2.5 2v1.5L12 19l-4.5.5V18l2.5-2 .1-4-9 2v-2l9-5Z',
  gun: 'M1 16 9 12l3-5 9-6 1 2-9 7v3h-3l-8 5Zm7-6a5 5 0 1 1 0 10 5 5 0 1 1 0-10Zm0 3a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM20 0h2l2 3-2 1Z',
  ship: 'M0 10h15l9-2-5 8H3Zm3-2V5h4V1h3v4h2V3h3v5ZM2 18h19v2H2Z',
  division: 'M0 1h24v18H0ZM6 4l6 4.4L18 4ZM3 5v10l7-5Zm3 11h12l-6-4.4Zm15-1V5l-7 5Z',
  factory: 'M1 19V2h4l1 8 6-4v4l8-4v13ZM5 13v3h3v-3Zm8 0v3h3v-3Z',
  // The construction menu distinguishes the mills with a girder and a
  // spanner. Keep open gaps between them and the stacks in one-colour ink.
  civilianFactory: 'M7 12V7l4-4v4l4-4v5h1V0h2.5v8H20V0h2.5v8L24 10v2ZM0 14h18v2h-7.5v2H18v2H0v-2h7.5v-2H0Z',
  armsFactory:
    'M8 7a5 5 0 0 0-6-6l3 3-2 2-3-3a5 5 0 0 0 6 6l6 6a5 5 0 0 0 6 5l-3-3 2-2 3 3a5 5 0 0 0-6-6ZM10 6l3-3v4l3-3v4h1V0h2.5v8H21V0h2.5v12h-3L18 10h-4Z',
  dockyard:
    'M1 2h9V0h7v6h-2v11h1v-6l4-3 4 3v9H4v-3h4V6L5 4H3v5l1 1v2H0v-2l1-1ZM10.5 6v3h2V6Zm0 6v5h2v-5Zm8.5 1v4h2v-4Z',
  conversionRight: 'M0 8.9H19L15.8 5.7H19L24 10L19 14.3H15.8L19 11.1H0Z',
  conversionDown: 'M10.6 0H13.4V14L17 10.4H20L12 20L4 10.4H7L10.6 14Z',
  industry: 'M1 19V1h3v9l2-1V4h3v3l4-2 5 3V6h5v13h-8v-6h-4v6ZM5 12v3h3v-3Zm13 0v3h2v-3Z',
  shield: 'M12 0 21 3V9C21 14 17 17 12 20 6 17 3 14 3 9V3ZM11 3 6 5v4c0 3 2 5 5 7Z',
  star: 'm12 0 3.1 6.4L22 7.5l-5 4.8 1.2 6.8-6.2-3.3-6.2 3.3L7 12.3l-5-4.8 6.9-1.1Z',
}
export type Sign = keyof typeof signs
