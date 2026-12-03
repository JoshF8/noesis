# Integraciones experimentales

Guía para Claude Code, Codex local y Kiro CLI V3 / IDE 1.x. Noesis no está publicado como paquete. En WSL se verificaron la captura, los avisos y la revisión en OpenCode 2.4.4, Claude Code 2.1.226 y Codex 0.172.0 usando datos sintéticos y proveedores simulados locales. Codex mostró el aviso en los eventos de su App Server; el modo `codex exec` no lo imprimió por defecto. Kiro tiene pruebas con fixtures, pero todavía no se verificaron la carga de hooks ni el diálogo en una sesión real.

## Preparación y aislamiento

1. Instala Node 24.23.0, ejecuta `npm ci` y `npm run build` en el repositorio. Identifica las rutas absolutas del ejecutable Node y de `dist/cli.js`. Los ejemplos usan `/ruta/absoluta/node` y `/ruta/absoluta/noesis/dist/cli.js`; sustitúyelas por las tuyas.
2. Define `NOESIS_DATA_DIR` como ruta absoluta, fuera del repositorio, en el entorno **del proceso que inicia el harness**. Usa exactamente el mismo directorio y entorno para los hooks, el servidor MCP y los comandos de revisión. Configurar la variable solo en el terminal no necesariamente la transmite a una aplicación IDE abierta de otra forma.
3. Genera el JSON en el mismo entorno en que correrán los hooks:

   ```sh
   /ruta/absoluta/node /ruta/absoluta/noesis/dist/cli.js integration claude
   /ruta/absoluta/node /ruta/absoluta/noesis/dist/cli.js integration codex
   /ruta/absoluta/node /ruta/absoluta/noesis/dist/cli.js integration kiro
   ```

   Cada comando imprime la configuración nativa con rutas absolutas calculadas desde Node y la CLI en ejecución. Inspecciónala y combínala manualmente; no redirijas la salida sobre una configuración existente. Los handlers llaman a `noesis harness-hook claude|codex|kiro` y reciben JSON nativo por stdin para `SessionStart`, `UserPromptSubmit`, `Stop` y, donde exista, `SessionEnd`.

WSL y Windows son instalaciones y entornos separados: instala y compila dependencias nativas en cada uno, genera allí sus propios comandos y usa directorios de datos separados. **No compartas una base SQLite en WAL entre Windows y WSL**, ni supongas que una ruta de un entorno funciona en el otro. En Windows nativo revisa el shell, las comillas y los caracteres especiales de las rutas generadas antes de activar hooks; usa rutas simples de confianza y no extrapoles comandos POSIX. Si no puedes verificar el comando para el shell concreto, no lo actives.

Los hooks procesan texto de la conversación. Conecta MCP solo si autorizas su consulta: el harness puede enviar al proveedor del modelo el contenido recuperado. Usa datos sintéticos para las primeras pruebas y no publiques configuraciones con rutas o datos sensibles.

## Claude Code

### Hooks

Combina el objeto `hooks` generado con `~/.claude/settings.json` para tu usuario, o con `.claude/settings.json` / `.claude/settings.local.json` para el proyecto. Conserva los demás ajustes y añade los grupos a los arrays de cada evento existente, sin duplicarlos. Revisa los hooks en `/hooks`. Claude soporta los cuatro eventos; `SessionStart` también puede dispararse al reanudar o compactar.

### MCP de lectura

En el entorno elegido, registra un servidor stdio de usuario, sustituyendo las rutas:

```sh
claude mcp add --scope user --transport stdio --env NOESIS_DATA_DIR=/ruta/absoluta/datos-noesis noesis -- /ruta/absoluta/node /ruta/absoluta/noesis/dist/cli.js mcp
```

Consulta `claude mcp list` y `/mcp` en Claude. Para otro alcance revisa la [documentación MCP de Claude](https://code.claude.com/docs/en/mcp); no sustituyas un servidor existente con el mismo nombre sin revisarlo.

## Codex local

### Hooks

Combina el JSON generado con `~/.codex/hooks.json` (o `$CODEX_HOME/hooks.json`), o con `.codex/hooks.json` para un proyecto confiable. El formato es un objeto `hooks` con arrays por evento; preserva los demás grupos. Codex carga y combina múltiples fuentes, incluso hooks inline en `config.toml`: evita instalar la misma entrada dos veces. Abre `/hooks` y revisa y confía explícitamente en la definición; si cambia, puede requerir nueva aprobación. Comprueba que `features.hooks` no esté desactivado por configuración o política.

Esto es para ejecución local: la orquestación cloud no ejecuta estos command hooks locales. `SessionEnd` es orientativo, no necesariamente inmediato y tiene un límite de tiempo corto.

### MCP de lectura

```sh
codex mcp add noesis --env NOESIS_DATA_DIR=/ruta/absoluta/datos-noesis -- /ruta/absoluta/node /ruta/absoluta/noesis/dist/cli.js mcp
```

Comprueba con `codex mcp list` y `/mcp`. Codex guarda la configuración MCP en `~/.codex/config.toml` por defecto; el alcance de proyecto requiere confianza. No uses este comando si ya existe una entrada `noesis` que quieras conservar sin comprobar antes.

## Kiro CLI V3 e IDE 1.x

### Hooks

El JSON generado usa el formato standalone `v1` de Kiro. Revísalo y guárdalo como `.kiro/hooks/noesis.json` en un workspace de prueba, siempre que no exista ya ese archivo; si existe, integra los elementos del array `hooks` sin borrar los anteriores. Es la opción común para CLI e IDE. En CLI V3 también se documenta `~/.kiro/hooks/` para todos los workspaces; global y proyecto se ejecutan juntos, así que evita duplicar. La página general de ámbitos menciona hooks globales para IDE y CLI, pero la referencia específica de hooks identifica esa ubicación global solo para CLI V3: **no dependas de ella en IDE sin comprobar tu versión**.

`SessionStart`, `UserPromptSubmit` y `Stop` están documentados para ambas superficies; `SessionEnd` solo para CLI V3. No se debe esperar cierre de sesión en IDE. Revisa `/hooks` en CLI o el panel Agent Hooks en IDE.

La documentación de Kiro da un ejemplo legado con `hook_event_name: "agentSpawn"` y `session_id`, aunque `SessionStart` es el trigger canónico V3. Para Prompt Submit documenta `USER_PROMPT`, pero no especifica en esa sección un JSON completo ni garantiza ahí `session_id` para cada superficie. No se debe inferir que todos los eventos tengan idéntica forma: verifica con fixtures sintéticos y, antes de declarar soporte real, con la versión y superficie concretas. No registres conversaciones privadas para hacer esa comprobación.

### Aviso y decisión

El hook `Stop` de aviso es configurable y usa `confirmCommand` con `noesis kiro-notice`: si no hay pendientes, devuelve `skip` y no muestra diálogo. La documentación indica que un fallo, timeout o JSON inválido en `confirmCommand` recurre a las opciones estáticas; no confundas ese diálogo de respaldo con una decisión registrada. El aviso no es un MCP de escritura.

Para decidir, envía **como único texto exacto del mensaje**, sustituyendo el ID:

```text
noesis review <id> accept
```

o:

```text
noesis review <id> dismiss
```

`UserPromptSubmit` procesa la decisión determinísticamente, sin deliberación del modelo. Esto no promete impedir que Kiro haga su turno normal después de recibir el mensaje. El diálogo de aviso por sí solo no equivale a aceptar o descartar.

### MCP de lectura

Combina esta entrada en `.kiro/settings/mcp.json` del workspace o `~/.kiro/settings/mcp.json`, sin reemplazar otros servidores:

```json
{
  "mcpServers": {
    "noesis": {
      "command": "/ruta/absoluta/node",
      "args": ["/ruta/absoluta/noesis/dist/cli.js", "mcp"],
      "env": {
        "NOESIS_DATA_DIR": "/ruta/absoluta/datos-noesis"
      },
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

En Windows usa rutas nativas y escape JSON correcto. En IDE abre la configuración MCP desde la paleta y comprueba la conexión en el panel MCP; en CLI usa `kiro-cli mcp list` y `kiro-cli mcp status --name noesis`. Comprueba también que el perfil activo incluya la configuración MCP deseada.

## Comprobación y recuperación

Con un directorio descartable y sin datos privados:

1. Inicia una sesión con los hooks habilitados y escribe `Acordamos hacer la demo el viernes`. Completa el turno. Consulta `context_search` con `demo` por MCP y revisa la evidencia.
2. Envía `Quizá la pasemos al lunes`, completa el turno y busca el aviso con el ID. En Claude y Codex el hook puede mostrar un `systemMessage` si el aviso ya está disponible; si se produce más tarde, se intenta mostrar en un hook posterior como rescate. No supone entrega inmediata ni garantizada si no hay otro evento.
3. Revisa la propuesta con `context_get` y usa la instrucción exacta indicada en el aviso para aceptar o descartar. En Kiro usa el mensaje exacto descrito arriba. Verifica el resultado mediante MCP; `context_search` con `include_history: true` permite consultar el historial.
4. Si algo falta, comprueba que el hook esté instalado, habilitado y confiado, que las rutas sean ejecutables y que MCP y hooks vean el mismo `NOESIS_DATA_DIR`. `noesis status` muestra el estado de la cola, `noesis process` reintenta trabajo pendiente y `context_pending` lista decisiones por resolver aunque el aviso no aparezca en el cliente. No trates fixtures como prueba de que una versión real del harness emite los mismos eventos.

## Referencias oficiales

- Claude Code: [hooks](https://code.claude.com/docs/en/hooks), [MCP](https://code.claude.com/docs/en/mcp).
- Codex: [hooks y confianza](https://developers.openai.com/codex/hooks), [MCP](https://developers.openai.com/codex/mcp).
- Kiro: [hooks y confirmCommand](https://kiro.dev/docs/hooks/), [disponibilidad y eventos](https://kiro.dev/docs/hooks/types/), [ámbitos](https://kiro.dev/docs/configuration/), [MCP](https://kiro.dev/docs/mcp/configuration/), [IDE 1.x](https://kiro.dev/docs/ide/whats-new-v1/).
