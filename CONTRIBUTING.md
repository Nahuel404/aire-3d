# Aportar a Aire 3D

Gracias por sumarte. No hace falta programar ni saber de fluidos: casi todo son archivos JSON con medidas.

## Qué querés hacer

| Quiero… | Cómo |
|---|---|
| **Mostrar mi PC** a alguien | Elegí tus piezas en [la app](https://nahuel404.github.io/aire-3d/) y usá `[COMPARTIR]`. El enlace lleva todo; no hay que subir nada |
| **Sumar mis temperaturas reales** | [Este formulario](https://github.com/Nahuel404/aire-3d/issues/new?template=medicion.yml), o un pull request. Es lo que más ayuda |
| **Sumar un gabinete o una pieza** | Un pull request con un archivo, como se explica abajo. Si no te llevás con GitHub, [pedilo acá](https://github.com/Nahuel404/aire-3d/issues/new?template=pieza.yml) |
| **Cambiar el código** | Abrí un issue primero si es algo grande |

## Sumar un gabinete o una pieza

1. En la app, armá algo parecido a lo tuyo y abrí `[EDITAR JSON]`.
2. Cambiá `id`, `nombre`, `autor` (tu usuario de GitHub) y las medidas. `[PROBAR EN 3D]` marca los errores y lo arma al instante.
3. Hacé un fork y guardá el archivo como `modelos/<carpeta>/<id>.json`.
4. Corré las pruebas y mandá el pull request:

```
npm install
npm run validar          # formato, repetidos y colisiones. No necesita placa de video
npm run probar -- <id>   # opcional: corre el solver con tu gabinete o equipo
```

**No tenés que subir tu PC completa.** Cada gabinete se prueba solo, con piezas genéricas.

No incluyas `index.html` en el pull request: se regenera al aceptarlo. GitHub corre las mismas pruebas y marca cada problema en su archivo.

### Nombres

- **`id`**: sale de marca y modelo, en minúsculas y con guiones: `fractal-north`, `noctua-nf-a12x25-pwm`. Es el nombre del archivo y no puede tener palabras que no estén en `nombre`.
- **`nombre`**: completo, como lo vende el fabricante. No puede repetirse.
- **`corto`** (gabinetes, GPU y CPU): lo que diría cualquiera, hasta 24 letras: `RTX 5070`, `Ryzen 5 5600XT`, `North`. Con eso la app arma el nombre de los equipos.
- **Antes de crear una pieza, buscá si ya está.** El control avisa si la tuya se parece mucho a otra. Dos versiones de la misma GPU con distinto disipador sí son piezas distintas.

## Regla estricta: el equipo por defecto no se cambia

El simulador abre por defecto con `cm-w300-rtx-5070`. Un pull request que cambie eso, o que modifique ese equipo, alguna de sus piezas o `.github/`, falla el control **Equipo por defecto** y no se acepta. ¿Querés corregir o variar una de esas piezas? Creá un archivo nuevo con otro `id`, o abrí un issue.

Para mostrar cualquier otro equipo ya abierto, usá `[COMPARTIR]` o, si está en el catálogo, `https://nahuel404.github.io/aire-3d/#equipo=<id>`.

## Dónde va cada cosa

| Carpeta | Qué describe |
|---|---|
| `gabinetes` | Medidas, paneles, perforados, chapas interiores y lugares para ventiladores |
| `placas` | Formato y posición del socket, la RAM, la ranura de la GPU y los disipadores |
| `gpus` | Tamaño, ventiladores, potencia y datos térmicos |
| `cpus` | Potencia y resistencia térmica |
| `refrigeracion` | AIO (`"tipo": "aio"`) o cooler de torre (`"tipo": "aire"`) |
| `ventiladores` | rpm, caudal, presión y, si la tenés, la curva real |
| `fuentes`, `memorias` | Medidas y ventilador; alto y largo |
| `equipos` | PCs con mediciones reales: qué piezas usan, a qué rpm y con qué potencias |

`esquemas/` define todos los campos. Con VS Code, el `"$schema"` de cada archivo te da autocompletado, descripciones y errores mientras escribís.

## Los ejes

Mirando el gabinete **desde el vidrio**, con la parte trasera a la izquierda. Todo en milímetros.

```
            Y ↑            techo
              ┌───────────────────────────────┐
              │                               │
     trasera  │        placa madre            │  frente
              │        (al fondo)             │
              │                               │
              └───────────────────────────────┘ → X
           (0,0,0)          piso

   X: de la trasera (0) al frente
   Y: de la base del gabinete (0) al techo. No incluye las patas
   Z: del lateral de chapa (0) hacia el vidrio, es decir, hacia vos
```

Si tu gabinete tiene el vidrio del otro lado, cargalo espejado: el flujo es el mismo.

Los rectángulos son `[mín1, mín2, máx1, máx2]` y los círculos `[centro1, centro2, radio]`, siempre en este orden de ejes:

| Panel o chapa | Eje 1 | Eje 2 |
|---|---|---|
| `frente`, `trasera`, tabique con `"eje": "x"` | Y | Z |
| `techo`, `piso`, tabique con `"eje": "y"` | X | Z |
| `lateral`, `vidrio`, tabique con `"eje": "z"` | X | Y |

## Gabinetes

```json
"dimensiones": {"profundidad": 430, "altura": 470, "ancho": 215, "patas": 20},
"paneles": {
  "techo": {
    "material": "chapa",
    "aberturas": [
      {"id": "techo", "nombre": "Techo perforado", "rect": [30, 60, 390, 205],
       "perforado": {"area": 0.5, "agujero": 3, "espesor": 0.8}, "filtro": true}
    ]
  }
}
```

- **`altura`** es la total con patas, como la publican los fabricantes.
- **`material`**: `chapa`, `vidrio` o `abierto` (sin panel).
- **`tabiques`** son las chapas interiores: la bandeja de la placa, el túnel de la fuente. Una abertura sin `perforado` es un hueco libre.
- **`placa.posicion`** es la esquina trasera inferior de la placa, sobre la bandeja.
- **`montajes`** son los lugares para ventiladores. Cada uno tiene su `panel`, los `centros` y, si admite radiador, la medida más grande. Con `deFabrica` se indica que el gabinete ya los trae.

**Cómo medir el área abierta.** Es el dato que más influye en los flujos pasivos. Sacale una foto de frente a la malla con una regla, contá los agujeros en un cuadrado de 5 × 5 cm y medí uno. Para agujeros redondos: `cantidad × 0,785 × diámetro² / 2500`; para cuadrados: `cantidad × lado² / 2500`.

## Ventiladores

`caudalMax` (CFM) y `presionMax` (Pa) son los de la hoja de datos, a `rpmNominal`. Las fichas suelen dar la presión en mmH₂O: multiplicá por 9,81. Si el fabricante publica el gráfico, sumá hasta 8 puntos `[CFM, Pa]` en `curva`. Es mucho mejor que la curva genérica.

## Equipos y mediciones reales

`modelos/equipos/` guarda **PCs con temperaturas medidas**. Sirven para saber cuánto se equivoca el simulador y corregirlo. Una PC sin medir se comparte con `[COMPARTIR]`, no se sube.

**Cómo medir:** dejá la PC 20 minutos en la misma carga y anotá los valores de HWiNFO y la temperatura de la habitación. Obligatorios: `autor`, `fecha`, `ambiente`, `gpuWatts` y `gpuTemp`.

```json
"mediciones": [
  {"autor": "tu-usuario", "fecha": "2026-12-28", "ambiente": 26, "gpuWatts": 248, "gpuTemp": 71, "gpuRpm": 1850,
   "cpuWatts": 58, "cpuTemp": 62, "notas": "Cyberpunk 2077, 20 minutos, HWiNFO"}
]
```

**Si tu equipo ya existe, sumá tu medición a ese archivo.** Dos equipos son el mismo si coinciden las piezas, la refrigeración y los ventiladores; no importan las rpm, las potencias ni los cables. El control rechaza los repetidos y te dice cuál es el original. En la app, `[EDITAR JSON]` → `equipos` ya te da el archivo que corresponde: el existente con un lugar para tu medición, o uno nuevo.

**El nombre no se escribe:** la app lo arma con las piezas, por ejemplo `CM-W300 · Ryzen 5 5600XT · RTX 5070 · AIO 240 lateral`. Si dos quedan iguales, agrega sola lo que los diferencia.

Para el equipo por defecto, mandá la medición por el formulario: ese archivo no se toca por pull request.

## Cables y mangueras

Van en el equipo, no en el gabinete, porque dependen de cómo armó la PC cada uno. **Son opcionales:** si no ponés `cables`, el simulador traza solo los de GPU, 24 pines y CPU hasta el hueco de la bandeja más cercano. Con `"cables": []` queda sin cables.

Para describir los tuyos alcanza con puntos y grosor:

```json
"cables": [
  {"nombre": "Cable GPU", "grosor": 4.5,
   "recorrido": [[132, 62, 246], [142, 9, 248], [250, 9, 224]]}
]
```

- **`recorrido`**: puntos `[x, y, z]` en milímetros, con los mismos ejes del gabinete. Se unen con una curva; con 3 a 6 puntos alcanza.
- **`grosor`**: el **radio** del mazo, en milímetros. Un cable de GPU ronda 4 a 5; el de 24 pines, 8.

De ahí salen el dibujo y cuánto frena el aire.

Para ubicar los puntos, abrí la app con tu equipo, activá `[CORTE X]`, `[CORTE Y]` y `[CORTE Z]` y mové los controles: el panel `16 SONDA` muestra las coordenadas donde se cruzan. Ahí la Y se mide desde el escritorio, así que **restale la altura de las patas**.

**Mangueras del AIO.** Funcionan parecido, en `mangueras`: una lista de puntos por manguera. Si no las ponés, se trazan solas.

```json
"mangueras": [
  [[91, 192, 148], [183, 264, 161], [302, 261, 40]],
  [[105, 192, 148], [183, 248, 161], [302, 235, 40]]
]
```

**Mazos sueltos (avanzado).** Para un manojo sin forma clara, como los cables amontonados detrás de la bandeja, usá una zona en lugar de un recorrido: `"caja"` con dos esquinas opuestas y `"arrastre"` con cuánto frena (25 a 35 es un mazo típico).

```json
{"nombre": "Cables detrás de la bandeja", "caja": [[152, 0, 25], [195, 157, 98]], "arrastre": 26}
```

Los cables no chocan con las piezas: si uno atraviesa la GPU, el control no lo marca. Miralo en 3D antes de mandarlo.

## Sé honesto con los datos

- **`estado`**: `medido` (con regla o instrumento), `ficha` (del fabricante, con el link en `fuentes`) o `estimado` si algún dato importante es una suposición. Un modelo estimado se acepta igual.
- **`notas`**: qué mediste, qué supusiste y con qué margen.
- No copies fotos, planos ni archivos 3D del fabricante. Las medidas sí se pueden usar.

## Cambios en el código

`src/geometry.js` arma cualquier gabinete desde el JSON y la física está en [aire-cfd](https://github.com/Nahuel404/aire-cfd), en otro repo. Si tu gabinete no se puede describir con el formato (GPU vertical, placa invertida, placa horizontal), abrí un issue antes: hay que ampliar el esquema. Al mandar un aporte aceptás que se publique con la licencia MIT del proyecto.
