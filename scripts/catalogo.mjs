// Lee /modelos y /esquemas del disco
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'
import { COLECCIONES } from '../src/esquema.js'
export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function leer() {
  const cat = {}, esq = {}, err = []
  for (const [col, sch] of Object.entries(COLECCIONES)) {
    cat[col] = {}; esq[col] = JSON.parse(fs.readFileSync(path.join(RAIZ, 'esquemas', sch + '.schema.json'), 'utf8'))
    for (const f of fs.readdirSync(path.join(RAIZ, 'modelos', col)).sort()) {
      const r = `modelos/${col}/${f}`; if (!f.endsWith('.json')) { err.push([r, 'sólo van archivos .json']); continue }
      try { const o = JSON.parse(fs.readFileSync(path.join(RAIZ, r), 'utf8')), id = f.slice(0, -5); if (o?.id !== id) err.push([r, `"id" tiene que ser igual al nombre del archivo ("${id}")`]); cat[col][id] = o } catch (e) { err.push([r, 'no es un JSON válido: ' + e.message]) }
    }
  } return { cat, esq, err }
}
