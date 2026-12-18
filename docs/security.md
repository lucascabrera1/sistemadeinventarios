# Seguridad

## CSRF

### Estrategia implementada en Pre-D

Se utiliza Double Submit Cookie firmado con HMAC-SHA256 y ligado a un identificador de sesión:

- `CSRF_SECRET` es obligatorio, debe ser base64url canónico y representar al menos 32 bytes.
- `JWT_SECRET` es obligatorio, debe ser base64url canónico, representar al menos 32 bytes y ser distinto de `CSRF_SECRET`.
- La cookie CSRF se llama `app_csrf` en desarrollo/pruebas y `__Host-app_csrf` en producción.
- La cookie es `HttpOnly`, `SameSite=Strict`, `Secure` en producción, `Path=/`, sin `Domain`, sin `Max-Age` y sin `Expires`.
- El token anónimo tiene la forma `anon.<anonymousId>.<rawToken>.<signature>`.
- `anonymousId` y `rawToken` son de 32 bytes aleatorios codificados en base64url.
- La firma es `HMAC-SHA256(CSRF_SECRET, binding + "." + rawToken)`.
- El binding anónimo es `anon.<anonymousId>`; el binding autenticado será `jwt.<jti>`.
- `GET /api/auth/csrf` devuelve `{ data: { csrfToken } }`, emite la cookie si hace falta y responde con `Cache-Control: no-store`.
- El token anónimo se reutiliza mientras la cookie sea válida; si falta o está manipulada, se rota; si está duplicada, se rechaza.
- El frontend envía el token en `X-CSRF-Token` y usa Axios con `withCredentials: true`.
- La validación compara el token del header con el `rawToken` de la cookie usando `timingSafeEqual`.
- Se valida el `Origin` exacto contra `CORS_ORIGIN`; si no existe, se usa `Referer` y se compara `new URL(referer).origin`. No se usa `startsWith`, comparación por prefijo ni normalización del header `Origin`; una barra final o cualquier variante se rechaza.
- Las rutas API se montan con `app.use('/api', authenticateOptional, requireCsrf, apiRouter)`.
- `/api/health` se monta antes del bloque autenticado y solo expone `GET /`.
- Cualquier otro método o ruta bajo `/api/health` que no sea atendido por el router de health cae al bloque protegido y pasa por `requireCsrf`.
- El middleware `requireCsrf` protege todos los `POST`, `PUT`, `PATCH` y `DELETE` bajo `/api`.
- Si `req.auth.jti` existe, `requireCsrf` usa la validación autenticada; si no, usa la anónima.
- Todos los endpoints que modifiquen información deben quedar detrás de `requireCsrf`; esto se verificará sobre las rutas reales en el Grupo D.
- El parser de cookies es propio, conserva los valores originales, no usa `decodeURIComponent`, solo acepta nombres `^[A-Za-z0-9_-]+$` y registra duplicados.
- Una cookie CSRF duplicada se rechaza con `CSRF_TOKEN_INVALID`.
- CORS permite credenciales, los métodos `GET/POST/PUT/PATCH/DELETE/OPTIONS` y los headers `Content-Type` y `X-CSRF-Token`.
- La API usa JSON; la protección CSRF no depende del `Content-Type`.

## Sesión (D1)

- `JWT_TTL_SECONDS` define la duración de la sesión; por defecto 28800 segundos (8 horas) y debe ser un entero entre 300 y 604800.
- La cookie de sesión es `app_session` en desarrollo/pruebas y `__Host-app_session` en producción.
- La cookie es `HttpOnly`, `SameSite=Strict`, `Secure` en producción, `Path=/`, sin `Domain`; su `Max-Age` es `JWT_TTL_SECONDS * 1000`.
- En `NODE_ENV=test` se usa `MONGODB_URI_TEST`; la base debe ser exclusiva para pruebas.
- `JWT_SECRET` y `CSRF_SECRET` deben ser distintos.

## Autenticación y autorización (D3)

- `authenticateOptional` se ejecuta antes de `requireCsrf` y popula `req.auth` desde la cookie de sesión.
- Sin cookie de sesión no consulta MongoDB y deja `req.auth = null`.
- Solo `AUTH_TOKEN_INVALID` y `AUTH_TOKEN_EXPIRED` se tratan como sesión inválida: se limpia la cookie y se continúa como anónimo.
- Los errores de MongoDB y cualquier error inesperado se propagan a `errorHandler`; no se convierten en sesión anónima.
- Una cookie de sesión duplicada, vacía, de un usuario inexistente o de un usuario con `active !== true` se limpia y se trata como anónima.
- `revokeToken` usa `updateOne({ jti }, { $max: { expiresAt } }, { upsert: true })`, por lo que no depende del borrado TTL y es idempotente.
- Un documento de revocación vencido que el TTL todavía no eliminó se reutiliza y se extiende si la nueva expiración es posterior.
- Los errores de clave duplicada en revocaciones concurrentes se reintentan como actualización sin `upsert`.
- `isTokenRevoked` solo considera revocaciones con `expiresAt > now`.
- `requireAuth` responde `401 AUTH_REQUIRED`.
- `authorizeRoles` responde `401 AUTH_REQUIRED` sin sesión y `403 AUTH_FORBIDDEN` cuando el rol actual de MongoDB no está permitido.
- El rol nunca se toma del JWT; se consulta en MongoDB en cada solicitud.
- `GET /api/auth/csrf` usa `jti` para emitir o reutilizar un CSRF ligado a `jwt.<jti>`.
- `/api/health` queda fuera de `authenticateOptional` para no depender de la sesión de usuario; sus escrituras inexistentes no quedan fuera de `requireCsrf`.
- El helper de pruebas exige `NODE_ENV=test`, puerto `27018` y base `inventario_test`; aborta antes de conectar con cualquier otra URI.
- La limpieza de pruebas usa una lista explícita de colecciones permitidas (`users`, `revokedtokens`) y nunca `dropDatabase`.
- D4 usará `revokeToken` durante el logout. En D3 no se implementan login, logout, rutas de revocación ni emisión de sesiones.

### Cobertura de pruebas

Las pruebas cubren:

- secretos válidos, ausentes, cortos, con padding, con espacios, con caracteres inválidos y no canónicos;
- parser de cookies con valores vacíos, sin decodificación, duplicados y nombres inválidos;
- creación, parseo, verificación y manipulación de tokens;
- bindings anónimos y `jwt.<jti>`;
- reutilización y rotación de tokens;
- `GET /api/auth/csrf`, cookies duplicadas y atributos de cookie;
- origen exacto, origen incorrecto, origen ausente y `Referer` como respaldo;
- token ausente, token distinto, cookie alterada y cookie duplicada;
- protección de `POST`, `PUT`, `PATCH` y `DELETE`;
- preflight CORS con credenciales y `X-CSRF-Token`;
- autenticación opcional con sesión válida, inválida, expirada, revocada y cookies duplicadas;
- usuarios inactivos o inexistentes, y errores de MongoDB propagados;
- rol leído desde MongoDB y autorización por rol;
- CSRF ligado al `jti` y rechazo de CSRF anónimo con sesión válida;
- idempotencia y concurrencia de `revokeToken`, incluidos registros vencidos pendientes de TTL;
- exclusión exclusiva de `/api/health` y protección CSRF de escrituras.

### D4.5 — Auditoría CSRF de rutas reales (completado y aprobado)

Estado: completado, aprobado y cerrado. Las tareas de login, logout, rotación de CSRF y uso de `revokeToken` quedaron implementadas en D4.2 y D4.3.

D4.5 verificó que el montaje global `app.use('/api', authenticateOptional, requireCsrf, apiRouter)` protege las rutas reales que modifican datos:

- `POST /api/auth/login` rechaza sin CSRF, con CSRF inválido y con origen no permitido antes de ejecutar la autenticación.
- `POST /api/auth/logout` rechaza sin CSRF o con un CSRF que no corresponde al `jti` antes de revocar la sesión.
- El token CSRF se rota al iniciar y cerrar sesión mediante `rotateForLogin` y `rotateForLogout`.
- El logout usa `revokeToken` para invalidar el `jti` antes de limpiar la cookie de sesión.
- `POST /api/health`, al no estar definido en el router de health, cae al bloque protegido y exige CSRF.
- Una nueva ruta mutante montada bajo `/api` hereda automáticamente `authenticateOptional` y `requireCsrf` por el montaje global.
- Las pruebas de esta auditoría están en `backend/tests/csrf.real-routes.test.js` y `backend/tests/csrf.real-routes.mongo.test.js`.

### Cierre del Grupo D4 — Autenticación y usuarios

Estado: aprobado y cerrado (D4.1 a D4.5).

Subgrupos aprobados:

- D4.1 — Servicio de autenticación de credenciales.
- D4.2 — Login y emisión de sesión.
- D4.3 — Logout y revocación de sesión.
- D4.4 — Consulta de la sesión actual mediante `GET /api/auth/me`.
- D4.5 — Auditoría CSRF de rutas reales.

Resultado final conservado: `npm test` — **228 pruebas aprobadas, 0 fallidas**.

### Pendiente antes de producción (fuera del cierre de D4)

1. Revisar el despliegue same-site requerido por `SameSite=Strict`.
2. Abordar XSS y CSP.
3. Implementar rate limiting de login antes de producción.

## Bootstrap del primer administrador (D5.0)

Estado: implementado y probado, pendiente de revisión y aprobación.

- El alta del primer administrador se realiza exclusivamente mediante el CLI `npm run create-admin`; no existe registro público.
- El CLI exige que la URI use `mongodb://`, host `127.0.0.1`, puerto `27018`, base `inventario` y un único `replicaSet=rs0`. Rechaza `replicaSet` duplicado, `directConnection` duplicado y `directConnection=true`. Después de conectar, vuelve a verificar host, puerto y base de la conexión real.
- El bootstrap se registra en `bootstrap_states` con `_id: 'first-admin'`; el índice único de `_id` impide que dos ejecuciones consuman el bootstrap a la vez.
- El estado es permanente: no tiene TTL. Una vez `completed`, no se puede volver a crear el primer administrador aunque el usuario original se elimine. El modelo exige `completedAt` para `completed` y lo prohíbe para `pending`.
- Si no existe ningún usuario con rol `admin`, el CLI inserta un estado `pending` dentro de una transacción, verifica nuevamente la ausencia de administradores dentro de la misma transacción, crea el usuario con rol `admin` y completa el estado.
- Si ya existe un usuario con rol `admin`, el CLI consume el bootstrap sin pedir contraseña y sin modificar usuarios.
- El camino de consumo revalida dentro de la transacción que exista al menos un usuario con `role: 'admin'`, independientemente de su propiedad `active`. Si no existe, aborta con `BOOTSTRAP_ADMIN_REQUIRED` y no inserta `BootstrapState`. Un administrador inactivo también consume el bootstrap.
- Si durante el camino de creación aparece un usuario con rol `admin` dentro de la transacción, el bootstrap se consume sin crear un segundo administrador.
- Limitación conocida del camino B: la comprobación de que existe un administrador y la escritura del estado se ejecutan en una transacción, pero MongoDB no garantiza que el último administrador no pueda eliminarse concurrentemente entre la lectura y el commit. Por el aislamiento por snapshot y la concurrencia entre operaciones, la transacción actual reduce pero no elimina completamente ese riesgo. La protección contra la eliminación del último administrador deberá abordarse cuando se implemente la administración de usuarios; D5.0 no agrega locks ni rediseña las transacciones.
- La creación del usuario y el estado `completed` se confirman o revierten juntos. Un fallo al crear el usuario o al completar el estado no deja escrituras parciales.
- Si el resultado del commit es ambiguo, por ejemplo porque se pierde la respuesta después de un commit exitoso, una nueva ejecución encuentra el estado persistido o el `_id` duplicado y responde `BOOTSTRAP_ALREADY_CONSUMED`. El CLI no puede distinguir si el commit ocurrió antes o después de perder la respuesta; D5.0 no ofrece reintento automático ni garantías adicionales de idempotencia más allá del estado persistido.
- La contraseña se solicita de forma interactiva y sin eco, exige confirmación y no se acepta por argumentos ni variables de entorno. No se registra en logs ni se devuelve en la salida.
- `Ctrl+C` cancela la operación antes de escribir. La conexión a MongoDB se cierra en `finally` ante cualquier error. Si el cierre de la sesión o de la conexión falla, se registra una advertencia genérica sin reemplazar ni ocultar el error original.
- El modelo `User` no se modificó; se reutilizan `password.service.js` y las validaciones existentes.
- La limpieza de las pruebas de integración se hace por identificadores y emails únicos de prueba; no se usa `dropDatabase` ni limpiezas globales.
- Pruebas: `backend/tests/bootstrap.service.mongo.test.js`, `backend/tests/create-admin.cli-unit.test.js`, `backend/tests/bootstrap-target.test.js`, `backend/tests/bootstrap-state.model.test.js`, `backend/tests/bootstrap.service.unit.test.js` y `backend/tests/read-secret.test.js`.
- Las pruebas de integración cubren el camino B con administrador activo, sin administradores visibles y con solo un administrador inactivo; en este último caso se verifica que el bootstrap se consume igualmente. También cubren la inmutabilidad de los datos del administrador existente; concurrencia de siete llamadas a `createFirstAdmin` y a `consumeBootstrapForExistingAdmin`; concurrencia mixta cuando no hay administradores visibles; el mapeo directo de `E11000` de `_id` y de `email`; el rollback forzado de usuario y estado; y las ramas `matchedCount: 0` de ambos caminos de `createFirstAdmin`.
- Para no borrar usuarios ajenos ni depender del estado global, las pruebas que necesitan ausencia total de administradores usan `withNoVisibleAdmins`, que intercepta temporalmente `User.exists` y lo restaura en un bloque `finally`. La prueba del administrador inactivo usa `withOnlyAdmin`, que limita temporalmente las consultas de administradores a ese usuario y restaura `User.exists` en `finally`. Las transacciones y el estado se siguen ejecutando contra `inventario_test`.
- Resultado de la suite al revisar D5.0: **283 pruebas aprobadas, 0 fallidas**.

## Listado paginado de usuarios (D5.1-A)

Estado: aprobado y cerrado.

- `GET /api/users` es exclusivo para administradores. La ruta aplica `requireAuth` y después `authorizeRoles('admin')`; sin sesión responde `401 AUTH_REQUIRED` y un empleado autenticado recibe `403 AUTH_FORBIDDEN`. El rol se obtiene de MongoDB mediante `authenticateOptional`; no se confía en el JWT ni en datos del frontend.
- El montaje global de `/api` sigue aplicando `authenticateOptional` y `requireCsrf`. Por ser `GET`, la petición no requiere token CSRF, pero las mutaciones bajo `/api` continúan protegidas por el middleware global.
- Un middleware reutilizable `noStore`, registrado en `app.js` sobre `/api/users` antes de `authenticateOptional` y `requireCsrf`, establece `Cache-Control: no-store` en todas las respuestas de esa ruta y sus subrutas. La respuesta exitosa devuelve `{ data, meta }`. Cada usuario incluye únicamente `_id`, `name`, `email`, `role` y `active`; `_id` se serializa como string.
- La proyección explícita excluye `passwordHash`, `createdAt` y `updatedAt` de la respuesta. `createdAt` se usa internamente para ordenar, pero no forma parte de la proyección.
- Se incluyen usuarios activos e inactivos. El orden es `{ createdAt: -1, _id: -1 }`, con `_id` como desempate estable.
- Paginación: `page` predeterminado 1, `limit` predeterminado 20 y máximo 100. Se valida que `page`, `limit` y `(page - 1) * limit` sean enteros positivos o desplazamientos seguros. Una página fuera de rango responde `200` con `data: []`.
- Parámetros inválidos: `400 INVALID_QUERY`. Se rechazan valores vacíos, repetidos o no string en `page` y `limit`, valores numéricos inválidos y un `search` de más de 254 caracteres después de `trim()`. Los parámetros desconocidos se ignoran.
- Búsqueda: coincidencia parcial sobre `email`, insensible a mayúsculas y con `trim()`. Los metacaracteres de expresiones regulares se escapan para tratarlos como texto literal; no se usa `$where`.
- `total` cuenta únicamente los usuarios que coinciden con el filtro. `totalPages` se calcula sobre ese total y es `0` cuando no hay coincidencias. El conteo y el listado son dos consultas independientes, sin transacción; se acepta una posible diferencia ante escrituras concurrentes.
- No se agregaron índices. La búsqueda parcial con regex y la ordenación por `createdAt` pueden tener un costo creciente con el volumen de usuarios; la estrategia de índices podrá evaluarse posteriormente si el rendimiento lo justifica.
- Las pruebas de integración usan exclusivamente `inventario_test`, emails únicos e identificadores controlados, y limpian cada documento creado mediante `_id`. No usan `dropDatabase`, `deleteMany({})` ni `resetTestDB`.
- Resultado histórico de cierre de D5.1-A: **312 pruebas aprobadas, 0 fallidas**.

## Consulta individual de usuarios (D5.1-B)

Estado: aprobado y cerrado.

- `GET /api/users/:id` es exclusivo para administradores. Reutiliza `requireAuth` y `authorizeRoles('admin')`; sin sesión responde `401 AUTH_REQUIRED` y un empleado autenticado recibe `403 AUTH_FORBIDDEN`. El rol se obtiene de MongoDB mediante `authenticateOptional`, no del JWT ni del frontend.
- El ID se valida antes de llamar al servicio: exactamente 24 caracteres hexadecimales, sin recortar espacios ni corregir formatos. Los IDs válidos se normalizan a minúsculas. Un ID inválido responde `400 BAD_REQUEST`; uno válido inexistente, `404 NOT_FOUND`.
- Una codificación URL inválida se normaliza localmente a `400 BAD_REQUEST`; no se modificó el error handler global. Express decodifica el parámetro antes de ejecutar `requireAuth`, por lo que ese caso puede responder `400` sin sesión. No se revela si el usuario existe y el orden autenticación-antes-de-ID se garantiza para IDs bien formados.
- El servicio usa exclusivamente `User.findById()`, una proyección explícita de `_id`, `name`, `email`, `role` y `active`, y una serialización de lista blanca independiente. No ejecuta consultas adicionales ni operaciones de escritura y no depende de Express.
- La serialización comprueba `_id` ObjectId, `name`, `email` y `role` como strings, y `active` como boolean. Los documentos incompatibles producen `500 INTERNAL_ERROR` sin convertir valores ni exponer el documento.
- Se incluyen usuarios activos e inactivos. Consultar un usuario no modifica su documento, su estado de autenticación ni campos asociados.
- `no-store` se registra al inicio de la aplicación, antes de CORS, `parseCookies`, `express.json`, autenticación y CSRF. Por eso cubre `200`, `400`, `401`, `403`, `404`, `500`, `HEAD`, métodos no permitidos, rechazos CSRF, JSON malformado, preflight CORS y rutas inexistentes bajo `/api/users`.
- Las pruebas de integración usan exclusivamente `inventario_test`, datos propios y limpieza por `_id`. Cubren contrato, roles actuales, aislamiento concurrente, no modificación, no-store, JSON malformado, preflight CORS y errores controlados.
- La consulta de detalle realiza una sola llamada `findById()`. `authenticateOptional` mantiene además su consulta independiente para reconocer el rol actual del usuario autenticado.
- Resultado histórico de cierre de D5.1-B: **345 pruebas aprobadas, 0 fallidas**, en dos ocasiones consecutivas.

## Creación de empleados (D5.1-C)

Estado: aprobado y cerrado.

- `POST /api/users` crea exclusivamente usuarios con rol `empleado` y `active: true`. El cliente no puede elegir ni modificar el rol ni el estado: el servicio construye explícitamente el documento y rechaza campos adicionales. No se usa `new User(req.body)` ni asignación masiva.
- La operación es exclusiva para administradores. Reutiliza el montaje global de autenticación y CSRF y la ruta aplica `requireAuth`, seguido de `authorizeRoles('admin')`. No se modificaron los middlewares compartidos de autenticación, autorización ni CSRF.
- La precedencia se conserva: sin sesión y con token CSRF ausente responde `403 CSRF_TOKEN_MISSING`; con token CSRF inválido, `403 CSRF_TOKEN_INVALID`; sin sesión con CSRF anónimo válido, `401 AUTH_REQUIRED`; empleado autenticado con CSRF válido, `403 AUTH_FORBIDDEN`; administrador sin CSRF válido, `403`; administrador con CSRF válido puede crear. El rol se obtiene de MongoDB, no del JWT ni del cliente.
- Entrada aceptada: exclusivamente `name`, `email` y `password`. Se rechazan campos ausentes, adicionales, tipos incorrectos y cuerpos que no sean objetos válidos. Todos los errores de entrada responden `400 VALIDATION_ERROR`, incluido el JSON malformado y el cuerpo ausente o inválido. El tratamiento especial de JSON malformado se limitó a `POST /api/users` en D5.1-C; los demás endpoints conservaban entonces `400 INVALID_JSON`. D5.1-D amplió posteriormente ese tratamiento a `PATCH /api/users/:id` con `400 VALIDATION_ERROR`.
- El nombre se recorta con `trim`, exige entre 2 y 80 caracteres y conserva mayúsculas, acentos y espacios internos. La regla se implementó de forma independiente y no se modificó el bootstrap del primer administrador.
- El email se recorta y se convierte a minúsculas antes de validar formato y máximo de 254 caracteres. La búsqueda de duplicados usa el email normalizado y el documento se guarda normalizado.
- La contraseña exige al menos 8 caracteres y un máximo de 72 bytes UTF-8. No se recorta ni se convierte a minúsculas; se hashea exactamente el contenido recibido. Se reutiliza `hashPassword()` de `password.service.js`, con `bcryptjs 3.0.3` y costo 12. No se agregaron dependencias.
- Orden del servicio: validación del cuerpo, rechazo de campos, normalización y validación de nombre y email, validación de contraseña, comprobación de email existente, cálculo del hash, construcción explícita del documento, una única llamada a `User.create()` y serialización de lista blanca. No se calcula el hash si la entrada es inválida o el email ya existe.
- Unicidad: se reutiliza el índice único existente de `email`, sin índices redundantes, migraciones ni cambios de configuración global. La comprobación previa con el email normalizado devuelve `409 EMAIL_ALREADY_EXISTS`; si dos solicitudes concurrentes superan la comprobación, el índice permite persistir una sola y la otra se convierte desde `E11000` al mismo `409`. No se agregaron transacciones, reintentos adicionales ni idempotencia.
- La respuesta exitosa es `201 Created`, con `Location: /api/users/{id}` y `{ data: { _id, name, email, role, active } }`. No se devuelven contraseñas, hashes, tokens, `createdAt`, `updatedAt` ni otros campos internos. La serialización usa una lista blanca explícita y un fallo de serialización termina en `500 INTERNAL_ERROR` sin respuesta parcial.
- `Content-Type` se valida localmente para esta ruta: la validación acepta el media type `application/json` con sus parámetros y responde `415 UNSUPPORTED_MEDIA_TYPE` cuando el media type es distinto. Esa validación no implica que todos los charset sean procesables por `express.json()`: en D5.1-C no se agregó un tratamiento específico para charset no soportado y ese caso conserva el tratamiento previo de `express.json()`/manejador; el `415 UNSUPPORTED_MEDIA_TYPE` sanitizado para ese caso se incorporó posteriormente en D5.1-D, únicamente para `PATCH /api/users/:id`. El límite JSON existente de 1 MB se conserva; para esta operación, superarlo responde `413 PAYLOAD_TOO_LARGE`. En D5.1-C, los ajustes de 413, JSON malformado y sanitización se limitaron a `POST /api/users`; D5.1-D amplió posteriormente el manejador global para `PATCH /api/users/:id`.
- Los errores inesperados responden `500 INTERNAL_ERROR` sin stack, consultas, documentos, contraseñas, hashes ni tokens. Para esta operación el manejador registra únicamente un mensaje técnico mínimo y sanitizado; no registra el error completo. En D5.1-C, los demás endpoints conservaban su tratamiento anterior; D5.1-D amplió posteriormente el tratamiento de `PATCH /api/users/:id`.
- `Cache-Control: no-store` se mantiene para todas las respuestas de `/api/users`, incluidas `201`, `400`, `401`, `403`, `409`, `413`, `415`, `500` y JSON malformado. En D5.1-C, `HEAD` no ejecuta la creación y `PUT`, `PATCH` y `DELETE` sobre `/api/users` no escriben. D5.1-D agrega `PATCH /api/users/:id`.
- Las pruebas de integración usan exclusivamente `inventario_test`, `User.init()` para inicializar el índice, emails únicos e identificadores propios, y limpian cada documento mediante `_id`. No se usa `dropDatabase`, `deleteMany({})` ni `resetTestDB`.
- Limitación conocida: el índice es único y global, sin filtro ni `collation`; los usuarios inactivos también ocupan el email. Si existieran documentos históricos duplicados o emails antiguos sin normalizar, la creación del índice o la garantía de unicidad podrían fallar. No se modifican datos históricos ni se ejecutan migraciones; si el índice no puede inicializarse por duplicados, debe detenerse la operación e informarse.
- Pruebas: `backend/tests/users.create.service.test.js`, `backend/tests/users.create.routes.test.js` y `backend/tests/users.create.routes.mongo.test.js`.
- Corrección posterior de D5.1-C: la detección de la ruta de creación en `errorHandler.js` se normalizó a minúsculas para cubrir `/api/users`, `/api/users/`, `/API/USERS` y `/API/USERS/`. Resultado específico: **35/35**; regresión segura: **343/343**; las **37** pruebas de `auth.middleware.test.js` quedaron pendientes por su limpieza global mediante `resetTestDB()`. El resultado histórico de 379 pruebas dejó de ser el vigente.

## Actualización de empleados (D5.1-D)

Estado: implementado, pendiente de revisión y aprobación.

- `PATCH /api/users/:id` es exclusivo para administradores. Reutiliza `requireAuth` y `authorizeRoles('admin')`. La ausencia o invalidez del token CSRF puede responder `403` antes que `401`: token ausente, `403 CSRF_TOKEN_MISSING`; token inválido, `403 CSRF_TOKEN_INVALID`; sin sesión con CSRF anónimo válido, `401 AUTH_REQUIRED`; empleado autenticado, `403 AUTH_FORBIDDEN`. El rol se obtiene de MongoDB mediante `authenticateOptional`, no del JWT ni del frontend.
- La precedencia no es uniforme. Los errores de `express.json()` (JSON malformado, charset no soportado y payload mayor a 1 MB) y la decodificación URL inválida pueden ocurrir antes de autenticación y autorización. Para una solicitud con ID bien formado y cuerpo válido, el orden es autenticación, autorización, validación del ID, validación del cuerpo, búsqueda del usuario objetivo y verificación de que sea `empleado`. Un ID inválido responde `400 VALIDATION_ERROR` con `details[0].field: 'id'`; una codificación URL inválida en `PATCH` también responde `400 VALIDATION_ERROR`. La consulta `GET /api/users/:id` conserva `400 BAD_REQUEST`.
- Solo se pueden modificar empleados. Un administrador objetivo responde `403 FORBIDDEN` y no se escribe. Los empleados inactivos sí pueden actualizarse y reactivarse.
- Campos permitidos: `name`, `email` y `active`, todos opcionales, pero se exige al menos uno. Se rechazan cuerpos que no sean objetos, cuerpos vacíos, campos adicionales y cualquier intento de modificar `role`, `password`, `passwordHash`, `_id` o timestamps. No se usa asignación masiva.
- `name` se recorta, exige entre 2 y 80 caracteres y conserva mayúsculas, acentos y espacios internos. `email` se recorta, se convierte a minúsculas, se valida con el máximo de 254 caracteres y se compara normalizado. `active` acepta exclusivamente booleanos, sin coerción. Los errores de entrada responden `400 VALIDATION_ERROR`.
- Un email ya usado por otro usuario responde `409 EMAIL_ALREADY_EXISTS`. El email propio se permite aunque se envíe con mayúsculas o espacios, porque se normaliza antes de comparar. La unicidad es global y también alcanza a usuarios inactivos; se reutiliza el índice único existente.
- El servicio rechaza el administrador objetivo antes de escribir, valida el documento recuperado con la misma serialización de lista blanca, calcula únicamente los campos cuyo valor normalizado cambió y ejecuta un `findOneAndUpdate` con `$set` explícito, `runValidators` y filtro `{ _id, role: 'empleado' }`. Si el documento recuperado no cumple la lista blanca, responde `500 INTERNAL_ERROR` sin escribir. No se reemplaza el documento completo ni se modifican campos ajenos.
- Sin cambios reales, el servicio devuelve los datos actuales y no ejecuta la escritura; por lo tanto, conserva `updatedAt`. Con cambios reales, Mongoose actualiza `updatedAt` mediante timestamps y conserva `createdAt`. El cliente no puede enviar ni modificar timestamps.
- Concurrencia: no se agregan transacciones, reintentos ni bloqueo optimista. Dos actualizaciones concurrentes de campos distintos se preservan porque cada una escribe solo su `$set`; dos escrituras del mismo campo siguen la regla de última escritura. Si dos solicitudes intentan el mismo email, el índice único permite una sola y la otra se convierte desde `E11000` a `409 EMAIL_ALREADY_EXISTS`. Si el usuario desaparece o cambia a administrador entre la lectura y la escritura, el filtro evita la actualización y el servicio relee para responder `404 USER_NOT_FOUND` o `403 FORBIDDEN`.
- La respuesta exitosa es `200` con `Cache-Control: no-store` y `{ data: { _id, name, email, role, active } }`. No se devuelven `passwordHash`, `createdAt`, `updatedAt` ni otros campos internos. La serialización mantiene la lista blanca existente.
- El middleware local exige el media type `application/json` y acepta parámetros. `express.json()` solo procesa charsets que comienzan con `utf-`; `application/json; charset=utf-8` se acepta. Para `PATCH`, un media type distinto responde `415 UNSUPPORTED_MEDIA_TYPE` desde la ruta y un charset no soportado responde `415 UNSUPPORTED_MEDIA_TYPE` desde el manejador global, sin detalles del parser. `POST /api/users` y los demás endpoints conservan su tratamiento anterior. El límite JSON de 1 MB se conserva; superarlo responde `413 PAYLOAD_TOO_LARGE`.
- El manejador global se amplió de forma mínima para reconocer `PATCH /api/users/:id` de manera case-insensitive y con exactamente un segmento. Para esa operación, un charset no soportado responde `415 UNSUPPORTED_MEDIA_TYPE`, JSON malformado responde `400 VALIDATION_ERROR`, `413` responde `PAYLOAD_TOO_LARGE`, `E11000` responde `409 EMAIL_ALREADY_EXISTS`, `ValidationError` responde `400 VALIDATION_ERROR` y `500` responde `INTERNAL_ERROR` sin stack. El registro de errores internos se limita a `PATCH /api/users/:id: error interno durante la actualización de usuario`. `POST /api/users` conserva su comportamiento y los demás endpoints mantienen su tratamiento anterior.
- `HEAD` no modifica usuarios. `PATCH /api/users` sin ID, `POST`, `PUT` y `DELETE` sobre `/api/users/:id` responden `404 ROUTE_NOT_FOUND` y no escriben. La protección CSRF global se mantiene para todas las mutaciones.
- Las pruebas usan exclusivamente `inventario_test`, `User.init()` para el índice, emails únicos e identificadores propios, y limpian cada documento mediante `_id`. No se usa `dropDatabase`, `deleteMany({})` ni `resetTestDB`.
- Limitaciones: no hay transacciones ni reintentos; una actualización de campos distintos puede perder una escritura si otra operación reemplaza el documento completo fuera de este endpoint. La comprobación previa de email y la escritura no son atómicas, pero el índice único es la garantía final. No se normalizan ni migran emails históricos.
- Pruebas: `backend/tests/users.update.service.test.js`, `backend/tests/users.update.routes.test.js` y `backend/tests/users.update.routes.mongo.test.js`. También se actualizó la expectativa de métodos no permitidos en `backend/tests/users.detail.routes.mongo.test.js` porque `PATCH /api/users/:id` ahora existe. La corrección posterior agregó cobertura de charset no soportado, `charset=utf-8`, `text/plain`, ausencia de `Content-Type`, cuerpos `null`/arrays/primitivos, límites exactos de nombre y email, ID en mayúsculas, barra final, comportamiento de charset en otra ruta y validación previa a la escritura.
- Resultado histórico de la regresión segura al implementar D5.1-D: **382 pruebas aprobadas, 0 fallidas**, excluyendo `auth.middleware.test.js`. No se ejecutó `npm test` completo porque ese archivo usa `resetTestDB()` con `deleteMany({})`; sus 37 pruebas permanecen pendientes.
- Corrección posterior a la auditoría final de D5.1-D: pruebas específicas: servicio **11/11**, rutas **16/16**, integración MongoDB **21/21**; total **48/48**, en dos ejecuciones consecutivas sin fallos. Regresión segura: **391/391**, ejecutada dos veces de forma consecutiva sin fallos y excluyendo `auth.middleware.test.js`. Las **37** pruebas de ese archivo siguen pendientes porque esa suite contiene operaciones de limpieza global no autorizadas. El resultado histórico de la implementación original es **382/382** y no el resultado definitivo vigente.

## Rate limiting

Pendiente antes de producción. El login debe limitar intentos por IP y/o cuenta, responder de forma genérica y no revelar si un email existe. No se agregó `express-rate-limit` en D1 por decisión de alcance.
