# Contribuir a Noesis

## Proponer y revisar cambios

- Los cambios pequeños pueden ir directamente a un PR. Para cambiar contratos, el modelo de conocimiento o los límites de privacidad, abre primero un issue con el problema, casos de uso y alternativas.
- Un PR debe explicar qué cambia, cómo se verificó y si afecta datos existentes, privacidad o compatibilidad. Incluye un caso reproducible si corrige una regresión.
- Para una integración, indica producto, versión, SO y capacidades probadas. Distingue MCP, captura pasiva y ejecución generativa. Para una dependencia, indica licencia, mantenimiento y por qué merece el coste.
- Ejecuta `npm ci` y `npm test` con la versión de Node en `.nvmrc`. Al actualizar LadybugDB, revisa su instalador y actualiza la aprobación de `allowScripts` para la versión nueva; el proyecto rechaza scripts no revisados. Retira la sustitución de `tar` cuando `cmake-js` dependa de una versión corregida y vuelva a pasar la auditoría.
- Los responsables mantienen las decisiones técnicas públicas en `docs/architecture.md` o en ADR enlazados desde allí. Antes de publicar se identificarán los mantenedores y se habilitará una ruta privada para reportes de seguridad.

## Protección de `main` en GitHub

El [payload del ruleset](.github/rulesets/main.json) exige PR y el check `Noesis checks` de GitHub Actions con la rama actualizada. Impide borrar `main`, hacer *force push* y fusionar conversaciones de revisión sin resolver. No define actores que puedan saltarse las reglas. Con un único mantenedor no requiere aprobaciones; con otro mantenedor activo, subir el mínimo a una aprobación independiente.

El archivo versionado no activa el ruleset automáticamente. Cuando se cree el repositorio remoto, publicar la rama inicial y verificar que `Noesis checks` finalice correctamente. Desde la raíz, con GitHub CLI autenticado y permisos de administración, aplicar el [endpoint de creación](https://docs.github.com/en/rest/repos/rules#create-a-repository-ruleset) **una vez**:

```sh
gh api --method POST "repos/{owner}/{repo}/rulesets" --input .github/rulesets/main.json
```

Verificar que `Protect main` esté activo en **Settings → Rules → Rulesets**. Para modificar un ruleset existente, actualizar esa regla en lugar de crear un duplicado.

## Datos, licencias y convivencia

- Usa ejemplos sintéticos o datos con permiso expreso de redistribución. Nunca incluyas conversaciones, exportaciones, bases, resultados con texto privado, credenciales ni configuraciones personales.
- Aporta solamente material que tengas derecho a licenciar. El trabajo original se distribuye bajo Apache-2.0. Si incorporas material de terceros, documenta la procedencia y conserva los avisos y condiciones aplicables.
- Revisa ideas y cambios con respeto. El acoso y la publicación de información privada de otras personas son motivo para retirar contenido y limitar la participación.
- Los reportes de seguridad se tramitan por la vía prevista en [SECURITY.md](SECURITY.md).
