// Regla del repo: el equipo por defecto es fijo. No se cambia por pull request.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'
export const FIJO = 'cm-w300-rtx-5070'
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// La constante tiene que figurar una sola vez y con ese valor exacto
export function revisarConfig(txt) { const d = [...txt.matchAll(/^\s*export\s+(?:const|let|var)\s+DEFECTO\b.*$/gm)].map(m => m[0].trim()); return d.length === 1 && d[0] === `export const DEFECTO = '${FIJO}'` ? [] : [`el equipo por defecto es fijo: src/config.js tiene que decir exactamente  export const DEFECTO = '${FIJO}'`] }
// El equipo por defecto y todas las piezas que usa
export function protegidos() {
  const j = r => JSON.parse(fs.readFileSync(path.join(RAIZ, r), 'utf8')), e = j(`modelos/equipos/${FIJO}.json`), r = `modelos/refrigeracion/${e.refrigeracion.modelo}.json`, v = [j(r).ventilador, ...Object.values(e.ventiladores).map(x => x.modelo)]
  return new Set([`modelos/equipos/${FIJO}.json`, `modelos/gabinetes/${e.gabinete}.json`, `modelos/placas/${e.placa}.json`, `modelos/cpus/${e.cpu}.json`, `modelos/gpus/${e.gpu}.json`, `modelos/fuentes/${e.fuente}.json`, `modelos/memorias/${e.memoria.modelo}.json`, r, ...v.map(x => `modelos/ventiladores/${x}.json`), 'scripts/defecto.mjs', '.github/workflows/defecto.yml'])
}
// En GitHub: corre la copia de main después de "Validar" y sólo LEE el pull request por la API; nunca ejecuta su código.
// Deja el resultado como estado "Equipo por defecto" en el commit.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { REPO, SHA, DUENO, GH_TOKEN, LINK, SIMULAR } = process.env
  const api = async (p, body) => { const r = await fetch(`https://api.github.com/repos/${REPO}/${p}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json() }
  const todo = async p => { const o = []; for (let n = 1; ; n++) { const L = await api(`${p}${p.includes('?') ? '&' : '?'}per_page=100&page=${n}`); o.push(...L); if (L.length < 100) return o } }
  const estado = async (state, description) => { console.log(state, '·', description); if (!SIMULAR) await api(`statuses/${SHA}`, { state, context: 'Equipo por defecto', description: description.slice(0, 138), target_url: LINK }) }
  try {
    if (!/^[0-9a-f]{40}$/.test(SHA)) throw new Error('commit inválido')
    const prs = (await todo(`pulls?state=${SIMULAR ? 'all' : 'open'}`)).filter(p => p.head.sha === SHA && p.base.ref === 'main'); if (!prs.length) { console.log('ningún pull request abierto con ese commit'); process.exit(0) }
    const bad = []
    for (const pr of prs) {
      const F = await todo(`pulls/${pr.number}/files`), tocados = new Set(F.flatMap(f => [f.filename, f.previous_filename].filter(Boolean))); if (F.length >= 3000) bad.push('el pull request es demasiado grande para revisarlo entero')
      const cfg = await api(`contents/src/config.js?ref=${SHA}`).catch(() => null); bad.push(...revisarConfig(cfg ? Buffer.from(cfg.content, 'base64').toString('utf8') : ''))
      if (pr.user.login.toLowerCase() !== DUENO.toLowerCase()) { const P = protegidos(); for (const f of tocados) if (P.has(f) || f.startsWith('.github/')) bad.push(`${f}: sólo lo modifica ${DUENO}`) }
    }
    for (const m of bad) console.log(`::error::${m.replace(/[\r\n%]/g, ' ')}`)
    await estado(bad.length ? 'failure' : 'success', bad.length ? `${bad.length > 1 ? `${bad.length} problemas. ` : ''}${bad[0]}` : 'No cambia el equipo por defecto ni sus piezas'); process.exit(bad.length ? 1 : 0)
  } catch (e) { console.log(`::error::${e.message}`); await estado('error', 'No se pudo revisar: no aceptar hasta que pase').catch(() => { }); process.exit(1) }
}
