// npm run probar [id] — corre el solver real unos pasos y controla masa, paredes y estabilidad.
// Sin argumentos prueba todo. En un pull request (variable CAMBIOS) prueba sólo lo que toca, para no crecer con el catálogo.
// Usa WebGPU en Node (paquete "webgpu"). En Linux sin placa hace falta mesa-vulkan-drivers.
import * as wg from 'webgpu'; import { leer } from './catalogo.mjs'
Object.assign(globalThis, wg.globals); Object.defineProperty(globalThis, 'navigator', { value: { gpu: wg.create([]) }, configurable: true })
const { setCatalog, resolver, DEFECTO } = await import('../src/config.js'), { equipoDePrueba } = await import('../src/equipos.js'), { buildModel } = await import('../src/geometry.js'), { Solver, initGPU, cfm } = await import('../src/solver.js'), { tune } = await import('../src/validate.js')
const { cat } = leer(); setCatalog(cat); const solo = process.argv[2], TOPE = 12
let L = [...Object.values(cat.equipos).map(e => ({ n: e.id, e, t: JSON.stringify(e) })), ...Object.values(cat.gabinetes).map(g => ({ n: `${g.id} (piezas genéricas)`, e: equipoDePrueba(g, e => buildModel(resolver(e)).issues.filter(i => i.level === 'error').map(i => i.msg)).e, t: `"${g.id}"`, g: g.id }))]
if (solo) L = L.filter(x => x.n === solo || x.g === solo)
else if (process.env.CAMBIOS != null) {
  const C = process.env.CAMBIOS.split('\n').filter(Boolean), ids = C.map(f => f.match(/^modelos\/[^/]+\/(.+)\.json$/)?.[1]).filter(Boolean), codigo = C.some(f => /^(src|esquemas|scripts)\/|^(build\.mjs|package)/.test(f)), base = L.filter(x => x.n === DEFECTO || /^generic/.test(x.g ?? '')), toca = L.filter(x => ids.some(i => x.t.includes(`"${i}"`)))
  L = [...new Set([...base, ...toca, ...(codigo ? L : [])])]; if (L.length > TOPE) { console.log(`${L.length} casos: se prueban ${TOPE}`); L = L.slice(0, TOPE) }
}
if (!L.length) { console.error('No hay nada para probar con ese nombre'); process.exit(1) }
const dev = await initGPU(); let mal = 0; dev.onuncapturederror = e => { mal++; console.error('GPU:', e.error.message.slice(0, 400)) }; const s = new Solver(dev)
for (const { n, e } of L) {
  if (!e) { mal++; console.log(`FALLA ${n}: no se pudo armar`); continue }
  const c = resolver(e); c.h = 14; c.cg = 6; s.build(c); let m; for (let i = 0; i < 15; i++) { s.advance(20); m = await s.measure(); if (m.bad) break; tune(s, m) }
  const u = m.bad ? null : new Float32Array(await s.read('U', s.N * 16)); let w = 0; if (u) for (let a = 0; a < 3; a++) for (let i = 0; i < s.N; i++) { const q = s.R.M[a][i]; if (q >= 1 && q < 8) w = Math.max(w, Math.abs(u[i * 4 + a])) }
  const ok = !m.bad && m.massErr < 3e-3 && w === 0 && m.Qin > 1e-3; mal += !ok; console.log(`${ok ? 'PASA ' : 'FALLA'} ${n}: ${m.bad ? 'divergió' : `entra ${cfm(m.Qin).toFixed(1)} CFM, error de masa ${(m.massErr * 100).toFixed(3)} %, GPU ${cfm(m.gpu.Q).toFixed(1)} CFM, fuga por paredes ${w} m/s`}`)
}
process.exit(mal ? 1 : 0)
