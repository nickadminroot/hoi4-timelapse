// Ink silhouettes in a common 24 x 20 grid for counters and the panel.
export const signs = {
  soldier:
    'M2 19v-3l1.6-2L9 12v-1L7.5 9.5 7 7H4.8L5 5l1.4-.6C7 1 9 0 12 0s5 1 5.6 4.4L19 5l.2 2H17l-.5 2.5L15 11v1l5.4 2 1.6 2v3H2Z',
  tank: 'M1 9h3l1-1h12l3 2h2l1 2H1V9Zm10-7 4 1 1 1h8v2h-8l-1 1H5V4l1-1h3V1h2v1ZM1 13h22v2l-4 4H5l-4-4v-2Zm4 2 1 2h12l2-2Z',
  plane: 'M10.6 2 12 0l1.4 2 .5 5 9 5v2l-9-2 .1 4 2.5 2v1.5L12 19l-4.5.5V18l2.5-2 .1-4-9 2v-2l9-5Z',
  gun: 'M1 16 9 12l3-5 9-6 1 2-9 7v3h-3l-8 5Zm7-6a5 5 0 1 1 0 10 5 5 0 1 1 0-10Zm0 3a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM20 0h2l2 3-2 1Z',
  ship: 'M0 11h23l-4 6H4L0 11Zm5-1V7h3V2h2v3h4v2h3v3Zm12-1 6-2v1l-6 2zM1 19l3-1 4 1 4-1 4 1 4-1 3 1v1H1Z',
  division: 'M1 2h22v16H1Zm2 2v12h18V4Zm0-1 19 12-1 2L2 5ZM2 15 21 3l1 2L3 17Z',
  factory: 'M1 19V2h4l1 8 6-4v4l8-4v13ZM5 13v3h3v-3Zm8 0v3h3v-3Z',
  shield: 'M12 0 21 3V9C21 14 17 17 12 20 6 17 3 14 3 9V3ZM11 3 6 5v4c0 3 2 5 5 7Z',
  star: 'm12 0 3.1 6.4L22 7.5l-5 4.8 1.2 6.8-6.2-3.3-6.2 3.3L7 12.3l-5-4.8 6.9-1.1Z',
}
export type Sign = keyof typeof signs
