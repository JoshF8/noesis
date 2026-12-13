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

## Prueba System 1 sin guardar datos

Después de compilar, prueba una confirmación contextual en Bash:

```sh
echo '[{"role":"assistant","text":"¿Usamos SQLite para el catálogo?"},{"role":"user","text":"Sí, dale."}]' | node dist/cli.js system1
```

Devuelve `{"kind":"explicit","reason":"confirmation","evidence":[0,1],"action":"propose"}`. Si quitas la pregunta, la misma respuesta queda en `defer`. El [comparador](benchmark/README.md) permite medir el efecto del contexto. Esta prueba en modo sombra recibe solo los mensajes que le pases; los hooks actuales siguen capturando únicamente mensajes de usuario.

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
