// Original marks on a 100 × 60 grid. Model identifiers are only used to
// choose the pictogram. Display names and slot positions come from the replay.
import type { PageArt } from './pageArt'

const shapes: Record<string, string> = {
  mountain:
    'M4 52L34 7L48 27L64 4L97 52ZM22 34L34 26L40 31L43 28L34 15ZM47 36L60 25L66 31L70 24L80 33L64 12Z',
  scout:
    'M12 33L18 12H39L43 18H57L61 12H82L88 33H80L71 26L62 26L55 33H45L36 26L26 26L17 33ZM46 37H54V44H46ZM42 41A17 17 0 1 0 8 41A17 17 0 1 0 42 41M36 41A11 11 0 1 0 14 41A11 11 0 1 0 36 41M92 41A17 17 0 1 0 58 41A17 17 0 1 0 92 41M86 41A11 11 0 1 0 64 41A11 11 0 1 0 86 41',
  shovel: 'M16 36L33 24L40 30L77 9L74 4L94 6L91 22L84 17L46 39L49 46L30 55L9 53Z',
  assault:
    'M16 36L33 24L40 30L77 9L74 4L94 6L91 22L84 17L46 39L49 46L30 55L9 53ZM13 5H33L47 18L36 24L27 17L20 20ZM63 34L91 52L85 58L55 39Z',
  aid: 'M40 4H60V21H77V40H60V57H40V40H23V21H40Z',
  fieldGun:
    'M7 49L37 29L32 12L39 7L54 19L94 13L95 20L53 29L23 49ZM77 42A15 15 0 1 0 47 42A15 15 0 1 0 77 42M70 42A8 8 0 1 1 54 42A8 8 0 1 1 70 42',
  siege: 'M4 42V31H28L39 22L76 2L84 15L53 33L65 42ZM4 46H89L82 56H10Z',
  gun: 'M6 24H28V17H42L48 24H72V19H96V32H72V28H48L42 37H34L28 44H18L23 33H6Z',
  turret: 'M6 48H80V40H6ZM14 36L25 14H53L67 28H97V34H61V36Z',
  mg: 'M8 18H18V12H44V16H56V19H89V15H96V25H54V31H45L48 44H38L32 31H26L19 41H9L14 29H8Z',
  radiator:
    'M12 20H26V10H39V6H58V12H49V16H68V22L83 15H91V45H82L70 38V46H55L49 52H29L23 44H12ZM19 26V38H28L34 46H46L52 40H63V24H40V18H32V26Z',
  prop: 'M42 26Q7 12 19 4Q31 -2 45 23Q50 19 56 23Q81 -2 86 12Q91 22 59 29L57 36Q76 62 57 57Q48 55 48 39L43 37Q7 52 13 38Q18 29 42 31ZM54 30A4 4 0 1 1 46 30A4 4 0 1 1 54 30',
  fuel: 'M26 10L33 3H62L74 15V56H26ZM38 8L34 13H64L60 8ZM33 24L43 34L33 45L36 49L50 38L62 49L67 45L56 34L67 24L63 20L50 30L37 20Z',
  plate: 'M49 3L82 12V28Q81 48 49 58Q18 45 17 28V12ZM49 10L25 17V28Q26 41 49 51Z',
  tracks:
    'M6 25H94L81 48H21ZM25 36A5 5 0 1 1 35 36A5 5 0 1 1 25 36M45 36A5 5 0 1 1 55 36A5 5 0 1 1 45 36M65 36A5 5 0 1 1 75 36A5 5 0 1 1 65 36M31 21L37 11H63L69 21Z',
  radio:
    'M22 55V30H39L25 5L30 2L46 30H74V55ZM28 36V47H45V36ZM57 42A5 5 0 1 0 67 42A5 5 0 1 0 57 42M59 16Q70 20 74 28L69 29Q66 23 58 21ZM59 5Q80 7 87 26L82 27Q76 12 58 10Z',
  torpedo: 'M6 24L13 16L28 24H78L96 30L78 37H28L13 45L6 38L16 30ZM64 28V33H69V28Z',
  depth: 'M18 15H82V45H18ZM30 19V41H35V19ZM65 19V41H70V19ZM12 19V40H5V19ZM88 19V40H95V19Z',
  bomb: 'M8 15L36 23Q62 10 84 24Q94 30 84 36Q62 50 36 37L8 45Z',
  scope:
    'M24 30A26 26 0 1 1 76 30A26 26 0 1 1 24 30M30 30A20 20 0 1 1 70 30A20 20 0 1 1 30 30M11 28H89V32H11ZM48 1H52V59H48Z',
  spanner: 'M14 47L52 24Q50 4 74 6L62 15L68 23L88 14Q89 30 65 34L27 55Z',
  ammo: 'M19 50V19L27 6L36 19V50ZM42 50V19L50 6L59 19V50ZM65 50V19L73 6L82 19V50Z',
}
const kinds: [RegExp, string][] = [
  [/anti_air/, 'anti_air'],
  [/anti_tank/, 'anti_tank'],
  [/flame/, 'flame'],
  [/helicopter/, 'helicopter'],
  [/super_heavy_artillery/, 'siege'],
  [/field_gun/, 'fieldGun'],
  [/artillery|rocket/, 'guns'],
  [/mechanized/, 'mechanized'],
  [/motorized|logistics/, 'transport'],
  [/mountain/, 'mountain'],
  [/infantry|marine|cavalry|paratrooper/, 'general'],
  [/hospital/, 'aid'],
  [/recon|rangers/, 'scout'],
  [/assault_engineer/, 'assault'],
  [/engineer/, 'shovel'],
  [/suspension/, 'tracks'],
  [/turret/, 'turret'],
  [/radio|radar|sonar/, 'radio'],
  [/fuel/, 'fuel'],
  [/armor_plate|_armor/, 'plate'],
  [/engine_\d|propeller/, 'prop'],
  [/engine/, 'radiator'],
  [/torpedo/, 'torpedo'],
  [/depth_charge/, 'depth'],
  [/bomb/, 'bomb'],
  [/fire_control/, 'scope'],
  [/maintenance/, 'spanner'],
  [/ammo/, 'ammo'],
  [/mg_|machine_gun/, 'mg'],
  [/cannon|gun|howitzer|battery|armament|secondaries/, 'gun'],
  [/tank|armor/, 'tanks'],
]
const icons = new Map<string, Path2D>()
export function mark(a: PageArt, type: string, x: number, y: number, w: number, color: string) {
  const name = kinds.find(([pattern]) => pattern.test(type))?.[1] ?? 'support'
  if (!shapes[name]) return a.glyph(name, x, y, w, color)
  if (!icons.has(name)) icons.set(name, new Path2D(shapes[name]))
  const c = a.c
  c.save()
  c.translate(x - w / 2, y - 0.3 * w)
  c.scale(w / 100, w / 100)
  c.fillStyle = color
  c.fill(icons.get(name)!, 'evenodd')
  c.restore()
}
