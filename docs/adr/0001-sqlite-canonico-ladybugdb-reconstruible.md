---
status: accepted
---

# SQLite canónico y LadybugDB como grafo reconstruible

La elección original del motor se revisa en la [comparación entre LadybugDB y Grafeo](../../GRAPH-COMPARISON.md). Se conserva el contrato de SQLite canónico con proyección reconstruible.

Noesis guardará el conocimiento y el trabajo pendiente de actualizar el grafo en una sola transacción SQLite. LadybugDB servirá consultas de grafo desde el MVP mediante una proyección actualizada en el mismo flujo después del commit; si falla o el proceso se cierra, Noesis reintentará al próximo arranque sin perder la decisión. Hasta confirmar que la proyección alcanzó la versión canónica, las lecturas podrán devolver conocimiento vigente desde SQLite y deberán marcar el grafo como atrasado, sin mostrar relaciones desactualizadas como vigentes.

## Consecuencias

- La misma actualización puede aplicarse otra vez tras un fallo; las escrituras en LadybugDB deben ser idempotentes. No se requiere una cola externa.
- Objetivo inicial por medir: p95 del desfase inferior a un segundo para una decisión individual, con Noesis abierto. El objetivo no cubre arranque después de un fallo ni drenaje de lotes anteriores.
