# Seguridad y privacidad

Este repositorio está en fase de diseño. Cuando exista un repositorio público con **Private vulnerability reporting** habilitado, usa **Security → Report a vulnerability** para enviar detalles a los mantenedores. Hasta que exista ese canal, comparte los detalles en privado con quien te dio acceso al proyecto. Evita publicar credenciales, bases, transcripciones o un caso privado en issues o PRs.

Para un reporte incluye versión, sistema operativo, superficies afectadas e impacto observado. Usa contenido sintético para reproducir el problema. Las versiones mantenidas y el proceso de publicación de parches se documentarán con la primera distribución.

La base, los respaldos y la configuración privada viven fuera del checkout. El [límite de confianza](docs/architecture.md#límite-de-confianza) describe qué protege el producto local y qué cambia cuando un harness usa un modelo remoto.
