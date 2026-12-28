// La PC sobre el motor de aire-cfd: arma el caso desde la configuración y agrega las mediciones de GPU y radiador.
import { Motor, pedirGPU, cfm } from 'aire-cfd'
import { CFM, GENERIC } from './config.js'
import { buildModel, buildGrid, rasterize } from './geometry.js'
export { cfm, pedirGPU as initGPU }
export const NODE_ORDER = ['gpu', 'cpu', 'cool', 'vrm', 'ram', 'ssd', 'board', 'psu']
const LENTOS = { psu: 8, board: 6, vrm: 3, ram: 3, ssd: 2 } // nodos secundarios: sólo cambia el transitorio

export class Solver extends Motor {
  get cfg() { return this._cfg } set cfg(c) { this._cfg = c }
  // iteraciones de presión: viven en la configuración, que la interfaz guarda y muestra
  get cg() { return this._cfg?.cg ?? 5 } set cg(v) { if (this._cfg) this._cfg.cg = v }
  build(cfg) {
    this.cfg = cfg; const model = buildModel(cfg), G = buildGrid(model), R = rasterize(model, G)
    this.model = model; return this.cargar({ celda: cfg.h, G, R, ...this.variables(R) })
  }
  // lo que cambia sin tocar la geometría
  variables(R) {
    const c = this.cfg, t = c.thermal
    return {
      ventiladores: this.model.fans.map((m, i) => { const f = R.fans[i].f = m.f = c.fans[m.key]; return { curva: f.curve ? f.curve.map(([q, p]) => [q * CFM, p]) : GENERIC.map(([q, p]) => [q * f.qmax * CFM, p * f.pmax]), rpm: f.rpm, rpmNominal: f.rpmNom } }),
      nodos: NODE_ORDER.map(k => ({ id: k, watts: k === 'cool' ? 0 : c.power[k], capacidad: t[k].C / (c.accel > 1 ? LENTOS[k] ?? 1 : 1), UA: t[k].UA, vref: t[k].vref, nat: t[k].nat, enlace: k === 'cpu' ? { a: 'cool', R: t.cool.R } : null })),
      ajustes: { ambiente: c.tamb, aceleracion: c.accel, turbulencia: c.turb, flotacion: c.buoy, cfl: c.cfl, dinamica: c.fanK },
    }
  }
  uploadParams() { Object.assign(this.caso, this.variables(this.R)); super.uploadParams() }
  digest(...a) {
    const o = super.digest(...a); if (o.bad) return o
    const g = Object.entries(o.ports).filter(([k]) => /^fan:gpu\d*$/.test(k)).map(x => x[1]), s = f => { const Q = g.reduce((a, x) => a + x.Qi, 0); return Q > 1e-6 ? g.reduce((a, x) => a + x.Qi * f(x), 0) / Q : null }
    o.gpu = { Q: g.reduce((a, x) => a + x.Q, 0), Tin: s(x => x.Ti ?? 0), Tout: o.ports.gpuOut?.Ti, prov: [0, 1, 2, 3, 4].map(i => s(x => x.prov[i])), recirc: s(x => x.marked), initial: s(x => x.initial), reentry: s(x => x.reentry), age: s(x => x.age) }
    const hi = o.ports.hxIn, ho = o.ports.hxOut, fw = hi?.Q >= 0; o.rad = { Tin: hi && ho ? (fw ? hi.Ti : ho.To) : null, Tout: hi && ho ? (fw ? ho.Ti : hi.To) : null, Q: hi?.Q }
    return o
  }
}
