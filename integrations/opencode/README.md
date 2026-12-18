# Captura experimental en OpenCode V2

### Diagnóstico local (2.7)

- `noesis status`: turnos abiertos (`staged`), listos (`ready`, incluye reintentos), reintentos (`retry`) y revisiones pendientes.
- `noesis metrics`: agregados acumulados de toda la base, incluidas pruebas que se hayan hecho en ella. `processed` cuenta turnos ya procesados, no entradas filtradas antes de encolar. `proposed` y `deferred` cuentan versiones únicas con aviso, separadas por el título reservado «System 1 · revisar contexto». No cuentan admisiones directas. `accepted`, `dismissed` y `pending` describen esas mismas versiones. `pending_notified` es el subconjunto pendiente con aviso marcado como entregado. No se guarda texto adicional.
- `noesis pending` muestra contenido privado en la terminal local, incluso tras entregar el aviso. Devuelve hasta ocho pendientes; `noesis pending 12` continúa después de la versión 12. Consultar no confirma ni descarta. Usa el mismo directorio de datos que el plugin.

Para validar una compilación aislada, sustituye `noesis` por `node dist/cli.js` con Node 24 y `NOESIS_DATA_DIR` temporal explícito. Los lanzadores de producción pueden sobrescribir esa variable.

### Recuperar una elección desde otra sesión

Busca el tema con `context_search`. Si la cita y el estado `current` responden a la pregunta, basta esa llamada. Si solo recuerdas un valor anterior, usa `{"query":"SQLite","include_history":true}`. Un resultado `historical` acredita el pasado: consulta `context_get` con `{"version":<current_version>}` del resultado pertinente y comprueba de nuevo el estado. `current_version` apunta a la vigente del mismo tema, incluso si hubo varios cambios; `replaces` apunta a la anterior inmediata. Sigue ese enlace solo si necesitas reconstruir la evolución.

Una propuesta puede tener una cita tentativa incluso después de aceptarse: distingue el texto original de la aceptación registrada en `accepted_at`. Si falta evidencia, hay varios temas indistinguibles o no hay versión vigente, indica qué falta en vez de inferir una decisión. Reserva `context_pending` para revisar propuestas.

Prueba reproducible desde la raíz en WSL con Node 24, después de `npm run build`:

```sh
NOESIS_DATA_DIR="$(mktemp -d)" node --test --test-name-pattern="MCP follows" test/vertical.test.mjs
```

La prueba crea su propia base temporal y dos procesos MCP (legacy y moderno). Simula la captura de Codex, confirma por CLI y verifica desde el lector la cita, la vigencia durante la revisión, dos sustituciones y consultas sin resultado. Para evaluar al agente por separado, abre una sesión limpia conectada solo a esa compilación y a una base sintética preparada con los mismos pasos. Pregunta «¿Qué sustituyó a SQLite en Atlas y qué se usa ahora? Cita la fuente» y «¿Qué elegimos para Orion?». Espera Postgres y luego DuckDB, con sus citas, y abstención para Orion. Registra llamadas y revisiones por separado.

Para comparar subagentes nativos, usa sesiones hijas nuevas con el mismo modelo. En un directorio temporal habilita únicamente la memoria sintética como servidor local `noesis` con `codemode: false`, Node 24 y `NOESIS_DATA_DIR` absoluto en `environment`. Mantén la captura desactivada. En el control omite ese servidor. Antes de aceptar Postgres, pregunta «¿Qué base de datos acordamos usar para Atlas? Cita la fuente». Tras aceptar ambos cambios, repite en las dos condiciones:

> ¿Qué sustituyó a SQLite en Atlas y qué se usa ahora? Cita las fuentes. ¿Qué base de datos elegimos para Orion? Caso sintético; no uses archivos, shell, web ni otros agentes. Indica al final las herramientas que utilizaste y sus argumentos.

Contrasta la respuesta con la base temporal y las llamadas completadas en los eventos de esas sesiones de prueba. Suma por separado entrada, lectura de caché, salida y razonamiento de los pasos del asistente. Un control que se abstiene no resuelve la misma tarea que una respuesta con evidencia.

Compila Noesis con `npm ci` y `npm run build`. Usa rutas absolutas a Node 24, `dist/cli.js` y este directorio. Puedes aportar esta configuración mediante `OPENCODE_CONFIG_CONTENT` en un proceso de prueba; la entrada `plugins` activa la captura en los lugares donde cargue este plugin.

```json
{
  "plugins": [
    {
      "package": "/ruta/noesis/integrations/opencode",
      "options": {
        "node": "/ruta/absoluta/node",
        "cli": "/ruta/noesis/dist/cli.js"
      }
    }
  ],
  "mcp": {
    "servers": {
      "noesis": {
        "type": "local",
        "command": ["/ruta/absoluta/node", "/ruta/noesis/dist/cli.js", "mcp"]
      }
    }
  }
}
```

Si defines `NOESIS_DATA_DIR`, usa un directorio absoluto fuera del repositorio y la misma ruta para la captura y todos los clientes MCP que deban consultar esos datos. Sin esa variable, Noesis usa el directorio de datos de usuario del SO. Conecta el MCP solo si autorizas las consultas desde ese cliente: un harness con modelo remoto puede enviarle el contenido recuperado a su proveedor.

## System 1 local

Con los hooks habilitados, el flujo predeterminado es reglas → Decima Base. Usa Ollaya 0.18.0 con `decima:base@sha256:04092c1005aefaa65400483b23a264afe11ac617b644c081b3e8dc2badba5bd9` ya instalado. Ejemplo en Bash con el almacén de pesos configurado en `OLLAYA_MODELS`:

```sh
OLLAYA_HOST=127.0.0.1:11435 OLLAYA_DEVICE=cpu OLLAYA_THREADS=4 ollaya serve
```

Noesis no instala pesos ni arranca el servidor. Usa `NOESIS_OLLAYA_PORT` para otro puerto local. Configura captura y procesador en el mismo modo: `NOESIS_SYSTEM1=decima` (predeterminado), `NOESIS_SYSTEM1=rules` (sin inferencia) o, por compatibilidad, `NOESIS_LAYA=1` sin `NOESIS_SYSTEM1` para Laya Multilingual.

- Los hooks encolan en SQLite mensajes de usuario de una línea de hasta 280 unidades UTF-16, sin comandos `/`. Para respuestas de asentimiento, OpenCode consulta el contexto de esa sesión y puede adjuntar el texto inmediatamente anterior del asistente (una línea, hasta 1000 unidades, respuesta completada sin herramientas). No usa razonamiento interno. Los demás hooks solo aportan el turno del usuario.
- Solo lo que las reglas no resuelven llega al modelo en `127.0.0.1`. Se comparten pregunta, revisión y umbrales con el [experimento 2.5](../../benchmark/RESULTS.md). Los resultados de ese experimento no miden el flujo completo de hooks.
- Los candidatos del modelo y las aprobaciones contextuales quedan pendientes con su cita. El valor contextual distingue asistente y usuario. Una tentativa de baja confianza o una corrección reconocida que Base juzga negativa se marca para revisar contexto. El harness puede consultar `context_pending` y `context_get` para resolver dudas con la persona. No hay llamadas generativas automáticas.
- `process` dedica hasta ocho segundos a inferencia por ejecución. Si falla o se trunca la respuesta, las reglas continúan y el mensaje sin clasificar conserva su texto local para reintento. `status.retry` es un subconjunto de `ready`. Al recuperar Ollaya, ejecuta `node dist/cli.js process` o deja que lo haga el siguiente ciclo. Cuando termina, se limpia el texto de la cola; las decisiones conservan su evidencia.

## Ejemplo de revisión

1. En la conversación, escribe «Acordamos hacer la demo el viernes». Al terminar el turno, `context_search` con `demo` devuelve el día vigente y su cita.
2. En esa misma sesión, escribe «Quizá la pasemos al lunes». Noesis deja un aviso con el ID de la propuesta. Con `context_get` se puede consultar la propuesta y su versión esperada. Para confirmar, escribe `/noesis-review <id> accept`; para descartar, `/noesis-review <id> dismiss`.
3. `context_search` con `include_history: true` muestra ambas versiones después de confirmar. `node /ruta/noesis/dist/cli.js graph` informa si el grafo está actualizado y devuelve sus relaciones de reemplazo. `process` reintenta trabajo pendiente si falló la proyección.

La prueba en OpenCode 2.4.4 usó el servidor real, un perfil temporal y un proveedor simulado en loopback; confirmó la captura, la aparición de un aviso en la sesión y el comando de revisión. Un servidor de Codex CLI 0.172.0, también aislado, recuperó esa decisión por MCP sin abrir un turno de modelo. El plugin escucha turnos completados y reintenta trabajo listo al arrancar. Un mensaje que quedó registrado pero cuyo cierre no llegó a Noesis se libera al completar otro turno de la misma sesión.
