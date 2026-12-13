# System 1 · piloto en CPU

Ollaya 0.18.0, ONNX FP32, cuatro hilos, Ryzen 5 7600X en WSL. Una corrida por variante, lotes de una ventana, pregunta `choice`. [Reproducción](README.md#comparación-en-cpu-linuxwsl). Los hashes del corpus normalizado son:

- `dev`: `fca6dc03053f5ae38789c04b3b932bdfc7c778cea0ca8ee4473e27a09c343262`
- `eval`: `02de124befc8de9f6d74a6090d8aafe1ddb223a72f80fb4662d440387f24f52f`

## Selección

En 108 ventanas de desarrollo, F1 de detección: Laya Multilingual 43,2 %, Decima Small 61,4 %, Base 71,3 % y Agent 71,9 %. Se eligió Agent por F1. Con reglas previas subió a 79,3 %. La diferencia entre Agent y Base fue de solo 0,6 puntos.

## Evaluación

72 ventanas nuevas, 36 positivas. Precisión y recall miden detección, no modalidad. p95 es la latencia caliente de inferencia; RSS es el pico muestreado de cliente y árbol del servidor.

| Variante | Precisión | Recall | F1 | FP | FN | p95 ms | RSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Reglas contextuales | — | 0 % | 0 % | 0 | 36 | — | — |
| Laya Multilingual | 71,4 % | 27,8 % | 40,0 % | 4 | 26 | 124 | 2039 |
| Decima Small | 51,1 % | 66,7 % | 57,8 % | 23 | 12 | 77 | 703 |
| Decima Base | 56,5 % | 97,2 % | 71,4 % | 27 | 1 | 243 | 1216 |
| Decima Agent | 53,2 % | 69,4 % | 60,2 % | 22 | 11 | 260 | 1217 |
| Reglas → Agent | 59,5 % | 69,4 % | 64,1 % | 17 | 11 | 220 | 1212 |
| Reglas → Base (exploratoria) | 63,6 % | 97,2 % | 76,9 % | 20 | 1 | 270 | 1213 |

La última fila se añadió **después** de ver la evaluación. Reproducir con `node benchmark/ollaya-cpu.mjs decima:base "$(command -v ollaya)" "$OLLAYA_MODELS" eval hybrid`. Requiere confirmación en datos nuevos.

## Lectura

- Las reglas solas se abstuvieron 63 veces y devolvieron 9 negativos. En el híbrido evitaron 9 de 72 inferencias y 7 falsos positivos de Base.
- Reglas → Base detectó 12/12 positivos en español, 12/12 en inglés y 11/12 mixtos. Perdió `mix-37`, una corrección sobre polling. Acertó la modalidad exacta en 42/72 ventanas: confundió 9 decisiones explícitas con tentativas y propuso 20 tentativas sin respaldo. Ningún falso positivo se clasificó como explícito en esta muestra.
- Siguiente experimento: calibrar las tentativas y evaluar correcciones bilingües en conversaciones independientes. Mantener las sugerencias en modo sombra. No se midió ahorro de tokens contra A1 ni recall crítico; el corpus es sintético y no acredita uso automático.

## Fase 2.5 · Decima Base en sombra

**Avanzar con System 1 como parte central del flujo.** La limitación es de Decima Base para decidir por sí solo qué admitir o descartar. En la prueba nueva se difirieron dos propuestas incorrectas sin pérdidas adicionales, pero la carga conjunta siguió en 41 ventanas y se perdieron cuatro decisiones críticas. [Reproducción](README.md#fase-25). Mismo entorno del piloto, Node 24.23.0.

En `dev`, reglas → Base `choice` obtuvo F1 80,3 %, 22 FP (19 tentativas), 3 FN y p95 caliente 255 ms. `binary` a 0,5 obtuvo 1 FP, 19 FN y 711 ms. Se eligió `choice` por recall y latencia. Se ajustó en `calibration` y se fijó antes de crear `final`: diferir solo tentativas del modelo con puntuación tentativa <0,55 y explícita <0,20. La segunda condición conserva correcciones como `es-horno`, que el primer umbral por sí solo perdería. Es una heurística exploratoria; no se recalibraron probabilidades ni se cambiaron las reglas.

| Partición | Propuestas | FP | FN | Abstenciones | Aciertos exactos | Llamadas | Fría / p50 / p95 ms | RSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| dev | 73→69 | 22→20 | 3→5 | 6→10 | 73→72 | 74 | 4412 / 215 / 255 | 1213 |
| calibration | 30→28 | 9→7 | 3→3 | 1→3 | 34→34 | 39 | 3364 / 207 / 255 | 1206 |
| final | 38→36 | 14→12 | 6→6 | 3→5 | 38→38 | 49 | 3395 / 208 / 230 | 1207 |
| eval histórico | 55→50 | 20→16 | 1→2 | 0→5 | 42→42 | 63 | 3156 / 230 / 294 | 1214 |

Antes → después sobre una sola corrida por partición. p50/p95 calientes, sin incluir el análisis offline. `eval` reproduce el piloto sin calibrar y solo mide regresión: se difirió también `en-37`. En `dev` se perdieron adicionalmente `es-32` y `en-33`. Hashes SHA-256 normalizados:

- `calibration`: `db621c0e7764abf911bed847e372d832ca8f27329058e036ba5ca31c5fa64f41`
- `final`: `a6c2a779d65fd4aadc424cdddf78b8fc258cdfcdfe9e68898ca69882297d9259`

### Prueba final

| Idioma | FP | Detectadas | Críticas (IC 95 % Wilson) | Abstenciones | Inferencias | Brier / ECE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Español | 4→2 | 7/10 | 3/5 (23–88 %) | 2→4 | 16 | 0,215 / 0,175 |
| Inglés | 5→5 | 10/10 | 5/5 (57–100 %) | 1→1 | 16 | 0,239 / 0,175 |
| Mixto | 5→5 | 7/10 | 3/5 (23–88 %) | 0→0 | 17 | 0,248 / 0,253 |

La precisión pasó de 63,2 % a 66,7 % (IC final 50–80 %); recall 80 % (63–90 %). Solo cambiaron `es-guantes` y `es-sorteo`. El sistema acertó 13/18 explícitas y 11/12 tentativas; quedaron 10 falsos positivos tentativos y 2 explícitos. Las abstenciones cuentan como errores de modalidad. Brier y ECE usan `1 − p(none)` solo en inferencias, cinco intervalos de ancho 0,2 para ECE, curvas en `original.*.reliability.bins`. Las muestras son pequeñas y de un solo autor; estas puntuaciones no acreditan probabilidades fiables.

`es-anonimato` quedó en abstención por reglas. Base marcó como negativas `es-subasta` y las correcciones críticas `mixed-export` y `mixed-roof`, además de `es-voces` y `mixed-boots`. Priorizar la revisión de estas rutas con nuevos casos y doble anotación. No se sostiene el 95 % crítico por idioma ni se midió ahorro contra A1. Mantener las dudas visibles y sin admisión automática.
