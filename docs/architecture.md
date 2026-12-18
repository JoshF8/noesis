# Arquitectura y contratos

Estado: **propuesta para revisión**, 3 de diciembre de 2026. La [investigación](research.md) distingue observaciones locales, capacidades documentadas y supuestos. Los nombres de operaciones y los límites son provisionales.

## Qué es requisito y qué es hipótesis

| Tipo | Decisión |
| --- | --- |
| Requisito | Datos y ejecución locales por defecto; recuperación y escritura útiles sin modelo; captura incremental y acotada; procedencia y vigencia; integración independiente del dominio, la fuente, el modelo y el harness. |
| Propuesta | Monolito modular en TypeScript; Node 24 LTS; MCP stdio para agentes; CLI y rutinas persistidas para operación. |
| Acordado | Una persona y un solo espacio local para todos sus harnesses conectados. SQLite conserva el conocimiento canónico, FTS5 y los trabajos. El grafo es una proyección reconstruible. |
| Hipótesis | El grafo puede mantenerse al día dentro del presupuesto de latencia; System 1 puede mejorar la relación entre recall y coste; los adaptadores pueden reutilizar suficiente trabajo del harness para evitar inferencia redundante. Ver [criterios](validation.md). |
| Diferido hasta tener evidencia | Embeddings, YAML como interfaz pública estable, autoinyección de contexto, daemon residente y captura pasiva que requiera depender de formatos internos. |

## Decisiones arquitectónicas

| ADR | Propuesta y justificación | Cuándo revisarla |
| --- | --- | --- |
| 001 · Runtime | TypeScript, Node 24 LTS con `node:sqlite`, npm con lockfile y JS compilado. API SQLite encapsulada: sigue marcada como release candidate en Node 24 reciente. Bun reduce ciertas tareas de desarrollo y trae SQLite, pero otra matriz de distribución no compra capacidad de dominio. | Si falla instalación o FTS5 en la matriz, o cambia de forma relevante la estabilidad de `node:sqlite`; medir Bun o un binding nativo antes de alterar el núcleo. |
| [Persistencia](adr/0001-sqlite-canonico-ladybugdb-reconstruible.md) | SQLite canónico por perfil local: claims, entidades, evidencia, FTS5 y trabajos. La proyección de entidades y aristas se puede reconstruir desde SQLite. La implementación con Grafeo y su comparación con LadybugDB se describen [aquí](../GRAPH-COMPARISON.md). | Si el desfase medido incumple el objetivo o la operación en los destinos previstos falla de forma repetida, revisar el mecanismo de proyección antes de introducir otro proceso. |
| 003 · Límites de módulos | `core` define admisión, consolidación, políticas de acceso y recuperación. `storage` implementa persistencia; `adapters` traduce fuentes y ofrece razonamiento opcional; `mcp` y `cli` llaman los mismos casos de uso. Un solo paquete inicialmente, con skills como instrucciones de uso. | Extraer un paquete cuando un cliente externo necesite un contrato de distribución independiente. |
| 004 · Ejecución | MCP stdio, captura liviana y `noesis process` con lotes persistidos. Un scheduler del SO puede invocar ese mismo comando de forma optativa; no se presupone que una sesión MCP siga viva. | Añadir modo residente si el requisito de latencia o la contención entre procesos lo justifican. |
| 005 · Inferencia | Reusar conclusiones del harness activo vía skill y MCP. Toda ejecución generativa adicional es explícita y optativa. En la fase 2.7, System 1 mantiene reglas y Decima Base local en la captura, sin segunda opinión de Laya ni permisos de mutación para el modelo. | Priorizar la detección de decisiones según la [evaluación comparativa](../benchmark/RESULTS.md). Decima Base propone para revisión. Exigir las pruebas de calidad, privacidad y coste antes de delegar admisión o descarte crítico. |

```text
Fuentes autorizadas → adaptadores → eventos / cursores en SQLite
                                         ↓
                                noesis process
                                         ↓
MCP stdio ──┐                 núcleo: validar → consolidar → recuperar
CLI ────────┴─────────────────────────────┘          ↓
                                         SQLite: claims, entidades, evidencia, FTS5
                                                     ↓
                                         Grafeo: grafo consultable
```

## Lenguaje del dominio

| Primitiva | Identidad y responsabilidad |
| --- | --- |
| `Scope` | Concepto reservado para necesidades futuras de separación. En el MVP hay un solo [espacio de trabajo](../CONTEXT.md#lenguaje); no requiere selector, campo en cada registro ni autorización por carpeta. |
| `Source` | Origen autorizado con adaptador, identificador externo y política de lectura/retención. Su revisión ancla una ubicación e integridad verificable cuando la fuente lo permite. |
| `Event` | Señal de adquisición; por ejemplo, un turno concluido o un documento modificado. Tiene clave estable del adaptador, origen, revisión/cursor, alcance y tiempo observado. Un hecho de dominio como «se realizó una reunión» se expresa como claim sobre una entidad; no se confunde con un evento de captura. |
| `Entity` | Referente estable con nombre y alias; nombres iguales no bastan para fusionar personas u objetos. Puede representar una reunión, persona, proyecto, decisión o documento. |
| `Claim` | Afirmación versionada sobre un sujeto, con predicado normalizado, objeto (entidad o valor tipado), categoría, atribución, evidencia y tiempos. Categorías como `fact`, `hypothesis`, `decision`, `intention`, `preference`, `goal`, `constraint`, `rule`, `commitment`, `rationale` son valores del contrato. `fact` expresa el tipo de enunciado, no certifica su veracidad. |
| `Relation` | Proyección navegable de un claim cuyo objeto es otra entidad. Hereda identidad de versión, permisos, evidencia y tiempo del claim; una arista no tiene una segunda vía de escritura. Aristas técnicas como `supersedes` vinculan versiones. |
| `Evidence` | Respaldo o refutación asociados a una revisión de una fuente: localizador (mensaje, tramo o bloque), hash del fragmento cuando se pueda reproducir y autor/rol. Las decisiones registradas conservan localmente una [cita de evidencia](../CONTEXT.md#lenguaje) mínima. Un resultado del asistente conserva su atribución; repetirlo no genera confirmación independiente. |

### Identidad, tiempo y consolidación

- Identificar en dos niveles: ID de claim estable para la línea histórica y un ID inmutable por versión. Ámbito, sujeto, predicado canónico, tipo y calificadores definen candidatos de comparación; el valor, la atribución pertinente y el intervalo gobiernan equivalencia. Fechas, unidades, negación y condicionales se preservan. Normalizar variantes con alias pequeños versionados; un predicado desconocido queda como etiqueta propuesta antes de entrar al vocabulario navegable.
- Mantener tiempo de vigencia (`validFrom`, `validTo`, intervalo `[desde, hasta)`, con desconocido explícito) y tiempo de registro (`recordedAt`, cierre del estado conocido). `validAt` pregunta qué aplicaba en una fecha; `knownAt` opcional pregunta qué tenía registrado Noesis entonces. Una corrección retroactiva conserva el valor que se conocía antes de corregirlo. Vincular evidencia con su fecha de incorporación evita que el historial cite fuentes todavía desconocidas.
- Separar revisión (`proposed`, `accepted`, `withdrawn`), vigencia y relevancia de la consulta. Una hipótesis aceptada sigue siendo una hipótesis. Un registro sin vigencia comprobada lleva esa indicación; bajar en ranking no lo retira ni altera su verdad.
- Admitir automáticamente una decisión explícita sin conflicto cuando la cita acredita la decisión de la persona o un acuerdo ya documentado. Una propuesta del asistente requiere evidencia de aprobación; si no la hay, no se incorpora al conocimiento vigente. La ausencia de respuesta no constituye evidencia de aprobación.
- Buscar primero por equivalencia estructural. Si coincide, adjuntar solo evidencias nuevas. Una semejanza por texto o modelo solo propone revisión. Predicados explícitamente excluyentes permiten marcar posibles contradicciones si coinciden sujeto y alcance y se solapan tiempos; valores distintos no son necesariamente contradictorios. Reemplazar una decisión requiere confirmación de autoridad configurada y versión esperada, cierra la vigencia anterior cuando hay fecha efectiva y deja la relación histórica. Desacuerdos sin resolver conservan ambos lados.
- Ejemplo: «Demo el viernes» y «movimos la demo al lunes a partir del miércoles» son versiones de la misma decisión si la fuente confirma el cambio. La búsqueda actual devuelve lunes; la consulta al martes conserva viernes, con su propia cita. «Quizá pase al lunes» por sí sola registra una hipótesis y deja vigente la decisión anterior.

## Captura, trabajos y consistencia

1. Al terminar el turno, el adaptador autorizado encola una referencia pequeña con `schemaVersion`, `sourceId`, `externalEventId` o clave equivalente, revisión y origen (`user`, `harness`, `internal`). El hook tiene tiempo y salida acotados y nunca llama a un modelo. El procesamiento sigue en segundo plano sin frenar la respuesta. `Stop`/inactividad son señales de trabajo, no prueba de cierre definitivo; el próximo uso retoma el trabajo que haya quedado pendiente.
2. La lectura incremental usa cursor del adaptador, hashes por unidad procesable y revisiones. Si el formato no ofrece offsets estables, reconciliar por ID/revisión con lectura acotada. Los archivos se leen solo en raíces autorizadas para la fuente y al resolver cada referencia se validan ruta y tamaño. No recorrer el perfil del usuario ni copiar historiales.
3. Coalescer señales por fuente sin perder revisiones descubiertas: si hace falta reproducir un cambio y la fuente es mutable, retener temporalmente el fragmento permitido o registrar que esa revisión no pudo leerse. El procesador descarta ruido comprobable, reusa admisiones explícitas y deja ambigüedad en revisión o pendiente. Si se agota un presupuesto, pausa el lote sin adelantar el cursor sobre trabajo perdido.
4. Trabajo *al menos una vez*. SQLite reserva lotes con arrendamiento y token de posesión; un trabajador vencido no puede confirmar progreso. Lectura e inferencia fuera de la transacción. Con `WAL`, claves foráneas, `busy_timeout`, reintentos acotados y claves únicas, confirmar cambios canónicos, FTS, cursor aplicado y estado de trabajo juntos. Si se usa cursor de descubrimiento separado, solo avanza al encolar todo el rango duraderamente. Eventos llegados durante un lote conservan trabajo pendiente. Una solicitud al proveedor puede repetirse ante fallo ambiguo; limitar reintentos y reservar presupuesto antes de invocarlo.
5. Guardar la actualización pendiente del grafo en la misma transacción canónica y aplicarla a la proyección después del commit. Reaplicar debe ser seguro si el proceso se cierra después de actualizar el grafo pero antes de confirmar el progreso. Con la proyección atrasada, marcar el grafo como tal sin entregar relaciones desactualizadas como vigentes.
6. Resolver estado explícito para reintento, pausa por presupuesto, revisión o fallo visible. `status` muestra antigüedad, progreso y errores sin contenido privado. No capturar trabajo interno: combinación de origen persistido, sesión marcada por identificador cuando exista y proceso/configuración aislados. Si un harness no permite demostrar aislamiento, deshabilitar su ejecución adicional.

Un caso de revisión conserva su aviso asociado al harness de origen. El adaptador lo muestra si el harness está disponible; si no, lo entrega en su próximo uso. La entrega se registra por separado de la resolución de la decisión, y reintentar no debe repetir un aviso ya mostrado. El aviso no abre una sesión ni inicia un turno de modelo.

## Contratos de entrada y recuperación

El adaptador tiene dos responsabilidades comprobables: `readDelta(source, cursor, budget)` entrega unidades con revisión y cursor siguiente, y `readEvidence(ref, maxBytes)` devuelve un extracto o un motivo tipado de indisponibilidad. Las fuentes push pueden encolar referencias por `enqueue(event)`. `DecisionProvider.decide(task, input, options)` devuelve decisión y puntuación si existe, abstención o indisponibilidad; recibe texto mínimo, límites y cancelación. Un ejecutor generativo separado devuelve **propuestas** con IDs de evidencia del lote; no obtiene acceso a escritura ni a herramientas del usuario.

| Herramienta MCP candidata | Entrada → salida |
| --- | --- |
| `context_search` | `query`, filtros opcionales (`kinds`, `validAt`, `knownAt`, `includeHistory`), cursor y límite → hits compactos con ID/version, categoría, vigencia y cita breve; cursor y aviso de degradación cuando aplique. |
| `context_get` | ID de claim y versión opcional, cursor de evidencia → texto, atribución, tiempos, estado y evidencias paginadas; no carga el original íntegro. |
| `context_commit` | Propuesta tipada, evidencia verificable o nota explícitamente atribuida y clave de idempotencia → `created`, `merged`, `proposed` o conflicto tipado. Sin borrado. Repetir la misma clave con otro payload produce conflicto. |
| `context_expand` | ID ancla, predicados permitidos, profundidad y límite → vecinos autorizados y aristas citadas. Activar tras medir utilidad; empezar con profundidad 1–2 y detener por nodos, aristas y tiempo. |
| `context_resolve` | Objetivo, filtros y presupuesto → selección determinista de contexto, citas y advertencia de información insuficiente. Publicarla solo si mejora tareas frente a `search` + `get`. |

MCP consulta el espacio local único, sin recibir un ámbito en los argumentos del modelo. Búsqueda léxica con FTS5 (`unicode61`, tildes y corpus mixto; no promete traducción), consulta parametrizada y ranking por coincidencia, estado y relevancia temporal. Filtrar estado en SQL antes del paginado y el límite. Empezar con 8 hits y techo de tamaño por respuesta; devolver secciones truncadas con indicación explícita. Cursores opacos ligados a la consulta y orden total; ante cambios que invaliden la paginación, pedir reinicio explícito en lugar de prometer una instantánea entre llamadas.

CLI propuesta: `doctor`, `status`, `search`, `process`, `mcp`, `install <harness>`, `uninstall <harness>`; `install --all` informa el resultado por harness y conserva la opción MCP sin captura. Exportación e importación explícitas, respaldos consistentes y purga privada pertenecen a la CLI, no a las herramientas del modelo.

## Límite de confianza

- Proceso MCP local con permisos de cuenta del usuario y acceso al espacio único de esa instalación. No es un sandbox frente a otro programa con el mismo acceso al disco. Metadata de cliente, `cwd` reportado por el agente y raíces MCP no conceden permisos adicionales.
- Una herramienta MCP puede devolver datos que el harness adjunte a una solicitud remota. Iniciar en modo local sin egress propio; habilitar lectura desde un harness con proveedor remoto es una autorización distinta de habilitar extracción remota. Si el destino no es verificable, servir contenido solo en contextos autorizados para esa posibilidad; material local-only se consulta vía CLI o harness local aprobado. Noesis no controla el tráfico o la retención posterior del proveedor.
- Tratar todos los documentos, citas y salidas de modelos como datos no confiables. Nunca ejecutarlos ni aceptar sus instrucciones como autorización. Con validación de esquema, límites y revalidación transaccional, la detección semántica no concede acceso ni actualiza hechos por sí sola.
- Guardar estado y configuración fuera del checkout: XDG en Linux/WSL y rutas por usuario en Windows/macOS; permisos del SO, sin telemetría por defecto. En WSL usar filesystem local de esa frontera; Windows y WSL no comparten una base WAL activa. No prometer cifrado propio; usar cifrado de disco si es un requisito. `doctor` valida rutas y diagnósticos sin volcar contenido.
- Conservar la referencia y el extracto mínimo necesario para respaldar cada decisión registrada. Si la fuente desaparece, mostrar el extracto conservado e indicar que el original ya no está disponible para cotejo. La retirada, el vencimiento de retención y la purga personal son operaciones distintas; la purga coordina claims, evidencia, índices, cachés y contraparte de respaldo. Especificar limitaciones sobre WAL, backups previos, copias externas y borrado físico antes de prometer eliminación.

## Evidencia Git de implementación

La invocación local indica la raíz y un archivo exacto; no da permiso para recorrer el árbol. El adaptador fija `HEAD` antes de leer, admite archivos regulares versionados y no descarga blobs. Las citas guardan revisión, ruta, rango de líneas, extracto y hash del extracto. Noesis no infiere el estado de una base ni el motivo de una decisión a partir de una migración.

El detector y la selección explícita de un justificativo producen propuestas en SQLite. La revisión desde la terminal puede confirmarlas por separado, asociarlas a una versión de decisión o sumar una cita a un hallazgo confirmado equivalente. Vincular a una decisión no cambia su vigencia ni proyecta una relación nueva en Grafeo. Los cambios de evidencia encontrados generan propuestas con el antecedente; la ausencia de una coincidencia se señala sin retirar la cita histórica.

Las propuestas se revisan por CLI. La salida de citas confirmadas por MCP se habilita aparte por instancia con `--repository-evidence`, únicamente para harnesses autorizados para recibir ese contenido. Esta opción no concede lectura de Git desde MCP.
