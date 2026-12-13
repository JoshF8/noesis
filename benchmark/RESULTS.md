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
