// Motor: orquesta los núcleos WGSL. No sabe nada de interfaz ni de render.
import { AIR, CFM } from './config.js'
import { buildModel, buildGrid, rasterize, fanTable } from './geometry.js'
import { PASSES, DECL, shader, FANS0, NODES0 } from './wgsl.js'
export const WGX = 32768
export const NODE_ORDER = ['gpu', 'cpu', 'cool', 'vrm', 'ram', 'ssd', 'board', 'psu']

export async function initGPU() {
  if (!navigator.gpu) throw new Error('Este navegador no expone WebGPU.')
  const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  if (!ad) throw new Error('No hay un adaptador WebGPU disponible.')
  const L = ad.limits, dev = await ad.requestDevice({
    requiredFeatures: ad.features.has('shader-f16') ? ['shader-f16'] : [],
    requiredLimits: { maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxBufferSize: L.maxBufferSize, maxStorageBuffersPerShaderStage: Math.min(L.maxStorageBuffersPerShaderStage, 10) },
  })
  dev.info = ad.info; return dev
}

const B = () => GPUBufferUsage
export class Solver {
  constructor(dev) { this.dev = dev; this.pipes = {}; this.err = null; this.f16 = dev.features.has('shader-f16'); this.nu = 2; this.compile() }
  compile() {
    const d = this.dev
    this.levLayout = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: 4, buffer: { type: 'uniform' } }] })
    const usesH = ps => /\bH\b/.test(ps.b), list = []
    for (const [k, ps] of Object.entries(PASSES)) { list.push([k, ps, false]); if (usesH(ps) && this.f16) list.push([k + '@16', ps, true]) }
    for (const [k, ps, half] of list) {
      const names = ps.b.split(' ')
      const layout = d.createBindGroupLayout({ entries: names.map((t, i) => ({ binding: i, visibility: 4, buffer: { type: DECL[t.replace('*', '')][0] === 'uniform' ? 'uniform' : t.endsWith('*') ? 'storage' : 'read-only-storage' } })) })
      const module = d.createShaderModule({ code: shader(ps, half), label: k })
      this.pipes[k] = { names: names.map(t => t.replace('*', '')), layout, lev: !!ps.lev, pipe: d.createComputePipeline({ label: k, layout: d.createPipelineLayout({ bindGroupLayouts: ps.lev ? [layout, this.levLayout] : [layout] }), compute: { module, entryPoint: 'main' } }) }
    }
  }
  mk(name, size, usage = B().STORAGE | B().COPY_DST | B().COPY_SRC) { this.buf[name]?.destroy(); size = Math.max(16, Math.ceil(size / 16) * 16); return this.buf[name] = this.dev.createBuffer({ label: name, size, usage }) }
  put(name, data, usage) { const b = this.mk(name, data.byteLength, usage); this.dev.queue.writeBuffer(b, 0, data) ; return b }

  // Construye o actualiza. Conserva los campos si la malla no cambió.
  build(cfg, custom) {
    this.cfg = cfg
    const model = custom?.model ?? buildModel(cfg), G = custom?.G ?? buildGrid(model)
    const same = this.G && this.G.n.every((n, a) => n.length === G.n[a].length && n.every((v, i) => Math.abs(v - G.n[a][i]) < 1e-6))
    const R = custom?.R ?? rasterize(model, G)
    this.model = model; this.G = G; this.R = R; this.N = R.N
    if (!same) { for (const b of Object.values(this.buf ?? {})) b.destroy(); this.buf = {}; this.alloc() }
    this.groupsCache = {}; this.last = null // una medición de la geometría anterior ya no vale
    this.fresh = true; this.uploadGeometry(); this.uploadParams()
    if (!same) this.reset(); else { this.killSolidVelocity(); this.restartAverage() }
    return same
  }
  estimateBytes(N) { return N * (16 * 8 + 24 * 1.15 + 4 * 11.3 + 4 + 1) }
  alloc() {
    const { nx, ny, nz } = this.G, N = this.N
    // jerarquía multimalla (la capa fantasma se conserva en cada nivel)
    this.levels = []; let d = [nx, ny, nz], off = 0
    for (;;) {
      const n = d[0] * d[1] * d[2]; this.levels.push({ d, off, n, half: Math.ceil(d[0] / 2) * d[1] * d[2] }); off += n
      if (Math.max(...d) <= 10 || this.levels.length > 8) break
      d = d.map(v => 2 + Math.ceil((v - 2) / 2))
    }
    this.levN = off
    const lim = this.dev.limits.maxStorageBufferBindingSize
    if (off * 16 > lim) throw new Error(`La malla de ${(N / 1e6).toFixed(1)} M de celdas necesita un buffer de ${(off * 16 / 1e9).toFixed(1)} GB y esta GPU admite ${(lim / 1e9).toFixed(1)} GB.`)
    for (const k of ['U', 'U1', 'Ua', 'S1', 'S1n', 'S2', 'S2n']) this.mk(k, N * 16)
    this.mk('A', off * 16); this.mk('H', off * 16); for (const k of ['e', 'r']) this.mk(k, off * 4)
    for (const k of ['nut', 'T', 'T1', 'p', 'd', 'q']) this.mk(k, N * 4)
    this.mk('part', Math.ceil(N / 64) * 16); this.mk('part2', Math.ceil(N / 4096) * 16 + 16); this.mk('st', 256 * 4)
    const un = B().UNIFORM | B().COPY_DST
    this.mk('P', 80, un); this.mk('mats', 8192, un)
    // uniformes por nivel: [nivel][color], y contadores de iteración CG
    this.levBG = {}
    const scale = new Uint32Array(new Float32Array([1000 / this.cfg.h]).buffer)[0]
    const lv = (key, L, C, color, a = 0) => { const b = this.dev.createBuffer({ size: 48, usage: un }); this.dev.queue.writeBuffer(b, 0, new Uint32Array([...L.d, L.off, ...(C ? C.d : [0, 0, 0]), C ? C.off : 0, color, L.n, a, scale])); this.levBG[key] = this.dev.createBindGroup({ layout: this.levLayout, entries: [{ binding: 0, resource: { buffer: b } }] }) }
    this.levels.forEach((L, i) => { for (const c of [0, 1]) lv(`${i}:${c}`, L, this.levels[i + 1], c) })
    lv('it0', this.levels[0], null, 0, 0); lv('it1', this.levels[0], null, 0, 1)
  }
  uploadGeometry() {
    const { G, R } = this, { nx, ny, nz } = G, geo = new Float32Array((nx + ny + nz) * 4)
    let o = 0
    for (let a = 0; a < 3; a++) { const n = G.n[a]; for (let i = 0; i < n.length - 1; i++) { const s = n[i + 1] - n[i], sp = i ? n[i] - n[i - 1] : s; geo.set([n[i] / 1000, s / 1000, (s + sp) / 2000, (n[i] + n[i + 1]) / 2000], o); o += 4 } }
    this.put('geo', geo); this.put('mat', R.packed)
    // listas por bloques de 64 con un único grupo por bloque
    const pack = (lists, conv) => {
      const chunks = lists.map(l => Math.ceil(l.length / 64)), tot = Math.max(1, chunks.reduce((a, b) => a + b, 0)), u = new Uint32Array(tot * 256), f = new Float32Array(u.buffer), start = []; let c = 0
      lists.forEach((l, g) => { start.push([c, chunks[g]]); l.forEach((x, i) => { const w = (c * 64 + i) * 4, [a, b, v] = conv(x, g); u[w] = a; u[w + 1] = b; f[w + 2] = v }); c += chunks[g] })
      return { u, start, tot }
    }
    const fg = R.fans.map(f => R.groups.find(g => g.key === f.group)?.faces ?? [])
    const F = pack(fg, x => [x[0], x[1], x[3]]); this.put('fl', F.u); this.mk('fpart', F.tot * 16); this.fanChunks = F
    R.fans.forEach((f, i) => { f.area = fg[i].reduce((a, x) => a + x[3], 0) })
    const P = pack(R.groups.map(g => g.faces), x => [x[0], x[1] | (x[2] < 0 ? 4 : 0), x[3]]); this.put('pl', P.u); this.mk('fm', P.tot * 64); this.portChunks = P
    const nd = NODE_ORDER.map(k => R.nodes[k] ?? []), W = nd.map(l => l.reduce((a, x) => a + x[1], 0) || 1)
    const NL = pack(nd, (x, g) => [x[0], g, x[1] / W[g]]); this.put('nl', NL.u); this.mk('npart', NL.tot * 16); this.nodeChunks = NL
    this.mk('fanT', 24 * 4 * Math.max(1, R.fans.length)); this.mk('nodeP', 12 * 4 * NODE_ORDER.length)
    for (const k of ['fmR', 'stR']) this.buf[k]?.destroy()
    this.staging = null
  }
  // Parámetros que no tocan la geometría: rpm, curvas, potencias, ambiente
  uploadParams() {
    const { cfg: c, R, G, dev } = this, q = dev.queue, T = c.tamb, p = new ArrayBuffer(80), u = new Uint32Array(p), f = new Float32Array(p)
    u.set([G.nx, G.ny, G.nz, this.N]); f.set([AIR.mu / AIR.rho, AIR.k / (AIR.rho * AIR.cp), AIR.rho, c.buoy ? AIR.g / (T + 273.15) : 0, 0.004, c.cfl, c.turb ? 0.05 : 0, T, 1.0, AIR.cp], 4)
    u[14] = R.fans.length; u[15] = NODE_ORDER.length; f[16] = c.accel; f[17] = c.fanK
    q.writeBuffer(this.buf.P, 0, p)
    const m = new Float32Array(2048); R.mats.forEach((x, i) => m.set([x.a, x.b, x.sol, x.U, x.per, x.fan, x.port, 0], i * 8)); q.writeBuffer(this.buf.mats, 0, m)
    const ft = new Float32Array(24 * Math.max(1, R.fans.length))
    this.model.fans.forEach((mf, i) => {
      R.fans[i].f = mf.f = c.fans[mf.key]
      const tab = mf.f.rpm > 0 ? fanTable(mf) : [], s = this.fanChunks.start[i]
      ft.set([s[0], s[1], R.fans[i].s, R.fans[i].area, tab.length, 3.0, 0, 0, ...tab.flat()], i * 24)
    }); q.writeBuffer(this.buf.fanT, 0, ft)
    const np = new Float32Array(12 * NODE_ORDER.length)
    NODE_ORDER.forEach((k, i) => {
      const t = k === 'cool' ? c.thermal.cool : c.thermal[k], s = this.nodeChunks.start[i]
      const P = k === 'cool' ? 0 : c.power[k]
      const boost = c.accel > 1 ? { psu: 8, board: 6, vrm: 3, ram: 3, ssd: 2 }[k] ?? 1 : 1 // nodos secundarios lentos: sólo cambia el transitorio
      np.set([P, t.C / boost, k === 'cpu' ? NODE_ORDER.indexOf('cool') : -1, k === 'cpu' ? 1 / c.thermal.cool.R : 0, t.UA ?? 0, t.vref ?? 1, t.nat ?? 0, s[0], s[1]], i * 12)
    }); q.writeBuffer(this.buf.nodeP, 0, np)
  }
  reset() {
    const q = this.dev.queue, N = this.N, T = this.cfg.tamb, e = this.dev.createCommandEncoder()
    for (const k of ['U', 'U1', 'Ua', 'S1', 'S1n', 'S2', 'S2n', 'nut', 'p', 'd', 'q', 'e', 'r', 'A']) e.clearBuffer(this.buf[k]); q.submit([e.finish()])
    const t = new Float32Array(N).fill(T); q.writeBuffer(this.buf.T, 0, t); q.writeBuffer(this.buf.T1, 0, t)
    const st = new Float32Array(256); st[0] = 1e-4; for (let i = 0; i < NODE_ORDER.length; i++) st[NODES0 + 4 * i] = T
    q.writeBuffer(this.buf.st, 0, st); this.par = 0; this.err = null; this.last = null; this.hist = []; this.acc = null; this.steps = 0; this.lastT = 0
  }
  killSolidVelocity() { this.hist = []; this.acc = null }
  restartAverage() { this.dev.queue.writeBuffer(this.buf.st, 11 * 4, new Float32Array([0])); this.hist = []; this.acc = null }

  cur(name) { // doble buffer de T, S1, S2 según paridad
    if (this.par) { const s = { T: 'T1', T1: 'T', S1: 'S1n', S1n: 'S1', S2: 'S2n', S2n: 'S2' }[name]; if (s) return this.buf[s] }
    return this.buf[name]
  }
  resolve(k) { return this.f16 && this.pipes[k + '@16'] ? k + '@16' : k }
  bg(k) {
    const key = k + this.par; return this.groupsCache[key] ??= this.dev.createBindGroup({ label: key, layout: this.pipes[k].layout, entries: this.pipes[k].names.map((n, i) => ({ binding: i, resource: { buffer: this.cur(n) } })) })
  }
  run(ps, k, n, lev) {
    k = this.resolve(k); const w = Math.max(1, Math.ceil(n / 64)); ps.setPipeline(this.pipes[k].pipe); ps.setBindGroup(0, this.bg(k)); if (lev) ps.setBindGroup(1, this.levBG[lev])
    if (w <= WGX) ps.dispatchWorkgroups(w); else ps.dispatchWorkgroups(WGX, Math.ceil(w / WGX))
  }
  reduce(ps, end, lev) { this.run(ps, 'reduceA', Math.ceil(this.N / 4096)); this.run(ps, end, 1, lev) }
  vcycle(ps) { // precondicionador simétrico: V-cycle con Gauss-Seidel rojo-negro
    const L = this.levels, last = L.length - 1, nu = this.nu, sm = (l, c) => this.run(ps, 'smooth', L[l].half, `${l}:${c}`)
    for (let l = 0; l < last; l++) {
      this.run(ps, 'smooth0', L[l].n, `${l}:0`); for (let s = 1; s < nu; s++) { sm(l, 0); sm(l, 1) }
      this.run(ps, 'restrict', L[l + 1].n, `${l}:0`)
    }
    this.run(ps, 'coarse', 1, `${last}:0`)
    for (let l = last - 1; l >= 0; l--) { this.run(ps, 'prolong', L[l].n, `${l}:0`); for (let s = 0; s < nu; s++) { sm(l, 1); sm(l, 0) } }
  }
  step(ps, cg) {
    const N = this.N, L = this.levels
    this.run(ps, 'nut', N)
    if (this.R.fans.length) { this.run(ps, 'fanSum', this.fanChunks.tot); this.run(ps, 'fanEnd', 1) }
    this.run(ps, 'mom', N)
    // los niveles gruesos sólo precondicionan: alcanza con rehacerlos cada 4 pasos. El nivel fino, siempre.
    const full = this.fresh || this.steps % 4 === 0; this.fresh = false
    for (let l = 0; l < (full ? L.length : 1); l++) { this.run(ps, 'diag', L[l].n, `${l}:0`); if (full && l + 1 < L.length) this.run(ps, 'coarsen', L[l + 1].n, `${l}:0`); this.run(ps, 'half', L[l].n, `${l}:0`) }
    this.run(ps, 'resid0', N, '0:0')
    for (let i = 0; i < cg; i++) {
      this.vcycle(ps); this.run(ps, 'dotRZ', N / 64); this.reduce(ps, 'endBeta', i ? 'it1' : 'it0'); this.run(ps, 'dirAd', N)
      this.run(ps, 'dotDQ', N / 64); this.reduce(ps, 'endAlpha', 'it1'); this.run(ps, 'axpy', N)
    }
    this.run(ps, 'project', N)
    this.run(ps, 'energy', N); this.run(ps, 'nodeSum', this.nodeChunks.tot); this.run(ps, 'nodeEnd', 1)
    this.run(ps, 'scalar', N)
    this.par ^= 1
    this.run(ps, 'average', N); this.run(ps, 'avgTick', 1)
    this.run(ps, 'cflMax', N / 64); this.reduce(ps, 'endCfl', 'it1')
    this.steps++
  }
  advance(n) {
    const e = this.dev.createCommandEncoder(), ps = e.beginComputePass()
    for (let i = 0; i < n; i++) this.step(ps, this.cfg.cg)
    ps.end(); this.dev.queue.submit([e.finish()])
  }

  // ---------- Instrumentación ----------
  async measure(probe) {
    if (this.reading) return this.last; this.reading = true
    try {
      const d = this.dev, gen = this.steps, sz = this.portChunks.tot * 64
      if (!this.staging || this.staging.size < sz + 1024 + 32) this.staging = d.createBuffer({ size: sz + 1024 + 32, usage: B().MAP_READ | B().COPY_DST })
      const S = this.staging, e = d.createCommandEncoder(), ps = e.beginComputePass(); this.run(ps, 'airStat', this.N / 64); this.reduce(ps, 'endAir', 'it1'); this.run(ps, 'measure', this.portChunks.tot); ps.end()
      e.copyBufferToBuffer(this.buf.st, 0, S, 0, 1024); e.copyBufferToBuffer(this.buf.fm, 0, S, 1024, sz)
      const pi = probe ? this.cellAt(probe) : 0
      e.copyBufferToBuffer(this.buf.Ua, pi * 16, S, 1024 + sz, 16); e.copyBufferToBuffer(this.buf.p, pi * 4, S, 1024 + sz + 16, 4)
      const R = this.R, fans = R.fans, starts = this.portChunks.start; d.queue.submit([e.finish()])
      await S.mapAsync(1); const f = new Float32Array(S.getMappedRange().slice(0)); S.unmap()
      if (this.staging !== S || this.R !== R) return this.last
      return this.last = this.digest(f.subarray(0, 256), f.subarray(256, 256 + sz / 4), f.subarray(256 + sz / 4), R, fans, starts)
    } finally { this.reading = false }
  }
  digest(st, fm, pr, R, fans, starts) {
    const t = st[1], K = AIR.rho * AIR.cp, Ta = this.cfg.tamb
    if (!Number.isFinite(st[9]) || !Number.isFinite(st[13]) || st[9] > 1e4) { this.err = 'El solver divergió: resultados descartados.'; return { bad: true, time: t } }
    const o = { time: t, dt: st[14], steps: st[10], ke: st[9], divMax: st[7], divL1: st[8], res0: Math.sqrt(st[12]), res: Math.sqrt(st[13]), fans: {}, ports: {}, nodes: {} }
    R.groups.forEach((g, gi) => {
      const v = new Float64Array(16); for (let c = 0; c < starts[gi][1]; c++) for (let k = 0; k < 16; k++) v[k] += fm[(starts[gi][0] + c) * 16 + k]
      const [Qi, Qo, HTi, HTo, pA, A, dTA, Qage] = v, q = {
        Qi, Qo, Q: Qi - Qo, Ti: Qi > 1e-7 ? HTi / Qi : null, To: Qo > 1e-7 ? HTo / Qo : null, p: pA / A, A, Hin: K * (HTi - Ta * Qi), Hout: K * (HTo - Ta * Qo),
        prov: [...v.slice(8, 13)].map(x => Qi > 1e-7 ? x / Qi : 0), reentry: Qi > 1e-7 ? v[13] / Qi : 0, gpuPass: Qi > 1e-7 ? v[14] / Qi : 0, initial: Qi > 1e-7 ? v[15] / Qi : 0, age: Qi > 1e-7 ? Qage / Qi : 0,
      }
      if (g.kind === 'wall') q.heat = g.U * dTA
      { const s = q.prov.reduce((a, b) => a + b, q.initial); if (s > 1e-3) q.prov = q.prov.map(x => x / s) } // los limitadores por componente no conservan Σ = 1 exactamente
      Object.assign(q, { name: g.name, kind: g.kind, port: g.port, fan: g.fan }); if (g.kind === 'fan') { const s = st.subarray(FANS0 + 4 * g.fan); q.dp = s[2] }
      o.ports[g.key] = q
    })
    NODES0; ['gpu', 'cpu', 'cool', 'vrm', 'ram', 'ssd', 'board', 'psu'].forEach((k, i) => { const s = st.subarray(NODES0 + 4 * i); o.nodes[k] = { T: s[0], q: s[1], G: s[2], store: s[3] } })
    // balances
    const P = Object.values(o.ports), port = P.filter(p => p.kind === 'port'), wall = P.filter(p => p.kind === 'wall')
    o.Qin = port.reduce((a, p) => a + p.Qi, 0); o.Qout = port.reduce((a, p) => a + p.Qo, 0)
    o.massErr = Math.abs(o.Qin - o.Qout) / Math.max(o.Qin, 1e-9)
    o.gen = Object.entries(this.cfg.power).reduce((a, [, v]) => a + v, 0)
    o.toAir = Object.values(o.nodes).reduce((a, n) => a + n.q, 0)
    o.Hnet = port.reduce((a, p) => a + p.Hout - p.Hin, 0); o.Hwall = wall.reduce((a, p) => a + p.heat, 0)
    o.volume = R.volIn; o.air = { mean: Ta + st[16] / (R.volFree ?? 1), max: Ta + st[17], umax: st[18], stagnant: st[19] / (R.volFree ?? 1) }; o.reentry = o.Qin > 1e-6 ? port.reduce((a, p) => a + p.Qi * p.reentry, 0) / o.Qin : 0
    const g = Object.entries(o.ports).filter(([k]) => /^fan:gpu\d*$/.test(k)).map(x => x[1]), s = (f) => { const Q = g.reduce((a, x) => a + x.Qi, 0); return Q > 1e-6 ? g.reduce((a, x) => a + x.Qi * f(x), 0) / Q : null }
    o.gpu = { Q: g.reduce((a, x) => a + x.Q, 0), Tin: s(x => x.Ti ?? 0), Tout: o.ports.gpuOut?.Ti, prov: [0, 1, 2, 3, 4].map(i => s(x => x.prov[i])), recirc: s(x => x.gpuPass), initial: s(x => x.initial), reentry: s(x => x.reentry), age: s(x => x.age) }
    const hi = o.ports.hxIn, ho = o.ports.hxOut, fw = hi?.Q >= 0; o.rad = { Tin: hi && ho ? (fw ? hi.Ti : ho.To) : null, Tout: hi && ho ? (fw ? ho.Ti : hi.To) : null, Q: hi?.Q }
    o.probe = { u: [pr[0], pr[1], pr[2]], T: pr[3], p: pr[4] }
    return o
  }
  cellAt(p) { // mm
    const { G } = this, f = (n, v) => { let a = 0, b = n.length - 2; while (a < b) { const m = (a + b + 1) >> 1; if (n[m] <= v) a = m; else b = m - 1 } return a }
    return f(G.n[0], p[0]) + G.nx * (f(G.n[1], p[1]) + G.ny * f(G.n[2], p[2]))
  }
  // Mide variantes en la placa real y se queda con la que baja más rápido el residual. No cambia la solución: sólo el precondicionador.
  async autotune(onTick) {
    const can16 = this.dev.features.has('shader-f16'), cg0 = this.cfg.cg, out = [], fin = () => this.dev.queue.onSubmittedWorkDone()
    const time = async (cg, n) => { this.cfg.cg = cg; const t = performance.now(); this.advance(n); await fin(); return (performance.now() - t) / n }
    try {
      this.advance(2); await fin(); const n = Math.max(2, Math.min(60, Math.round(120 / Math.max(await time(3, 2), .2))))
      for (const f16 of can16 ? [true, false] : [false]) for (const nu of [1, 2, 3]) {
        this.f16 = f16; this.nu = nu; this.fresh = true; await time(2, 1); const a = Math.min(await time(1, n), await time(1, n)), b = Math.min(await time(4, n), await time(4, n)), m = await this.measure(); if (!m || m.bad) throw new Error('campo inválido')
        const it = Math.max((b - a) / 3, 1e-3), dec = Math.max(.02, Math.log10(m.res0 / Math.max(m.res, 1e-30)) / 3), v = { f16, nu, step: a, it, dec, cost: it / dec }; out.push(v); onTick?.(v)
      }
      const w = out.reduce((p, q) => q.cost < p.cost ? q : p); this.f16 = w.f16; this.nu = w.nu; this.fresh = true; return { out, best: w }
    } finally { this.cfg.cg = cg0 }
  }
  destroy() { for (const b of Object.values(this.buf ?? {})) b.destroy(); this.staging?.destroy() }
  async read(name, bytes = this.N * 4) { const b = this.cur(name), s = this.dev.createBuffer({ size: bytes, usage: 9 }), e = this.dev.createCommandEncoder(); e.copyBufferToBuffer(b, 0, s, 0, bytes); this.dev.queue.submit([e.finish()]); await s.mapAsync(1); const r = s.getMappedRange().slice(0); s.destroy(); return r }
}
export const cfm = q => q / CFM
