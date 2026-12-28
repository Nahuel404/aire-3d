// npm run validar — formato, referencias, repetidos, colisiones y malla. No necesita GPU.
import fs from 'node:fs'; import { leer, RAIZ } from './catalogo.mjs'; import { revisarConfig, FIJO } from './defecto.mjs'
import { validarEsquema, reglas } from '../src/esquema.js'
import { setCatalog, resolver } from '../src/config.js'
import { firmaEquipo, nombres, equipoDePrueba, parecidas, slug } from '../src/equipos.js'
import { buildModel, buildGrid, rasterize } from '../src/geometry.js'
const { cat, esq, err } = leer(), bad = err.slice(), avisos = [], ruta = (c, id) => `modelos/${c}/${id}.json`; let n = 0
setCatalog(cat)
for (const [col, L] of Object.entries(cat)) for (const [id, o] of Object.entries(L)) { n++; const e = validarEsquema(o, esq[col]); for (const m of e.length ? e : reglas(col, o, cat, true)) bad.push([ruta(col, id), m]) }
for (const m of revisarConfig(fs.readFileSync(RAIZ + '/src/config.js', 'utf8'))) bad.push(['src/config.js', m])
if (!cat.equipos[FIJO]) bad.push([ruta('equipos', FIJO), 'es el equipo por defecto: no se puede borrar ni renombrar'])
if (!bad.length) {
  // repetidos
  for (const [col, L] of Object.entries(cat)) if (col !== 'equipos') { const v = {}; for (const o of Object.values(L)) { const k = slug(o.nombre); if (v[k]) bad.push([ruta(col, o.id), `se llama igual que "${v[k]}"`]); v[k] = o.id; for (const p of parecidas(col, o, L)) avisos.push([ruta(col, p), `se parece mucho a "${o.id}". Si es la misma pieza, usá la que ya está`]) } }
  const f = {}; for (const e of Object.values(cat.equipos)) { const k = firmaEquipo(e); if (f[k]) bad.push([ruta('equipos', e.id), `es el mismo equipo que "${f[k]}": sumá tu medición en ${ruta('equipos', f[k])} en lugar de crear otro`]); f[k] = e.id }
  // armado: colisiones y paso del aire
  const probar = eq => {
    const c = resolver(eq); c.h = 10; const m = buildModel(c), er = m.issues.filter(i => i.level === 'error').map(i => i.msg); if (er.length) return { er }
    const G = buildGrid(m), R = rasterize(m, G), A = k => R.groups.find(g => g.key === k)?.faces.reduce((a, f) => a + f[3], 0) ?? 0
    for (const f of R.fans) if (A(f.group) < 1e-4) er.push(`el ventilador "${f.name}" quedó tapado: ninguna cara deja pasar aire`)
    const ports = R.groups.filter(g => g.kind === 'port'); if (ports.length < 2) er.push('el gabinete necesita al menos una entrada y una salida de aire')
    const tap = m.panels.filter(p => p.material !== 'abierto').flatMap(p => p.ab.filter(a => !A('port:' + a.id)).map(a => a.id)); return { er, G, R, ports, tap }
  }
  const linea = (t, r) => console.log(`  ${t.padEnd(66)} ${r.G.nx}×${r.G.ny}×${r.G.nz} · ${(r.R.volIn * 1000).toFixed(0)} L de aire · ${r.ports.length} aberturas`)
  console.log('Gabinetes, con piezas genéricas:')
  for (const g of Object.values(cat.gabinetes)) {
    const t = equipoDePrueba(g, e => probar(e).er), r = t.e && !t.err.length ? probar(t.e) : null
    if (!r) { for (const m of t.err) bad.push([ruta('gabinetes', g.id), `no entra ninguna combinación genérica: ${m}`]); continue }
    linea(`${g.id} (${cat.placas[t.e.placa].formato}, GPU de ${cat.gpus[t.e.gpu].largo} mm, ${cat.refrigeracion[t.e.refrigeracion.modelo].tipo === 'aio' ? 'AIO' : 'aire'})`, r); for (const a of r.tap) avisos.push([ruta('gabinetes', g.id), `la abertura "${a}" queda totalmente tapada en malla de 10 mm`])
  }
  console.log('Equipos:'); const N = nombres(cat); for (const e of Object.values(cat.equipos)) { const r = probar(e); if (r.er.length) for (const m of r.er) bad.push([ruta('equipos', e.id), m]); else linea(N[e.id], r) }
}
for (const [f, m] of avisos) console.log(process.env.GITHUB_ACTIONS ? `::warning file=${f}::${m}` : `aviso  ${f}: ${m}`)
for (const [f, m] of bad) { console.error(`ERROR  ${f}: ${m}`); if (process.env.GITHUB_ACTIONS) console.log(`::error file=${f}::${m}`) }
console.log(bad.length ? `\n${bad.length} problema(s) en ${n} modelos.` : `\n${n} modelos válidos.`); process.exit(bad.length ? 1 : 0)
