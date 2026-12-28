// npm run probar [id-de-equipo] — corre el solver real unos pasos por equipo y controla masa, paredes y estabilidad.
// Usa WebGPU en Node (paquete "webgpu"). En Linux sin placa hace falta mesa-vulkan-drivers.
import * as wg from 'webgpu'; import { leer } from './catalogo.mjs'
Object.assign(globalThis, wg.globals); Object.defineProperty(globalThis, 'navigator', { value: { gpu: wg.create([]) }, configurable: true })
const { setCatalog, resolver } = await import('../src/config.js'), { Solver, initGPU, cfm } = await import('../src/solver.js'), { tune } = await import('../src/validate.js')
const { cat } = leer(); setCatalog(cat); const dev = await initGPU(), solo = process.argv[2]; let mal = 0; dev.onuncapturederror = e => { mal++; console.error('GPU:', e.error.message.slice(0, 400)) }
const s = new Solver(dev)
for (const [id, eq] of Object.entries(cat.equipos)) {
  if (solo && solo !== id) continue; const c = resolver(eq); c.h = 14; c.cg = 6; s.build(c); let m; for (let i = 0; i < 15; i++) { s.advance(20); m = await s.measure(); if (m.bad) break; tune(s, m) }
  const u = m.bad ? null : new Float32Array(await s.read('U', s.N * 16)); let w = 0; if (u) for (let a = 0; a < 3; a++) for (let i = 0; i < s.N; i++) { const q = s.R.M[a][i]; if (q >= 1 && q < 8) w = Math.max(w, Math.abs(u[i * 4 + a])) }
  const ok = !m.bad && m.massErr < 3e-3 && w === 0 && m.Qin > 1e-3; mal += !ok; console.log(`${ok ? 'PASA ' : 'FALLA'} ${id}: ${m.bad ? 'divergió' : `entra ${cfm(m.Qin).toFixed(1)} CFM, error de masa ${(m.massErr * 100).toFixed(3)} %, GPU ${cfm(m.gpu.Q).toFixed(1)} CFM, fuga por paredes ${w} m/s`}`)
}
process.exit(mal ? 1 : 0)
