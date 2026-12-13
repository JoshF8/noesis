# Captura experimental en OpenCode V2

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
