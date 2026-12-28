// Instrumentación y validación. Usa su propia instancia del solver: nunca toca la simulación en curso.
import { defaults, clone, AIR, CFM, GENERIC } from './config.js'
import { Solver, NODE_ORDER, cfm } from './solver.js'
import { perfCoef } from './geometry.js'

export async function runUntil(s, tEnd, { onTick, minSteps = 0, stop } = {}) {
  let m; do {
    s.advance(20); m = await s.measure(); tune(s, m); if (m.bad) throw new Error(s.err); onTick?.(m)
    await new Promise(r => setTimeout(r)); if (stop?.()) throw new Error('cancelado')
  } while (m.time < tEnd || m.steps < minSteps); return m
}
// iteraciones de presión: tantas como haga falta para que la divergencia residual sea < 0,2 % del caudal
export function tune(s, m) { if (m.bad) return; const c = s.cfg, e = m.divL1 / Math.max(m.Qin, 2e-4); if (e > 1e-3 && c.cg < 14) c.cg++; else if (e < 2.5e-4 && c.cg > 1) c.cg-- }

// Banco de ventilador: dos ambientes a 0 Pa separados por una pared; opcionalmente un ducto con chapa perforada.
export function bench(h, plate, fanK) {
  const c = defaults(), f = { name: 'banco', on: true, dir: 1, rpm: 1500, rpmNom: 1500, qmax: 50, pmax: 14, t: 25, D: 114, hub: 42, curve: null }, ax = () => { const o = []; const n = Math.round(200 / h); for (let i = -n; i <= n; i++) o.push(i * h); return Float64Array.from([-200 - h, ...o, 200 + h]) }
  const x = ax(), y = ax().map(v => v + 200), z = ax(), G = { n: [x, y, z], nx: x.length - 1, ny: y.length - 1, nz: z.length - 1 }, { nx, ny, nz } = G, N = nx * ny * nz
  const pc = plate ? perfCoef({ phi: plate, d: 4, t: .8, kperm: 1, kin: 1, dust: 0 }) : { a: 0, b: 0 }
  const mats = Array.from({ length: 8 }, (_, i) => ({ a: 0, b: 0, sol: i ? 1 : 0, U: 0, per: 0, fan: 0, port: 0 })); mats.push({ ...mats[0], fan: 1 }, { ...mats[0], a: pc.a, b: pc.b, sol: 1 - (plate || 1) })
  const M = [0, 1, 2].map(() => new Uint8Array(N)), solid = new Uint8Array(N), flag = new Uint8Array(N), ctr = a => i => (G.n[a][i] + G.n[a][i + 1]) / 2, cx = ctr(0), cy = ctr(1), cz = ctr(2), faces = [], packed = new Uint32Array(N), H = h / 1000, xc = Math.max(1, Math.round(12.5 / h)) * h, str = [1, nx, nx * ny]
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const id = i + nx * (j + ny * k), q = [i, j, k], Y = cy(j) - 200, Z = cz(k), r = Math.hypot(Y, Z), inD = Math.abs(Y) < 60 && Math.abs(Z) < 60, xn = x[i]
    if (q.some((v, a) => v === 0 || v === [nx, ny, nz][a] - 1)) flag[id] |= 2
    // carcasa de 25 mm al ras de la pared; el actuador en su plano medio
    if (Math.abs(xn + xc) < 1e-4 && !inD) M[0][id] = 1
    if (Math.abs(xn) < 1e-4 && inD) { if (r < f.D / 2 && r > f.hub / 2) { M[0][id] = 8; faces.push([id, 0, 1, H * H]) } else M[0][id] = 1 }
    if (plate && Math.abs(xn - 60) < h / 2 && inD) M[0][id] = 9
    if (cx(i) > -xc && cx(i) < (plate ? 60 : xc)) {
      { if (Math.abs(Math.abs(y[j] - 200) - 60) < 1e-4 && Math.abs(Z) < 60) M[1][id] = 1; if (Math.abs(Math.abs(z[k]) - 60) < 1e-4 && Math.abs(Y) < 60) M[2][id] = 1 }
    }
  }
  for (let id = 0; id < N; id++) { const q = [id % nx, (id / nx | 0) % ny, id / (nx * ny) | 0]; for (let a = 0; a < 3; a++) if (q[a] === 0 || (flag[id] & 2 && flag[id - str[a]] & 2)) M[a][id] = 1; packed[id] = (M[0][id] | M[1][id] << 8 | M[2][id] << 16 | flag[id] << 25) >>> 0 }
  const fan = { key: 'banco', group: 'fan:b', s: 1, f, name: 'banco' }; c.fans = { banco: f }; c.power = Object.fromEntries(Object.keys(c.power).map(k => [k, 0])); c.h = h; if (fanK) c.fanK = fanK
  const R = { mats, packed, groups: [{ key: 'fan:b', kind: 'fan', fan: 0, faces, name: 'banco' }], nodes: {}, fans: [{ ...fan }], N, volIn: 1, M, solid, flag }
  return { cfg: c, custom: { model: { fans: [fan], c }, G, R }, area: faces.length * H * H, pc }
}
export function benchExpected(b, plate) { // balance 1-D: Pst + ½ρvf² = ½ρ(vf−V)² + chapa + ½ρV²
  const f = b.cfg.fans.banco, ps = Q => { const x = Q / (f.qmax * CFM); let i = 0; while (i < GENERIC.length - 2 && GENERIC[i + 1][0] < x) i++; const [a, p] = GENERIC[i], [c, q] = GENERIC[i + 1]; return f.pmax * (p + (q - p) * (x - a) / (c - a)) }
  if (!plate) return f.qmax; const Ad = .12 * .12; let lo = 0, hi = f.qmax * CFM
  for (let i = 0; i < 50; i++) { const Q = (lo + hi) / 2, vf = Q / b.area, V = Q / Ad, r = ps(Q) + .5 * AIR.rho * vf * vf - .5 * AIR.rho * (vf - V) ** 2 - b.pc.a * V - b.pc.b * V * V - .5 * AIR.rho * V * V; if (r > 0) lo = Q; else hi = Q } return cfm(lo)
}

export async function validate(dev, base, report, stop) {
  const s = new Solver(dev), mk = f => { const c = clone(base); c.h = Math.max(c.h, 10); c.cg = 4; f?.(c); return c }, out = [], add = (id, name, ok, detail) => { const r = { id, name, ok, detail }; out.push(r); report(r) }
  try {
    // 1. reposo
    let c = mk(c => { for (const f of Object.values(c.fans)) f.rpm = 0; for (const k in c.power) c.power[k] = 0 }); s.build(c)
    let m = await runUntil(s, 0, { minSteps: 200, stop }); const v = new Float32Array(await s.read('U', s.N * 16)); let mx = 0; for (const x of v) mx = Math.max(mx, Math.abs(x)); add(1, 'Reposo sin ventiladores ni calor', mx < 1e-6, `|u| máx ${mx.toExponential(1)} m/s en ${m.steps} pasos`)
    // 2. sin fuentes
    c = mk(c => { for (const k in c.power) c.power[k] = 0 }); s.build(c); m = await runUntil(s, .4, { stop }); const t = new Float32Array(await s.read('T')); let a = 1e9, b = -1e9; for (const x of t) { a = Math.min(a, x); b = Math.max(b, x) }
    add(2, 'Sin calor no hay puntos calientes', b - a < 1e-2, `T entre ${a.toFixed(4)} y ${b.toFixed(4)} °C`)
    // 3. masa
    add(3, 'Conservación de masa', m.massErr < 2e-3, `entra ${cfm(m.Qin).toFixed(2)}, sale ${cfm(m.Qout).toFixed(2)} CFM (${(m.massErr * 100).toFixed(4)} %) · Σ|∇·u|V/Q ${(m.divL1 / m.Qin * 100).toFixed(3)} %`)
    // 6. impermeabilidad
    const U = new Float32Array(await s.read('U', s.N * 16)); let bad = 0, nb = 0; for (let ax = 0; ax < 3; ax++) for (let i = 0; i < s.N; i++) { const q = s.R.M[ax][i]; if (q >= 1 && q < 8) { nb++; bad = Math.max(bad, Math.abs(U[i * 4 + ax])) } }
    add(6, 'Paredes impermeables', bad === 0, `velocidad normal máxima ${bad} m/s en ${nb} caras bloqueadas`)
    // 4. energía
    c = mk(c => { c.accel = 400 }); s.build(c); let H = 0, n = 0; m = await runUntil(s, 4, { stop, onTick: q => { if (q.time > 3.3) { H += q.Hnet + q.Hwall; n++ } } }); const e = Math.abs(H / n - m.gen) / m.gen
    add(4, 'Balance de energía (régimen)', e < .05, `genera ${m.gen.toFixed(0)} W, evacúa ${(H / n).toFixed(0)} W (${(e * 100).toFixed(1)} %)`)
    // 7-8. bancos de ventilador
    for (const [i, pl] of [[7, 0], [8, .35]]) { const b = bench(10, pl); s.build(b.cfg, b.custom); let q = 0, n = 0; m = await runUntil(s, 1.6, { stop, onTick: m => { if (m.time > 1) { q += cfm(m.ports['fan:b'].Q); n++ } } }); q /= n; const x = benchExpected(b, pl), er = q / x - 1; add(i, pl ? 'Punto P-Q contra chapa del 35 %' : 'Ventilador en descarga libre', Math.abs(er) < .12, `CFD ${q.toFixed(1)} CFM, teoría 1-D ${x.toFixed(1)} CFM (${(er * 100).toFixed(1)} %)`) }
  } finally { s.destroy() } return out
}
