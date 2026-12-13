# Protocolo de validación

Estos criterios son propuestas previas a la medición. `npm test` cubre el diagnóstico y la primera ruta vertical con datos sintéticos; se hizo además una [prueba en OpenCode real con proveedor simulado](../integrations/opencode/README.md). No se ha entrenado ni ejecutado ningún modelo para extracción.

## System 1

**Pregunta principal:** con el mismo corpus y política de admisión, ¿se conserva el conocimiento importante con menos inferencia generativa que usando reglas y lotes? Evaluar primero detección de fragmentos útiles y distinción de modalidad; después, pares de duplicados, contradicciones candidatas y relaciones. La calidad del grafo y de la recuperación se verifica por separado.

El [comparador en modo sombra](../benchmark/README.md) separa el efecto del contexto del cambio de clasificador. Las reglas no consumen tokens de inferencia. El ahorro se medirá contra A1.

### Corpus y referencia

1. Preparar un piloto sintético/representativo de 180 ventanas, estratificadas por español, inglés y mezcla, y por dominio (investigación/estudios, ventas, técnica y tareas personales). Cubrir ruido, decisiones explícitas e implícitas, propuestas del asistente sin respuesta o con aprobación explícita, negación, correcciones, cambios retroactivos, fechas, planes, hipótesis, duplicados y contradicciones falsas. Incluir conversaciones y documentos, especialmente reuniones y notas.
2. Etiquetar a nivel de fragmento y de afirmación: relevancia, criticidad, categoría, cita, scope y estado/vigencia; para pares, relación y suficiente evidencia. Dos revisores en una muestra estratificada, adjudicación de desacuerdos, guía versionada y medición de acuerdo. El LLM es un comparador, no el anotador definitivo.
3. Separar desarrollo, calibración y prueba por conversación y fuente; mantener sujetos compartidos o paráfrasis en la misma partición. Ampliar la prueba retenida hasta que haya suficientes positivos críticos por idioma para interpretar los intervalos. Si una franja tiene poca muestra, no habilitar decisiones automáticas para ella. Corpus público sintético; pruebas privadas representativas solo con permiso y procesamiento local. La comparación remota usa el corpus público o material expresamente aprobado.

### Corridas comparables

| Variante | Flujo |
| --- | --- |
| A0 | Reglas, procesamiento por lotes y revisión explícita de ambiguos; cero LLM. |
| A1 | Mismas reglas y lotes; ambigüedad al mismo harness con presupuestos fijos. Baseline para calcular ahorro de tokens. |
| B | Reglas → System 1 → mismo harness solo después de abstención o ambigüedad según política. Comparar también con B sin escalado para conocer cobertura y carga de revisión. |
| C | Harness con el mismo texto permitido tras quitar ruido obvio; estimación de calidad alcanzable, con salida tipada y evidencia. |

Primera ronda: Decima Small, Base y Agent y Laya Multilingual; segunda ronda condicional: Kev 0.8B y Strands Qwen 2B. Comparar primero usando un runtime local cuando cubra esos checkpoints. Usar una variante de cuantización por candidato solo después de medir la de referencia y volver a calibrarla. Fijar versiones, hashes de datos/pesos, runtime, hilos, CPU/RAM, presupuesto, plantillas, selección de lotes y semillas cuando existan. Registrar bajo licencia y por separado la disponibilidad de pesos, cuantización, permisos de uso y mantenimiento.

### Métricas y puerta de adopción

- Precisión, recall, F1 por clase/idioma/dominio, falsos negativos críticos por caso, pares incorrectamente vinculados, precisión de cita y tasa de abstención. Reportar métricas macro y por franja con intervalos de confianza por conversación. Medir tanto por fragmento como por afirmación para detectar pérdidas por segmentación.
- Calibración por tarea e idioma (Brier, ECE y curvas de confiabilidad), curvas cobertura/error y fiabilidad de umbrales. Si la puntuación no es una probabilidad usable, documentar la limitación y abstenerse de usarla como tal.
- CPU: p50/p95 de latencia fría y caliente y por tamaño de lote, throughput, RSS pico del conjunto proceso + runtime + hijos y tamaño de descarga. Probar con CPU en WSL y al menos otro destino antes de declarar soporte. Reportar token de entrada/salida, tokens de retry y recuperación, llamadas, caché/cuota y coste si el harness los expone; marcar estimaciones como tales. Comparar A1 y B sobre idénticos casos: ahorro neto = tokens A1 menos tokens B. Registrar carga de revisión y trabajo diferido; una reducción por descartar positivos no cuenta.
- Umbral preliminar para habilitar un proveedor optativo: recall crítico ≥95% en cada idioma y no más de 2 puntos porcentuales por debajo de A1 en cada franja con muestra suficiente, sin ocultar casos frágiles; ≥25% de ahorro neto frente a A1 con calidad comparable; p95 caliente ≤500 ms por ventana de hasta 512 tokens en lote unitario y RSS pico ≤1.5 GiB en CPU de referencia. Reportar incertidumbre: si el piloto no permite sostener la decisión, ampliar el conjunto. Fijar umbrales en calibración antes de abrir el conjunto retenido.
- Al inicio, System 1 solo prioriza/anota candidatos. Todo descarte semántico requiere evidencia adicional de seguridad de recall y una política explícita, con muestreo de negativos. Incluso con un proveedor aprobado, un resultado dudoso queda pendiente/visible y el núcleo continúa sin modelo si este falta.

## Almacenamiento y recuperación

- Generar corpus sintéticos de 10k, 100k y 1M claims/versiones, aristas de distribución sesgada (hubs, ciclos y componentes desconectados), varios ámbitos y evidencia ausente o retirada. Publicar generador, semilla, consultas y condiciones de medición cuando se implemente.
- Medir por separado búsquedas FTS (`decisión`/`decision`, inglés y mezcla), detalle histórico con evidencia, expansión de 1–2 saltos y lotes con alta tasa de duplicados. Medir p50/p95, tamaño de DB/WAL, bloqueo, arranque, reconstrucción, backup/restore y memoria. Como referencia inicial: a 100k, p95 en caliente ≤150 ms para búsqueda y ≤200 ms para expansión de hasta 50 nodos en CPU local, con capturas concurrentes. Fijar equipo, carga y umbrales antes de la corrida reproducible.
- Inyectar cierre entre reserva y aplicación, duplicación y desorden de señales, carrera de dos escritores, vencimiento de lease, ausencia de fuente, disco lleno, cursor inválido, falta de FTS y migración/restore. Verificar que no se lea fuera de las fuentes autorizadas ni se produzcan escrituras dobles o falsos éxitos; reintentar y reconciliar con evidencia.
- Medir la proyección de grafo de extremo a extremo: ingestión, proyección, recorrido, desfase y restauración. La [comparación inicial](../GRAPH-COMPARISON.md) registra los resultados por plataforma. Objetivo inicial: p95 inferior a un segundo entre commit canónico y disponibilidad de una actualización individual en el grafo, con el proceso abierto. Probar cierres entre commit y proyección y entre proyección y confirmación de progreso; al recuperarse no deben quedar aristas duplicadas ni aparecer relaciones atrasadas como vigentes.
- Evaluar búsqueda y contexto en tareas de decidir, recordar un compromiso, explicar una decisión y comprobar evidencia. Medir `Recall@k`, citas correctas, vigencia, abstención con evidencia insuficiente y tamaño de respuesta. Agregar embeddings, expansión y `resolve` solo con mejora medible sobre `search` + `get` y con el mismo límite de contexto.

## Integración y publicación

- Fixtures de payload público por versión y SO, invocaciones con espacios y caracteres Unicode, reinicio y replay, sesión cancelada y rechazo de acceso. Probar detección, `install` repetido, modificación del usuario, fallo intermedio y `uninstall`, sin configuraciones personales.
- Para un harness que solo expone mensajes de la persona, verificar que capture «La demo será el lunes» y que no convierta «sí, dale» en una decisión vigente cuando falta la propuesta.
- Contratos MCP: handshake legado y actual, `stdout` exclusivo del protocolo, resultados limitados, idempotencia y compatibilidad con el paquete instalado. Registrar por separado MCP, captura y modo headless. No declarar soporte a partir de documentación.
- Probar reinicio entre ventanas de procesamiento y ausencia de red con la ruta determinista. Verificar que trabajo interno no se vuelve a capturar y que un permiso remoto desactivado no puede activarse por contenido ni por argumentos del agente.
