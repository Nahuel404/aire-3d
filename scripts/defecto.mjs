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
// En GitHub: corre la copia de main y sólo LEE el pull request por la API; nunca ejecuta su código
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { REPO, PR, DUENO, GH_TOKEN } = process.env, api = async p => { const r = await fetch('https://api.github.com/' + p, { headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' } }); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json() }
  const pr = await api(`repos/${REPO}/pulls/${+PR}`), bad = [], tocados = []
  for (let n = 1; ; n++) { const L = await api(`repos/${REPO}/pulls/${+PR}/files?per_page=100&page=${n}`); for (const f of L) tocados.push(f.filename, ...(f.previous_filename ? [f.previous_filename] : [])); if (L.length < 100) break }
  if (tocados.length >= 3000) bad.push('el pull request es demasiado grande para revisarlo entero')
  const cfg = await api(`repos/${REPO}/contents/src/config.js?ref=refs/pull/${+PR}/head`).catch(() => null); bad.push(...revisarConfig(cfg ? Buffer.from(cfg.content, 'base64').toString('utf8') : ''))
  if (pr.user.login.toLowerCase() !== DUENO.toLowerCase()) { const P = protegidos(); for (const f of new Set(tocados)) if (P.has(f)) bad.push(`${f}: es parte del equipo por defecto y sólo lo modifica ${DUENO}. Si querés una variante, creá un archivo nuevo con otro id`) }
  for (const m of bad) console.log(`::error::${m.replace(/[\r\n%]/g, ' ')}`); console.log(bad.length ? 'FALLA' : 'PASA: el equipo por defecto no cambia'); process.exit(bad.length ? 1 : 0)
}
