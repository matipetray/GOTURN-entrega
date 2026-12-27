# MediTurno: reglas de trabajo

Objetivo: frontend en Netlify, backend Flask en Render, base PostgreSQL en Neon. Es una entrega académica con datos ficticios.

## Ciclo obligatorio para CADA tarea de PLAN_CODEX.md
1. Implementá solo esa tarea.
2. Corré las pruebas y verificá el criterio "Listo cuando".
3. Ejecutá `git add -N .` para que el diff incluya los archivos nuevos.
4. Lanzá el subagente `revisor` (spawn explícito), pasale el número de tarea y que revise `git diff`. Esperá su respuesta.
5. Corregí todo hallazgo Crítico o Alto y volvé a lanzar el revisor. Máximo 3 vueltas; si queda algo, frená y avisame.
6. Los hallazgos Medios se corrigen o se anotan en PENDIENTES.md con el motivo.
7. Anotá el resultado en REVISIONES.md (tarea, hallazgos, qué se hizo).
8. Hacé un commit (`T3: ...`) y recién entonces pasá a la siguiente.

No te autorrevises en lugar del subagente. Si no podés lanzarlo, frená y avisame.

## Límites
- No escribas secretos en el código, en commits ni en logs.
- No cambies el diseño visual ni agregues funciones que el plan no pide.
- Las tareas marcadas [HUMANO] las hago yo: dame los pasos y esperá.
