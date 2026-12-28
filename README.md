# Aire 3D · CFD CM-W300

Simulador de flujo de aire y temperaturas. Navier-Stokes 3D en WebGPU, sin dependencias en tiempo de ejecución.

## Usarlo
En línea: https://nahuel404.github.io/aire-3d/ (usa la GPU de quien lo abre; en equipos modestos, agregá `#h=10`).

Local: abrí `index.html` con Chrome o Brave (doble clic). No necesita servidor ni internet.
`chrome://gpu` tiene que decir "WebGPU: Hardware accelerated". Para arrancar con otra malla: `index.html#h=10`.

## Compilarlo
```
npm install
npm run build     # genera index.html y dist/aire-3d-cfd.html
```

## Módulos
| Archivo | Responsabilidad |
|---|---|
| `src/config.js` | Datos editables, estimaciones y escenarios A–K |
| `src/geometry.js` | Modelo paramétrico, colisiones, malla graduada, rasterizado y coeficientes de chapas |
| `src/wgsl.js` | Núcleos WGSL: momento, presión, energía, trazadores, medición |
| `src/solver.js` | Orquestación, multimalla + gradiente conjugado, balances |
| `src/validate.js` | Pruebas, bancos de ventilador y ajuste de iteraciones |
| `src/render.js` | Render WebGPU sobre los mismos buffers |
| `src/ui.js`, `src/main.js`, `src/doc.js` | Interfaz, ciclo de la aplicación y documentación del modelo |

Se usa WebGPU directo en lugar de Three.js para dibujar desde los buffers del solver sin copiarlos.
La fuente JetBrains Mono se incluye con su licencia OFL en `fonts/LICENSE`.
