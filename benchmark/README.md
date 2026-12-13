# Comparador de detección de System 1

Desde la raíz del repo, con las dependencias instaladas. En Bash no interactivo, carga primero la función `nvm` si usas ese gestor:

```sh
source "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
nvm use
npm run --silent benchmark:system1
npm run --silent benchmark:system1 -- --split eval
npm run --silent benchmark:system1 -- --split all --json > resultados.json
```

El comando imprime una tabla. `--json` añade hash de la selección, matrices de confusión, desglose por idioma y `disagreements` para auditar errores. Una métrica con denominador cero sale como `null`.

180 ventanas sintéticas de 1–4 mensajes, 60 por idioma (español, inglés y mixto). `--split` admite:

| Selección | IDs por idioma | Ventanas | Uso |
| --- | --- | ---: | --- |
| `legacy` | 01–12 | 36 | Reproducir el piloto original |
| `dev` (por defecto) | 01–36 | 108 | Desarrollo y selección |
| `eval` | 37–60 | 72 | Evaluación posterior a la selección |
| `all` | 01–60 | 180 | Inspección global |

Las 144 ventanas añadidas al piloto equilibran técnica, ventas, estudios y vida personal. Por dominio, idioma y partición nueva hay tres negativos, dos decisiones explícitas y una tentativa. Las etiquetas son sintéticas, sin doble anotación independiente. Las particiones de [fase 2.5](#fase-25) quedan fuera de `all`. Ver [protocolo de validación](../docs/validation.md#system-1).

- `explicit`: hay evidencia explícita de elección o acuerdo en la ventana. No se evalúa si esa decisión puede incorporarse como vigente.
- `tentative`: hay una posible decisión formulada por la persona que quedaría pendiente de revisión.
- `none`: falta una decisión candidata respaldada por la ventana. Incluye propuestas del asistente sin aprobación, ejemplos y confirmaciones sin propuesta.
- `abstain`: el proveedor prefiere no clasificar. Se informa por separado y, si la referencia es positiva, la abstención cuenta como candidato perdido.

Para las métricas de detección, `explicit` y `tentative` son positivos. La matriz de confusión permite distinguir un error de modalidad de un candidato perdido. Cada ventana se toma antes del filtro del producto: el baseline aplica `extractDecision` al último mensaje si es del usuario, tal como opera el filtro sobre un prompt. Un proveedor puede leer toda la ventana; las mejoras debidas al contexto previo se incluyen en el resultado, así que no deben atribuirse solo al modelo.

## Comparación contextual

- `baseline`: extractor de producción sobre el último turno.
- `isolated` y `contextual`: mismo System 1 sin modelo, con el último turno o con la ventana completa. `contextChanges` enumera las diferencias entre estos dos. Las reglas se desarrollaron viendo el corpus; los resultados son descriptivos.
- `exactAccuracy` exige acertar la modalidad y penaliza toda abstención. `proposals` cuenta positivos; comparar también falsos positivos, positivos perdidos y abstenciones. Una abstención no equivale a un negativo.

`node dist/cli.js system1` lee por stdin un array JSON cronológico de 1–4 mensajes `{role,text}` de una misma sesión (máximo 1600 unidades UTF-16 en total, sin truncar). El llamador delimita la sesión. `evidence` contiene índices desde cero, no citas verificadas. `propose`, `ignore` y `defer` son señales de diagnóstico: no ejecutan acciones. Si falta contexto para un asentimiento reconocido, el motor se abstiene incluso con proveedor.

## Proveedor optativo

Con [Ollaya y el modelo local](../integrations/opencode/README.md) ya instalados:

```sh
npm run --silent benchmark:system1 -- --provider laya
```

Mide el flujo híbrido: solo las ventanas sin resolver llegan a Laya. El equivalente para una ventana es `node dist/cli.js system1 --laya`. La medición p50/p95 incluye reglas y arranque en frío, no equivale al p95 caliente del modelo. Si el proveedor falla o trunca la ventana, la corrida falla en lugar de contabilizar un negativo.

Para comparar otro adaptador directamente:

```sh
npm run --silent benchmark:system1 -- --provider /ruta/al/adaptador.mjs
```

El adaptador ESM exporta `name` (identificador del proveedor; para un modelo real, incluir la revisión exacta) y `classify(messages)`. Recibe un array de mensajes `{ role, text }` sin etiquetas y devuelve una de las cuatro cadenas anteriores, directamente o mediante una promesa. El comparador ejecuta las ventanas en orden y falla si el proveedor devuelve un valor ajeno al contrato.

El comparador no invoca hooks ni abre las bases de Noesis. El comando sin proveedor y las pruebas funcionan sin pesos, servidor ni inferencia remota.

## Comparación en CPU (Linux/WSL)

[Resultados del piloto y análisis de errores](RESULTS.md).

Con Ollaya 0.18.0 y los cuatro modelos descargados en un mismo almacén, usa un directorio de salida nuevo. Las revisiones SHA-256 exactas están en `ollaya-cpu.mjs`. El corredor no instala modelos.

```sh
npm run build
node benchmark/compare-cpu.mjs "$(command -v ollaya)" "$OLLAYA_MODELS" /tmp/noesis-resultados
# Una sola variante, JSON por stdout:
node benchmark/ollaya-cpu.mjs decima:small "$(command -v ollaya)" "$OLLAYA_MODELS" dev direct
```

El corredor ejecuta Laya Multilingual y Decima Small, Base y Agent en serie. Elige por F1 de detección en `dev` (desempate por orden anterior) y compara también ese modelo detrás de las reglas. La pregunta `choice` y el formato de roles son iguales para los cuatro; difieren del adaptador `--provider laya` del producto. El modo experimental `binary` se puede indicar después de `direct` o `hybrid` en la ejecución individual.

Cada variante inicia un servidor local temporal en CPU con cuatro hilos. `experiment` informa latencia de la primera inferencia, p50/p95 de las siguientes y suma de RSS del cliente, servidor e hijos muestreada cada 200 ms. Puede omitir picos cortos o contar páginas compartidas dos veces. `provider.latencyMs` mide la ruta completa por ventana, incluidas las que resuelven las reglas. Menos llamadas locales no equivale a ahorro de tokens remotos.

## Fase 2.5

`calibration` (48) y `final` (60) son fuentes sintéticas nuevas. Cada ID identifica una fuente y conversación independiente, con otro asunto en cada caso. Se revisaron manualmente los temas y las paráfrasis; las pruebas detectan duplicados exactos. Cada idioma aporta 8/10 negativos, 3/4 tentativas y 5/6 explícitas respectivamente. `critical` marca 4/5 explícitas por idioma cuya omisión afecta compromisos económicos, derechos, acceso, privacidad u obligaciones operativas. Una cita ajena no expresa elección propia. Una corrección que fija una alternativa sí cuenta; una posibilidad sin preferencia no.

Tras compilar, con `bin` y `store` apuntando al ejecutable y al almacén de Base:

```sh
set -e
out=$(mktemp -d)
node benchmark/ollaya-cpu.mjs decima:base "$bin" "$store" dev hybrid binary > "$out/binary.json"
for split in dev calibration final eval; do
  node benchmark/ollaya-cpu.mjs decima:base "$bin" "$store" "$split" hybrid choice > "$out/$split.json"
  node benchmark/calibration.mjs "$out/$split.json" > "$out/$split-report.json"
done
```

`experiment.scoresByWindow` registra `{id,prediction,scores}` después de clasificar, con `null` para rutas sin modelo. `choice` devuelve `choice`, `confidence` y `probabilities`; `binary` devuelve tres puntuaciones `noul` independientes. El comparador verifica hash, IDs, rutas y distribuciones y aplica la política congelada a las mismas respuestas. `changed` y `missed` permiten auditar los cambios y las pérdidas. La prueba `final` ya se abrió; reservar otras fuentes para validar futuros ajustes.
