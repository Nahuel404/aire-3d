// Constantes, armado de la configuración a partir de los modelos JSON y escenarios.
// Longitudes en mm. En los modelos, y = 0 es la base del gabinete; en el solver, el escritorio.
export const CFM = 4.719474e-4            // m³/s por CFM
export const AIR = { rho: 1.184, mu: 1.85e-5, cp: 1005, k: 0.026, g: 9.81 }
export const PORT = { front: 1, roof: 2, floor: 3, rear: 4, other: 5 }
export const PORT_NAMES = ['', 'Frontal', 'Techo', 'Piso', 'Trasera', 'Otras']

// Curva normalizada típica de ventilador axial de PC: [Q/Qmax, P/Pmax]. ESTIMACIÓN: forma genérica, no medida.
export const GENERIC = [[0, 1], [0.15, 0.85], [0.3, 0.72], [0.45, 0.64], [0.6, 0.5], [0.75, 0.33], [0.9, 0.13], [1, 0]]

export const clone = o => JSON.parse(JSON.stringify(o))
export const merge = (a, b) => { for (const k in b) if (k in a) { if (a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], b[k] ?? {}); else if (b[k] !== undefined && (a[k] === null || typeof a[k] === typeof b[k])) a[k] = b[k] } return a }

// ---------- Catálogo: { gabinetes: {id: {...}}, gpus: {...}, ... } ----------
export let CAT = {}
// Regla del repo: este valor es fijo y lo controla scripts/defecto.mjs. No se cambia por pull request.
export const DEFECTO = 'cm-w300-rtx-5070'
export const setCatalog = c => { CAT = c }

export const PANELES = { frente: { ax: 0, hi: 1, port: PORT.front }, trasera: { ax: 0, hi: 0, port: PORT.rear }, techo: { ax: 1, hi: 1, port: PORT.roof }, piso: { ax: 1, hi: 0, port: PORT.floor }, lateral: { ax: 2, hi: 0, port: PORT.other }, vidrio: { ax: 2, hi: 1, port: PORT.other } }
const perf = (name, p, filter = false) => ({ name, phi: p.area, d: p.agujero, t: p.espesor, kperm: 1, kin: 1, filter, dust: 0 })
const fan = (name, v, on, sentido, rpm, extra) => ({ name, on, dir: sentido === 'sale' ? -1 : 1, rpm: rpm ?? v.rpmNominal, rpmNom: v.rpmNominal, qmax: v.caudalMax, pmax: v.presionMax, t: v.espesor ?? 25, D: v.aspas, hub: v.cubo, curve: v.curva ? clone(v.curva) : null, dx: 0, dy: 0, dz: 0, ...extra })

// Equipo (ids) + catálogo → configuración completa y editable que usan geometría, solver e interfaz
export function resolver(eq, cat = CAT) {
  const pick = (c, id) => { const o = cat[c]?.[id]; if (!o) throw new Error(`No existe "${id}" en modelos/${c}`); return clone(o) }
  const g = pick('gabinetes', eq.gabinete), b = pick('placas', eq.placa), cpu = pick('cpus', eq.cpu), gpu = pick('gpus', eq.gpu), psu = pick('fuentes', eq.fuente), ram = pick('memorias', eq.memoria.modelo), ref = pick('refrigeracion', eq.refrigeracion.modelo)
  const rf = eq.refrigeracion, aio = ref.tipo === 'aio', [bx, by, bz] = g.placa.posicion, aj = eq.ajustes ?? {}, P = eq.potencias, open = {}, fans = {}
  for (const p of Object.values(g.paneles)) for (const a of p.aberturas ?? []) open[a.id] = perf(a.nombre, a.perforado, a.filtro)
  for (const t of g.tabiques ?? []) for (const a of t.aberturas ?? []) if (a.perforado) open[a.id] = perf(a.nombre, a.perforado, a.filtro)
  open['gpu-laterales'] = perf('GPU: laterales', gpu.laterales); open['gpu-backplate'] = perf('GPU: backplate', gpu.backplate)
  for (const m of g.montajes) {
    if (aio && m.id === rf.montaje) fans[m.id] = fan(`Radiador (${m.nombre.toLowerCase()})`, pick('ventiladores', ref.ventilador), true, rf.sentido ?? 'sale', rf.rpm, { rad: true, modelo: ref.ventilador })
    else { const v = eq.ventiladores[m.id]; fans[m.id] = fan(m.nombre, pick('ventiladores', v?.modelo ?? m.sugerido ?? 'generico-120x25'), !!v, v?.sentido ?? (m.panel === 'techo' || m.panel === 'trasera' ? 'sale' : 'entra'), v?.rpm ?? 1200, { modelo: v?.modelo ?? m.sugerido ?? 'generico-120x25' }) }
    Object.assign(fans[m.id], { mount: m.id, panel: m.panel, size: m.tamano, count: m.centros.length })
  }
  if (!aio) fans.cooler = fan('Cooler de CPU', pick('ventiladores', ref.ventilador), true, 'sale', rf.rpm, { size: pick('ventiladores', ref.ventilador).tamano, count: 1 })
  fans.gpu = fan('GPU', { ...gpu.ventiladores, espesor: 12 }, true, 'entra', aj.gpuRpm ?? gpu.rpmTipica, { count: gpu.ventiladores.posiciones.length })
  fans.fuente = fan('Fuente', psu.ventilador, true, 'entra', psu.rpmTipica, { count: 1 })
  return {
    v: 2, eq: clone(eq), h: 5, glass: g.paneles.vidrio.material !== 'abierto', tamb: 25, turb: true, buoy: true,
    accel: 60,           // divide las capacidades térmicas de los sólidos (no cambia el régimen estacionario)
    cg: 5,               // iteraciones MGPCG por paso (se ajusta sola según el residual)
    fanK: 2.2,           // energía cinética + pérdida de embocadura; calibrado para que en descarga libre entregue Qmáx
    cfl: 0.6, ext: 130,  // margen de aire exterior
    gab: g, feet: g.dimensiones.patas, seam: g.juntas,
    board: { x: bx, y: by, z: bz, w: b.ancho, hgt: b.alto, t: 8, formato: b.formato, io: b.conectores, vrm: b.disipadores, ssd: b.ssd },
    cpuPos: { x: bx + b.cpu[0], y: by + b.cpu[1], size: ref.bloque?.lado ?? 40, hgt: ref.bloque?.alto ?? ref.torre.base },
    ram: { x: bx + b.ram.x, pitch: b.ram.paso, y0: by + b.ram.y, len: ram.largo, hgt: ram.alto, n: eq.memoria.cantidad },
    gpu: { len: gpu.largo, wid: gpu.ancho, th: gpu.grosor, gap: aj.gpuPiso ?? by + b.ranuraGpu - gpu.grosor, zgap: aj.gpuPlaca ?? 10, fanD: gpu.ventiladores.aspas, through: gpu.pasoDeAire, pos: gpu.ventiladores.posiciones, max: gpu.potencia.maxima },
    hx: aio ? { tipo: 'aio', montaje: rf.montaje, medida: ref.radiador.medida, len: ref.radiador.largo, w: ref.radiador.ancho, t: ref.radiador.espesor, tRef: ref.radiador.espesor, ...ref.perdida } : { tipo: 'aire', w: ref.torre.ancho, t: ref.torre.profundidad, tRef: ref.torre.profundidad, top: ref.torre.alto, base: ref.torre.base, ...ref.perdida },
    psu: { L: psu.largo, H: psu.ancho, T: psu.grosor, pos: g.fuente.posicion, aspira: g.fuente.aspira },
    cpuMax: cpu.potencia.maxima, typ: { gpu: gpu.potencia.tipica, cpu: cpu.potencia.tipica, rpm: gpu.rpmTipica }, cables: eq.cables ? clone(eq.cables) : null /* null: trazado automático */, mangueras: clone(eq.mangueras ?? []), mediciones: clone(eq.mediciones ?? []),
    fans, open,
    power: { gpu: P.gpu, cpu: P.cpu, vrm: P.vrm, ram: P.ram, ssd: P.ssd, board: P.placa, psu: P.fuente },
    // UA [W/K] a vref [m/s]; nat: fracción mínima por convección natural; R: resistencia interna [K/W]
    thermal: {
      gpu: { ...gpu.termico, nat: 0.06 }, cool: { ...ref.termico, R: cpu.termico.R, nat: 0.05 }, cpu: { C: cpu.termico.C },
      vrm: { UA: 0.5, vref: 1, C: 60, R: 1.0, nat: 0.35 }, ram: { UA: 0.55, vref: 1, C: 60, R: 1.5, nat: 0.35 }, ssd: { UA: 0.16, vref: 1, C: 12, R: 2.0, nat: 0.35 },
      board: { UA: 1.2, vref: 1, C: 300, R: 0, nat: 0.4 }, psu: { UA: 2.5, vref: 1, C: 700, R: 0, nat: 0.2 },
    },
  }
}
export const defaults = (id = DEFECTO) => resolver(CAT.equipos[id])

// Cambiar una pieza de un equipo. Al cambiar de gabinete se usan los ventiladores que trae de fábrica.
export function conPieza(eq, k, id, cat = CAT) {
  const e = clone(eq); delete e.mediciones; delete e.plantilla; e.id = 'personalizado'
  if (k === 'refrigeracion') e.refrigeracion = { modelo: id, rpm: cat.refrigeracion[id].rpmTipica }; else e[k] = id
  if (k === 'gabinete') { const g = cat.gabinetes[id]; e.ajustes = {}; delete e.cables; e.mangueras = []; e.ventiladores = {}; for (const m of g.montajes) if (m.deFabrica) e.ventiladores[m.id] = { modelo: m.sugerido ?? 'generico-120x25', sentido: m.deFabrica, rpm: 1200 }; delete e.refrigeracion.montaje
    // si la placa actual no entra, se usa una genérica del formato más grande que admita
    if (!g.placa.formatos.includes(cat.placas[e.placa]?.formato)) e.placa = Object.values(cat.placas).filter(p => p.id.startsWith('generica-') && g.placa.formatos.includes(p.formato)).sort((a, b) => b.alto - a.alto)[0]?.id ?? e.placa }
  if (k === 'placa' || k === 'gpu') { e.ajustes = {}; delete e.cables }
  const r = cat.refrigeracion[e.refrigeracion.modelo], g = cat.gabinetes[e.gabinete]
  if (r.tipo === 'aio' && !e.refrigeracion.montaje) { const m = g.montajes.filter(m => m.radiador >= r.radiador.medida).sort((a, b) => !!e.ventiladores[a.id] - !!e.ventiladores[b.id])[0]; if (!m) throw new Error(`${g.nombre} no admite un radiador de ${r.radiador.medida} mm`); e.refrigeracion.montaje = m.id; e.refrigeracion.sentido = m.panel === 'frente' ? 'entra' : 'sale'; delete e.ventiladores[m.id]; e.mangueras = [] }
  if (r.tipo === 'aire') e.mangueras = []
  return e
}

// ---------- Escenarios: salen de los montajes que tenga cada gabinete ----------
export function escenarios(c) {
  const L = [['A', 'Configuración original', c => c]], F = Object.entries(c.fans).filter(([, f]) => f.mount), on = p => F.filter(([, f]) => f.panel === p && !f.rad), rad = F.find(([, f]) => f.rad), P = (p, id, dir, txt) => { if (on(p).length) L.push([id, txt, c => { for (const [k] of on(p)) { c.fans[k].on = true; c.fans[k].dir = dir } }]) }
  if (rad) L.push(['B', `Radiador ${rad[1].dir < 0 ? 'introduce' : 'extrae'} aire`, c => { c.fans[rad[0]].dir *= -1 }])
  P('techo', 'C', -1, 'Techo: ventiladores extraen'); P('techo', 'D', 1, 'Techo: ventiladores introducen'); P('piso', 'E', 1, 'Piso: ventiladores introducen')
  for (const f of [30, 40, 50, 60]) if (f > c.gab.dimensiones.patas) L.push(['F' + f, `Gabinete a ${f} mm del escritorio`, c => { c.feet = f }])
  const rpm = (k, id, q, txt) => L.push([id, txt, c => { for (const x of k) c.fans[x].rpm = q ? c.fans[x].rpmNom : c.fans[x].rpm * .6 }]), fr = on('frente').filter(([, f]) => f.on).map(x => x[0]), hx = rad ? rad[0] : c.fans.cooler ? 'cooler' : null
  if (fr.length) { rpm(fr, 'G−', 0, 'Frontales al 60 %'); rpm(fr, 'G+', 1, 'Frontales al máximo') } if (hx) { rpm([hx], 'H−', 0, `${rad ? 'Radiador' : 'Cooler'} al 60 %`); rpm([hx], 'H+', 1, `${rad ? 'Radiador' : 'Cooler'} al máximo`) }
  if (c.gab.paneles.vidrio.material !== 'abierto') L.push(['I', 'Sin panel de vidrio', c => { c.glass = false }])
  const ab = ['frente', 'techo', 'piso'].flatMap(p => (c.gab.paneles[p].aberturas ?? []).map(a => a.id)); L.push(['J', 'Con filtros antipolvo (frente, techo y piso)', c => { for (const k of ab) c.open[k].filter = true }])
  const re = on('trasera').filter(([, f]) => f.on); if (re.length) L.push(['K', `Trasero ${re[0][1].dir < 0 ? 'introduce' : 'extrae'} aire`, c => { for (const [k] of re) c.fans[k].dir *= -1 }])
  return L
}
