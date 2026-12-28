// npm run validar — formato, referencias, colisiones y malla de cada equipo. No necesita GPU.
import fs from 'node:fs'; import { leer, RAIZ } from './catalogo.mjs'; import { revisarConfig, FIJO } from './defecto.mjs'
import { validarEsquema, reglas } from '../src/esquema.js'
import { setCatalog, resolver, conPieza } from '../src/config.js'
import { buildModel, buildGrid, rasterize } from '../src/geometry.js'
const { cat, esq, err } = leer(), bad = err.slice(), avisos = []; let n = 0
for (const [col, L] of Object.entries(cat)) for (const [id, o] of Object.entries(L)) { n++; const e = validarEsquema(o, esq[col]); let R = e; if (!e.length) R = reglas(col, o, cat); for (const m of R) bad.push([`modelos/${col}/${id}.json`, m]) }
for (const m of revisarConfig(fs.readFileSync(RAIZ + '/src/config.js', 'utf8'))) bad.push(['src/config.js', m])
if (!cat.equipos[FIJO]) bad.push([`modelos/equipos/${FIJO}.json`, 'es el equipo por defecto: no se puede borrar ni renombrar'])
if (!bad.length) {
  setCatalog(cat); const usados = new Set()
  const armar = (ruta, eq) => { // arma, busca colisiones y comprueba que el aire tenga por dónde pasar
    const c = resolver(eq); c.h = 10; const m = buildModel(c), er = m.issues.filter(i => i.level === 'error'); for (const i of er) bad.push([ruta, i.msg]); if (er.length) return
    const G = buildGrid(m), R = rasterize(m, G), A = k => R.groups.find(g => g.key === k)?.faces.reduce((a, f) => a + f[3], 0) ?? 0
    for (const f of R.fans) if (A(f.group) < 1e-4) bad.push([ruta, `el ventilador "${f.name}" quedó tapado: ninguna cara deja pasar aire`])
    const ports = R.groups.filter(g => g.kind === 'port'); if (ports.length < 2) bad.push([ruta, 'el gabinete necesita al menos una entrada y una salida de aire'])
    for (const p of m.panels) if (p.material !== 'abierto') for (const a of p.ab) if (!A('port:' + a.id)) avisos.push([ruta, `la abertura "${a.id}" queda totalmente tapada en malla de 10 mm`])
    console.log(`  ${ruta.padEnd(52)} ${G.nx}×${G.ny}×${G.nz} celdas · ${(R.volIn * 1000).toFixed(0)} L de aire · ${ports.length} aberturas`)
  }
  console.log('Equipos:'); for (const [id, e] of Object.entries(cat.equipos)) { usados.add(e.gabinete); armar(`modelos/equipos/${id}.json`, e) }
  for (const id of Object.keys(cat.gabinetes)) if (!usados.has(id)) bad.push([`modelos/gabinetes/${id}.json`, 'falta un equipo que lo use: sumá uno en modelos/equipos para que se pueda probar'])
}
for (const [f, m] of avisos) console.log(`aviso  ${f}: ${m}`)
for (const [f, m] of bad) { console.error(`ERROR  ${f}: ${m}`); if (process.env.GITHUB_ACTIONS) console.log(`::error file=${f}::${m}`) }
console.log(bad.length ? `\n${bad.length} problema(s) en ${n} modelos.` : `\n${n} modelos válidos.`); process.exit(bad.length ? 1 : 0)
