// Пиксельная сцена 240×170: луна, портал и живое отражение в озере. Игрок поверх неё кубической моделью, как в самой игре.
const scene = (() => {
  const W = 240, SHORE = 121, WATER = 49, MOON = { x: 150, y: 64, r: 37 };
  const view = document.getElementById('scene').getContext('2d'), ZOOM = 4;
  const layer = (h, o) => Object.assign(document.createElement('canvas'), { width: W, height: h }).getContext('2d', o);
  const ctx = layer(SHORE + WATER, { willReadFrequently: true }), clean = layer(SHORE);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const load = n => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = `img/${n}.png`; });
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => v / 16 + 1 / 32);

  const PORTAL = ['#4A26A0', '#6A3AD0', '#8A5AEC', '#B493FA', '#E3D6FF'];
  const RAMP = ['#13121A', '#1A1825', '#231F35', '#302849', '#413463', '#574580', '#70599F', '#8E7ABB', '#AE9CD4', '#CDC1E5', '#E4DCF3'].map(rgb);
  const VIOLET = ['#3A2570', '#5230A5', '#7448D2'].map(rgb);
  const DEEP = [18, 17, 25];

  // яркость 0..255 -> дробный номер цвета в RAMP
  const level = new Float32Array(256);
  const lum = RAMP.map(c => (c[0] + c[1] + c[2]) / 3);
  for (let l = 0; l < 256; l++) {
    let i = 0;
    while (i < lum.length - 2 && l > lum[i + 1]) i++;
    level[l] = Math.min(lum.length - 1, Math.max(0, i + (l - lum[i]) / (lum[i + 1] - lum[i])));
  }

  const BATS = {
    big: [['#.......#', '##.#.#.##', '#########', '.#######.', '...###...', '....#....'],
          ['.........', '...#.#...', '.#######.', '#########', '##.###.##', '#...#...#']],
    small: [['#...#', '#####', '..#..'], ['.....', '.###.', '#.#.#']],
  };
  const flock = [
    { s: 'big', x: 128, y: 48, rx: 9, ry: 4, v: .32, f: 2.6, p: 0 },
    { s: 'small', x: 145, y: 39, rx: 14, ry: 5, v: .45, f: 4, p: 2 },
    { s: 'small', x: 164, y: 49, rx: 10, ry: 6, v: .38, f: 3.6, p: 4 },
  ];
  // тёмные разрывы и блики на воде
  const rnd = (a, b) => a + Math.random() * (b - a);
  const gaps = Array.from({ length: 260 }, () => ({ x: rnd(0, W), y: rnd(3, WATER) | 0, n: rnd(5, 18), v: rnd(-1.5, 1.5) }));
  const glints = Array.from({ length: 70 }, () => ({ dx: rnd(-1, 1) + rnd(-1, 1), y: rnd(8, 34) | 0, n: rnd(2, 8), p: rnd(0, 6.3) }));

  let bg, light, stars = [], running = false, last = 0;
  let level01 = 0, target = 0;                      // заполнение портала
  let swirl = 0, seen = 0;                          // поворот вихря и время прошлого кадра
  // Игрок: дома, входит, внутри, выходит. now это секунды внутри текущего действия.
  const HOME = 124, STOP = 136.6, SPAT = 130, GROUND = 100, EYE = { x: 149.5, y: 84.5 };
  const IN = { walk: .1, touch: 2.05, grab: 2.95, peek: 5.1, slip: 6.1, gone: 6.55, end: 7.1 };
  const OUT = { spit: .45, land: 1.05, sword: 1.75, stuck: 2.1, rise: 2.7, take: 3.35, back: 3.65, end: 5.4 };
  let act = 'home', now = 0, inside = false;
  const sparks = Array.from({ length: 40 }, (_, i) => ({ a: rnd(0, 6.3), r: rnd(12, 27), at: i * .05, c: 2 + i % 3 }));
  const clamp = v => Math.min(1, Math.max(0, v));
  const ease = (a, b, v) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const snap = (a, b, v) => { const k = clamp((v - a) / (b - a)) - 1; return 1 + 2.7 * k * k * k + 1.7 * k * k; };  // резко, с перелётом
  const hold = (a, b, v) => snap(a, a + .16, v) - ease(b, b + .14, v);                                            // поза с замиранием
  const thrill = () => act === 'in' ? ease(IN.touch, IN.grab + .4, now) * (1 - ease(IN.gone, IN.end, now))
    : act === 'out' ? ease(0, OUT.spit, now) * (1 - ease(OUT.land, OUT.sword, now)) + ease(OUT.sword - .2, OUT.sword, now) * (1 - ease(OUT.stuck, OUT.rise, now)) : 0;

  function drawPortal(t) {
    const rows = Math.round(18 * level01), hot = thrill();
    swirl += Math.min(.2, Math.max(0, t - seen)) * 1.8 * (1 + 3 * hot); seen = t;
    const rings = (act === 'in' ? [IN.touch, IN.grab, IN.peek - .1, IN.gone - .1] : act === 'out' ? [OUT.spit - .15, OUT.sword - .1] : []).map(a => (now - a) / .6);
    for (let y = 18 - rows; y < 18; y++) for (let x = 0; x < 12; x++) {
      const dy = y - 8.5, dx = (x - 5.5) * 1.3, far = Math.hypot(dx, dy);
      let v = 1.7 + hot * .4 + 1.3 * Math.sin(Math.atan2(dy, dx) * 2 + far * .75 - swirl) + .5 * Math.sin(x * 7.1 + y * 3.3);
      for (const k of rings) if (k > 0 && k < 1 && Math.abs(far - k * 13) < 1.4) v += 2.6 * (1 - k * .6);
      ctx.fillStyle = PORTAL[Math.max(0, Math.min(4, Math.round(v)))];
      ctx.fillRect(144 + x, 76 + y, 1, 1);
    }
    if (level01 < 1) return;
    ctx.drawImage(light, 0, 0);
    if (hot > 0) { ctx.globalAlpha = hot * .8; ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(light, 0, GROUND, W, 21, 0, GROUND, W, 21); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
  }

  function drawSparks() {
    const from = act === 'in' ? IN.touch : act === 'out' ? OUT.spit - .1 : 0;
    if (!from) return;
    for (const s of sparks) {
      let k = act === 'in' ? (now - from - s.at) / .7 : (now - from - s.at * .3) / .8;
      if (k <= 0 || k >= 1) continue;
      if (act === 'out') k = 1 - k;                  // при выходе искры летят наружу
      const r = s.r * (1 - k * k), a = s.a + k * k * 3.5, y = Math.round(EYE.y + Math.sin(a) * r);
      if (y >= GROUND) continue;
      ctx.fillStyle = PORTAL[s.c];
      ctx.fillRect(Math.round(EYE.x + Math.cos(a) * r), y, 1, 1);
    }
  }

  // --- игрок: шесть кубов с пропорциями из Minecraft, единица равна пикселю сцены ---
  const GRID = 2, BOX = 48, TALL = 1.18;                          // клеток на пиксель сцены и сторона холста с игроком
  const HEAD = [46, 40, 66], SHIRT = [112, 66, 214], SLEEVE = [58, 46, 98], PANTS = { L: [27, 24, 38], R: [48, 40, 72] }, GLOW = [150, 108, 246];
  const BOXES = [                                   // цвет, центр сустава, от него x0 y0 z0 x1 y1 z1, какой сустав
    { c: HEAD, at: [0, 9.6, 0], b: [-1.7, 0, -1.7, 1.7, 3.4, 1.7], j: 'head' },
    { c: SHIRT, at: [0, 4.8, 0], b: [-1.7, 0, -.9, 1.7, 4.8, .9], j: 'body' },
    ...[['L', 1], ['R', -1]].flatMap(([s, d]) => [
      { c: SLEEVE, at: [2.55 * d, 9, 0], b: [-.85, -2, -.85, .85, .6, .85], j: 'arm' + s },
      { c: SLEEVE, at: [2.55 * d, 9, 0], b: [-.8, -2.2, -.8, .8, .4, .8], j: 'arm' + s, bend: 'elb' + s, len: 2 },
      { c: PANTS[s], at: [.87 * d, 4.8, 0], b: [-.83, -2.4, -.85, .83, 0, .85], j: 'leg' + s },
      { c: PANTS[s], at: [.87 * d, 4.8, 0], b: [-.8, -2.4, -.82, .8, .5, .82], j: 'leg' + s, bend: 'kne' + s, len: 2.4 },
    ]),
  ];
  const FACES = [[[1, 0, 0], [1, 3, 7, 5]], [[-1, 0, 0], [0, 4, 6, 2]], [[0, 1, 0], [2, 6, 7, 3]], [[0, -1, 0], [0, 1, 5, 4]], [[0, 0, 1], [4, 5, 7, 6]], [[0, 0, -1], [0, 2, 3, 1]]];
  const rotX = ([x, y, z], a) => { const c = Math.cos(a), s = Math.sin(a); return [x, y * c - z * s, y * s + z * c]; };
  const rotY = ([x, y, z], a) => { const c = Math.cos(a), s = Math.sin(a); return [x * c + z * s, y, z * c - x * s]; };
  const rotZ = ([x, y, z], a) => { const c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c, z]; };

  const GUARD = 1.15;                               // угол меча к предплечью, когда он выставлен вперёд
  const CARRY = { armR: -.4, elbR: -1.9, sword: 1.73 };   // меч на плече: локоть согнут, кисть у груди, клинок назад
  const mix = (p, to, k) => { for (const key in to) p[key] += (to[key] - p[key]) * k; };
  const stand = () => ({ x: HOME, y: GROUND - 6.5 * TALL, size: 1, yaw: 1.05, roll: 0, glow: 0, head: 0, look: 0, body: 0,
    armL: 0, armR: 0, legL: 0, legR: 0, armOut: .05, eyes: 1, elbL: 0, elbR: 0, kneL: 0, kneR: 0, grip: 1, twist: 0, pitch: 0, cut: -99, ...CARRY });

  // нога за цикл: пока стоит, ступня не скользит, потом колено сгибается и нога выносится вперёд
  const STEP = 4.2, SWING = .52;
  function leg(q) {
    q = (q / Math.PI % 2 + 2) % 2;
    if (q < 1) return [-Math.asin(Math.sin(SWING) * (1 - 2 * q)), .16 * Math.sin(Math.PI * q)];
    const k = q - 1;
    return [SWING - 2 * SWING * k * k * (3 - 2 * k) - .25 * Math.sin(Math.PI * k), 1.05 * Math.sin(Math.PI * Math.pow(k, .8))];
  }

  // походка вразвалку: плечи против бёдер, рука болтается с опозданием, голова держит курс
  function walk(p, from, to, k, power) {
    k = clamp(k);
    const way = to - from, q = (way * k / STEP + .5) * Math.PI, turn = Math.cos(q - .25), [hl, kl] = leg(q), [hr, kr] = leg(q + Math.PI);
    p.x = from + way * k;
    mix(p, { legL: hl, kneL: kl, legR: hr, kneR: kr }, power);
    const reach = Math.max(Math.cos(p.legL) + Math.cos(p.legL + p.kneL), Math.cos(p.legR) + Math.cos(p.legR + p.kneR)) * 2.4;
    p.y += (4.8 - reach) * TALL;                      // опорная ступня всегда на земле
    const lag = Math.cos(q - .75), bob = Math.cos(2 * q - .9);
    p.armL += .62 * lag * power; p.elbL -= (.3 + .28 * Math.cos(q - 1.4)) * power; p.armOut += .06 * power;
    p.twist = .34 * turn * power; p.look -= .28 * turn * power; p.roll += (.05 * turn + .03 * bob) * power;
    p.head += .07 * bob * power; p.armR += .07 * lag * power; p.sword += .07 * Math.cos(2 * q - 1.6) * power;
  }

  // дома: вес на одной ноге, меч на плече, дышит, поглядывает по сторонам
  let gaze = 0;
  function loose(p, breath) {
    mix(p, { legL: -.3, kneL: .42, armL: .1, elbL: -.3, roll: .06, head: -.06 }, 1);
    p.armR += breath * .03; p.armL += breath * .05; p.y += breath * .12;
  }
  function idle(p, t) {
    const c = t % 9;
    loose(p, Math.sin(t * 2));
    p.look = gaze = -.8 * (ease(2.5, 3.3, c) - ease(4.6, 5.4, c));
  }

  // подходит вразвалку, портал хватает его прямо на шаге, он упирается, его срывает, крутит и болтает, а он вырывается
  function entering(p, v, t) {
    loose(p, 0); p.look = gaze * (1 - ease(0, .4, v));
    const went = clamp((v - IN.walk) / (IN.touch - IN.walk)), path = went < .12 ? went * went / .24 : went - .06;   // разгон и ровный ход до самого портала
    walk(p, HOME, STOP, path / .94, ease(IN.walk, IN.walk + .3, v));
    p.glow = ease(130, STOP, p.x) * .35;
    if (v <= IN.touch) return;

    // упёрся пятками и отклонился назад, меч сорвало с плеча к порталу, ноги едут рывками
    const u = clamp((v - IN.touch) / (IN.grab - IN.touch)), dig = snap(IN.touch, IN.touch + .28, v) * (1 - ease(IN.grab - .1, IN.grab + .25, v)), held = ease(IN.grab - .15, IN.grab + .3, v);
    const heave = Math.sin(u * Math.PI * 5), scrape = Math.sin(v * 21);
    p.eyes = 2;
    mix(p, { roll: .5 + .1 * heave, legL: -.62 + .2 * scrape, kneL: .3 - .2 * scrape, legR: -.28 - .2 * scrape, kneR: .3 + .2 * scrape,
      armL: 1.5 + .5 * Math.sin(v * 15), elbL: -.5, armR: -1.35 + .15 * heave, elbR: -.25, sword: .3 + .12 * scrape, head: .25, armOut: .35 }, dig);
    p.x += -2.6 * dig + 5 * u * u - 1.1 * Math.max(0, heave) * u * (1 - u) * 2; p.y += .8 * dig;
    // барахтается: каждая рука и нога сама по себе
    mix(p, { armL: -1.5 + 1.9 * Math.sin(v * 13), elbL: -.9 + .9 * Math.sin(v * 13 - 1.3), armR: -1.3 + 1.7 * Math.sin(v * 10.5 + 2), elbR: -.8 + .8 * Math.sin(v * 10.5 + .7),
      legL: -.2 + 1.4 * Math.sin(v * 13.5 + 1), kneL: 1 + 1 * Math.sin(v * 13.5 - .4), legR: -.2 - 1.4 * Math.sin(v * 11.5 + 1), kneR: 1 - 1 * Math.sin(v * 11.5 - .4),
      armOut: .75 + .45 * Math.sin(v * 9), sword: .9 + .5 * Math.sin(v * 10.5 - .6), head: .55 * Math.sin(v * 10), look: .6 * Math.sin(v * 8 + 1), twist: .6 * Math.sin(v * 9.5) }, held);
    if (v <= IN.grab) return;

    // спираль с рывками назад: четырежды почти вырывается, и каждый раз его утягивает глубже
    const k = clamp((v - IN.grab) / (IN.peek - IN.grab)), dx = p.x - EYE.x, dy = p.y - EYE.y, fight = Math.sin(k * Math.PI * 8) * (1 - k);
    const a = Math.atan2(dy, dx) + 10.2 * Math.pow(k, 1.45) - .45 * fight, r = Math.hypot(dx, dy) * (1 - Math.pow(k, 1.6)) + 6.5 * Math.max(0, fight) * Math.min(1, k * 5);
    const deep = ease(.66, 1, k), sway = Math.min(1, k * 5) * (1 - k * k * k);
    p.x = EYE.x + Math.cos(a) * r; p.y = EYE.y + Math.sin(a) * r;
    p.size = 1 - .4 * k * k; p.roll = p.roll * (1 - k) - 4 * Math.PI * Math.pow(k, 1.35) + .95 * Math.sin(v * 8.5) * sway;
    p.yaw = p.yaw * (1 - k) + 2 * Math.PI * k + .9 * Math.sin(v * 7) * sway; p.pitch = 1.5 * deep + .85 * Math.sin(v * 9.3) * sway;
    p.head = p.head * (1 - deep) - 1.45 * deep; p.cut = deep > 0 ? -9 + 12.2 * deep : -99; p.glow = .35;
    p.grip = 1 - ease(.5, .78, k); if (k > .77) p.sword = null;
    if (v <= IN.peek - .25) return;

    // наружу торчат лицо и руки: вцепился в раму, одна рука сорвалась, схватился снова, и всё
    const out = ease(IN.peek - .25, IN.peek + .05, v), slip = hold(IN.peek + .5, IN.peek + .7, v), end = clamp((v - IN.slip) / (IN.gone - IN.slip)), last = end * end;
    mix(p, { size: 1, armOut: .9 - .75 * ease(0, .4, end) + Math.sin(v * 38) * .04 * (1 - end), armL: -Math.PI + .25 * end, armR: -Math.PI + .7 * slip + .25 * end, elbL: 0, elbR: 0, look: 0, twist: 0 }, out);
    p.size *= 1 - .4 * last; p.y += out * (1 + Math.sin(v * 7) * .4 + .8 * slip); p.roll += out * (.1 * Math.sin(v * 5) + .22 * slip) - 2.2 * last;
    p.cut += .7 * slip + 5.4 * last;
  }

  // портал выплюнул: сидит в шоке, рядом втыкается меч, он встаёт, трясёт головой и пятится домой
  function leaving(p, v, t) {
    const fly = clamp((v - OUT.spit) / (OUT.land - OUT.spit)), up = snap(OUT.rise, OUT.rise + .25, v), sit = 1 - up;
    const jolt = hold(OUT.stuck, OUT.stuck + .25, v), got = v > OUT.take;
    p.sword = got ? GUARD : null; p.armR = p.elbR = 0; p.eyes = v < OUT.end - .5 ? 2 : 1; p.glow = .5 * (1 - ease(OUT.land, OUT.rise, v));
    p.x = SPAT;
    if (fly < 1) {
      p.x = EYE.x + (SPAT - EYE.x) * fly; p.y = EYE.y + (GROUND - 3 - EYE.y) * fly - 34 * fly * (1 - fly);
      p.size = .15 + .85 * Math.min(1, fly * 1.8); p.roll = 6.28 * (1 - fly) * 1.2;
      p.armL = -2.4 + Math.sin(v * 22) * .5; p.armR = -2.4 + Math.cos(v * 22) * .5; p.legL = -1 + Math.sin(v * 19) * .7; p.legR = -1 - Math.sin(v * 19) * .7; p.armOut = .6;
      return;
    }
    const thud = Math.exp(-(v - OUT.land) * 9) * Math.sin((v - OUT.land) * 26), tremble = v < OUT.rise ? Math.sin(v * 55) * .06 : 0;
    p.y = GROUND - 6.5 * TALL + 4 * TALL * sit - thud * 1.2 - 3 * Math.sin(jolt * 1.5) * sit;
    p.legL = (-1.45 - .2 * thud) * sit; p.legR = (-1.3 + .2 * thud) * sit; p.roll = (.28 + .15 * jolt) * sit + thud * .1;
    p.armL = (.75 - 2.6 * jolt) * sit; p.armR = (.75 - 2.6 * jolt) * sit; p.armOut = .05 + .35 * sit;
    p.head = -.15 * sit; p.look = tremble;
    const reach = ease(OUT.take - .2, OUT.take, v) * (1 - ease(OUT.take, OUT.take + .25, v));
    p.armR += -.95 * ease(OUT.take, OUT.take + .25, v) - .9 * reach; p.roll -= .25 * reach;
    const home = ease(OUT.end - .55, OUT.end, v);
    if (v > OUT.back) walk(p, SPAT, HOME, ease(OUT.back, OUT.end - .35, v), ease(OUT.back, OUT.back + .2, v) * (1 - ease(OUT.end - .6, OUT.end - .3, v)));
    const wary = ease(OUT.rise + .25, OUT.take, v) * (1 - ease(OUT.end - .35, OUT.end, v));
    p.y += .8 * wary; p.roll += .12 * wary; p.armL -= .5 * wary;
    if (home > 0) { const rest = stand(); idle(rest, 0); mix(p, { armL: rest.armL, elbL: rest.elbL, legL: rest.legL, kneL: rest.kneL, roll: rest.roll, head: rest.head, ...CARRY }, home); }
  }

  function pose(v, t) {
    const p = stand();
    if (act === 'home') idle(p, v); else if (act === 'in') entering(p, v, t); else leaving(p, v, t);
    return p;
  }

  // всё, что рисует игрок, оседает на пиксельную сетку сцены: без полутонов и сглаживания
  const INK = ['#15131C', '#1E1A29', '#2C2540', '#41336D', '#5230A5', '#6A3AD0', '#8A5AEC', '#B493FA', '#E3D6FF'].map(rgb);
  const cell = Object.assign(document.createElement('canvas'), { width: BOX * GRID, height: BOX * GRID }).getContext('2d', { willReadFrequently: true });
  const sheet = Object.assign(document.createElement('canvas'), { width: W * GRID, height: SHORE * GRID }).getContext('2d');

  function stamp(p, solid, ghost) {
    const ox = Math.round(p.x) - BOX / 2, oy = Math.round(p.y) - BOX / 2, n = BOX * GRID;
    cell.setTransform(1, 0, 0, 1, 0, 0); cell.clearRect(0, 0, n, n); cell.setTransform(GRID, 0, 0, GRID, -ox * GRID, -oy * GRID);
    const marks = drawModel(cell, p);
    const img = cell.getImageData(0, 0, n, n), d = img.data;
    for (let i = 0; i < n * n; i++) {
      const o = i * 4, X = i % n + ox * GRID, Y = (i / n | 0) + oy * GRID;
      if (d[o + 3] < 120 || (solid < 1 && BAYER[(Y & 3) * 4 + (X & 3)] > solid)) { d[o + 3] = 0; continue; }
      let best = INK[ghost ? 6 : 0], far = 1e9;
      if (!ghost) for (const c of INK) { const e = (c[0] - d[o]) ** 2 + (c[1] - d[o + 1]) ** 2 + (c[2] - d[o + 2]) ** 2; if (e < far) { far = e; best = c; } }
      d[o] = best[0]; d[o + 1] = best[1]; d[o + 2] = best[2]; d[o + 3] = 255;
    }
    const dot = (x, y, c) => {
      const i = Math.floor(x * GRID) - ox * GRID, j = Math.floor(y * GRID) - oy * GRID, o = (j * n + i) * 4;
      if (i >= 0 && j >= 0 && i < n && j < n) { [d[o], d[o + 1], d[o + 2]] = rgb(c); d[o + 3] = 255; }
    };
    if (!ghost) for (const m of marks) m(dot);
    cell.putImageData(img, 0, 0);
    sheet.drawImage(cell.canvas, ox * GRID, oy * GRID);
  }

  // меч из пикселей от руки (x, y) по направлению (dx, dy)
  function blade(dot, x, y, dx, dy, size) {
    const len = Math.hypot(dx, dy) || 1, nx = -dy / len / GRID, ny = dx / len / GRID, step = .4 / GRID;
    const line = (from, to, side, c) => { for (let q = from * size; q < to * size; q += step) dot(x + dx * q + nx * side, y + dy * q + ny * side, c); };
    const wide = size > .6;
    line(-1.8, 1, 0, '#5230A5'); if (wide) line(-1.8, 1, 1, '#41336D');
    if (wide) { line(1, 9.3, -1, '#2C2540'); line(1, 9.3, 2, '#2C2540'); }
    line(1, 9.8, 0, '#E3D6FF'); line(1, 9.8, 1, '#8A5AEC');
    if (wide) for (let side = -3; side <= 4; side++) line(.7, 1.5, side, side < 0 ? '#6A3AD0' : '#41336D');
  }

  // оставляет от грани то, что ближе к нам, чем плоскость портала
  const sink = (pts, z) => pts.flatMap((a, i) => {
    const b = pts[(i + 1) % pts.length], k = (z - a[2]) / (b[2] - a[2]), mid = a.map((v, n) => v + (b[n] - v) * k);
    return [...(a[2] >= z ? [a] : []), ...((a[2] >= z) !== (b[2] >= z) ? [mid] : [])];
  });

  function drawModel(g, p) {
    const quads = [], marks = [];
    const see = q => rotZ(rotX(rotY(rotX(q, p.pitch), p.yaw), .16), p.roll), at = q => [p.x + q[0] * p.size * TALL, p.y - q[1] * p.size * TALL];
    for (const box of BOXES) {
      const limb = box.j.startsWith('arm') ? Math.sign(box.at[0]) * p.armOut : 0;
      const place = (q, joint) => {                 // сустав -> тело -> поворот к зрителю -> крен
        if (box.bend) { q = rotX(q, p[box.bend]); if (joint) q = [q[0], q[1] - box.len, q[2]]; }
        q = rotX(rotZ(box.j === 'head' ? rotY(q, p.look) : q, limb), p[box.j]);
        if (joint) q = [q[0] + box.at[0], q[1] + box.at[1] - 6.5, q[2] + box.at[2]];
        return see(box.j.startsWith('leg') ? q : rotY(q, p.twist));
      };
      const [x0, y0, z0, x1, y1, z1] = box.b;
      const pts = Array.from({ length: 8 }, (_, i) => place([i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0], true));
      const depth = place([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], true)[2];
      for (const [normal, idx] of FACES) {
        const n = place(normal, false);
        if (n[2] <= .01) continue;
        const near = Math.min(.8, Math.max(0, n[0]) * p.glow * 1.3 + p.glow * .3), shade = .68 + .2 * Math.max(0, n[1]) + .16 * n[2];
        const face = sink(idx.map(i => pts[i]), p.cut);
        if (face.length) quads.push({ depth, pts: face, c: box.c.map((v, i) => v * shade * (1 - near) + GLOW[i] * near) });
      }
      if (box.j === 'head' && p.eyes && p.size > .5 && place([0, 1.75, 1.7], true)[2] > p.cut && place([0, 0, 1], false)[2] > .12) marks.push(dot => {
        const wide = p.eyes > 1.4;
        for (const side of [-1, 1]) {
          const [x, y] = at(place([side * .85, 1.75, 1.7], true));
          for (let j = wide ? -1 : 0; j < 2; j++) for (let i = 0; i < (wide ? 2 : 1); i++)
            dot(x + (i - (wide ? .5 : 0)) / GRID, y + j / GRID, !wide ? '#B493FA' : j === 0 && i === 1 ? '#15131C' : '#FFFFFF');
        }
      });
      if (box.bend === 'elbR' && p.sword !== null) {
        const dir = [0, -Math.cos(p.sword), Math.sin(p.sword)], h = at(place([0, -1.9, 0], true)), e = place(dir, false);
        marks.push(dot => blade(dot, h[0], h[1], e[0], -e[1], p.size * p.grip));
      }
    }
    quads.sort((a, b) => a.depth - b.depth);
    for (const q of quads) {
      g.fillStyle = g.strokeStyle = `rgb(${q.c.map(Math.round)})`;
      g.lineWidth = .12;
      g.beginPath();
      for (const v of q.pts) g.lineTo(...at(v));
      g.closePath(); g.fill(); g.stroke();           // обводка закрывает щели между гранями
    }
    return marks;
  }

  // меч, который портал выплюнул следом, и пыль
  function drawExtras() {
    if (act !== 'out') return;
    const put = (x, y, c) => { sheet.fillStyle = c; sheet.fillRect(Math.floor(x * GRID), Math.floor(y * GRID), 1, 1); };
    const X = SPAT + 6.5;
    if (now > OUT.sword && now < OUT.take) {
      const k = clamp((now - OUT.sword) / (OUT.stuck - OUT.sword)), ring = k < 1 ? 0 : Math.exp(-(now - OUT.stuck) * 6) * Math.sin(now * 60) * .3;
      const a = Math.PI / 2 + .12 + ring + (1 - k) * 14, x = EYE.x + (X - EYE.x) * k, y = EYE.y + (GROUND - 8.6 - EYE.y) * k - 26 * k * (1 - k);
      blade((i, j, c) => j < GROUND && put(i, j, c), x, y, Math.cos(a), Math.sin(a), 1);
    }
    const puff = (now - OUT.land) / .45;             // пыль от приземления
    if (puff > 0 && puff < 1) for (const side of [-1, 1]) for (let i = 0; i < 4; i++)
      put(SPAT + side * (2 + puff * (4 + i * 1.6)), GROUND - 1 - Math.sin(puff * 3.1) * i * .8, i % 2 ? '#8E7ABB' : '#574580');
  }

  function drawPlayer(t) {
    sheet.clearRect(0, 0, W * GRID, SHORE * GRID);
    const hidden = act === 'gone' || (act === 'in' && now >= IN.gone) || (act === 'out' && now < OUT.spit);
    const flying = act === 'in' ? now > IN.grab + .1 && now < IN.peek - .1 : act === 'out' && now > OUT.spit && now < OUT.land;
    if (!hidden) {
      if (flying) for (let i = 3; i; i--) {
        const v = now - i * .06;
        if (v > (act === 'in' ? IN.grab : OUT.spit)) stamp(pose(v, t), .16 * (4 - i), true);
      }
      stamp(pose(act === 'home' ? t : now, t), 1, false);
    }
    drawExtras();
  }

  function drawWater(t) {
    const src = ctx.getImageData(0, 0, W, SHORE).data;
    const out = ctx.createImageData(W, WATER), d = out.data;
    const buf = new Float32Array(W * WATER * 3);
    for (let y = 0; y < WATER; y++) {
      const depth = y / WATER, k = .6 - .3 * depth, amp = .4 + 3.2 * depth;
      const sy = Math.max(0, Math.min(SHORE - 1, Math.round(SHORE - 1 - y * 2.05)));
      for (let x = 0; x < W; x++) {
        const shift = Math.round(amp * Math.sin(y * 2.4 + x * .045 + t * 1.1) + amp * .5 * Math.sin(y * 1.1 + x * .11 - t * .8));
        const s = (sy * W + Math.max(0, Math.min(W - 1, x + shift))) * 4, o = (y * W + x) * 3;
        for (let c = 0; c < 3; c++) buf[o + c] = src[s + c] * k + DEEP[c] * (1 - k);
      }
    }
    for (const g of gaps) {
      const x0 = ((g.x + g.v * t) % W + W) % W | 0;
      for (let x = x0; x < Math.min(W, x0 + g.n); x++) for (let c = 0; c < 3; c++) {
        const o = (g.y * W + x) * 3 + c; buf[o] = buf[o] * .72 + DEEP[c] * .28;
      }
    }
    for (const g of glints) {
      if (Math.sin(t * .9 + g.p) < .1) continue;
      const x0 = Math.round(MOON.x + g.dx * 18);
      for (let x = x0; x < x0 + g.n; x++) {
        const o = (g.y * W + x) * 3;
        if (buf[o + 1] < 60) continue;               // только поверх отражения луны
        buf[o] = buf[o] * .62 + 86; buf[o + 1] = buf[o + 1] * .62 + 82; buf[o + 2] = buf[o + 2] * .62 + 93;
      }
    }
    for (let i = 0; i < W * WATER; i++) {
      const r = buf[i * 3], g = buf[i * 3 + 1], b = buf[i * 3 + 2], l = (r + g + b) / 3;
      let col;
      if (i < W) col = RAMP[i % 2 ? 3 : 2];          // линия берега
      else if (b - g > 48) col = VIOLET[Math.max(0, Math.min(2, (l - 45) / 28 | 0))];
      else col = RAMP[Math.min(10, level[Math.min(255, l | 0)] + BAYER[((i / W | 0) % 4) * 4 + (i % W) % 4] * .8 + .1 | 0)];
      d[i * 4] = col[0]; d[i * 4 + 1] = col[1]; d[i * 4 + 2] = col[2]; d[i * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, SHORE);
  }

  function frame(t) {
    ctx.drawImage(bg, 0, 0);
    ctx.fillStyle = '#231F35';
    for (const s of stars) if (Math.sin(t * s.v + s.p) > .82) ctx.fillRect(s.x, s.y, 1, 1);
    ctx.fillStyle = '#17161D';
    for (const b of flock) {
      const x = Math.round(b.x + Math.sin(t * b.v + b.p) * b.rx), y = Math.round(b.y + Math.sin(t * b.v * 2.3 + b.p) * b.ry);
      const rows = BATS[b.s][Math.floor(t * b.f + b.p) % 2];
      rows.forEach((row, j) => [...row].forEach((ch, i) => ch === '#' && ctx.fillRect(x - (row.length >> 1) + i, y + j, 1, 1)));
    }
    drawPortal(t);
    drawSparks();
    clean.drawImage(ctx.canvas, 0, 0);
    drawPlayer(t);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sheet.canvas, 0, 0, W, SHORE);     // в воду попадает вместе с отражением
    drawWater(t);
    view.imageSmoothingEnabled = false;
    view.drawImage(ctx.canvas, 0, 0, W * ZOOM, (SHORE + WATER) * ZOOM);
    view.drawImage(clean.canvas, 0, 0, W * ZOOM, SHORE * ZOOM);
    view.drawImage(sheet.canvas, 0, 0, W * ZOOM, SHORE * ZOOM);
  }

  const settled = () => level01 === target && act === (inside ? 'gone' : 'home');

  function advance(dt) {
    const go = (v, to) => v < to ? Math.min(to, v + dt) : Math.max(to, v - dt);
    level01 = go(level01 / 1.6, target / 1.6) * 1.6;
    if (Math.abs(level01 - target) < 1e-6) level01 = target;
    now += dt;
    if (act === 'home' && inside && level01 === 1) { act = 'in'; now = 0; }
    else if (act === 'in' && now >= IN.end) act = 'gone';
    else if (act === 'gone' && !inside) { act = 'out'; now = 0; }
    else if (act === 'out' && now >= OUT.end) act = 'home';
  }

  function tick(now) {
    if (!running) return;
    if (now - last >= (settled() ? 60 : 14)) {       // фону хватает 16 кадров, персонажу нужны все
      advance(Math.min(.2, (now - last) / 1000));
      last = now;
      frame(now / 1000);
      if (inside && settled()) { running = false; return; }   // пока идёт игра, видеокарту не трогаем
    }
    requestAnimationFrame(tick);
  }

  function wake() {
    if (!bg) return;
    if (still) { level01 = target; act = inside ? 'gone' : 'home'; frame(0); return; }
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); }
  }

  const ready = Promise.all(['bg', 'light'].map(load)).then(imgs => {
    [bg, light] = imgs;
    ctx.drawImage(bg, 0, 0);
    const p = ctx.getImageData(0, 0, W, 72).data;
    for (let i = 0; i < W * 72; i++) {
      const x = i % W, y = i / W | 0;
      if (p[i * 4] >= 100 && Math.hypot(x - MOON.x, y - MOON.y) > MOON.r + 6 && Math.random() < .5)
        stars.push({ x, y, v: rnd(.4, 1.6), p: rnd(0, 6.3) });
    }
    wake();
  });

  return {
    ready,
    portal(v) { target = Math.max(0, Math.min(1, v)); wake(); },
    player(gone) { inside = gone; wake(); },
  };
})();
