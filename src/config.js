// Configuración y escenarios. Longitudes en mm (y = 0 es el escritorio), potencias en W, caudales en CFM.
export const CFM = 4.719474e-4            // m³/s por CFM
export const AIR = { rho: 1.184, mu: 1.85e-5, cp: 1005, k: 0.026, g: 9.81 }
export const PORT = { front: 1, roof: 2, floor: 3, rear: 4, other: 5 }
export const PORT_NAMES = ['', 'Frontal', 'Techo', 'Piso', 'Trasera', 'Otras']

// Curva normalizada típica de ventilador axial de PC: [Q/Qmax, P/Pmax]. ESTIMACIÓN: forma genérica, no medida.
export const GENERIC = [[0, 1], [0.15, 0.85], [0.3, 0.72], [0.45, 0.64], [0.6, 0.5], [0.75, 0.33], [0.9, 0.13], [1, 0]]

const fan = (on, dir, rpm, rpmNom, qmax, pmax, t, D, hub, extra = {}) =>
  ({ on, dir, rpm, rpmNom, qmax, pmax, t, D, hub, curve: null, dx: 0, dy: 0, dz: 0, ...extra })
const perf = (phi, d, t, extra = {}) =>
  ({ phi, d, t, kperm: 1, kin: 1, filter: false, dust: 0, ...extra })

export function defaults() {
  return {
    h: 5,
    glass: true,
    tamb: 25,
    turb: true,
    buoy: true,
    accel: 60,          // divide las capacidades térmicas de los sólidos (no cambia el régimen estacionario)
    cg: 5,              // iteraciones MGPCG por paso (se ajusta sola según el residual)
    fanK: 2.2,          // energía cinética + pérdida de embocadura del ventilador; calibrado para que en descarga libre entregue Qmáx
    cfl: 0.6,
    ext: 130,           // margen de aire exterior alrededor del gabinete
    case: { L: 350, H: 304, W: 275, feet: 20, tray: 98, winX0: 250, winX1: 335, seam: 0.6 },
    board: { x: 3, y: 26, w: 244, hgt: 244, t: 8 },
    gpu: { len: 236, wid: 126, th: 50, gap: 20, zgap: 10, fanD: 95, through: 60 },
    cpuPos: { x: 98, y: 200, size: 62, hgt: 48 },
    ram: { x: 160, pitch: 18, y0: 131, len: 133, hgt: 45, n: 2 },
    rad: { len: 277, w: 120, t: 27, px: 31, top: 3 }, // acostado: largo en profundidad, arriba en la segunda cámara (medido sobre la foto, ±10 mm),
    psu: { L: 150, H: 150, T: 86, y: 24 },
    // rpmNom/qmax/pmax: ESTIMADOS para ventiladores ARGB de serie. Reemplazar por la hoja del fabricante.
    fans: {
      front: fan(true, 1, 1200, 1500, 50, 14, 25, 114, 42, { name: 'Frontal' }),
      rear: fan(true, -1, 1200, 1500, 50, 14, 25, 114, 42, { name: 'Trasero' }),
      side: fan(true, -1, 1500, 1800, 62, 22, 25, 114, 42, { name: 'Radiador' }),
      top: fan(false, -1, 1200, 1500, 50, 14, 25, 114, 42, { name: 'Techo' }),
      bottom: fan(false, 1, 1200, 1600, 38, 11, 15, 114, 42, { name: 'Piso slim' }),
      gpu: fan(true, 1, 1900, 3000, 46, 70, 12, 95, 34, { name: 'GPU' }),
      psu: fan(true, 1, 700, 1800, 80, 35, 25, 130, 45, { name: 'Fuente' }),
    },
    // phi: área abierta; d: diámetro de agujero; t: espesor. Todos ESTIMADOS.
    open: {
      front: perf(0.50, 1.5, 0.8, { name: 'Malla frontal' }),
      roof: perf(0.45, 4, 0.8, { name: 'Techo perforado' }),
      floor: perf(0.45, 4, 0.8, { name: 'Piso perforado' }),
      side: perf(0.50, 4, 0.8, { name: 'Lateral (radiador)' }),
      psuSide: perf(0.50, 4, 0.8, { name: 'Lateral (fuente)' }),
      rear: perf(0.65, 6, 0.8, { name: 'Rejilla trasera' }),
      pcie: perf(0.30, 4, 0.8, { name: 'Ranuras PCIe' }),
      back2: perf(0.10, 4, 0.8, { name: 'Trasera 2.º comp.' }),
      cable: perf(0.45, 15, 1, { name: 'Pasacables' }),
      shroud: perf(0.60, 5, 1.5, { name: 'GPU: laterales' }),
      backplate: perf(0.45, 5, 1.5, { name: 'GPU: backplate' }),
    },
    // Radiador: caída lineal/cuadrática para todo el espesor de referencia de 27 mm [Pa/(m/s)], [Pa/(m/s)²]
    radLoss: { a: 6, b: 3 },
    power: { gpu: 250, cpu: 55, vrm: 7, ram: 5, ssd: 4, board: 8, psu: 38 },
    // UA de referencia [W/K] a velocidad vref [m/s]; exponente m; resistencias internas [K/W]
    thermal: {
      gpu: { UA: 17, vref: 2.5, C: 420, R: 0.06, nat: 0.06 },
      cool: { UA: 26, vref: 1.5, C: 1300, R: 0.42, nat: 0.05 },
      cpu: { C: 90 },
      vrm: { UA: 0.5, vref: 1, C: 60, R: 1.0, nat: 0.35 },
      ram: { UA: 0.55, vref: 1, C: 60, R: 1.5, nat: 0.35 },
      ssd: { UA: 0.16, vref: 1, C: 12, R: 2.0, nat: 0.35 },
      board: { UA: 1.2, vref: 1, C: 300, R: 0, nat: 0.4 },
      psu: { UA: 2.5, vref: 1, C: 700, R: 0, nat: 0.2 },
    },
  }
}
export const clone = o => JSON.parse(JSON.stringify(o))

export const SCENARIOS = [
  ['A', 'Configuración original', c => c],
  ['B', 'Radiador lateral introduce aire', c => { c.fans.side.dir = 1 }],
  ['C', 'Techo: 2 ventiladores extraen', c => { c.fans.top.on = true; c.fans.top.dir = -1 }],
  ['D', 'Techo: 2 ventiladores introducen', c => { c.fans.top.on = true; c.fans.top.dir = 1 }],
  ['E', 'Piso: 2 slim de 15 mm introducen', c => { c.fans.bottom.on = true; c.fans.bottom.dir = 1; c.fans.bottom.t = 15 }],
  ['F30', 'Gabinete a 30 mm del escritorio', c => { lift(c, 30) }],
  ['F40', 'Gabinete a 40 mm del escritorio', c => { lift(c, 40) }],
  ['F50', 'Gabinete a 50 mm del escritorio', c => { lift(c, 50) }],
  ['F60', 'Gabinete a 60 mm del escritorio', c => { lift(c, 60) }],
  ['G−', 'Frontales al 60 %', c => { c.fans.front.rpm = 720 }],
  ['G+', 'Frontales al máximo', c => { c.fans.front.rpm = c.fans.front.rpmNom }],
  ['H−', 'Radiador al 60 %', c => { c.fans.side.rpm = 900 }],
  ['H+', 'Radiador al máximo', c => { c.fans.side.rpm = c.fans.side.rpmNom }],
  ['I', 'Sin vidrio lateral', c => { c.glass = false }],
  ['J', 'Con filtros antipolvo (frente, techo y piso)', c => { for (const k of ['front', 'roof', 'floor']) c.open[k].filter = true }],
  ['K', 'Trasero introduce aire', c => { c.fans.rear.dir = 1 }],
]
// Elevar el gabinete: todo el cuerpo sube con las patas; la altura del cuerpo se conserva.
export function lift(c, mm) { const d = mm - c.case.feet; c.case.feet += d; c.case.H += d; c.board.y += d; c.cpuPos.y += d; c.ram.y0 += d; c.psu.y += d }
export const merge = (a, b) => { for (const k in b) if (k in a) { if (a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], b[k] ?? {}); else if (b[k] !== undefined && (a[k] === null || typeof a[k] === typeof b[k])) a[k] = b[k] } return a }
