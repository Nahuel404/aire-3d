// Empaqueta código + catálogo en un único HTML autónomo: index.html (lo que publica GitHub Pages) y dist/
import { build } from 'esbuild'; import fs from 'node:fs'; import { createHash } from 'node:crypto'; import { leer } from './scripts/catalogo.mjs'
const { cat, esq, err } = leer(); if (err.length) { for (const [f, m] of err) console.error(`${f}: ${m}`); process.exit(1) }
const catalogo = { name: 'catalogo', setup(b) { b.onResolve({ filter: /^catalogo$/ }, () => ({ path: 'catalogo', namespace: 'cat' })); b.onLoad({ filter: /.*/, namespace: 'cat' }, () => ({ contents: `export const CATALOGO=${JSON.stringify(cat)};export const ESQUEMAS=${JSON.stringify(esq)};export const FIRMA=${JSON.stringify(createHash('sha1').update(JSON.stringify(cat)).digest('hex').slice(0, 10))}` })) } }
const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, write: false, format: 'iife', target: 'chrome113', charset: 'utf8', plugins: [catalogo] })
const font = (f, w) => fs.existsSync(f) ? `@font-face{font-family:'JetBrains Mono';font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(f).toString('base64')}) format('woff2')}` : ''
const js = r.outputFiles[0].text.replace(/<\/script/g, '<\\/script')
const html = fs.readFileSync('src/index.html', 'utf8').replace('/*FONT*/', () => font('fonts/JetBrainsMono-Regular.woff2', 400) + font('fonts/JetBrainsMono-Bold.woff2', 700)).replace('/*JS*/', () => js)
fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/aire-3d-cfd.html', html); fs.writeFileSync('index.html', html); console.log('index.html', (html.length / 1024).toFixed(0) + ' KB')
