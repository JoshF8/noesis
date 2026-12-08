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

Para complementar las reglas con Laya Multilingual, configura `NOESIS_LAYA=1` en los procesos de Noesis de ese espacio. Requiere Ollaya local y el modelo `laya:multilingual@sha256:2840506e1f978aeb696a6f84af43ecc7fca95754cb63a67bafe6132532d384eb`; `NOESIS_OLLAYA_PORT` es opcional (por defecto, `11435`). Los mensajes breves elegibles se encolan en SQLite y se envían a Ollaya en `127.0.0.1`, sin el resto de la conversación. Al procesar el mensaje, Noesis limpia el texto de la cola. Sus propuestas conservan la cita literal y quedan pendientes hasta que las confirmes. Si Ollaya falla, solo se aplican las reglas locales a ese lote.

1. En la conversación, escribe «Acordamos hacer la demo el viernes». Al terminar el turno, `context_search` con `demo` devuelve el día vigente y su cita.
2. En esa misma sesión, escribe «Quizá la pasemos al lunes». Noesis deja un aviso con el ID de la propuesta. Con `context_get` se puede consultar la propuesta y su versión esperada. Para confirmar, escribe `/noesis-review <id> accept`; para descartar, `/noesis-review <id> dismiss`.
3. `context_search` con `include_history: true` muestra ambas versiones después de confirmar. `node /ruta/noesis/dist/cli.js graph` informa si el grafo está actualizado y devuelve sus relaciones de reemplazo. `process` reintenta trabajo pendiente si falló la proyección.

La prueba en OpenCode 2.4.4 usó el servidor real, un perfil temporal y un proveedor simulado en loopback; confirmó la captura, la aparición de un aviso en la sesión y el comando de revisión. Un servidor de Codex CLI 0.172.0, también aislado, recuperó esa decisión por MCP sin abrir un turno de modelo. El plugin escucha turnos completados y reintenta trabajo listo al arrancar. Un mensaje que quedó registrado pero cuyo cierre no llegó a Noesis se libera al completar otro turno de la misma sesión.
