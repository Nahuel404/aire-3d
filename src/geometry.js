// Geometría: arma el modelo (mm), detecta colisiones, genera la malla graduada y rasteriza a materiales de cara.
import { AIR, PORT, GENERIC, CFM } from './config.js'

// ---------- Modelo geométrico paramétrico ----------
export function buildModel(c) {
  const K = c.case, fl = K.feet, top = K.H, m = { solids: [], fans: [], drags: [], show: [], c }
  const main0 = K.tray, zc = (main0 + K.W) / 2, yc = (fl + top) / 2
  const S = (name, a, b, o = {}) => { const s = { name, a, b, ...o }; m.solids.push(s); return s }
  const zb = main0 + c.board.t   // superficie de la placa
  // Placa madre + separadores + bandeja
  S('Placa madre', [c.board.x, c.board.y, main0], [c.board.x + c.board.w, c.board.y + c.board.hgt, zb])
  const by = c.board.y
  S('Conectores I/O', [0, by + 106, zb], [44, by + 238, zb + 38])
  S('Disipador VRM', [46, by + 140, zb], [63, by + 214, zb + 25], { node: 'vrm' })
  const q = c.cpuPos
  S('Bloque CPU', [q.x - q.size / 2, q.y - q.size / 2, zb], [q.x + q.size / 2, q.y + q.size / 2, zb + q.hgt])
  for (let i = 0; i < c.ram.n; i++) {
    const x = c.ram.x + i * c.ram.pitch
    S('RAM ' + (i + 1), [x - 3.5, c.ram.y0, zb], [x + 3.5, c.ram.y0 + c.ram.len, zb + c.ram.hgt], { thin: 0, node: 'ram' })
  }
  // GPU: [bottom shroud con ventiladores][disipador][PCB+backplate]
  const G = c.gpu, gy = fl + G.gap, gz = zb + G.zgap
  m.gpu = { x0: 0, x1: G.len, y0: gy, y1: gy + G.th, z0: gz, z1: gz + G.wid, yf: gy + 12, yp: gy + G.th - 10, xt: G.len - G.through }
  // Fuente (compartimento secundario, contra el lateral perforado)
  const P = c.psu
  m.psu = { x0: 0, x1: P.L, y0: P.y, y1: P.y + P.H, z0: 0, z1: P.T }
  // Radiador + ventiladores en la cámara trasera
  const R = c.rad, ry0 = top - R.top - R.w, rxc = R.px + R.len / 2
  m.rad = { x0: R.px, x1: R.px + R.len, y0: ry0, y1: ry0 + R.w, z0: 2, z1: 2 + R.t }
  // Patas
  for (const x of [35, K.L - 35]) for (const z of [35, K.W - 35]) S('Pata', [x - 13, 0, z - 13], [x + 13, fl, z + 13], { foot: 1 })
  // Ventiladores: axis, centro, dir = +1 si sopla hacia +eje
  const F = (key, i, axis, ctr, inSign, size = 120) => {
    const f = c.fans[key]; if (!f.on) return
    const p = [ctr[0] + f.dx, ctr[1] + f.dy, ctr[2] + f.dz]
    m.fans.push({ key, name: f.name + (i ? ' ' + i : ''), axis, c: p, s: f.dir * inSign, f, size, group: 'fan:' + key + i })
  }
  const ft = c.fans
  for (const i of [1, 2]) F('front', i, 0, [K.L - 3 - ft.front.t / 2, yc + (i - 1.5) * 120, zc], -1)
  F('rear', 0, 0, [3 + ft.rear.t / 2, top - 72, 206], 1)
  for (const i of [1, 2]) F('side', i, 2, [rxc - (i - 1.5) * 120, ry0 + R.w / 2, m.rad.z1 + ft.side.t / 2], 1)
  for (const i of [1, 2]) F('top', i, 1, [105 + (i - 1) * 120, top - 3 - ft.top.t / 2, zc], -1)
  for (const i of [1, 2]) F('bottom', i, 1, [105 + (i - 1) * 120, fl + 1 + ft.bottom.t / 2, zc], 1)
  const g = m.gpu
  for (const i of [1, 2]) F('gpu', i, 1, [G.len * (i === 1 ? 0.27 : 0.73), g.y0 + 6, (g.z0 + g.z1) / 2], 1, G.fanD)
  F('psu', 0, 2, [P.L / 2, P.y + P.H / 2, 14], 1, 140)
  // Resistencias distribuidas: mangueras y cables (menores que la celda => arrastre equivalente)
  const top1 = Math.min(top - 20, by + 258)
  m.hoses = [0, 1].map(i => [[q.x + 14 * i - 7, q.y + 12, zb + 42], [q.x + 18 + 14 * i, q.y + 62, zb + 62 + i * 8], [q.x + 85, top1 - 16 * i, zb + 55], [262, top1 - 18 * i, zb + 30], [285, top1 - 12 - 22 * i, 78], [m.rad.x1 - 6, m.rad.y1 - 20 - 26 * i, 40]].map(p => p))
  m.drags.push({ name: 'Mangueras AIO', path: m.hoses, r: 9, b: 31 })
  m.drags.push({ name: 'Cable GPU', box: [[118, fl, gz + G.wid + 2], [146, gy + 30, gz + G.wid + 18]], b: 28 })
  m.drags.push({ name: 'Cable GPU (piso)', box: [[130, fl, gz + G.wid - 22], [250, fl + 13, gz + G.wid + 4]], b: 28 })
  m.drags.push({ name: 'Cable 24 pines', box: [[236, by + 95, zb], [256, by + 152, zb + 26]], b: 34 })
  m.drags.push({ name: 'Cableado 2.º comp.', box: [[P.L + 2, fl, 25], [P.L + 45, Math.min(fl + 175, ry0 - 4), main0]], b: 26 })
  m.yc = yc; m.zc = zc; m.zb = zb
  m.issues = collisions(m)
  return m
}

// ---------- Colisiones e imposibles ----------
export function collisions(m) {
  const c = m.c, K = c.case, out = [], B = []
  const add = (name, a, b, tag) => B.push({ name, a, b, tag })
  for (const s of m.solids) if (!s.foot) add(s.name, s.a, s.b, 'board')
  const g = m.gpu, r = m.rad, p = m.psu
  add('GPU', [g.x0, g.y0, g.z0], [g.x1, g.y1, g.z1], 'gpu')
  add('Radiador', [r.x0, r.y0, r.z0], [r.x1, r.y1, r.z1], 'rad')
  add('Fuente', [p.x0, p.y0, p.z0], [p.x1, p.y1, p.z1], 'psu')
  for (const f of m.fans) if (f.key !== 'gpu' && f.key !== 'psu') {
    const a = f.c.map((v, i) => v - (i === f.axis ? f.f.t : f.size) / 2), b = f.c.map((v, i) => v + (i === f.axis ? f.f.t : f.size) / 2)
    add('Ventilador ' + f.name, a, b, 'fan')
  }
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    const A = B[i], C = B[j]; if (A.tag === 'board' && C.tag === 'board') continue
    const o = [0, 1, 2].map(k => Math.min(A.b[k], C.b[k]) - Math.max(A.a[k], C.a[k]))
    if (o.every(v => v > 1)) out.push({ level: 'error', msg: `${A.name} y ${C.name} se superponen ${Math.min(...o).toFixed(0)} mm` })
  }
  const lim = [[0, K.L], [K.feet, K.H], [0, K.W]], ax = ['profundidad', 'altura', 'ancho']
  for (const s of B) for (let k = 0; k < 3; k++) {
    const over = Math.max(lim[k][0] - s.a[k], s.b[k] - lim[k][1])
    if (over > 0.5) out.push({ level: 'error', msg: `${s.name} excede el gabinete ${over.toFixed(0)} mm en ${ax[k]}` })
  }
  const bf = c.fans.bottom
  if (bf.on) {
    const gap = c.gpu.gap
    if (bf.t > gap) out.push({ level: 'error', msg: `Ventilador de piso de ${bf.t} mm no entra en los ${gap} mm bajo la GPU` })
    else {
      const free = gap - bf.t - 1, dy = c.h / 2
      out.push({ level: 'warn', msg: `Quedan ${free.toFixed(0)} mm entre el ventilador de piso y la GPU: ${(free / dy).toFixed(1)} celdas. ${free / dy < 2 ? 'Usá 2,5 mm o menos para que ese espacio sea confiable.' : ''}` })
      out.push({ level: 'warn', msg: 'Verificá que el cable de alimentación de la GPU no invada el ventilador de piso.' })
    }
  }
  if (K.feet / (c.h / 2) < 3) out.push({ level: 'warn', msg: `El espacio bajo el gabinete tiene ${(K.feet / (c.h / 2)).toFixed(1)} celdas de alto.` })
  for (const o of out) o.msg = o.msg.replace(/(\d)\.(\d)/g, '$1,$2')
  return out
}

// ---------- Malla rectilínea graduada, apoyada en los planos importantes ----------
function axisNodes(planes, hAt, h, ext0, ext1) {
  const acc = []
  for (const [v] of [...planes].sort((a, b) => b[1] - a[1])) if (acc.every(u => Math.abs(u - v) >= 0.68 * hAt(v))) acc.push(v)
  acc.sort((a, b) => a - b)
  const n = [acc[0]]
  for (let i = 1; i < acc.length; i++) {
    const L = acc[i] - acc[i - 1], k = Math.max(1, Math.round(L / hAt((acc[i] + acc[i - 1]) / 2)))
    for (let j = 1; j <= k; j++) n.push(acc[i - 1] + L * j / k)
  }
  const grow = (E, s0) => { const o = []; let s = s0, x = 0; while (x < E) { s = Math.min(s * 1.22, 24); x += s; o.push(x) } return o }
  if (ext0) for (const x of grow(ext0, n[1] - n[0])) n.unshift(acc[0] - x)
  if (ext1) for (const x of grow(ext1, h)) n.push(acc.at(-1) + x)
  n.unshift(2 * n[0] - n[1]); n.push(2 * n.at(-1) - n.at(-2)) // celdas fantasma: aire ambiente (p = 0) o escritorio
  return Float64Array.from(n)
}
export function buildGrid(m) {
  const c = m.c, K = c.case, h = c.h, X = [], Y = [], Z = [], g = m.gpu
  const A = [X, Y, Z], add = (a, v, p) => A[a].push([v, p])
  add(0, 0, 9); add(0, K.L, 9); add(1, 0, 9); add(1, K.feet, 9); add(1, K.H, 9); add(2, 0, 9); add(2, K.W, 9)
  add(1, g.y0, 8); add(1, g.yf, 7); add(1, g.yp, 6); add(1, g.y1, 8); add(0, g.x1, 7); add(0, g.xt, 4); add(2, g.z0, 6); add(2, g.z1, 7)
  add(2, K.tray, 8); add(2, m.zb, 7)
  for (const f of m.fans) {
    const big = f.key === 'gpu' || f.key === 'psu'
    add(f.axis, f.c[f.axis], f.key === 'gpu' ? 6 : 5)
    if (!big) for (const s of [-1, 1]) { add(f.axis, f.c[f.axis] + s * f.f.t / 2, 4); for (const a of [0, 1, 2]) if (a !== f.axis) add(a, f.c[a] + s * f.size / 2, 3) }
  }
  add(2, m.rad.z1, 5); for (const e of [m.rad.x0, m.rad.x1]) add(0, e, 3); for (const e of [m.rad.y0, m.rad.y1]) add(1, e, 2)
  add(0, m.psu.x1, 4); add(1, m.psu.y1, 3); add(2, m.psu.z1, 3); add(0, K.winX0, 4)
  for (const s of m.solids) for (let a = 0; a < 3; a++) { add(a, s.a[a], 2); add(a, s.b[a], 2) }
  const n = [
    axisNodes(X.filter(p => p[0] >= 0 && p[0] <= K.L), () => h, h, c.ext, c.ext + 20),
    axisNodes(Y.filter(p => p[0] >= 0 && p[0] <= K.H), y => y < g.y1 ? h / 2 : h, h, 0, c.ext + 20),
    axisNodes(Z.filter(p => p[0] >= 0 && p[0] <= K.W), () => h, h, c.ext, c.ext)]
  return { n, nx: n[0].length - 1, ny: n[1].length - 1, nz: n[2].length - 1 }
}

// ---------- Materiales ----------
export function perfCoef(o) {
  const phi = Math.max(0.01, o.phi * (1 - o.dust)), t = o.t / 1000, d = o.d / 1000 * Math.sqrt(1 - o.dust)
  let a = 32 * AIR.mu * t / (phi * d * d) / o.kperm                                   // Hagen-Poiseuille en los agujeros
  let b = 0.5 * AIR.rho * ((0.707 * Math.sqrt(1 - phi) + 1 - phi) / phi) ** 2 * o.kin // Idelchik, placa perforada delgada
  if (o.filter) { a += 3 / (1 - o.dust); b += 2 / (1 - o.dust) ** 2 }                 // malla fina antipolvo: ESTIMADA
  return { a, b, phi, perm: AIR.mu * t / a }
}

export function rasterize(m, G) {
  const c = m.c, K = c.case, { nx, ny, nz } = G, [xn, yn, zn] = G.n, N = nx * ny * nz, dims = [nx, ny, nz], str = [1, nx, nx * ny]
  const mats = [], mat = (o) => { mats.push({ a: 0, b: 0, sol: 0, U: 0, per: 0, fan: 0, port: 0, ...o }); return mats.length - 1 }
  mat({ name: 'aire' }); mat({ name: 'sólido', sol: 1 }); mat({ name: 'chapa', sol: 1, U: 4.4 }); mat({ name: 'vidrio', sol: 1, U: 4.2 })
  mat({ name: 'pared interna', sol: 1, U: 4 }); mat({ name: 'pared adiabática', sol: 1 }); mat({}); mat({}) // 1..7 = bloqueadas
  const M = [0, 1, 2].map(() => new Uint8Array(N)), solid = new Uint8Array(N), flag = new Uint8Array(N)
  const near = (a, v) => { const n = G.n[a]; let b = 0, e = 1e9; for (let i = 0; i < n.length; i++) { const d = Math.abs(n[i] - v); if (d < e) { e = d; b = i } } return b }
  const ctr = G.n.map(n => Float64Array.from({ length: n.length - 1 }, (_, i) => (n[i] + n[i + 1]) / 2))
  const range = (a, lo, hi) => [near(a, lo), near(a, hi)]
  const cells = (a, b, fn) => { const r = [0, 1, 2].map(k => range(k, a[k], b[k])); for (let k = r[2][0]; k < r[2][1]; k++) for (let j = r[1][0]; j < r[1][1]; j++) for (let i = r[0][0]; i < r[0][1]; i++) fn(i + nx * (j + ny * k), i, j, k) }
  // pone el material id en el plano eje=v, rectángulo [a,b] de los otros dos ejes
  const plane = (ax, v, a, b, id, test) => {
    const n = near(ax, v), [p, q] = [0, 1, 2].filter(k => k !== ax), rp = range(p, a[0], b[0]), rq = range(q, a[1], b[1])
    for (let jq = rq[0]; jq < rq[1]; jq++) for (let jp = rp[0]; jp < rp[1]; jp++) {
      const w = [0, 0, 0]; w[ax] = n; w[p] = jp; w[q] = jq
      const r = test ? test(ctr[p][jp], ctr[q][jq]) : true; if (r) M[ax][w[0] + nx * (w[1] + ny * w[2])] = r === true ? id : r
    }
  }
  const hull = (a, b, id) => { for (let ax = 0; ax < 3; ax++) { const o = [0, 1, 2].filter(k => k !== ax); for (const e of [a, b]) plane(ax, e[ax], o.map(k => a[k]), o.map(k => b[k]), id) } }
  const porous = (key, port, frac = 1) => { const o = c.open[key], q = perfCoef(o); return mat({ a: q.a / frac, b: q.b / frac ** 2, sol: 1 - q.phi, port, name: o.name, key }) }

  // Interior del gabinete
  cells([0, K.feet, 0], [K.L, K.H, K.W], id => { flag[id] |= 1 })
  // Envolvente
  hull([0, K.feet, 0], [K.L, K.H, K.W], 2)
  if (c.glass) plane(2, K.W, [0, K.feet], [K.L, K.H], 3)
  else plane(2, K.W, [0, K.feet], [K.L, K.H], mat({ port: PORT.other, name: 'Lateral abierto', key: 'glassopen' }))
  const main = K.tray
  plane(0, K.L, [K.feet + 8, main + 6], [K.H - 8, K.W - 8], porous('front', PORT.front))
  plane(1, K.H, [18, main + 4], [K.L - 24, K.W - 10], porous('roof', PORT.roof))
  plane(1, K.feet, [18, main + 4], [K.L - 24, K.W - 10], porous('floor', PORT.floor))
  const rf = m.fans.find(f => f.key === 'rear'), ry = rf ? rf.c[1] : K.H - 72, rz = rf ? rf.c[2] : 206
  plane(0, 0, [ry - 58, rz - 58], [ry + 58, rz + 58], porous('rear', PORT.rear), (y, z) => Math.hypot(y - ry, z - rz) < 58)
  const g = m.gpu
  plane(0, 0, [g.y0, g.z0], [c.board.y + 100, g.z1 - 6], porous('pcie', PORT.rear))
  plane(0, 0, [m.psu.y1 + 10, 12], [K.H - 12, K.tray - 12], porous('back2', PORT.rear))
  const R = m.rad
  plane(2, 0, [R.x0 + 4, R.y0], [R.x1 - 4, R.y1], porous('side', PORT.other))
  const P = m.psu
  plane(2, 0, [P.x0, P.y0], [P.x1, P.y1], porous('psuSide', PORT.other), (x, y) => Math.hypot(x - P.x1 / 2, y - (P.y0 + P.y1) / 2) < 68)
  // Juntas: rendija equivalente en el perímetro del vidrio y del lateral opuesto
  const seam = (z, id) => { // anillo de una celda sobre el plano z
    const k = near(2, z), i0 = near(0, 0), i1 = near(0, K.L) - 1, j0 = near(1, K.feet), j1 = near(1, K.H) - 1
    for (let j = j0; j <= j1; j++) for (const i of [i0, i1]) { const q = i + nx * (j + ny * k); if (M[2][q] < 8) M[2][q] = id }
    for (let i = i0; i <= i1; i++) for (const j of [j1]) { const q = i + nx * (j + ny * k); if (M[2][q] < 8) M[2][q] = id }
  }
  if (K.seam > 0) {
    const ph = Math.min(0.5, K.seam / c.h), b = 0.5 * AIR.rho * 2.7 / ph ** 2, a = 12 * AIR.mu * 0.004 / (ph * (K.seam / 1000) ** 2)
    const id = mat({ a, b, sol: 1 - ph, port: PORT.other, name: 'Juntas', key: 'seam' }); if (c.glass) seam(K.W, id); seam(0, id)
  }
  // Bandeja con ventana hacia la cámara del radiador y pasacables
  plane(2, K.tray, [0, K.feet], [K.L, K.H], 4)
  plane(2, K.tray, [K.winX0, K.feet + 6], [K.winX1, K.H - 6], mat({ name: 'Ventana de bandeja', key: 'window' }))
  const cab = porous('cable', 0)
  plane(2, K.tray, [20, c.board.y + c.board.hgt + 1], [95, K.H - 8], cab)

  // Fuente: carcasa con circuito propio
  const wall = 4
  { const o = [[0, P.x1], [2, P.z1], [1, P.y0], [1, P.y1]]; for (const [ax, v] of o) { const k = [0, 1, 2].filter(q => q !== ax), a = [P.x0, P.y0, 0], b = [P.x1, P.y1, P.z1]; plane(ax, v, k.map(q => a[q]), k.map(q => b[q]), wall) } }
  plane(0, 0, [P.y0 + 4, 6], [P.y1 - 4, P.z1 - 4], mat({ ...pick(perfCoef({ phi: .6, d: 6, t: 1, kperm: 1, kin: 1, dust: 0 })), sol: .4, port: PORT.rear, name: 'Salida de fuente', key: 'psuOut' }))
  const psuVol = mat({ a: 25, b: 45, per: 1, sol: 0, name: 'Interior de fuente' })
  cells([P.x0, P.y0, 20], [P.x1, P.y1, P.z1], (id, i, j, k) => { for (let ax = 0; ax < 3; ax++) if (!M[ax][id]) M[ax][id] = psuVol })

  // Radiador: núcleo unidireccional
  const lt = c.rad.t / 1000, rz1 = near(2, R.z1), rz0 = 0
  const Lraster = (zn[rz1] - 0) / 1000, sc = (c.rad.t / 27) / Lraster
  const radVol = mat({ a: c.radLoss.a * sc, b: c.radLoss.b * sc, per: 1, name: 'Radiador' })
  hull([R.x0, R.y0, 0], [R.x1, R.y1, R.z1], 5) // carcasa; se reabren las caras de aire
  plane(2, 0, [R.x0 + 4, R.y0], [R.x1 - 4, R.y1], mats.findIndex(q => q.key === 'side'))
  plane(2, R.z1, [R.x0 + 14, R.y0 + 3], [R.x1 - 14, R.y1 - 3], 0, () => true)
  const zr1 = near(2, R.z1)
  cells([R.x0, R.y0, 0], [R.x1, R.y1, R.z1], (id, i, j, k) => { if (i > near(0, R.x0)) M[0][id] = 5; if (j > near(1, R.y0)) M[1][id] = 5; if (k > near(2, 0)) M[2][id] = radVol; flag[id] |= 8 })

  // GPU
  const gsh = porous('shroud', 0), gbp = porous('backplate', 0)
  const fin = mat({ a: 80, b: 40, per: 1, name: 'Aletas GPU' }), finx = mat({ a: 900, b: 900, per: 1, name: 'Aletas GPU (transversal)' })
  const gpuFans = [1, 2].map(i => [c.gpu.len * (i === 1 ? 0.27 : 0.73), (g.z0 + g.z1) / 2]), rad = c.gpu.fanD / 2 + 1
  cells([0, g.y0, g.z0], [g.x1, g.yf, g.z1], (id, i, j, k) => { if (gpuFans.every(f => Math.hypot(ctr[0][i] - f[0], ctr[2][k] - f[1]) > rad)) solid[id] = 1 })
  cells([0, g.yp, g.z0], [g.xt, g.y1, g.z1], id => { solid[id] = 1 })
  const xb = near(0, 0)
  cells([0, g.yf, g.z0], [g.x1, g.yp, g.z1], (id, i, j, k) => { if (i > xb) M[0][id] = finx; M[1][id] = fin; M[2][id] = fin; flag[id] |= 4 })
  for (const z of [g.z0, g.z1]) plane(2, z, [0, g.yf], [g.x1, g.yp], gsh)
  plane(0, g.x1, [g.yf, g.z0], [g.yp, g.z1], gsh)
  plane(1, g.y1, [g.xt, g.z0], [g.x1, g.z1], gbp)
  for (const z of [g.z0, g.z1]) plane(2, z, [g.xt, g.yp], [g.x1, g.y1], 5)
  plane(0, g.x1, [g.yp, g.z0], [g.y1, g.z1], 5)

  // Sólidos
  const thin = []
  for (const s of m.solids) {
    const r = [0, 1, 2].map(k => range(k, s.a[k], s.b[k]))
    const deg = [0, 1, 2].filter(k => r[k][0] === r[k][1])
    if (!deg.length) cells(s.a, s.b, id => { solid[id] = 1 })
    else if (deg.length === 1) { const ax = deg[0], o = [0, 1, 2].filter(k => k !== ax); plane(ax, (s.a[ax] + s.b[ax]) / 2, o.map(k => s.a[k]), o.map(k => s.b[k]), 5); s.isThin = 1 }
  }
  // Ventiladores: carcasa + plano actuador
  const fans = []
  for (const f of m.fans) {
    const ax = f.axis, o = [0, 1, 2].filter(k => k !== ax), t = f.f.t, id = mat({ fan: fans.length + 1, name: f.name, key: f.group })
    const lo = f.c.slice(), hi = f.c.slice(); lo[ax] -= t / 2; hi[ax] += t / 2; for (const k of o) { lo[k] -= f.size / 2; hi[k] += f.size / 2 }
    if (f.key !== 'gpu' && f.key !== 'psu') for (const k of o) for (const e of [lo, hi]) { const w = [0, 1, 2].filter(q => q !== k); plane(k, e[k], w.map(q => lo[q]), w.map(q => hi[q]), 5) }
    const Rf = f.f.D / 2, Rh = f.f.hub / 2
    plane(ax, f.c[ax], o.map(k => f.key === 'psu' ? (k === 0 ? 0 : P.y0) : lo[k]), o.map(k => f.key === 'psu' ? (k === 0 ? P.x1 : P.y1) : hi[k]), id,
      (p, q) => { const d = Math.hypot(p - f.c[o[0]], q - f.c[o[1]]); return d < Rf && d > Rh ? id : 5 })
    fans.push({ ...f, mat: id })
  }
  // Arrastre de cables y mangueras
  for (const d of m.drags) {
    const id = mat({ b: d.b, a: 0, per: 1, sol: 0, name: d.name }), put = q => { for (let ax = 0; ax < 3; ax++) if (!M[ax][q]) M[ax][q] = id }
    if (d.box) cells(d.box[0], d.box[1], put)
    else for (const path of d.path) for (const p of spline(path, 60)) {
      const i = near(0, p[0] - .01), j = near(1, p[1]), k = near(2, p[2]); const at = (a, v) => { const n = G.n[a]; let i = 0; while (i < n.length - 2 && n[i + 1] <= v) i++; return i }
      put(at(0, p[0]) + nx * (at(1, p[1]) + ny * at(2, p[2])))
    }
  }
  // Celdas fantasma y cierre: toda cara pegada a un sólido o entre fantasmas queda bloqueada
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const id = i + nx * (j + ny * k)
    if (j === 0) solid[id] = 1
    if (i === 0 || i === nx - 1 || j === ny - 1 || k === 0 || k === nz - 1) flag[id] |= 2
  }
  const ijk = [0, 0, 0]
  for (ijk[2] = 0; ijk[2] < nz; ijk[2]++) for (ijk[1] = 0; ijk[1] < ny; ijk[1]++) for (ijk[0] = 0; ijk[0] < nx; ijk[0]++) {
    const id = ijk[0] + nx * (ijk[1] + ny * ijk[2])
    for (let ax = 0; ax < 3; ax++) {
      if (ijk[ax] === 0) { M[ax][id] = 1; continue }
      const q = id - str[ax]
      if (solid[id] || solid[q] || (flag[id] & 2 && flag[q] & 2)) M[ax][id] = 1
      const e1 = flag[id] & 1, e0 = flag[q] & 1
      if (e1 !== e0 && M[ax][id] >= 8 && !mats[M[ax][id]].port) M[ax][id] = 2
      if (e1 !== e0 && M[ax][id] === 0) M[ax][id] = 2
    }
  }
  // Paquetes para la GPU
  const packed = new Uint32Array(N)
  for (let i = 0; i < N; i++) packed[i] = M[0][i] | M[1][i] << 8 | M[2][i] << 16 | (solid[i] | flag[i] << 1) << 24 >>> 0
  const size = G.n.map(n => Float64Array.from({ length: n.length - 1 }, (_, i) => (n[i + 1] - n[i]) / 1000))
  const area = (ax, w) => { const o = [0, 1, 2].filter(k => k !== ax); return size[o[0]][w[o[0]]] * size[o[1]][w[o[1]]] }

  // Listas de caras por grupo (medición) y de celdas por nodo térmico
  const groups = new Map(), pushFace = (g, id, ax, sign, A, meta) => { if (!groups.has(g)) groups.set(g, { key: g, faces: [], ...meta }); groups.get(g).faces.push([id, ax, sign, A]) }
  const inGpu = id => flag[id] & 4
  let solidCells = 0, interior = 0, volIn = 0, volFree = 0
  const gi = [near(0, 0), near(0, g.x1), near(1, g.y0), near(1, g.y1), near(2, g.z0), near(2, g.z1)]
  for (ijk[2] = 1; ijk[2] < nz; ijk[2]++) for (ijk[1] = 1; ijk[1] < ny; ijk[1]++) for (ijk[0] = 1; ijk[0] < nx; ijk[0]++) {
    const id = ijk[0] + nx * (ijk[1] + ny * ijk[2]); solidCells += solid[id]
    if (flag[id] & 1 && !solid[id]) { const V = size[0][ijk[0]] * size[1][ijk[1]] * size[2][ijk[2]]; interior++; volIn += V; if (!(flag[id] & 12)) volFree += V }
    for (let ax = 0; ax < 3; ax++) {
      const t = M[ax][id], q = id - str[ax], mt = mats[t]; if (t === 1) continue
      const in1 = flag[id] & 1, in0 = flag[q] & 1
      if (in1 !== in0) {
        const s = in1 ? 1 : -1
        if (t >= 8) pushFace('port:' + mt.key, id, ax, s, area(ax, ijk), { name: mt.name, port: mt.port, kind: 'port' })
        else if (mt.U) pushFace('wall:' + t, id, ax, s, area(ax, ijk), { name: mt.name, kind: 'wall', U: mt.U })
      } else if (t >= 8 && mt.key && (mt.key.startsWith('fan:') )) pushFace(mt.key, id, ax, fans[mt.fan - 1].s, area(ax, ijk), { name: mt.name, kind: 'fan', fan: mt.fan - 1 })
      else if (mt.key === 'window' || mt.key === 'cable') pushFace('int:' + mt.key, id, ax, -1, area(ax, ijk), { name: mt.name, kind: 'int' })
      // salida del aire de la GPU: caras entre disipador y exterior de la placa (incluye backplate)
      if (t >= 8 && (mt.key === 'shroud' || mt.key === 'backplate' || (mt.key === 'pcie' && inGpu(id)))) {
        const hi = ax === 0 ? ijk[0] === gi[1] : ax === 1 ? ijk[1] === gi[3] : ijk[2] === gi[5]
        pushFace('gpuOut', id, ax, hi ? 1 : -1, area(ax, ijk), { name: 'Descarga GPU', kind: 'int' })
      }
    }
  }
  // Entrada al radiador (cara de los ventiladores)
  { const kz = near(2, R.z1); cells([R.x0, R.y0, R.z1], [R.x1, R.y1, zn[kz + 1]], (id, i, j) => { if (M[2][id] < 1 || M[2][id] >= 8) pushFace('radIn', id, 2, -1, size[0][i] * size[1][j], { name: 'Cara interior del radiador', kind: 'int' }) }) }
  const nodes = {}
  const addCell = (n, id, w) => { (nodes[n] ??= []).push([id, w]) }
  const vol = (i, j, k) => size[0][i] * size[1][j] * size[2][k]
  cells([0, g.yf, g.z0], [g.x1, g.yp, g.z1], (id, i, j, k) => { if (!solid[id]) addCell('gpu', id, vol(i, j, k)) })
  cells([R.x0, R.y0, 0], [R.x1, R.y1, R.z1], (id, i, j, k) => addCell('cool', id, vol(i, j, k)))
  cells([P.x0, P.y0, 20], [P.x1, P.y1, P.z1], (id, i, j, k) => addCell('psu', id, vol(i, j, k)))
  // Superficies: celdas de aire pegadas al componente
  const skin = (n, a, b) => {
    const r = [0, 1, 2].map(k => range(k, a[k], b[k])), seen = new Set()
    for (let k = r[2][0] - 1; k <= r[2][1]; k++) for (let j = r[1][0] - 1; j <= r[1][1]; j++) for (let i = r[0][0] - 1; i <= r[0][1]; i++) {
      const out = (i < r[0][0] || i >= r[0][1]) + (j < r[1][0] || j >= r[1][1]) + (k < r[2][0] || k >= r[2][1]); if (out > 1) continue
      const id = i + nx * (j + ny * k); if (!solid[id] && flag[id] & 1 && !(flag[id] & 4) && !seen.has(id)) { seen.add(id); addCell(n, id, vol(i, j, k) ** (2 / 3)) }
    }
  }
  for (const s of m.solids) if (s.node) skin(s.node, s.a, s.b)
  const by = c.board.y
  skin('ssd', [104, by + 82, K.tray], [184, by + 104, m.zb])
  { const kz = near(2, m.zb); cells([c.board.x, g.y1, m.zb], [c.board.x + c.board.w, by + c.board.hgt, zn[kz + 1]], (id, i, j) => { if (!solid[id]) addCell('board', id, size[0][i] * size[1][j]) }) }
  return { mats, packed, groups: [...groups.values()], nodes, fans, size, solid, flag, M, solidCells, interior, volIn, volFree, N }
}
const pick = q => ({ a: q.a, b: q.b })

export function spline(P, n) {
  const o = [], L = P.length
  for (let s = 0; s < L - 1; s++) for (let q = 0; q < n / (L - 1); q++) {
    const t = q / (n / (L - 1)), a = P[Math.max(0, s - 1)], b = P[s], c = P[s + 1], d = P[Math.min(L - 1, s + 2)]
    o.push([0, 1, 2].map(k => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)))
  }
  o.push(P[L - 1]); return o
}
export function fanTable(f) { // leyes de afinidad: Q ∝ rpm, ΔP ∝ rpm²
  const n = f.f.rpm / f.f.rpmNom, pts = f.f.curve ? f.f.curve.map(([q, p]) => [q * CFM, p]) : GENERIC.map(([q, p]) => [q * f.f.qmax * CFM, p * f.f.pmax])
  return pts.slice(0, 8).map(([q, p]) => [q * n, p * n * n])
}
