// Equipos: nombre automático, detección de repetidos, equipos de prueba y enlaces para compartir. Sin interfaz ni física.
import { CAT, DEFECTO, clone, conPieza } from './config.js'

export const slug = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const orden = o => Object.keys(o).sort()

// Dos equipos son el mismo si coinciden piezas, refrigeración y ventiladores.
// No cuentan rpm, potencias, cables ni ajustes: eso cambia de una medición a otra.
export function firmaEquipo(e) {
  const r = e.refrigeracion
  return [e.gabinete, e.placa, e.cpu, e.gpu, e.fuente, e.memoria.modelo, e.memoria.cantidad, r.modelo, r.montaje ?? '', r.montaje ? r.sentido ?? 'sale' : '', ...orden(e.ventiladores).map(k => `${k}:${e.ventiladores[k].modelo}:${e.ventiladores[k].sentido}`)].join('|')
}

// ---------- Nombres ----------
const corto = (o, id) => o?.corto ?? o?.nombre ?? id
function refri(e, cat) { const r = cat.refrigeracion[e.refrigeracion.modelo], m = cat.gabinetes[e.gabinete]?.montajes.find(m => m.id === e.refrigeracion.montaje); return r?.tipo === 'aio' ? `AIO ${r.radiador.medida}${m ? ' ' + m.nombre.toLowerCase() : ''}` : 'cooler de aire' }
const vents = (e, cat) => { const g = cat.gabinetes[e.gabinete]; return (g?.montajes ?? []).filter(m => e.ventiladores[m.id]).map(m => `${m.nombre.toLowerCase()}${m.centros.length > 1 ? ' ×' + m.centros.length : ''} ${e.ventiladores[m.id].sentido}`).join(', ') || 'sin ventiladores' }
export const nombreBase = (e, cat = CAT) => [corto(cat.gabinetes[e.gabinete], e.gabinete), corto(cat.cpus[e.cpu], e.cpu), corto(cat.gpus[e.gpu], e.gpu), refri(e, cat)].join(' · ')
// Si varios comparten el nombre, se agrega sólo lo que los distingue
export function nombres(cat = CAT) {
  const N = {}, G = new Map(); for (const e of Object.values(cat.equipos)) { const b = nombreBase(e, cat); G.has(b) ? G.get(b).push(e) : G.set(b, [e]) }
  const q = (c, f) => e => cat[c][f(e)]?.nombre ?? f(e)
  const dif = [e => vents(e, cat), q('gpus', e => e.gpu), q('refrigeracion', e => e.refrigeracion.modelo), e => e.refrigeracion.montaje ? 'radiador ' + (e.refrigeracion.sentido ?? 'sale') : '', q('placas', e => e.placa), q('fuentes', e => e.fuente), e => `${e.memoria.cantidad} × ${cat.memorias[e.memoria.modelo]?.nombre ?? e.memoria.modelo}`, e => orden(e.ventiladores).map(k => cat.ventiladores[e.ventiladores[k].modelo]?.nombre ?? '').join(', ')]
  const partir = (L, base, i) => { if (L.length === 1) { N[L[0].id] = base; return } if (i >= dif.length) { L.forEach(e => { N[e.id] = `${base} · ${e.id}` }); return } const s = new Map(); for (const e of L) { const k = dif[i](e); s.has(k) ? s.get(k).push(e) : s.set(k, [e]) } if (s.size === 1) return partir(L, base, i + 1); for (const [k, x] of s) partir(x, k ? `${base} · ${k}` : base, i + 1) }
  for (const [b, L] of G) partir(L, b, 0); return N
}

// ---------- Buscador ----------
const plano = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function buscar(txt, filtros = {}, cat = CAT) {
  const N = nombres(cat), w = plano(txt).split(/\s+/).filter(Boolean)
  return Object.values(cat.equipos).filter(e => {
    const r = cat.refrigeracion[e.refrigeracion.modelo]; if (filtros.gpu && corto(cat.gpus[e.gpu], e.gpu) !== filtros.gpu || filtros.refri && r?.tipo !== filtros.refri || filtros.medidos && !e.mediciones?.length) return false
    const t = plano([N[e.id], e.id, e.autor, ...(e.mediciones ?? []).map(m => m.autor), ...['gabinetes:gabinete', 'placas:placa', 'cpus:cpu', 'gpus:gpu', 'fuentes:fuente'].map(k => { const [c, f] = k.split(':'); return cat[c][e[f]]?.nombre ?? '' }), r?.nombre ?? ''].join(' ')); return w.every(x => t.includes(x))
  }).map(e => ({ e, nombre: N[e.id] })).sort((a, b) => (b.e.id === DEFECTO) - (a.e.id === DEFECTO) || (b.e.mediciones?.length ?? 0) - (a.e.mediciones?.length ?? 0) || a.nombre.localeCompare(b.nombre, 'es'))
}

// ---------- Lo que hay en pantalla → equipo ----------
export function aEquipo(c) {
  const e = clone(c.eq), f = c.fans; delete e.mediciones; delete e.plantilla; delete e.nombre; e.ventiladores = {}
  for (const [k, v] of Object.entries(f)) if (v.mount && !v.rad && v.on) e.ventiladores[k] = { modelo: v.modelo, sentido: v.dir > 0 ? 'entra' : 'sale', rpm: v.rpm }
  const r = Object.values(f).find(v => v.rad) ?? f.cooler; e.refrigeracion.rpm = r.rpm; if (r.rad) e.refrigeracion.sentido = r.dir > 0 ? 'entra' : 'sale'
  const P = c.power; e.potencias = { gpu: P.gpu, cpu: P.cpu, vrm: P.vrm, ram: P.ram, ssd: P.ssd, placa: P.board, fuente: P.psu }; e.ajustes = { ...e.ajustes, gpuRpm: f.gpu.rpm }
  return e
}
export const mismo = (e, cat = CAT) => { const s = firmaEquipo(e); return Object.values(cat.equipos).find(x => firmaEquipo(x) === s) }
export const idSugerido = (e, cat = CAT) => { const b = slug([corto(cat.gabinetes[e.gabinete], e.gabinete), corto(cat.gpus[e.gpu], e.gpu), corto(cat.cpus[e.cpu], e.cpu)].join(' ')); let id = b, n = 2; while (cat.equipos[id]) id = `${b}-${n++}`; return id }

// ---------- Enlaces: la PC completa viaja en la dirección, sin servidor ----------
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), ub64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const pasar = async (u, T) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(T)).arrayBuffer())
export async function aEnlace(e) { const q = clone(e); delete q.$schema; delete q.id; delete q.autor; return b64(await pasar(new TextEncoder().encode(JSON.stringify(q)), new CompressionStream('deflate-raw'))) }
export async function deEnlace(t) { try { return await abrir(t) } catch (e) { throw new Error(/demasiado/.test(e.message) ? e.message : 'está incompleto o dañado') } }
async function abrir(t) {
  if (t.length > 6000) throw new Error('el enlace es demasiado largo')
  const s = new Blob([ub64(t)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); const L = []; let n = 0; for (;;) { const { done, value } = await s.read(); if (done) break; n += value.length; if (n > 60000) { s.cancel(); throw new Error('el enlace es demasiado grande') } L.push(value) }
  const q = JSON.parse(await new Blob(L).text()); delete q.mediciones; delete q.plantilla; return { $schema: '', ...q, id: 'compartido', autor: '' }
}

// ---------- Prueba de un gabinete con piezas genéricas ----------
// Busca la primera combinación genérica que entra. `errores(eq)` devuelve los choques de cada intento.
export function equipoDePrueba(g, errores, cat = CAT) {
  const placas = Object.values(cat.placas).filter(p => p.id.startsWith('generica-') && g.placa.formatos.includes(p.formato)).sort((a, b) => b.alto - a.alto), gpus = ['generica-3-ventiladores-320w', 'generica-2-ventiladores-200w'], refs = ['generica-aio-240', 'generica-torre-120', 'generica-perfil-bajo']
  let mejor = null; const base = { $schema: '', id: 'prueba', autor: '', cpu: 'generica-8-nucleos-120w', fuente: 'asus-prime-750w-gold', memoria: { modelo: 'corsair-vengeance-rgb-rs-ddr4', cantidad: 2 }, potencias: { gpu: 200, cpu: 90, vrm: 10, ram: 5, ssd: 5, placa: 8, fuente: 40 }, refrigeracion: { modelo: refs[1], rpm: 1300 }, ventiladores: {} }
  if (!placas.length) return { err: [`no hay una placa genérica para ${g.placa.formatos.join(', ')}`] }
  for (const gpu of gpus) for (const ref of refs) for (const p of placas) {
    let e; try { e = conPieza({ ...base, gabinete: g.id, placa: p.id, gpu }, 'gabinete', g.id, cat); e = conPieza(e, 'refrigeracion', ref, cat) } catch { continue }
    if (!Object.keys(e.ventiladores).length) { const m = g.montajes.find(m => m.id !== e.refrigeracion.montaje); if (m) e.ventiladores[m.id] = { modelo: m.sugerido ?? 'generico-120x25', sentido: 'entra', rpm: 1200 } }
    e.id = 'prueba'; const err = errores(e); if (!err.length) return { e, err: [] }; if (!mejor || err.length < mejor.err.length) mejor = { e, err }
  }
  return mejor ?? { err: ['ninguna combinación genérica se pudo armar'] }
}

// ---------- Piezas casi repetidas ----------
export function parecidas(col, o, L) {
  if (/^generic[oa]-/.test(o.id)) return []; const tk = t => new Set(slug(t).split('-').filter(x => !['msi', 'asus', 'geforce', 'gaming', 'de', 'mm', 'oc', 'v2'].includes(x))), a = tk(o.nombre), out = []
  for (const p of Object.values(L)) { if (p.id <= o.id || /^generic[oa]-/.test(p.id)) continue; const b = tk(p.nombre), i = [...a].filter(x => b.has(x)).length, j = i / (a.size + b.size - i), dims = ['largo', 'ancho', 'grosor', 'alto'].filter(k => k in o), igual = dims.length > 1 && dims.every(k => Math.abs(o[k] - p[k]) <= 2); if (j >= .8 || igual && j >= .5) out.push(p.id) }
  return out
}
