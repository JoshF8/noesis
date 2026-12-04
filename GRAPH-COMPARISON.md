# LadybugDB y Grafeo como proyección de Noesis

Prueba exploratoria en WSL x64, con Node 24.23.0. Los dos worktrees usan el mismo SQLite canónico y el mismo flujo de proyección y lectura, con LadybugDB 0.23.1 y Grafeo 0.6.3. El corpus sintético tiene 50 o 500 temas y cinco versiones por tema. Se verifican la reconstrucción desde SQLite, la lectura tras reabrir el archivo, el estado `stale` y el reprocesamiento de la proyección. El flujo vertical de recuperación ante un fallo de escritura se comprueba con `npm test`.

```sh
npm ci
npm test
node compare-graph.mjs /tmp/opencode
```

El directorio indicado debe existir; el corredor crea y limpia un subdirectorio temporal. Los JSON `comparison-ladybug.json` y `comparison-grafeo.json` se generaron en sus respectivos worktrees, uno a la vez. La latencia de actualización empieza tras el commit canónico y termina cuando la proyección quedó persistida; la lectura incluye reabrir el motor y recorrer el historial que expone Noesis. El p95 de siete muestras equivale al mayor tiempo observado, y el RSS es el pico de todo el proceso.

| 2.500 versiones | LadybugDB | Grafeo |
| --- | ---: | ---: |
| Actualización, p95 (ms) | 904 | 559 |
| Lectura, p95 (ms) | 13,7 | 3,5 |
| Reconstrucción (ms) | 1.405 | 582 |
| Archivo de proyección (MiB) | 7,98 | 0,125 |
| Pico de RSS (MiB) | 180 | 98 |

El cambio de proyección conserva SQLite y reconstruye `graph.grafeo` al ejecutar `noesis process` si el archivo aún no existe. La proyección anterior `graph.lbug` se conserva. Se mantienen pendientes las pruebas con cargas mayores y un cierre abrupto justo después del commit del grafo y antes de confirmar el progreso en SQLite. Los tiempos incluyen las implementaciones concretas de ambos adaptadores y no aíslan el rendimiento del motor.

## Portabilidad de Grafeo

- **Windows x64 nativo, Node 24.23.0:** `npm ci`, `doctor` y las ocho pruebas pasaron. El corredor reprodujo la persistencia, reapertura, lectura y reconstrucción. Con 2.500 versiones, la actualización dio 228 ms p95, la lectura 11,6 ms p95 y la reconstrucción 248 ms. Esta corrida no compara el rendimiento con LadybugDB en Windows.
- **macOS 15 Intel, Node 24.23.0:** las ocho pruebas y el corredor pasaron en [GitHub Actions](https://github.com/JoshF8/noesis/actions/runs/47371367676/job/145174821195). Con 2.500 versiones, actualización 2.106 ms p95, lectura 68,2 ms p95 y reconstrucción 2.074 ms. La actualización en ese runner superó el objetivo preliminar de 1 segundo; esta corrida no incluye LadybugDB en el mismo runner.
- **macOS 15 Apple Silicon, Node 24.23.0:** las ocho pruebas y el corredor pasaron en el [segundo intento](https://github.com/JoshF8/noesis/actions/runs/47371367676/job/145185027158). Con 2.500 versiones, actualización 445 ms p95, lectura 6,8 ms p95 y reconstrucción 454 ms. Esta corrida no incluye LadybugDB en el mismo runner.
