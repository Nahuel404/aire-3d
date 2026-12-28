// Geometría: arma el modelo (mm) desde la configuración, detecta colisiones, genera la malla graduada y rasteriza a materiales de cara.
// No conoce ningún gabinete en particular: todo sale de los JSON de /modelos.
import { AIR, PORT, GENERIC, CFM, PANELES } from './config.js'

const otros = ax => [0, 1, 2].filter(k => k !== ax)
const EJE = { x: 0, y: 1, z: 2 }
// ---------- Modelo geométrico ----------
export function buildModel(c) {
  const D = c.gab.dimensiones, fl = c.feet, K = { L: D.profundidad, H: D.altura - D.patas + fl, W: D.ancho, feet: fl }, dim = [K.L, K.H, K.W], lo = [0, fl, 0]
  const m = { solids: [], fans: [], drags: [], panels: [], parts: [], c, K }
  const S = (name, a, b, o = {}) => { m.solids.push({ name, a, b, ...o }) }
  // rectángulo de un panel o tabique: suma la altura de las patas en el eje Y
  const up = (ax, r) => { const y = otros(ax).indexOf(1); return y < 0 ? r.slice() : r.map((v, i) => i % 2 === y ? v + fl : v) }
  const abert = (ax, a) => a.circulo ? { ...a, circ: y0(ax, a.circulo), rect: null } : { ...a, rect: up(ax, a.rect) }
  const y0 = (ax, q) => { const y = otros(ax).indexOf(1); return q.map((v, i) => i === y ? v + fl : v) }
  for (const [k, p] of Object.entries(c.gab.paneles)) { const { ax, hi, port } = PANELES[k], o = otros(ax); m.panels.push({ k, ax, hi, port, pos: hi ? dim[ax] : lo[ax], rect: [lo[o[0]], lo[o[1]], dim[o[0]], dim[o[1]]], material: k === 'vidrio' && !c.glass ? 'abierto' : p.material, ab: (p.aberturas ?? []).map(a => abert(ax, a)) }) }
  for (const t of c.gab.tabiques ?? []) { const ax = EJE[t.eje]; m.parts.push({ ...t, ax, pos: t.posicion + (ax === 1 ? fl : 0), rect: up(ax, t.rect), ab: (t.aberturas ?? []).map(a => abert(ax, a)) }) }
  // Placa madre: perpendicular a Z, apoyada en la bandeja, componentes hacia el vidrio
  const b = c.board, bx = b.x, by = b.y + fl, zb = b.z + b.t, q = { ...c.cpuPos, y: c.cpuPos.y + fl }
  S('Placa madre', [bx, by, b.z], [bx + b.w, by + b.hgt, zb])
  S('Conectores I/O', [bx + b.io[0], by + b.io[1], zb], [bx + b.io[2], by + b.io[3], zb + b.io[4]])
  for (const v of b.vrm) S('Disipador VRM', [bx + v[0], by + v[1], zb], [bx + v[2], by + v[3], zb + v[4]], { node: 'vrm' })
  S(c.hx.tipo === 'aio' ? 'Bloque CPU' : 'Base del cooler', [q.x - q.size / 2, q.y - q.size / 2, zb], [q.x + q.size / 2, q.y + q.size / 2, zb + q.hgt], { cpu: 1 })
  for (let i = 0; i < c.ram.n; i++) { const x = c.ram.x + i * c.ram.pitch, y = c.ram.y0 + fl; S('RAM ' + (i + 1), [x - 3.5, y, zb], [x + 3.5, y + c.ram.len, zb + c.ram.hgt], { node: 'ram' }) }
  // GPU: [ventiladores][disipador][PCB + backplate], horizontal
  const G = c.gpu, gy = fl + G.gap, gz = zb + G.zgap
  m.gpu = { x0: 0, x1: G.len, y0: gy, y1: gy + G.th, z0: gz, z1: gz + G.wid, yf: gy + 12, yp: gy + G.th - 10, xt: G.len - G.through }
  // Fuente: aspira por el eje de su ventilador y expulsa por la trasera
  const P = c.psu, pa = PANELES[P.aspira], sz = [P.L, P.H, P.H]; sz[pa.ax] = P.T
  m.psu = { a: [P.pos[0], P.pos[1] + fl, P.pos[2]], b: null, ax: pa.ax, hi: pa.hi }; m.psu.b = m.psu.a.map((v, i) => v + sz[i]); m.psu.in = pa.hi ? m.psu.b[pa.ax] : m.psu.a[pa.ax]
  for (const x of [35, K.L - 35]) for (const z of [35, K.W - 35]) S('Pata', [x - 13, 0, z - 13], [x + 13, fl, z + 13], { foot: 1 })
  // Ventiladores: s = +1 si sopla hacia +eje
  const F = (key, i, axis, ctr, s, size) => { const f = c.fans[key]; m.fans.push({ key, name: f.name + (i ? ' ' + i : ''), axis, c: [ctr[0] + f.dx, ctr[1] + f.dy, ctr[2] + f.dz], s, f, size, group: 'fan:' + key + i, int: key === 'gpu' || key === 'fuente' }) }
  const dir = (pn, f) => f.dir * (pn.hi ? -1 : 1)
  for (const mt of c.gab.montajes) {
    const f = c.fans[mt.id], pn = PANELES[mt.panel], o = otros(pn.ax), wall = pn.hi ? dim[pn.ax] : lo[pn.ax], inn = pn.hi ? -1 : 1; if (!f.on) continue
    const cs = mt.centros.map(q => { const r = [0, 0, 0]; r[o[0]] = q[0]; r[o[1]] = q[1]; r[1] += pn.ax === 1 ? 0 : fl; return r }); let gap = mt.separacion
    if (f.rad) { // radiador contra el panel; los ventiladores, del lado interior
      const x = c.hx, use = cs.slice(0, Math.max(1, Math.round(x.medida / mt.tamano))), mid = [0, 1, 2].map(k => use.reduce((a, q) => a + q[k], 0) / use.length), a = mid.slice(), e = mid.slice()
      const span = k => Math.max(...use.map(q => q[k])) - Math.min(...use.map(q => q[k])), long = use.length > 1 ? (span(o[0]) >= span(o[1]) ? o[0] : o[1]) : (o.includes(1) ? 1 : 0), short = o.find(k => k !== long)
      a[long] -= x.len / 2; e[long] += x.len / 2; a[short] -= x.w / 2; e[short] += x.w / 2; const p0 = wall + inn * 2, p1 = wall + inn * (2 + x.t); a[pn.ax] = Math.min(p0, p1); e[pn.ax] = Math.max(p0, p1)
      m.hx = { tipo: 'aio', a, b: e, ax: pn.ax, hi: pn.hi, inner: p1, wall, long, short, panel: mt.panel, out: pn.hi ? 1 : -1 }; gap = 2 + x.t; cs.length = use.length
    }
    cs.forEach((q, i) => { q[pn.ax] = wall + inn * (gap + f.t / 2); F(mt.id, cs.length > 1 ? i + 1 : 0, pn.ax, q, dir(pn, f), mt.tamano) })
  }
  if (c.hx.tipo === 'aire') { const x = c.hx, a = [q.x - x.t / 2, q.y - x.w / 2, zb + x.base], e = [q.x + x.t / 2, q.y + x.w / 2, zb + x.top], f = c.fans.cooler; m.hx = { tipo: 'aire', a, b: e, ax: 0, hi: 0, inner: e[0], wall: a[0], out: -1 }; F('cooler', 0, 0, [e[0] + f.t / 2, q.y, zb + Math.max(x.base + 2 + f.size / 2, x.top - f.size / 2 - 2)], f.dir, f.size) }
  const g = m.gpu; G.pos.forEach((u, i) => F('gpu', G.pos.length > 1 ? i + 1 : 0, 1, [G.len * u, g.y0 + 6, (g.z0 + g.z1) / 2], 1, G.fanD))
  { const r = m.psu.a.map((v, i) => (v + m.psu.b[i]) / 2); r[pa.ax] = m.psu.in + (pa.hi ? -14 : 14); F('fuente', 0, pa.ax, r, pa.hi ? -1 : 1, 140) }
  // Resistencias distribuidas: mangueras y cables (menores que la celda => arrastre equivalente)
  m.hoses = []
  if (c.hx.tipo === 'aio' && m.hx) {
    if (c.mangueras.length) m.hoses = c.mangueras.map(h => h.map(p => [p[0], p[1] + fl, p[2]]))
    else m.hoses = [0, 1].map(i => { const h = m.hx, e = h.a.map((v, k) => (v + h.b[k]) / 2), s = [q.x + 14 * i - 7, q.y + 12, zb + q.hgt - 4]; e[h.long] = Math.abs(h.a[h.long] - q[['x', 'y'][h.long]]) > Math.abs(h.b[h.long] - q[['x', 'y'][h.long]]) ? h.a[h.long] + 6 : h.b[h.long] - 6; e[h.short] += 26 * i - 13; const mid = s.map((v, k) => (v + e[k]) / 2); mid[2] = Math.min(K.W - 12, Math.max(s[2], e[2]) + 26); return [s, [s[0], s[1] + 8, s[2] + 22], mid, e] })
    m.drags.push({ name: 'Mangueras AIO', path: m.hoses, b: 31 })
  }
  const cables = c.cables ? c.cables.map(k => ({ ...k, caja: k.caja?.map(p => [p[0], p[1] + fl, p[2]]), recorrido: k.recorrido?.map(p => [p[0], p[1] + fl, p[2]]) })) : cablesTipicos(m, by, zb)
  for (const k of cables) m.drags.push(k.caja ? { name: k.nombre, box: k.caja, b: k.arrastre } : { name: k.nombre, path: [k.recorrido], b: arrastreCilindro(k.grosor, c.h), paso: c.h / 3 })
  m.wires = cables.filter(k => k.recorrido).map(k => ({ r: k.grosor ?? 4, path: k.recorrido }))
  m.zb = zb; m.q = q; m.by = by; m.issues = collisions(m)
  return m
}

// Cilindro en flujo cruzado (Cd ≈ 1,1) repartido en la fila de celdas que atraviesa: la fuerza por metro no depende de la malla
const arrastreCilindro = (r, h) => Math.min(600, 0.5 * AIR.rho * 1.1 * (2 * r / 1000) / (h / 1000) ** 2)
// Cables de un equipo que no los describe: del conector al hueco de la bandeja más cercano. Trazado orientativo.
function cablesTipicos(m, by, zb) {
  const { c, K } = m, b = c.board, g = m.gpu, H = m.parts.filter(t => t.ax === 2).flatMap(t => t.ab.filter(a => a.rect).map(a => ({ r: a.rect, z: t.pos }))); if (!H.length) return []
  const cl = (v, a, e) => Math.max(a, Math.min(e, v)), hueco = p => H.map(({ r, z }) => { const q = [cl(p[0], Math.min(r[0] + 10, (r[0] + r[2]) / 2), Math.max(r[2] - 10, (r[0] + r[2]) / 2)), cl(p[1], Math.min(r[1] + 10, (r[1] + r[3]) / 2), Math.max(r[3] - 10, (r[1] + r[3]) / 2)), z + 2]; return { q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) } }).sort((x, y) => x.d - y.d)[0].q
  const via = (p, z) => { const q = hueco(p); return [[q[0], q[1], z], q] }, zg = Math.min(K.W - 8, g.z1 + 14), yg = (g.y0 + g.y1) / 2, xe = Math.min(K.L - 40, g.x1 + 14), bx = b.x + b.w, p24 = [bx - 4, by + b.hgt * .6, zb + 8], pc = [b.x + 30, by + b.hgt - 5, zb + 8], yt = Math.min(K.H - 8, by + b.hgt + 8)
  return [{ nombre: 'Cable GPU', grosor: 5, recorrido: [[g.x1 * .55, yg, g.z1 + 2], [g.x1 * .62, yg, zg], [xe, yg, Math.min(zg, g.z1)], ...via([xe, yg], zb + 22)] },
    { nombre: 'Cable de 24 pines', grosor: 8, recorrido: [p24, [bx + 4, p24[1], zb + 18], ...via([bx + 12, p24[1]], zb + 12)] },
    { nombre: 'Cable de CPU', grosor: 4, recorrido: [pc, [pc[0] + 8, yt, zb + 10], [hueco([pc[0], yt])[0], yt, zb + 10], ...via([pc[0], yt], zb + 6)] }]
}

// ---------- Colisiones e imposibles ----------
export function collisions(m) {
  const { c, K } = m, out = [], B = [], err = msg => out.push({ level: 'error', msg }), warn = msg => out.push({ level: 'warn', msg })
  const add = (name, a, b, tag) => B.push({ name, a, b, tag })
  for (const s of m.solids) if (!s.foot) add(s.name, s.a, s.b, 'board')
  const g = m.gpu; add('GPU', [g.x0, g.y0, g.z0], [g.x1, g.y1, g.z1], 'gpu'); add('Fuente', m.psu.a, m.psu.b, 'psu')
  if (m.hx) add(m.hx.tipo === 'aio' ? 'Radiador' : 'Cooler de CPU', m.hx.a, m.hx.b, 'hx')
  for (const f of m.fans) if (!f.int) add('Ventilador ' + f.name, f.c.map((v, i) => v - (i === f.axis ? f.f.t : f.size) / 2), f.c.map((v, i) => v + (i === f.axis ? f.f.t : f.size) / 2), 'fan')
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    const A = B[i], C = B[j]; if (A.tag === 'board' && C.tag === 'board') continue
    const o = [0, 1, 2].map(k => Math.min(A.b[k], C.b[k]) - Math.max(A.a[k], C.a[k])); if (o.every(v => v > 1)) err(`${A.name} y ${C.name} se superponen ${Math.min(...o).toFixed(0)} mm`)
  }
  const lim = [[0, K.L], [K.feet, K.H], [0, K.W]], ax = ['profundidad', 'altura', 'ancho']
  for (const s of B) for (let k = 0; k < 3; k++) { const over = Math.max(lim[k][0] - s.a[k], s.b[k] - lim[k][1]); if (over > 0.5) err(`${s.name} excede el gabinete ${over.toFixed(0)} mm en ${ax[k]}`) }
  // piezas atravesadas por una chapa interior (salvo que pasen por un hueco libre)
  for (const t of m.parts) for (const s of B) { const o = otros(t.ax); if (!(s.a[t.ax] < t.pos - 2 && s.b[t.ax] > t.pos + 2)) continue; const r = [Math.max(s.a[o[0]], t.rect[0]), Math.max(s.a[o[1]], t.rect[1]), Math.min(s.b[o[0]], t.rect[2]), Math.min(s.b[o[1]], t.rect[3])]; if (r[2] - r[0] > 1 && r[3] - r[1] > 1 && !t.ab.some(a => !a.perforado && a.rect && a.rect[0] <= r[0] + 1 && a.rect[1] <= r[1] + 1 && a.rect[2] >= r[2] - 1 && a.rect[3] >= r[3] - 1)) err(`${s.name} atraviesa la chapa "${t.nombre}"`) }
  const F = c.gab.placa.formatos; if (!F.includes(c.board.formato)) err(`${c.gab.nombre} no admite placas ${c.board.formato} (admite ${F.join(', ')})`)
  const L = c.gab.limites ?? {}; if (c.gpu.len > L.gpuLargo) err(`La GPU de ${c.gpu.len} mm supera el máximo del fabricante (${L.gpuLargo} mm)`); if (c.hx.top > L.coolerAlto) err(`El cooler de ${c.hx.top} mm supera el máximo del fabricante (${L.coolerAlto} mm)`)
  if (c.hx.tipo === 'aio' && !m.hx) err('El radiador no tiene montaje activo')
  if (m.fans.length > 16) err('El solver admite hasta 16 ventiladores')
  // espacio entre un ventilador de piso y la aspiración de la GPU
  const low = m.fans.find(f => !f.int && f.axis === 1 && f.c[1] < g.y0 && Math.abs(f.c[2] - (g.z0 + g.z1) / 2) < 100 && f.c[0] - f.size / 2 < g.x1)
  if (low) { const free = g.y0 - low.c[1] - low.f.t / 2, dy = c.h / 2; if (free >= 0 && free < 20) { warn(`Quedan ${free.toFixed(0)} mm entre el ventilador de piso y la GPU: ${(free / dy).toFixed(1)} celdas. ${free / dy < 2 ? 'Usá 2,5 mm o menos para que ese espacio sea confiable.' : ''}`); warn('Verificá que el cable de alimentación de la GPU no invada el ventilador de piso.') } }
  if (K.feet / (c.h / 2) < 3) warn(`El espacio bajo el gabinete tiene ${(K.feet / (c.h / 2)).toFixed(1)} celdas de alto.`)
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
  const { c, K } = m, h = c.h, g = m.gpu, A = [[], [], []], add = (a, v, p) => A[a].push([v, p])
  add(0, 0, 9); add(0, K.L, 9); add(1, 0, 9); add(1, K.feet, 9); add(1, K.H, 9); add(2, 0, 9); add(2, K.W, 9)
  add(1, g.y0, 8); add(1, g.yf, 7); add(1, g.yp, 6); add(1, g.y1, 8); add(0, g.x1, 7); add(0, g.xt, 4); add(2, g.z0, 6); add(2, g.z1, 7)
  for (const t of m.parts) add(t.ax, t.pos, 8)
  add(2, c.board.z, 8); add(2, m.zb, 7)
  for (const f of m.fans) {
    add(f.axis, f.c[f.axis], f.key === 'gpu' ? 6 : 5)
    if (!f.int) for (const s of [-1, 1]) { add(f.axis, f.c[f.axis] + s * f.f.t / 2, 4); for (const a of otros(f.axis)) add(a, f.c[a] + s * f.size / 2, 3) }
  }
  const x = m.hx; if (x?.tipo === 'aio') { add(x.ax, x.inner, 5); for (const [k, p] of [[x.long, 3], [x.short, 2]]) { add(k, x.a[k], p); add(k, x.b[k], p) } } else if (x) { add(0, x.a[0], 5); add(0, x.b[0], 5); for (const k of [1, 2]) { add(k, x.a[k], 3); add(k, x.b[k], 3) } }
  const lo = [0, K.feet, 0]; for (let k = 0; k < 3; k++) { add(k, m.psu.b[k], k ? 3 : 4); if (m.psu.a[k] - lo[k] > 8) add(k, m.psu.a[k], 3) }
  for (const t of m.parts) for (const a of t.ab) if (!a.perforado) add(otros(t.ax)[0], a.rect[0], 4)
  for (const s of m.solids) for (let a = 0; a < 3; a++) { add(a, s.a[a], 2); add(a, s.b[a], 2) }
  const [X, Y, Z] = A, n = [
    axisNodes(X.filter(p => p[0] >= 0 && p[0] <= K.L), () => h, h, c.ext, c.ext + 20),
    // mitad de celda en altura bajo el gabinete y desde 30 mm por debajo de la GPU hasta su backplate
    axisNodes(Y.filter(p => p[0] >= 0 && p[0] <= K.H), y => y < K.feet || (y >= g.y0 - 30 && y < g.y1) ? h / 2 : h, h, 0, c.ext + 20),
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
  const { c, K } = m, { nx, ny, nz } = G, N = nx * ny * nz, str = [1, nx, nx * ny]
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
  // abertura rectangular o circular en el plano eje = v
  const abertura = (ax, v, a, id) => a.circ ? plane(ax, v, [a.circ[0] - a.circ[2], a.circ[1] - a.circ[2]], [a.circ[0] + a.circ[2], a.circ[1] + a.circ[2]], id, (p, q) => Math.hypot(p - a.circ[0], q - a.circ[1]) < a.circ[2]) : plane(ax, v, a.rect.slice(0, 2), a.rect.slice(2), id)

  // Interior del gabinete
  cells([0, K.feet, 0], [K.L, K.H, K.W], id => { flag[id] |= 1 })
  // Envolvente
  hull([0, K.feet, 0], [K.L, K.H, K.W], 2)
  for (const p of m.panels) {
    if (p.material === 'vidrio') plane(p.ax, p.pos, p.rect.slice(0, 2), p.rect.slice(2), 3)
    if (p.material === 'abierto') plane(p.ax, p.pos, p.rect.slice(0, 2), p.rect.slice(2), mat({ port: p.port, name: p.k === 'vidrio' ? 'Lateral abierto' : `Panel abierto (${p.k})`, key: 'abierto-' + p.k }))
    else for (const a of p.ab) abertura(p.ax, p.pos, a, porous(a.id, p.port))
  }
  const g = m.gpu, P = m.psu
  // Juntas: rendija equivalente en el perímetro del vidrio y del lateral opuesto
  const seam = (z, id) => { // anillo de una celda sobre el plano z
    const k = near(2, z), i0 = near(0, 0), i1 = near(0, K.L) - 1, j0 = near(1, K.feet), j1 = near(1, K.H) - 1
    for (let j = j0; j <= j1; j++) for (const i of [i0, i1]) { const q = i + nx * (j + ny * k); if (M[2][q] < 8) M[2][q] = id }
    for (let i = i0; i <= i1; i++) for (const j of [j1]) { const q = i + nx * (j + ny * k); if (M[2][q] < 8) M[2][q] = id }
  }
  if (c.seam > 0) {
    const ph = Math.min(0.5, c.seam / c.h), b = 0.5 * AIR.rho * 2.7 / ph ** 2, a = 12 * AIR.mu * 0.004 / (ph * (c.seam / 1000) ** 2)
    const id = mat({ a, b, sol: 1 - ph, port: PORT.other, name: 'Juntas', key: 'seam' }); for (const p of m.panels) if (p.ax === 2 && p.material !== 'abierto') seam(p.pos, id)
  }
  // Chapas interiores: bandeja, túnel de fuente
  for (const t of m.parts) { plane(t.ax, t.pos, t.rect.slice(0, 2), t.rect.slice(2), 4); for (const a of t.ab) abertura(t.ax, t.pos, a, a.perforado ? porous(a.id, 0) : mat({ name: a.nombre, key: 'paso-' + a.id })) }

  // Fuente: carcasa con circuito propio. La cara de aspiración usa la abertura del panel si está apoyada en él
  const face = (ax, v, a, b, id, test) => { const o = otros(ax); plane(ax, v, o.map(k => a[k]), o.map(k => b[k]), id, test) }
  const env = [[0, K.L], [K.feet, K.H], [0, K.W]], onWall = (ax, v) => env[ax].some(e => near(ax, e) === near(ax, v))
  for (let ax = 0; ax < 3; ax++) for (const v of [P.a[ax], P.b[ax]]) { const intake = ax === P.ax && v === P.in; if (!onWall(ax, v)) face(ax, v, P.a, P.b, intake ? 0 : 4) }
  face(0, 0, [0, P.a[1] + 4, P.a[2] + 6], [0, P.b[1] - 4, P.b[2] - 4], mat({ ...pick(perfCoef({ phi: .6, d: 6, t: 1, kperm: 1, kin: 1, dust: 0 })), sol: .4, port: PORT.rear, name: 'Salida de fuente', key: 'psuOut' }))
  const psuVol = mat({ a: 25, b: 45, per: 1, sol: 0, name: 'Interior de fuente' }), pva = P.a.slice(), pvb = P.b.slice(); if (P.hi) pvb[P.ax] -= 20; else pva[P.ax] += 20
  cells(pva, pvb, (id, i, j, k) => { for (let ax = 0; ax < 3; ax++) if (!M[ax][id]) M[ax][id] = psuVol })

  // Intercambiador de la CPU
  const X = m.hx, hxr = X && [0, 1, 2].map(k => range(k, X.a[k], X.b[k])), dface = (ax, i) => i ? (ctr[ax][i] - ctr[ax][i - 1]) / 1000 : 0
  if (X?.tipo === 'aio') { // núcleo unidireccional entre el panel y los ventiladores
    const o = otros(X.ax), a = X.a.slice(), b = X.b.slice(); a[X.ax] = Math.min(X.wall, X.inner); b[X.ax] = Math.max(X.wall, X.inner)
    const kw = near(X.ax, X.wall), ki = near(X.ax, X.inner), keep = M[X.ax].slice()
    hull(a, b, 5); face(X.ax, X.wall, a, b, 0, () => false)
    for (let id = 0; id < N; id++) { const w = [id % nx, (id / nx | 0) % ny, id / (nx * ny) | 0]; if (w[X.ax] === kw && keep[id] >= 8 && M[X.ax][id] === 5) M[X.ax][id] = keep[id] }
    let sum = 0; for (let k = Math.min(kw, ki); k <= Math.max(kw, ki); k++) if (k !== kw) sum += dface(X.ax, k)
    const sc = c.hx.t / c.hx.tRef / sum, vol = mat({ a: c.hx.a * sc, b: c.hx.b * sc, per: 1, name: 'Radiador' }), ia = a.slice(), ib = b.slice(); ia[X.long] += 14; ib[X.long] -= 14; ia[X.short] += 3; ib[X.short] -= 3
    cells(a, b, (id, i, j, k) => { const w = [i, j, k]; for (const q of o) if (w[q] > near(q, a[q])) M[q][id] = 5; if (w[X.ax] > near(X.ax, a[X.ax])) M[X.ax][id] = vol; flag[id] |= 8 })
    face(X.ax, X.inner, ia, ib, vol)
  } else if (X) { // torre de aletas perpendiculares a Z: el aire pasa a lo largo de X y puede escapar por los costados
    let sum = 0; for (let k = hxr[0][0]; k < hxr[0][1]; k++) sum += dface(0, k); const sc = c.hx.t / c.hx.tRef / sum, vol = mat({ a: c.hx.a * sc, b: c.hx.b * sc, per: 1, name: 'Aletas del cooler' })
    cells(X.a, X.b, id => { M[0][id] = vol; M[1][id] = vol; M[2][id] = 5; flag[id] |= 8 }); face(2, X.b[2], X.a, X.b, 5)
  }

  // GPU
  const gsh = porous('gpu-laterales', 0), gbp = porous('gpu-backplate', 0)
  const fin = mat({ a: 80, b: 40, per: 1, name: 'Aletas GPU' }), finx = mat({ a: 900, b: 900, per: 1, name: 'Aletas GPU (transversal)' })
  const gpuFans = c.gpu.pos.map(u => [c.gpu.len * u, (g.z0 + g.z1) / 2]), rad = c.gpu.fanD / 2 + 1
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
    if (!f.int) for (const k of o) for (const e of [lo, hi]) { const w = [0, 1, 2].filter(q => q !== k); plane(k, e[k], w.map(q => lo[q]), w.map(q => hi[q]), 5) }
    const Rf = f.f.D / 2, Rh = f.f.hub / 2
    plane(ax, f.c[ax], o.map(k => f.key === 'fuente' ? P.a[k] : lo[k]), o.map(k => f.key === 'fuente' ? P.b[k] : hi[k]), id,
      (p, q) => { const d = Math.hypot(p - f.c[o[0]], q - f.c[o[1]]); return d < Rf && d > Rh ? id : 5 })
    fans.push({ ...f, mat: id })
  }
  // Arrastre de cables y mangueras
  for (const d of m.drags) {
    const id = mat({ b: d.b, a: 0, per: 1, sol: 0, name: d.name }), put = q => { for (let ax = 0; ax < 3; ax++) if (!M[ax][q]) M[ax][q] = id }
    if (d.box) cells(d.box[0], d.box[1], put)
    else for (const path of d.path) for (const p of spline(path, d.paso ? Math.ceil(path.slice(1).reduce((a, q, i) => a + Math.hypot(...q.map((v, k) => v - path[i][k])), 0) * 1.3 / d.paso) : 60)) {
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
  const partKeys = new Set(m.parts.flatMap(t => t.ab.map(a => a.id)))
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
      else if (mt.key?.startsWith('paso-') || partKeys.has(mt.key)) pushFace('int:' + mt.key, id, ax, -1, area(ax, ijk), { name: mt.name, kind: 'int' })
      // salida del aire de la GPU: caras entre disipador y exterior de la placa (incluye backplate)
      if (t >= 8 && (mt.key === 'gpu-laterales' || mt.key === 'gpu-backplate' || (mt.port && ax === 0 && inGpu(id)))) {
        const hi = ax === 0 ? ijk[0] === gi[1] : ax === 1 ? ijk[1] === gi[3] : ijk[2] === gi[5]
        pushFace('gpuOut', id, ax, hi ? 1 : -1, area(ax, ijk), { name: 'Descarga GPU', kind: 'int' })
      }
    }
  }
  // Caras de entrada y salida del intercambiador de la CPU, con signo + en el sentido interior → panel (o ventilador → salida)
  if (X) for (const [key, v, name] of [['hxIn', X.inner, 'Cara interior del intercambiador'], ['hxOut', X.wall, 'Cara exterior del intercambiador']]) {
    const n = near(X.ax, v), o = otros(X.ax); for (let q = hxr[o[1]][0]; q < hxr[o[1]][1]; q++) for (let p = hxr[o[0]][0]; p < hxr[o[0]][1]; p++) { const w = [0, 0, 0]; w[X.ax] = n; w[o[0]] = p; w[o[1]] = q; const id = w[0] + nx * (w[1] + ny * w[2]); if (M[X.ax][id] < 1 || M[X.ax][id] >= 8) pushFace(key, id, X.ax, X.out, area(X.ax, w), { name, kind: 'int' }) }
  }
  const nodes = {}
  const addCell = (n, id, w) => { (nodes[n] ??= []).push([id, w]) }
  const vol = (i, j, k) => size[0][i] * size[1][j] * size[2][k]
  cells([0, g.yf, g.z0], [g.x1, g.yp, g.z1], (id, i, j, k) => { if (!solid[id]) addCell('gpu', id, vol(i, j, k)) })
  if (X) { const a = X.a.slice(), b = X.b.slice(); if (X.tipo === 'aio') { a[X.ax] = Math.min(X.wall, X.inner); b[X.ax] = Math.max(X.wall, X.inner) } cells(a, b, (id, i, j, k) => addCell('cool', id, vol(i, j, k))) }
  cells(pva, pvb, (id, i, j, k) => addCell('psu', id, vol(i, j, k)))
  // Superficies: celdas de aire pegadas al componente
  const skin = (n, a, b) => {
    const r = [0, 1, 2].map(k => range(k, a[k], b[k])), seen = new Set()
    for (let k = r[2][0] - 1; k <= r[2][1]; k++) for (let j = r[1][0] - 1; j <= r[1][1]; j++) for (let i = r[0][0] - 1; i <= r[0][1]; i++) {
      const out = (i < r[0][0] || i >= r[0][1]) + (j < r[1][0] || j >= r[1][1]) + (k < r[2][0] || k >= r[2][1]); if (out > 1) continue
      const id = i + nx * (j + ny * k); if (!solid[id] && flag[id] & 1 && !(flag[id] & 4) && !seen.has(id)) { seen.add(id); addCell(n, id, vol(i, j, k) ** (2 / 3)) }
    }
  }
  for (const s of m.solids) if (s.node) skin(s.node, s.a, s.b)
  const by = m.by, bx = c.board.x, sd = c.board.ssd
  skin('ssd', [bx + sd[0], by + sd[1], c.board.z], [bx + sd[2], by + sd[3], m.zb])
  { const kz = near(2, m.zb); cells([c.board.x, g.y1, m.zb], [c.board.x + c.board.w, by + c.board.hgt, G.n[2][kz + 1]], (id, i, j) => { if (!solid[id]) addCell('board', id, size[0][i] * size[1][j]) }) }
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
