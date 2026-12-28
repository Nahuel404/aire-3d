// Aplicación: une motor, render e interfaz. El tiempo físico avanza por lotes de pasos, independiente de los FPS.
import { CATALOGO, ESQUEMAS, FIRMA } from 'catalogo'
import { defaults, clone, escenarios, resolver, conPieza, setCatalog, CAT, AIR } from './config.js'
import { aEquipo, aEnlace, deEnlace } from './equipos.js'
import { validarEsquema, reglas } from './esquema.js'
import { buildModel } from './geometry.js'
import { Solver, initGPU, cfm } from './solver.js'
import { Renderer } from './render.js'
import { UI, $, n, esc } from './ui.js'
import { validate, tune, runUntil } from './validate.js'

const deep = (a, b, k) => { if (typeof b === 'number') return Number.isFinite(a) ? a + (b - a) * k : b; if (Array.isArray(b)) return b.map((v, i) => deep(a?.[i], v, k)); if (b && typeof b === 'object') { const o = {}; for (const q in b) o[q] = deep(a?.[q], b[q], k); return o } return b }
const key = m => ({ q: cfm(m.Qin), g: cfm(m.gpu.Q), T: [m.gpu.Tin ?? 0, m.nodes.gpu.T, m.nodes.cool.T, m.nodes.psu.T, m.air.mean], e: (m.Hnet + m.Hwall - m.gen) / Math.max(m.gen, 1) })

// catálogo del repo + modelos propios guardados en este navegador
const MIOS = 'aire3d-modelos', mios = () => { try { return JSON.parse(localStorage.getItem(MIOS)) ?? {} } catch { return {} } }
const errores = (col, o, cat) => { const e = validarEsquema(o, ESQUEMAS[col]); return e.length ? e : reglas(col, o, cat) }
setCatalog(CATALOGO); for (const [col, L] of Object.entries(mios())) for (const [id, o] of Object.entries(L)) if (CAT[col] && !errores(col, o, CAT).length) CAT[col][id] = o
class App {
  constructor(dev) { const hp = new URLSearchParams(location.hash.slice(1)), he = CAT.equipos[hp.get('equipo')]; this.cfg = he ? resolver(he) : defaults(); this.name = 'A · Configuración original'
    if (!he) try { const q = JSON.parse(localStorage.getItem('aire3d-cfg')); if (q?.cfg?.v === 2) { let c = q.cfg; if (q.firma !== FIRMA) c = Object.assign(resolver(CAT.equipos[c.eq.id] ?? c.eq), { h: c.h, tamb: c.tamb }); if (!buildModel(c).issues.some(i => i.level === 'error') && c.h >= 2.5) { this.cfg = c; this.name = q.firma === FIRMA ? q.name : this.name } } } catch { }
    { const h = parseFloat(hp.get('h')); if (h >= 1.25 && h <= 20) this.cfg.h = h } this.duty = 90; this.fps = 60; this.autoPause = true; this.batchN = 2; this.running = true; this.rate = 0; this.saved = []; this.dev = dev; try { this.saved = JSON.parse(localStorage.getItem('aire3d') ?? '[]') } catch { } }
  async start() {
    const pc = new URLSearchParams(location.hash.slice(1)).get('pc'); let aviso = null // PC recibida por enlace: se valida como cualquier modelo
    if (pc) try { const q = await deEnlace(pc), e = validarEsquema(q, ESQUEMAS.equipos), E = e.length ? e : reglas('equipos', q, CAT); if (E.length) throw new Error(E[0]); const c = resolver(q); c.h = this.cfg.h; if (buildModel(c).issues.some(i => i.level === 'error')) throw new Error('las piezas no entran en el gabinete'); this.cfg = c; this.name = 'A · Configuración original' } catch (e) { aviso = 'No pude abrir la PC del enlace: ' + e.message }
    this.sim = new Solver(this.dev); this.ren = new Renderer(this.dev, $('cv'), this.sim); this.sim.build(this.cfg); this.ren.setModel(); this.ui = new UI(this); this.ui.issues(aviso ? [{ level: 'warn', msg: aviso }, ...this.sim.model.issues] : this.sim.model.issues); this.clear()
    const mq = matchMedia('(prefers-color-scheme: dark)'), th = () => { const p = s => { const c = getComputedStyle(document.documentElement).getPropertyValue(s).trim().slice(1), h = c.length === 3 ? [...c].map(x => x + x) : c.match(/../g); return h.map(x => parseInt(x, 16) / 255) }; this.theme = { bg: p('--bg'), fg: p('--fg') } }; th(); mq.addEventListener('change', th)
    new MutationObserver(th).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const cv = $('cv'), rs = () => { const d = Math.min(devicePixelRatio || 1, 2); cv.width = Math.max(1, cv.clientWidth * d | 0); cv.height = Math.max(1, cv.clientHeight * d | 0) }; new ResizeObserver(rs).observe(cv); rs()
    let last = performance.now(); const fr = t => { const dt = (t - last) / 1000; if (dt < .92 / this.fps) return requestAnimationFrame(fr); last = t; if (!this.noDraw && this.needsDraw()) { try { this.ren.draw(Math.max(0, dt), this.theme); this.ui.place() } catch (e) { console.error(e); this.noDraw = true } } requestAnimationFrame(fr) }; requestAnimationFrame(fr)
    this.loop()
  }
  needsDraw() { // con la animación apagada y la cámara quieta no hay nada nuevo que dibujar
    const v = this.ren.view, moving = v.live && (v.particles || v.lines) || this.running && !this.blocked && !this.busy, k = JSON.stringify([this.ren.cam, v, this.ren.alpha, this.ren.range, $('cv').width, $('cv').height, this.theme, this.sim.steps]); const go = moving || k !== this.drawKey; this.drawKey = k; return go
  }
  clear() { this.avg = null; this.marks = []; this.status = 'TRANSITORIO'; this.steady = false; this.held = false; this.t0 = 0; if (this.ui) this.resume() }
  dyn(k, Q) { const f = this.sim.R.fans.find(f => 'fan:' + f.group.slice(4) === k); return f && Q > 0 ? this.cfg.fanK * .5 * AIR.rho * (Q / f.area) ** 2 : 0 }
  invalid() { return this.sim.model.issues.some(i => i.level === 'error') || this.blocked }
  keep() { try { localStorage.setItem('aire3d-cfg', JSON.stringify({ cfg: this.cfg, name: this.name, firma: FIRMA })) } catch { } }
  geo() { // cambios de geometría o materiales; si la malla no cambia se conserva el campo
    const m = buildModel(this.cfg); this.ui.issues(m.issues); this.blocked = m.issues.some(i => i.level === 'error'); this.ui.sync(); if (this.blocked) { this.status = 'GEOMETRÍA IMPOSIBLE · simulación detenida'; this.last = null; this.avg = null; this.ui.tick(null, null, this.status); return }
    try { this.sim.build(this.cfg) } catch (e) { this.blocked = true; this.ui.issues([{ level: 'error', msg: e.message }]); return } this.ren.setModel(); this.last = null; this.clear(); this.cfg.cg = Math.max(this.cfg.cg, 6); this.keep()
  }
  param() { if (this.blocked) return; this.sim.uploadParams(); this.sim.restartAverage(); this.held = false; this.resume(); this.avg = null; this.marks = []; this.steady = false; this.status = 'TRANSITORIO'; this.keep() }
  setCfg(c, keep) { if (!keep) this.name = 'A · Configuración original'; this.cfg = c; if (JSON.stringify(c.eq) !== this.ui.eqKey) this.ui.rebuild(); this.geo(); this.ui.buildTags(); this.ui.up() }
  usar(eq) { let c; try { c = Object.assign(resolver(eq), { h: this.cfg.h, tamb: this.cfg.tamb, accel: this.cfg.accel }) } catch (e) { this.ui.issues([{ level: 'error', msg: e.message }]); this.ui.rebuild(); return } this.setCfg(c) }
  pieza(k, id) { try { this.usar(conPieza(this.cfg.eq, k, id)) } catch (e) { this.ui.rebuild(); this.ui.issues([{ level: 'error', msg: e.message }]) } }
  probarModelo(col, txt) { // valida y carga un modelo escrito en el editor
    let o; try { o = JSON.parse(txt) } catch (e) { return ['no es un JSON válido: ' + e.message] } const cat = { ...CAT, [col]: { ...CAT[col], [o?.id]: o } }, E = errores(col, o, cat); if (E.length) return E
    const e = clone(this.cfg.eq); let q; try { if (col === 'equipos') q = o; else if (col === 'ventiladores') { q = e; for (const v of Object.values(q.ventiladores)) v.modelo = o.id } else if (col === 'memorias') { q = e; q.memoria.modelo = o.id } else { const k = { gabinetes: 'gabinete', placas: 'placa', cpus: 'cpu', gpus: 'gpu', fuentes: 'fuente', refrigeracion: 'refrigeracion' }[col], same = (k === 'refrigeracion' ? e.refrigeracion.modelo : e[k]) === o.id; q = same ? e : conPieza(e, k, o.id, cat) }
      if (col !== 'equipos') q = { ...q, id: 'personalizado' }; const R = reglas('equipos', q, cat); if (R.length) return R; const err = buildModel(resolver(q, cat)).issues.filter(i => i.level === 'error').map(i => i.msg); if (err.length) return err } catch (x) { return [x.message] }
    CAT[col][o.id] = o; const M = mios(); (M[col] ??= {})[o.id] = o; try { localStorage.setItem(MIOS, JSON.stringify(M)) } catch { } this.ui.eqKey = null; this.usar(q); return []
  }
  async enlace() { // siempre apunta a la versión pública salvo que se esté usando una copia propia en la web
    const e = aEquipo(this.cfg), pub = 'https://nahuel404.github.io/aire-3d/', own = location.protocol === 'https:' && /\.github\.io$/.test(location.hostname), M = mios()
    const usa = [['gabinetes', e.gabinete], ['placas', e.placa], ['cpus', e.cpu], ['gpus', e.gpu], ['fuentes', e.fuente], ['memorias', e.memoria.modelo], ['refrigeracion', e.refrigeracion.modelo], ...Object.values(e.ventiladores).map(v => ['ventiladores', v.modelo])]
    return { url: `${own ? location.origin + location.pathname : pub}#pc=${await aEnlace(e)}`, faltan: [...new Set(usa.filter(([c, i]) => M[c]?.[i]).map(x => x[1]))], dentro: !own }
  }
  olvidarModelos() { try { localStorage.removeItem(MIOS); localStorage.removeItem('aire3d-cfg') } catch { } }
  load(p, rpm) { Object.assign(this.cfg.power, p); this.cfg.fans.gpu.rpm = rpm; this.ui.sync(); this.param() }
  restart() { if (this.blocked) return; this.sim.reset(); this.ren.bgc = {}; this.clear() }
  resume() { if (this.auto) { this.auto = false; this.running = true; this.ui.play.textContent = 'PAUSAR' } }
  toggleRun() { this.auto = false; this.held = !this.running && this.steady; this.running = !this.running; this.ui.play.textContent = this.running ? 'PAUSAR' : 'SEGUIR' }
  observe(m) {
    if (!m || m.bad) { this.avg = null; this.status = 'DIVERGIÓ · resultados descartados'; this.running = false; this.ui.play.textContent = 'SEGUIR'; return }
    tune(this.sim, m); const dt = Math.max(0, m.time - (this.tm ?? m.time)); this.tm = m.time; if (this.avg) { this.since += dt; this.avg = deep(this.avg, m, Math.min(1, Math.max(dt / 1, dt / Math.max(this.since, dt || 1)))) } else { this.avg = m; this.since = 0; this.next = m.time + 1; this.marks = [] }
    if (m.time >= this.next) { this.next += 1; const k = key(this.avg), P = this.marks.at(-1); this.marks.push(k); this.steady = this.marks.length > 2 && Math.abs(k.q - P.q) < .015 * P.q + .1 && Math.abs(k.g - P.g) < .015 * P.g + .1 && k.T.every((t, i) => Math.abs(t - P.T[i]) < .35) && Math.abs(k.e) < .06; this.status = this.steady ? 'RÉGIMEN ESTACIONARIO' : 'TRANSITORIO' }
    if (this.steady && this.autoPause && !this.batching && !this.held) { this.auto = true; this.running = false; this.ui.play.textContent = 'SEGUIR' }
    const r = this.ren.range, up = (i, a, b) => { r[i] = [a, b] }, A = this.avg, T = this.cfg.tamb; up(0, T, T + Math.max(10, Math.ceil((((A.gpu.Tout ?? T) - T) * 1.25) / 5) * 5)); const pk = Math.max(2, Math.ceil(Math.max(...Object.values(A.ports).map(p => Math.abs(p.p))) * 1.2)); up(2, -pk, pk)
  }
  async loop() {
    let lastM = 0, wall = performance.now(), simT = 0
    for (;;) {
      if (!this.running || this.blocked || this.busy) { await new Promise(r => setTimeout(r, 60)); this.tm = undefined; this.batchT = 0; if (performance.now() - lastM > 300 && !this.busy) { lastM = performance.now(); this.ui.tick(this.blocked ? null : this.last, this.avg, this.blocked ? this.status : (this.auto ? 'LISTO, GPU LIBRE · ' : 'PAUSA · ') + this.status) } continue }
      const s = this.sim, R = s.R, t = performance.now(), nb = this.batchN; s.advance(nb); await this.dev.queue.onSubmittedWorkDone(); const d = performance.now() - t
      this.ms = this.ms ? this.ms + (d / nb - this.ms) * .15 : d / nb; this.batchN = Math.max(1, Math.min(400, Math.round(nb * Math.max(.5, Math.min(1.5, 20 / Math.max(d, .5))))))
      if (this.duty < 100) { this.debt = Math.min(200, (this.debt ?? 0) + d * (100 / this.duty - 1)); if (this.debt > 5) { const w = performance.now(); await new Promise(r => setTimeout(r, this.debt)); this.debt -= performance.now() - w } }
      if (!this.tuned && s.steps > 400) { this.tuned = true; await this.tuneGPU(true) }
      if (performance.now() - lastM > 180) { lastM = performance.now(); const m = await s.measure(this.ren.view.slice); if (m && s.R === R) { this.last = m; const w = performance.now(); if (m.time > simT) this.rate = (m.time - simT) / ((w - wall) / 1000); simT = m.time; wall = w; this.observe(m); this.ui.tick(m, this.avg, this.status); this.onTick?.(m) } }
      await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) })
    }
  }
  snapshot() { if (!this.avg) return; this.saved.push({ name: this.name, cfg: clone(this.cfg), m: this.avg, ok: this.steady }); this.store(); this.ui.compare() }
  store() { try { localStorage.setItem('aire3d', JSON.stringify(this.saved)) } catch { } }
  async batch() { // corre cada escenario hasta régimen o 14 s físicos y guarda
    if (this.batching) { this.batching = false; return } this.batching = true; const base = clone(this.cfg); if (!this.running) this.toggleRun(); const done = []
    for (const [id, name, fn] of escenarios(resolver(base.eq))) {
      if (!this.batching) break; const c = Object.assign(resolver(base.eq), { h: base.h, tamb: base.tamb, accel: Math.max(base.accel, 150) }); c.power = clone(base.power); c.fans.gpu.rpm = base.fans.gpu.rpm; fn(c); this.name = `${id} · ${name}`; this.setCfg(c, 1); if (this.blocked) { done.push(id + ' imposible'); continue }
      const t0 = this.last?.time > 0 && !this.sim.steps ? 0 : null; let s0 = null; await new Promise(res => { this.onTick = m => { s0 ??= Math.min(m.time, t0 ?? m.time); if (this.steady || m.time - s0 > 14 || !this.batching) { this.onTick = null; res() } } })
      if (!this.batching) break; const e = { name: this.name, cfg: clone(this.cfg), m: this.avg, ok: this.steady }, i = this.saved.findIndex(s => s.name === e.name); i >= 0 ? this.saved[i] = e : this.saved.push(e); this.store()
    } this.batching = false; this.ui.compare()
  }
  async exclusive(title, fn) { if (this.busy) return; this.busy = true; let stop = false; const d = this.ui.modal(`<button id="xs">DETENER</button><h2>${title}</h2><div id="xo"></div><p id="xp">Preparando…</p>`); $('xs').onclick = () => { stop = true; d.close() }; d.addEventListener('close', () => { stop = true }, { once: true })
    const out = h => { const o = $('xo'); if (o) o.innerHTML = h }, prog = t => { const o = $('xp'); if (o) o.textContent = t }
    try { await fn(out, prog, () => stop); prog('Terminado.'); if ($('xs')) $('xs').textContent = 'CERRAR' } catch (e) { prog(stop ? 'Detenido.' : 'Error: ' + e.message) } finally { this.busy = false } }
  async tuneGPU(quiet) { // prueba 6 variantes del precondicionador en esta placa
    const s = this.sim, id = [this.dev.info?.vendor, this.dev.info?.architecture, this.cfg.h].join(); let r = null
    if (quiet) { try { r = JSON.parse(localStorage.getItem('aire3d-gpu') ?? '{}')[id] } catch { } if (r) { s.f16 = r.f16 && this.dev.features.has('shader-f16'); s.nu = r.nu; s.fresh = true; return r } }
    try { const o = await s.autotune(); this.tune = o; const b = { f16: o.best.f16, nu: o.best.nu }; try { const q = JSON.parse(localStorage.getItem('aire3d-gpu') ?? '{}'); q[id] = b; localStorage.setItem('aire3d-gpu', JSON.stringify(q)) } catch { } this.ms = 0; return b } catch (e) { console.warn('autoajuste', e); s.f16 = false; s.nu = 2; s.fresh = true }
  }
  tuneDialog() { return this.exclusive('Rendimiento en tu GPU', async (out, prog) => {
    if (this.blocked) throw new Error('la geometría actual no es válida'); prog('Midiendo variantes con la malla actual…'); await new Promise(r => setTimeout(r, 120)); await this.tuneGPU(false); const o = this.tune, b = o.best
    out(`<div class="x"><table><tr><th>Precisión<th>Suavizados<th>ms por iteración<th>Residual por iteración<th>Costo relativo</tr>${o.out.map(v => `<tr><td>${v === b ? '<b>▶ ' : ''}${v.f16 ? 'FP16' : 'FP32'}<td>${v.nu}<td>${n(v.it, 2)}<td>÷ ${n(10 ** v.dec, 1)}<td>${n(v.cost / b.cost, 2)}</tr>`).join('')}</table></div><p>Elegida: ${b.f16 ? 'FP16' : 'FP32'} con ${b.nu} suavizados. Sólo cambia el camino hacia la solución de presión, no la solución: el residual se mide siempre en FP32.</p>${this.dev.features.has('shader-f16') ? '' : '<p>Este navegador no expone shader-f16; se usa FP32.</p>'}`)
  }) }
  validate() { let h = ''; return this.exclusive('Pruebas de validación', async (out, prog, stop) => { prog('Corre en malla de 10 mm, en una instancia aparte. La simulación principal queda en pausa.'); await validate(this.dev, this.cfg, r => { h += `<div><b>${r.ok ? 'PASA ' : 'FALLA'}</b> ${r.id}. ${r.name}<p>${esc(r.detail)}</p></div>`; out(h); this.ui.pan.va.innerHTML = h }, stop) }) }
  gridStudy() {
    return this.exclusive('Estudio de convergencia de malla', async (out, prog, stop) => {
      const L = [14, 10, 7, 5].concat(this.cfg.h < 5 ? [this.cfg.h] : []), rows = [], s = new Solver(this.dev)
      const f = [['Entrada total [CFM]', m => cfm(m.Qin)], ['Caudal GPU [CFM]', m => cfm(m.gpu.Q)], ['Radiador [CFM]', m => cfm(Math.abs(m.rad.Q ?? 0))], ['Neto piso [CFM]', m => cfm(Object.values(m.ports).filter(p => p.port === 3).reduce((a, p) => a + p.Q, 0))], ['Aspira GPU [°C]', m => m.gpu.Tin], ['Disipador GPU [°C]', m => m.nodes.gpu.T], ['Refrigerante [°C]', m => m.nodes.cool.T], ['Recirculación GPU [%]', m => m.gpu.recirc * 100]]
      const show = () => out(`<div class="x"><table><tr><th>Celda<th>Celdas${f.map(x => `<th>${x[0]}`).join('')}</tr>${rows.map(r => `<tr><td>${n(r.h, 2)} mm<td>${n(r.N / 1e6, 2)} M${f.map(x => `<td>${n(x[1](r.m))}`).join('')}</tr>`).join('')}${rows.length > 1 ? `<tr><td colspan=2>Cambio en el último refinamiento${f.map(x => { const d = x[1](rows.at(-1).m) - x[1](rows.at(-2).m); return `<td>${d >= 0 ? '+' : ''}${n(d)}` }).join('')}</tr>` : ''}</table></div><p>Ese último cambio es una cota razonable del error numérico. No incluye el error de las curvas ni de los datos estimados.</p>`)
      try { for (const h of L) { const c = clone(this.cfg); c.h = h; c.accel = 300; c.cg = 6; s.build(c); let a = null, k = 0; const t0 = performance.now(); await runUntil(s, 5, { stop, onTick: m => { if (m.time > 3.5) { k++; a = a ? deep(a, m, 1 / k) : m } prog(`${h} mm: ${n(m.time, 2)} de 5 s físicos (${((performance.now() - t0) / 1000).toFixed(0)} s)`) } }); rows.push({ h, N: s.N, m: a }); show() } } finally { s.destroy() }
    })
  }
}
const fail = m => { document.getElementById('app').innerHTML = `<div style="padding:24px;grid-column:1/-1;max-width:80ch"><h1>AIRE 3D</h1><p style="color:var(--fg)">${esc(m)}</p><p>Hace falta Chrome o Brave 113 o posterior, con aceleración por hardware activada (chrome://gpu tiene que decir “WebGPU: Hardware accelerated”). En Brave, revisá brave://flags/#enable-unsafe-webgpu si aparece desactivado.</p></div>` }
initGPU().then(async dev => { const app = window.app = new App(dev); dev.lost.then(i => { if (i.reason !== 'destroyed') fail('Se perdió la GPU: ' + i.message + '. Recargá la página y probá una malla más gruesa.') }); dev.addEventListener('uncapturederror', e => { console.error('GPUERR', e.error.message); if (/memory/i.test(e.error.message)) { app.blocked = true; app.ui?.issues([{ level: 'error', msg: 'No alcanza la memoria de la GPU para esta malla. Elegí una más gruesa.' }]) } }); const i = dev.info ?? {}; $('hw').textContent = ['WebGPU', i.vendor, i.architecture].filter(Boolean).join(' · '); await app.start() }).catch(e => { console.error(e); fail(e.message) })
