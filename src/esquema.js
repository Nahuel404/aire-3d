// Valida un JSON contra los esquemas de /esquemas. Lo usan la app, `npm run validar` y el control de los pull requests.
// Implementa el subconjunto de JSON Schema que usan esos archivos; las reglas viven sólo en los esquemas.
import { DEFECTO } from './config.js'
import { slug } from './equipos.js'
const tipo = v => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
const NOM = { object: 'un objeto {}', array: 'una lista []', string: 'un texto', number: 'un número', integer: 'un entero', boolean: 'true o false' }
export function validarEsquema(v, s, raiz = s, ruta = '') {
  const e = [], en = ruta || 'el archivo'
  if (s.$ref) return validarEsquema(v, raiz.$defs[s.$ref.split('/').pop()], raiz, ruta)
  if (s.type) { const t = tipo(v), ok = s.type === 'integer' ? Number.isInteger(v) : s.type === 'number' ? t === 'number' && Number.isFinite(v) : t === s.type; if (!ok) return [`${en}: tiene que ser ${NOM[s.type]}`] }
  if (s.enum && !s.enum.includes(v)) e.push(`${en}: "${v}" no vale; opciones: ${s.enum.join(', ')}`)
  if (typeof v === 'number') { if (v < s.minimum) e.push(`${en}: ${v} es menor que el mínimo (${s.minimum})`); if (v > s.maximum) e.push(`${en}: ${v} supera el máximo (${s.maximum})`) }
  if (typeof v === 'string') { if (s.pattern && !new RegExp(s.pattern).test(v)) e.push(`${en}: "${v}" no tiene el formato esperado`); if (v.length < (s.minLength ?? 0)) e.push(`${en}: es demasiado corto`); if (v.length > (s.maxLength ?? 1e9)) e.push(`${en}: supera los ${s.maxLength} caracteres`) }
  if (Array.isArray(v)) { if (v.length < (s.minItems ?? 0)) e.push(`${en}: necesita al menos ${s.minItems} elementos`); if (v.length > (s.maxItems ?? 1e9)) e.push(`${en}: admite hasta ${s.maxItems} elementos`); if (s.items) v.forEach((x, i) => e.push(...validarEsquema(x, s.items, raiz, `${ruta}[${i}]`))) }
  if (tipo(v) === 'object') {
    for (const k of s.required ?? []) if (!Object.hasOwn(v, k)) e.push(`${en}: falta "${k}"`)
    for (const [k, x] of Object.entries(v)) { const p = s.properties && Object.hasOwn(s.properties, k) ? s.properties[k] : null, r = ruta ? `${ruta}.${k}` : k; if (p) e.push(...validarEsquema(x, p, raiz, r)); else if (s.additionalProperties === false) e.push(`${en}: "${k}" no existe en el formato`); else if (typeof s.additionalProperties === 'object') e.push(...validarEsquema(x, s.additionalProperties, raiz, r)) }
  }
  if (s.oneOf) { const ok = s.oneOf.filter(q => !validarEsquema(v, q, raiz, ruta).length).length; if (ok !== 1) e.push(`${en}: tiene que llevar ${s.oneOf.map(q => (q.required ?? []).map(k => `"${k}"`).join(' y ')).join(', o bien ')}${ok ? ', no ambos' : ''}`) }
  return e
}
export const COLECCIONES = { gabinetes: 'gabinete', placas: 'placa', cpus: 'cpu', gpus: 'gpu', memorias: 'memoria', refrigeracion: 'refrigeracion', ventiladores: 'ventilador', fuentes: 'fuente', equipos: 'equipo' }

// Reglas que un esquema no puede expresar
// `repo`: reglas que sólo importan para sumar algo al catálogo, no para probar en la app
export function reglas(col, o, cat, repo = false) {
  const e = [], hay = (c, id, q) => { if (!cat[c]?.[id]) e.push(`${q}: no existe "${id}" en modelos/${c}`) }
  const curva = (c, q) => c?.forEach((p, i) => { if (i && (p[0] <= c[i - 1][0] || p[1] > c[i - 1][1])) e.push(`${q}: el caudal tiene que aumentar y la presión no puede subir (punto ${i + 1})`) })
  if (o.estado === 'ficha' && !o.fuentes?.length) e.push('estado "ficha": agregá en "fuentes" el link a la hoja de datos')
  if (o.potencia && o.potencia.tipica > o.potencia.maxima) e.push('potencia: la típica supera a la máxima')
  if (col === 'ventiladores') curva(o.curva, 'curva'); if (o.ventiladores?.curva) curva(o.ventiladores.curva, 'ventiladores.curva'); if (o.ventilador?.curva) curva(o.ventilador.curva, 'ventilador.curva')
  if (col === 'refrigeracion') { hay('ventiladores', o.ventilador, 'ventilador'); if (o.tipo === 'aio' && !o.radiador || o.tipo === 'aire' && !o.torre) e.push(`tipo "${o.tipo}": ${o.tipo === 'aio' ? 'lleva "radiador" y "bloque"' : 'lleva "torre"'}`) }
  if (col === 'gabinetes') {
    const d = o.dimensiones, B = d.altura - d.patas, T = { frente: [B, d.ancho], trasera: [B, d.ancho], techo: [d.profundidad, d.ancho], piso: [d.profundidad, d.ancho], lateral: [d.profundidad, B], vidrio: [d.profundidad, B] }, ids = new Set()
    const uno = (id, q) => { if (ids.has(id)) e.push(`${q}: el id "${id}" está repetido`); ids.add(id) }
    const ab = (a, [m, n], q, x0 = 0, y0 = 0) => { uno(a.id, q); const r = a.rect ?? [a.circulo[0] - a.circulo[2], a.circulo[1] - a.circulo[2], a.circulo[0] + a.circulo[2], a.circulo[1] + a.circulo[2]]; if (r[0] >= r[2] || r[1] >= r[3]) e.push(`${q}.${a.id}: el mínimo tiene que ser menor que el máximo`); if (r[0] < x0 || r[1] < y0 || r[2] > m || r[3] > n) e.push(`${q}.${a.id}: se sale de la chapa (${x0}–${m} × ${y0}–${n} mm)`) }
    for (const [k, p] of Object.entries(o.paneles)) for (const a of p.aberturas ?? []) { ab(a, T[k], `paneles.${k}`); if (!a.perforado) e.push(`paneles.${k}.${a.id}: falta "perforado" (si es un hueco libre, usá area 1)`) }
    const full = { x: [B, d.ancho], y: [d.profundidad, d.ancho], z: [d.profundidad, B] }, L = { x: d.profundidad, y: B, z: d.ancho }
    for (const t of o.tabiques ?? []) { uno(t.id, 'tabiques'); const [m, n] = full[t.eje]; if (t.posicion <= 0 || t.posicion >= L[t.eje]) e.push(`tabiques.${t.id}: la posición queda fuera del gabinete`); if (t.rect[2] > m || t.rect[3] > n || t.rect[0] < 0 || t.rect[1] < 0) e.push(`tabiques.${t.id}: excede el gabinete (${m} × ${n} mm)`); for (const a of t.aberturas ?? []) ab(a, [t.rect[2], t.rect[3]], `tabiques.${t.id}`, t.rect[0], t.rect[1]) }
    const mi = new Set(); for (const m of o.montajes) {
      if (mi.has(m.id) || ['gpu', 'fuente', 'cooler'].includes(m.id) || /\d$/.test(m.id)) e.push(`montajes.${m.id}: id repetido, reservado o terminado en número`); mi.add(m.id); if (m.sugerido) hay('ventiladores', m.sugerido, `montajes.${m.id}`)
      const [a, b] = T[m.panel], h = m.tamano / 2; for (const c of m.centros) if (c[0] - h < 0 || c[1] - h < 0 || c[0] + h > a || c[1] + h > b) e.push(`montajes.${m.id}: el ventilador en [${c}] se sale del panel (${a} × ${b} mm)`)
      if (!(o.paneles[m.panel].aberturas ?? []).length && o.paneles[m.panel].material !== 'abierto') e.push(`montajes.${m.id}: el panel "${m.panel}" no tiene aberturas, el ventilador soplaría contra la chapa`)
    }
  }
  if (repo && col === 'equipos') {
    if (o.plantilla && !/^generic[oa]-/.test(o.gabinete)) e.push('"plantilla" es sólo para equipos con gabinete genérico')
    if (!o.plantilla && !o.mediciones?.length && o.id !== DEFECTO) e.push('falta "mediciones": al catálogo van equipos con temperaturas reales. Para mostrar tu PC sin medir, usá [COMPARTIR] en la app')
  }
  if (repo && [o.autor, ...(o.mediciones ?? []).map(m => m.autor)].includes('tu-usuario')) e.push('cambiá "tu-usuario" por tu usuario de GitHub')
  if (repo && col !== 'equipos' && !/^generic[oa]-/.test(o.id)) { const t = new Set(slug(o.nombre).split('-')); const x = o.id.split('-').filter(k => !t.has(k)); if (x.length) e.push(`el id tiene que salir del nombre: sobra "${x.join('", "')}". Sugerido: ${slug(o.nombre)}`) }
  if (col === 'equipos') {
    for (const [c, k] of [['gabinetes', 'gabinete'], ['placas', 'placa'], ['cpus', 'cpu'], ['gpus', 'gpu'], ['fuentes', 'fuente']]) hay(c, o[k], k); hay('memorias', o.memoria.modelo, 'memoria'); hay('refrigeracion', o.refrigeracion.modelo, 'refrigeracion')
    for (const k of o.cables ?? []) { if (!k.caja !== !k.arrastre) e.push(`cables "${k.nombre}": "caja" y "arrastre" van juntos`); if (!k.caja && !(k.recorrido && k.grosor)) e.push(`cables "${k.nombre}": necesita "recorrido" y "grosor"`) }
    const gd = cat.gabinetes?.[o.gabinete]?.dimensiones; if (gd) for (const [n, L] of [...(o.cables ?? []).map(k => [`cables "${k.nombre}"`, [...(k.recorrido ?? []), ...(k.caja ?? [])]]), ...(o.mangueras ?? []).map((h, i) => [`mangueras[${i}]`, h])]) for (const p of L) if (p[0] < 0 || p[1] < 0 || p[2] < 0 || p[0] > gd.profundidad || p[1] > gd.altura - gd.patas || p[2] > gd.ancho) e.push(`${n}: el punto [${p}] queda fuera del gabinete`)
    const g = cat.gabinetes?.[o.gabinete], r = cat.refrigeracion?.[o.refrigeracion.modelo]; if (g) for (const [k, v] of Object.entries(o.ventiladores)) { if (!g.montajes.some(m => m.id === k)) e.push(`ventiladores: "${k}" no es un montaje de ${o.gabinete} (tiene: ${g.montajes.map(m => m.id).join(', ')})`); hay('ventiladores', v.modelo, `ventiladores.${k}`) }
    if (g && r?.tipo === 'aio') { const m = g.montajes.find(m => m.id === o.refrigeracion.montaje); if (!m) e.push('refrigeracion.montaje: indicá en qué montaje va el radiador'); else { if (!(m.radiador >= r.radiador.medida)) e.push(`refrigeracion: "${m.id}" no admite un radiador de ${r.radiador.medida} mm`); if (o.ventiladores[m.id]) e.push(`ventiladores.${m.id}: ese lugar lo ocupa el radiador, que ya trae los suyos`) } }
  }
  return e
}
