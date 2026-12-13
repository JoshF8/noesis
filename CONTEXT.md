# Contexto de Noesis

Noesis conserva conocimiento personal con evidencia e historial para que pueda recuperarse cuando vuelva a ser útil.

## Lenguaje

**Espacio de trabajo**:
Conjunto de conocimiento personal que en el MVP es único y reúne lo capturado por todos los harnesses conectados.

**Captura automática de decisiones**:
Adquisición y detección de posibles decisiones en una fuente previamente autorizada, sin que la persona tenga que pedir su registro cada vez.
_Evitar_: guardado manual mediante una herramienta MCP.

**Decisión pendiente de revisión**:
Decisión detectada cuya evidencia es tentativa o entra en conflicto con una decisión vigente, por lo que todavía no se incorpora al conocimiento vigente.

**Cita de evidencia**:
Fragmento mínimo de una fuente que respalda o refuta una afirmación y que Noesis conserva localmente junto con su procedencia.

**Hallazgo de arquitectura**:
Afirmación comprobable sobre lo que una fuente autorizada muestra acerca de la implementación de un sistema.

**Justificativo de una decisión**:
Afirmación respaldada por una fuente autorizada que documenta por qué se tomó una decisión.

**Aviso de revisión**:
Mensaje que Noesis muestra por iniciativa propia en el harness donde detectó una decisión pendiente de revisión.

## Relaciones

- El MVP asume una sola persona y un solo **Espacio de trabajo**. Las conversaciones capturadas entran al mismo espacio automáticamente, sin seleccionar un perfil, carpeta o destino.
- Cada decisión detectada por **Captura automática de decisiones** conserva una referencia a la fuente que motivó su detección.
- La **Captura automática de decisiones** incorpora una decisión al conocimiento vigente cuando su evidencia es explícita y no contradice otra decisión vigente.
- Una propuesta del asistente necesita evidencia de aprobación de la persona o una fuente que documente el acuerdo para incorporarse como decisión vigente; el silencio no cuenta como aprobación.
- Si un harness solo expone mensajes de la persona, Noesis puede capturar una decisión explícita que se entienda por sí sola. Una respuesta como «sí, dale» sin la propuesta correspondiente no aporta evidencia suficiente.
- Una **Decisión pendiente de revisión** sigue visible para revisión y no reemplaza una decisión vigente.
- La persona puede revisar y confirmar una **Decisión pendiente de revisión** desde el harness que recibe el **Aviso de revisión**, sin abrir otra interfaz.
- Si el harness de origen está cerrado, el **Aviso de revisión** se conserva y se muestra la próxima vez que la persona use ese harness.
- Si la conversación original desaparece, la **Cita de evidencia** de una decisión registrada sigue disponible sin conservar la conversación completa.
- Cada **Hallazgo de arquitectura** requiere confirmación de la persona antes de incorporarse al conocimiento vigente; varias **Citas de evidencia** pueden respaldar el mismo hallazgo.
- Si cambia la evidencia de un **Hallazgo de arquitectura** o aparece evidencia discordante, Noesis pide revisión y conserva el historial sin reemplazar el hallazgo en silencio.
- Un **Hallazgo de arquitectura** puede vincularse a la versión concreta de una decisión que ayuda a explicar; el enlace se conserva si una decisión posterior la reemplaza.
- La persona elige la versión al revisar el **Hallazgo de arquitectura**. Si todavía no conoce la relación, puede confirmar el hallazgo sin vincularlo a una decisión.
- Un **Justificativo de una decisión** conserva su propia cita y se consulta junto con los **Hallazgos de arquitectura** vinculados a la misma versión.
- Una migración puede respaldar lo que declara en una revisión del repositorio. El esquema resultante, el estado de producción y el motivo de la decisión son afirmaciones distintas y requieren evidencia propia.

## Ejemplo

> **Desarrollo:** «Si el usuario tiene que escribir “guarda esta decisión” al final de cada conversación, ¿cuenta para el MVP?»
> **Producto:** «No. Una fuente habilitada debe permitir que Noesis detecte la decisión sin esa instrucción.»
> **Desarrollo:** «¿Y si la persona escribe “quizá movamos la demo al lunes”?»
> **Producto:** «Queda pendiente de revisión. “Acordamos mover la demo al lunes” sí puede quedar vigente si no contradice una decisión vigente.»
> **Desarrollo:** «¿Codex puede consultar una decisión capturada desde OpenCode?»
> **Producto:** «Sí. Los harnesses conectados comparten el único espacio de trabajo del MVP.»
> **Desarrollo:** «Una migración declara `CREATE TABLE invoices`. ¿Eso prueba que la tabla existe en producción o por qué se creó?»
> **Producto:** «Solo respalda lo que declara esa revisión. Para responder por producción o por el motivo, necesitamos otras citas.»
