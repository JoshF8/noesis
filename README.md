# Noesis — Universal Context Engine

**Knowledge beyond memory.**

Noesis es un proyecto open source para adquirir, relacionar y recuperar conocimiento personal con evidencia y vigencia. Sirve a personas que toman decisiones en investigación, estudios, ventas, trabajo técnico o vida personal.

Capturar no significa memorizar. Memorizar no significa duplicar. Conservar no significa mantener activo. Recuperar no significa entregar todo.

## Estado

Versión experimental: captura, evidencia, revisión, consulta MCP y proyección del historial en Grafeo. Reconoce frases explícitas sobre fechas, días y elecciones en español e inglés. No requiere un modelo para extraerlas. SQLite conserva el historial canónico; la [comparación de motores](GRAPH-COMPARISON.md) documenta el cambio de proyección.

| Integración | Verificación |
| --- | --- |
| OpenCode V2 | Captura, aviso y revisión en el cliente real con un proveedor simulado local. |
| Claude Code | Captura, aviso y revisión en el CLI real con un proveedor simulado local y sin suscripción. |
| Codex | Captura y revisión en el CLI real; aviso en App Server y consulta por MCP desde ese mismo cliente. |
| Kiro IDE / CLI V3 | Configuración, captura y aviso probados con fixtures. Pendiente verificar una sesión real. |

## System 1 activo

Los hooks habilitados procesan turnos breves en segundo plano con reglas contextuales y, por defecto, Decima Base local para los casos sin resolver. El modelo propone; la confirmación y la vigencia pasan por el núcleo. [Configuración de Ollaya, privacidad y reintentos](integrations/opencode/README.md#system-1-local). `noesis status` muestra `ready`, `retry` y `pending_review`. `noesis process` vuelve a intentar el trabajo pendiente.

### Prueba sin guardar datos

Después de compilar, prueba una confirmación contextual en Bash:

```sh
echo '[{"role":"assistant","text":"¿Usamos SQLite para el catálogo?"},{"role":"user","text":"Sí, dale."}]' | node dist/cli.js system1
echo '[{"role":"user","text":"Firmé el contrato del nuevo taller por tres años."}]' | node dist/cli.js system1 --decima
```

El primer ejemplo devuelve `{"kind":"explicit","reason":"confirmation","evidence":[0,1],"action":"propose"}`. Si quitas la pregunta, la misma respuesta queda en `defer`. El segundo necesita Ollaya. El [comparador](benchmark/README.md) permite medir el efecto del contexto. Estas pruebas solo usan stdin y no abren el almacén.

## Evidencia de repositorios

Indicá explícitamente la raíz del repositorio y cada ruta autorizada. Noesis lee el archivo regular en `HEAD` y conserva la cita con revisión, líneas y hash. El detector propone hallazgos a partir de sentencias independientes `CREATE TABLE`, `ALTER TABLE` y `DROP TABLE` en migraciones PostgreSQL. La cita acredita lo que declara la migración, sin aplicar SQL ni consultar una base.

```sh
noesis architecture scan /ruta/al/repo migrations/001.sql
noesis architecture rationale /ruta/al/repo docs/adr/0001.md 12 14 "Elegimos PostgreSQL para permitir conciliación."
noesis architecture pending
noesis architecture review 1 7
noesis architecture decision 7
```

En el ejemplo, `1` es el hallazgo y `7` la versión de la decisión. Para confirmar sin vínculo, omití la versión. Para reunir una cita con un hallazgo confirmado de la misma afirmación, añadí su ID como tercer argumento de `review`. `show <id>` muestra una cita concreta y `search <consulta>` busca hallazgos confirmados. Si cambia una cita, la nueva propuesta muestra el antecedente. Un hallazgo que el detector deja de encontrar se señala en el resultado del escaneo y conserva su cita histórica.

Por defecto las citas Git se consultan por CLI. Para compartir hallazgos confirmados con un harness autorizado, iniciá **ese** servidor con `noesis mcp --repository-evidence`. `context_get` incluye los hallazgos de la versión consultada y `context_repository_search` permite buscarlos por separado.

## Desarrollo local

Con Node 24.23.0 y su npm incluido (`nvm use` en WSL/Linux/macOS si ya instalaste esa versión):

```sh
npm ci
npm test
```

`npm test` compila TypeScript, ejecuta el diagnóstico de ambos motores y prueba captura, revisión, recuperación del grafo y MCP con datos sintéticos. Las pruebas no usan cuentas ni modelos.

Para probar con datos descartables, sigue la [configuración de OpenCode V2](integrations/opencode/README.md) o la [guía para Claude Code, Codex y Kiro](integrations/README.md).

El proceso de contribución y la [protección de `main`](CONTRIBUTING.md#protección-de-main-en-github) están documentados. GitHub Actions comprueba Linux, Windows y macOS.

- [Arquitectura, contratos y decisiones](docs/architecture.md)
- [Investigación técnica y compatibilidad](docs/research.md)
- [Protocolo de validación](docs/validation.md)
- [Plan de implementación](docs/roadmap.md)
- [Cómo contribuir](CONTRIBUTING.md) · [Seguridad](SECURITY.md) · [Licencia Apache-2.0](LICENSE)

Noesis se publica bajo Apache-2.0 como proyecto experimental. Existen [otros proyectos con nombres coincidentes](docs/research.md#identidad-pública); este proyecto se identifica por el repositorio `JoshF8/noesis` y no publica aún en npm.
