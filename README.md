# Aire 3D

Simulador CFD del flujo de aire y las temperaturas dentro del gabinete de una PC. Resuelve Navier-Stokes 3D en tu placa de video con WebGPU, en el navegador.

**[Abrir el simulador](https://nahuel404.github.io/aire-3d/)** · Chrome o Brave de escritorio. En equipos modestos: [malla liviana](https://nahuel404.github.io/aire-3d/#h=10)

- Partículas, líneas de corriente, cortes, presión, recirculación y procedencia del aire, todo sobre el campo calculado.
- Ventiladores con curva presión-caudal, chapas y filtros como medios porosos, radiadores, coolers de torre y nodos térmicos.
- Catálogo de gabinetes y componentes en JSON, abierto a aportes.

## Tu PC

- **Simularla y compartirla:** elegí tus piezas y usá `[COMPARTIR]`. No hay que subir nada.
- **¿Falta tu gabinete o una pieza?** Se suma con un archivo JSON, sin programar.
- **¿Mediste temperaturas?** Es el aporte más valioso: permite saber cuánto se equivoca el simulador.

Todo está explicado en **[CONTRIBUTING.md](CONTRIBUTING.md)**.

## Qué tan confiable es

Sirve para **comparar configuraciones** entre sí. Los valores absolutos dependen de datos que muchas veces son estimados: curvas de ventiladores, área abierta de las mallas, disipadores. Cada modelo dice en `estado` y `notas` de dónde salen los suyos, y la app explica las simplificaciones en `[MODELO E INCERTIDUMBRE]`.

## Desarrollo

```
npm install
npm run validar   # modelos: formato, repetidos, colisiones
npm run build     # genera index.html y dist/aire-3d-cfd.html
npm run probar    # solver real por equipo; en Linux sin placa necesita mesa-vulkan-drivers
```

| Archivo | Responsabilidad |
|---|---|
| `modelos/`, `esquemas/` | Catálogo y su formato |
| `src/config.js`, `src/esquema.js` | Arma la configuración desde el catálogo; validación |
| `src/equipos.js` | Nombres, repetidos, buscador y enlaces |
| `src/geometry.js` | Las piezas de una PC: geometría, colisiones y raster |
| `src/solver.js` | Conecta la PC con el motor [aire-cfd](https://github.com/Nahuel404/aire-cfd), donde está la física |
| `src/validate.js` | Pruebas de física dentro de la app |
| `src/render.js` | Render WebGPU sobre los mismos buffers del solver |
| `src/ui.js`, `src/main.js`, `src/doc.js` | Interfaz, ciclo de la aplicación y documentación del modelo |

## Licencia

[MIT](LICENSE). JetBrains Mono se incluye con su licencia OFL en `fonts/LICENSE`. El proyecto no está afiliado a los fabricantes mencionados.
