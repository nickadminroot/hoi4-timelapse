// Original class illustrations in side elevation. The component register
// alongside the drawing, not the outline, specifies the actual saved design.
import { clamp } from '../src/data'
import { enter, mix } from './pageArt'
import type { DesignSeries, DesignStage } from '../src/designData'

type Pen = {
  fill: (path: string, shade?: number) => void
  line: (path: string, w?: number) => void
  circle: (x: number, y: number, r: number, shade?: number) => void
}
const paths = new Map<string, Path2D>()
const path = (d: string) => {
  let p = paths.get(d)
  if (!p) {
    p = new Path2D(d)
    paths.set(d, p)
  }
  return p
}
function tank({ line, fill, circle }: Pen, stage: DesignStage) {
  const long = stage.modules.some((m) => /^tank_.*(cannon|high_velocity)/.test(m.type))
  const modules = stage.modules.map((m) => m.type)
  fill('M58 164L101 153H490L548 172L541 199L494 238H102L55 206Z', 0.91)
  fill('M70 175H530L524 199L486 225H109L69 201Z', 0.48)
  line('M65 170L135 176H474L540 179M90 221L107 232H489L530 201', 4)
  for (const x of [92, 509]) {
    circle(x, 190, 24, 0.81)
    circle(x, 190, 18, 0.22)
    circle(x, 190, 7, 0.9)
  }
  for (let i = 0; i < 7; i++) {
    const x = 150 + i * 50
    circle(x, 203, 23, 0.84)
    circle(x, 203, 17, 0.35)
    circle(x, 203, 7, 0.87)
    if (i < 6) circle(x + 25, 181, 9, 0.87)
  }
  for (let i = 0; i < 33; i++) line(`M${105 + i * 12} 229v10`, 2)
  fill('M41 169L64 129H190L226 109H413L482 138L532 144L557 170H479L468 162H144L112 169Z', 0.37)
  fill('M66 130H205L183 146H55ZM459 132L478 141H512L530 155H444Z', 0.58)
  fill('M48 149H428L473 166H118L100 175H40Z', 0.68)
  fill('M96 121H167V129H96ZM187 110H421V122H187Z', 0.88)
  fill('M195 109L214 60L250 50H358L391 66L403 107L390 114H227Z', 0.31)
  fill('M335 56L389 68L410 111H346Z', 0.57)
  fill('M233 49V33H242V27H286V33H295V49ZM378 67H417L438 78V97H386Z', 0.72)
  if (long) fill('M422 78L680 73V86L420 91Z M654 69H701V89H654Z', 0.64)
  else if (modules.includes('tank_heavy_machine_gun')) fill('M423 81H523V87H423ZM518 79H538V89H518Z', 0.81)
  else if (modules.includes('flamethrower')) fill('M424 78H482V88H424ZM453 87L460 97H490V91H467V87Z', 0.8)
  else fill('M423 76H558V94H423Z M532 73H566V97H532Z', 0.64)
  if (modules.includes('expanded_fuel_tank')) {
    fill('M46 88H150V130H46Z', 0.53)
    for (const x of [54, 91, 128]) line(`M${x} 88v42`, 5)
    circle(150, 109, 21, 0.72)
  }
  if (modules.some((k) => k.startsWith('tank_radio'))) line('M238 49L202 3', 2.4)
  if (modules.some((k) => k.startsWith('secondary_turret')))
    fill('M419 138V108L461 101L489 117V139Z M486 114H563V121H486Z', 0.5)
  line(
    'M224 65H342M227 73H252V99H221ZM301 75H325V94H301ZM249 36H278M355 62L354 31M268 25V14M386 131L431 142M193 153L188 164M295 153V164M398 153L407 164M65 138H151',
    2,
  )
  for (let i = 0; i < 13; i++) circle(218 + i * 13, 104, 2, 0.9)
  for (let i = 0; i < 18; i++) line(`M${74 + i * 5} 133l-3 9`, 1.7)
  circle(495, 138, 8, 0.85)
}
function plane({ fill, line, circle }: Pen, stage: DesignStage) {
  const multi = stage.modules.some((m) => /engine.*[2346]x/.test(m.type))
  fill('M259 144Q225 142 163 104L92 69L120 66L354 130Z', 0.36)
  fill('M554 127L588 119L635 24Q662 21 672 34L661 117L634 142Z', 0.33)
  fill(
    'M72 126Q86 102 182 100L207 100Q218 94 233 75L281 76Q306 78 331 102Q406 123 648 107L688 122L658 137Q517 160 345 169L333 187L262 187L241 170Q118 166 79 147Z',
    0.31,
  )
  fill(
    'M79 144Q204 145 344 150Q521 145 661 130L647 138Q496 163 343 169L333 185L263 185L246 170Q109 163 79 144Z',
    0.57,
  )
  fill('M209 101L237 70H276Q298 71 312 82L329 103L237 101Z', 0.78)
  line(
    'M238 71L247 102M287 73L290 103M326 102L351 150M162 102V159M272 117L469 119M440 128L466 160M571 126L589 143M665 30L647 103M155 117H189M155 124H189',
    2.3,
  )
  fill('M563 115L695 111L702 119L570 131L542 122Z', 0.64)
  fill('M185 142L306 134L513 240L457 244L244 173Z', 0.23)
  line('M223 151L447 227L498 233M337 153L312 159L330 183M361 162L342 170L360 198', 2)
  const nose = multi ? 146 : 73,
    y = multi ? 158 : 134
  if (multi) fill('M133 154L152 136L226 140L311 177L202 176L161 175Z', 0.56)
  fill(`M${nose} ${y - 17}q-50 16 0 34Z`, 0.81)
  line(`M${nose - 14} ${y - 87}l9 172`, 4)
  for (let i = 0; i < 6; i++) line(`M${nose + 17 + i * 8} ${y - 5}l-3 7`, 3)
  circle(nose - 13, y, 5, 0.91)
  if (stage.modules.some((m) => m.type.includes('torpedo'))) {
    fill('M219 183H255V198H219Z M322 183H350V198H322Z', 0.65)
    fill('M158 203Q164 194 184 194H382L421 189V216L382 210H184Q166 210 158 203Z', 0.72)
  }
  if (stage.modules.some((m) => m.type.includes('heavy_mg')))
    line('M345 180H266M374 192H287M402 206H334', 4.4)
  if (stage.modules.some((m) => m.type.includes('turret')))
    fill('M327 104Q344 78 371 113ZM361 98L427 81L428 85L365 104Z', 0.74)
}
function ship({ fill, line, circle }: Pen, stage: DesignStage) {
  const submarine =
    stage.modules.some((m) => m.type.includes('sub_') || m.type.includes('submarine')) ||
    /подвод|подлод|submarine/i.test(stage.name)
  if (submarine) {
    fill('M33 166L111 153L192 145H486L574 150L679 153Q716 154 699 177Q675 194 563 197H188L44 180Z', 0.52)
    fill('M135 152L169 140L291 137L299 76H386L403 135L550 141L603 151Z', 0.33)
    fill('M42 165L19 143H73L98 156L103 172L68 188H30Z M294 75V64H333V76Z', 0.69)
    line(
      'M40 169L656 172L695 159M172 141H567M331 67V23H345M349 76V39H357M368 75V51M386 80L296 78V120M452 139V118L505 111M295 101L119 139M389 100L616 148',
      2.5,
    )
    for (let i = 0; i < 32; i++) line(`M${151 + i * 14} 159h5`, 3)
    return
  }
  fill('M21 164H483L516 149L704 140L672 198L620 209H93L36 190Z', 0.37)
  fill('M37 186H676L661 208H85Z', 0.73)
  fill('M114 161L122 130H182V146H337V137H406V162ZM365 161V113H430V129H474V153H523V161Z', 0.55)
  fill('M206 143L198 88H232L242 143ZM295 143L286 88H320L331 143Z', 0.46)
  fill(
    'M197 87H233V99H197ZM286 87H320V99H286ZM386 112V80H448V110L427 117ZM113 136L82 136L75 146H113ZM511 145V132H560L568 146Z',
    0.74,
  )
  line(
    'M38 136L139 142M552 136L617 120M430 77L418 23L405 78M383 42H442M388 60H450M425 25L661 139M417 26L117 122M41 162L166 58L188 128M162 58L144 130M133 83H192M415 25L146 63M121 130L134 130',
    2.3,
  )
  if (stage.modules.some((m) => /cruiser|heavy_battery/.test(m.type))) {
    fill('M72 163L97 140H295L346 127H493L542 152H621V164Z', 0.68)
    fill(
      'M94 155V125L130 120L157 134V155Z M452 130V105L490 102L516 114V130Z M548 151V128L594 120L609 134V151Z',
      0.43,
    )
    line('M97 130L16 116M97 136L16 124M491 113L590 91M490 119L592 99M598 131L692 106M596 139L696 116', 4.1)
  }
  if (stage.modules.some((m) => m.type.includes('radar'))) fill('M371 9H464V36H371Z M377 14H458V31H377Z', 0.7)
  if (stage.modules.some((m) => m.type.includes('depth_charge'))) {
    for (const x of [53, 69, 85]) circle(x, 155, 7.8, 0.7)
  }
  for (let i = 0; i < 37; i++) circle(66 + 16 * i, 175, 2, 0.89)
  for (let i = 0; i < 8; i++) line(`M${385 + i * 7} 91v8`, 2)
}
export function blueprint(
  c: CanvasRenderingContext2D,
  kind: DesignSeries['kind'],
  stage: DesignStage,
  x: number,
  y: number,
  w: number,
  color: string,
  t: number,
) {
  const unit = w / 720
  c.save()
  c.translate(x, y)
  c.scale(unit, unit)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const stroke = mix(color, '#0d2732', 0.65),
    paper = '#eeefe7'
  const pen: Pen = {
    fill(d, shade = 0.5) {
      c.fillStyle = mix(paper, stroke, shade)
      c.fill(path(d))
      pen.line(d, 2.9)
    },
    line(d, width = 2.4) {
      c.strokeStyle = stroke
      c.lineWidth = width
      c.stroke(path(d))
    },
    circle(x, y, r, shade = 0.6) {
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.fillStyle = mix(paper, stroke, shade)
      c.fill()
      c.strokeStyle = stroke
      c.lineWidth = clamp(r / 5, 1.2, 2.6)
      c.stroke()
    },
  }
  const q = enter(t, 0, 1.25)
  c.save()
  c.globalAlpha *= 0.135
  for (let x = 0; x <= 720; x += 40) pen.line(`M${x} 0v280`, 1.25)
  for (let y = 0; y <= 280; y += 40) pen.line(`M0 ${y}h720`, 1.25)
  c.restore()
  c.beginPath()
  c.rect(-2, -4, 728 * q, 300)
  c.clip()
  if (kind === 'tank') tank(pen, stage)
  if (kind === 'air') plane(pen, stage)
  if (kind === 'ship') ship(pen, stage)
  c.restore()
}
