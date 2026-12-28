// Empaqueta todo en un único HTML autónomo: dist/aire-3d-cfd.html
import { build } from 'esbuild'; import fs from 'node:fs'
const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, write: false, format: 'iife', target: 'chrome113', charset: 'utf8' })
const font = (f, w) => fs.existsSync(f) ? `@font-face{font-family:'JetBrains Mono';font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(f).toString('base64')}) format('woff2')}` : ''
const js = r.outputFiles[0].text.replace(/<\/script/g, '<\\/script')
const html = fs.readFileSync('src/index.html', 'utf8').replace('/*FONT*/', () => font('fonts/JetBrainsMono-Regular.woff2', 400) + font('fonts/JetBrainsMono-Bold.woff2', 700)).replace('/*JS*/', () => js)
fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/aire-3d-cfd.html', html); fs.writeFileSync('index.html', html); // index.html es lo que publica GitHub Pages
 console.log('dist/aire-3d-cfd.html', (html.length / 1024).toFixed(0) + ' KB')
