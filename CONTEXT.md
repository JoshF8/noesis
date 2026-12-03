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
Fragmento mínimo de la fuente que respalda una decisión y que Noesis conserva localmente junto con su procedencia.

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

## Ejemplo

> **Desarrollo:** «Si el usuario tiene que escribir “guarda esta decisión” al final de cada conversación, ¿cuenta para el MVP?»
> **Producto:** «No. Una fuente habilitada debe permitir que Noesis detecte la decisión sin esa instrucción.»
> **Desarrollo:** «¿Y si la persona escribe “quizá movamos la demo al lunes”?»
> **Producto:** «Queda pendiente de revisión. “Acordamos mover la demo al lunes” sí puede quedar vigente si no contradice una decisión vigente.»
> **Desarrollo:** «¿Codex puede consultar una decisión capturada desde OpenCode?»
> **Producto:** «Sí. Los harnesses conectados comparten el único espacio de trabajo del MVP.»
