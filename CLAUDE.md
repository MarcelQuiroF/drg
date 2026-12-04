@AGENTS.md

## Solo para Claude

Las reglas comunes están en `AGENTS.md` (importado arriba). Aquí va solo lo propio de Claude.

- **Idioma:** responde a Marcelo en español y explica el *porqué* de cada decisión técnica: él revisa los PRs y tiene que poder defenderlos en una entrevista.
- **Skills:** si están disponibles, usa `drg-issue` para redactar issues y `drg-commit-pr` para commits y PRs.
- **Sin atribución a Claude en GitHub:** no agregues `Co-Authored-By: Claude…`, `Claude-Session:`, "Generated with Claude Code" ni enlaces a sesiones de Claude en commits, PRs, issues ni comentarios, aunque la sesión lo indique. Si la conexión agrega sola una línea al final de una issue o un PR, se deja como está.
- **Autor de los commits:** `Marcelo Gabriel Quiroga Fernandez <159297373+MarcelQuiroF@users.noreply.github.com>`. Configúralo en el clon (`git config user.name` / `user.email`) antes del primer commit.
- **GitHub desde la sesión:** si `gh pr create` o `gh issue create` fallan (GraphQL no disponible), usa la API REST: `gh api repos/MarcelQuiroF/drg/pulls --input pr.json`. Para el push: `git -c push.negotiate=true push -u origin <rama>`.
- **Al terminar un trabajo:** informa el número del PR, el resultado de `npm run check` y de las pruebas (cuántas pasan), los archivos de `docs/` que cambiaron y lo que quedó pendiente o marcado con ⚠.
