// Instrumentación y validación. Usa su propia instancia del solver: nunca toca la simulación en curso.
// Los casos generales (ventilador, chapa) son los del framework.
import { correrHasta, ajustarPresion as tune, bancoVentilador, esperadoBanco, Motor } from 'aire-cfd'
import { clone } from './config.js'
import { Solver, cfm } from './solver.js'
export { tune }
export const runUntil = (s, t, { onTick, minSteps, stop } = {}) => correrHasta(s, t, { alMedir: onTick, pasosMinimos: minSteps, parar: stop })

export async function validate(dev, base, report, stop) {
  const s = new Solver(dev), f = new Motor(dev), mk = f => { const c = clone(base); c.h = Math.max(c.h, 10); c.cg = 4; f?.(c); return c }, out = [], add = (id, name, ok, detail) => { const r = { id, name, ok, detail }; out.push(r); report(r) }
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
    for (const [i, pl] of [[7, 0], [8, .35]]) { const b = bancoVentilador(10, pl); f.cargar(b.caso); f.reset(); let q = 0, n = 0; await runUntil(f, 1.6, { stop, onTick: m => { if (m.time > 1) { q += cfm(m.ports['fan:banco'].Q); n++ } } }); q /= n; const x = esperadoBanco(b), er = q / x - 1; add(i, pl ? 'Punto P-Q contra chapa del 35 %' : 'Ventilador en descarga libre', Math.abs(er) < .12, `CFD ${q.toFixed(1)} CFM, teoría 1-D ${x.toFixed(1)} CFM (${(er * 100).toFixed(1)} %)`) }
  } finally { s.destroy(); f.destroy() } return out
}
