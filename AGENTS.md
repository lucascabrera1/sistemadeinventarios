# AGENTS.md

## 1. Objetivo del proyecto

Este proyecto es un sistema de gestión de ventas e inventario desarrollado como proyecto de portfolio.

El objetivo no es solamente obtener código funcional, sino construir un sistema seguro, mantenible y comprensible para poder explicar sus decisiones técnicas.

El desarrollo debe ser incremental, con revisión y aprobación antes de avanzar entre subgrupos.

## 2. Forma de trabajo

Estas reglas son obligatorias:

1. Antes de implementar una funcionalidad, inspeccioná el código existente y la documentación relevante.
2. Si la tarea requiere diseño, primero presentá una propuesta de implementación.
3. No modifiques archivos hasta recibir aprobación explícita cuando la tarea sea de planificación o diseño.
4. Dividí las funcionalidades grandes en subgrupos pequeños y verificables.
5. Implementá únicamente el subgrupo aprobado.
6. No avances al siguiente subgrupo sin aprobación explícita.
7. No amplíes el alcance por iniciativa propia.
8. No reescribas código que ya funciona si no existe una razón concreta.
9. Priorizá cambios pequeños y fáciles de revisar.
10. Si encontrás un problema fuera del alcance, informalo y esperá instrucciones.

### Explicaciones y aprendizaje

El usuario está aprendiendo y necesita comprender el código, no solamente recibir una implementación.

Al terminar cada subgrupo, informá:

- Qué se implementó.
- Qué archivos se crearon o modificaron.
- Cómo funciona el recorrido de la petición.
- Por qué se tomó cada decisión importante.
- Qué pruebas se ejecutaron y sus resultados.
- Qué limitaciones o riesgos quedan pendientes.

Utilizá explicaciones claras, en español, con ejemplos concretos.

No des por entendido un concepto solamente porque las pruebas pasan.

## 3. Tecnologías y versiones

### Backend

- Node.js 24.18.0.
- JavaScript con ES Modules.
- Express 4.22.3.
- MongoDB 5.0.9.
- Mongoose 7.8.14.

### Frontend previsto

- React 18.2.
- JavaScript.
- Vite.
- React Router DOM 6.
- Redux.
- Redux Thunk.
- Axios.
- Bootstrap 5.
- React-Bootstrap.
- React Hook Form.
- Recharts.

No incorporar tecnologías diferentes sin aprobación.

### Dependencias

- No actualizar versiones existentes por iniciativa propia.
- No instalar librerías nuevas sin justificar su necesidad y solicitar aprobación.
- No migrar de Express 4 a Express 5.
- No migrar de Mongoose 7 a Mongoose 9.
- No introducir TypeScript.
- No introducir Next.js.

## 4. MongoDB y entorno

Existen dos instancias independientes:

- Puerto 27017: instancia original del usuario.
- Puerto 27018: instancia exclusiva del proyecto.

Reglas obligatorias:

- Nunca modificar, detener, reiniciar ni borrar datos de la instancia 27017.
- La base principal del proyecto es `inventario`.
- Las pruebas de integración deben utilizar exclusivamente `inventario_test`.
- URI principal: `mongodb://127.0.0.1:27018/inventario?replicaSet=rs0`.
- URI de pruebas: `mongodb://127.0.0.1:27018/inventario_test?replicaSet=rs0`.
- No ejecutar pruebas contra la base principal.
- No borrar colecciones ni utilizar limpiezas globales que puedan afectar datos ajenos a la prueba.
- Limpiar únicamente los documentos creados por cada prueba, preferentemente mediante sus identificadores.
- Si se necesita iniciar una instancia temporal para las pruebas, verificar su configuración y eliminar únicamente sus propios archivos temporales al finalizar.

Nunca asumir que MongoDB está levantado. Verificarlo antes de ejecutar pruebas de integración.

## 5. Arquitectura del backend

Respetar la arquitectura existente:

- `src/config`: configuración y conexión.
- `src/controllers`: controladores HTTP.
- `src/middlewares`: middlewares.
- `src/models`: modelos Mongoose.
- `src/routes`: rutas.
- `src/services`: lógica de negocio.
- `src/utils`: utilidades.

Responsabilidades:

- Las rutas definen endpoints y orden de middlewares.
- Los controladores gestionan la entrada y salida HTTP.
- Los servicios contienen la lógica de negocio.
- Los modelos representan los documentos y sus restricciones.
- Los middlewares gestionan autenticación, autorización y validaciones transversales.
- Las utilidades contienen funciones reutilizables sin responsabilidad HTTP.

No mezclar lógica de negocio compleja dentro de los controladores.

Respetar los nombres, convenciones, imports y exports existentes.

## 6. Autenticación y seguridad

El Grupo D4 está implementado y aprobado.

Funcionalidades existentes:

- `POST /api/auth/login`.
- `POST /api/auth/logout`.
- `GET /api/auth/me`.
- `GET /api/auth/csrf`.
- Middleware `authenticateOptional`.
- Middleware `requireAuth`.
- Middleware `authorizeRoles(...roles)`.
- Revocación de JWT mediante `RevokedToken`.
- Protección CSRF global para operaciones mutantes bajo `/api`.

Reglas:

1. No almacenar JWT en localStorage ni sessionStorage.
2. La sesión utiliza cookie HttpOnly.
3. No devolver JWT ni hashes de contraseña en las respuestas.
4. No confiar en roles enviados por el frontend ni en roles incluidos en el JWT.
5. Consultar el rol actual desde MongoDB mediante el mecanismo de autenticación existente.
6. Las operaciones administrativas deben exigir `requireAuth` y el rol correspondiente.
7. Las rutas mutantes deben mantener la protección CSRF global.
8. No desactivar ni duplicar la protección CSRF sin una justificación y aprobación explícitas.
9. No cambiar las opciones de cookies existentes sin autorización.
10. No revelar si una cuenta existe cuando el diseño requiere errores genéricos.

### Contraseñas

- Utilizar el servicio existente `password.service.js`.
- Bcrypt con cost 12.
- Mínimo 8 caracteres.
- Máximo 72 bytes UTF-8.
- Nunca almacenar contraseñas originales.
- Nunca registrar contraseñas en logs.
- Nunca incluir contraseñas en mensajes de error.

### Usuarios

Roles existentes:

- `admin`
- `empleado`

No implementar registro público.

La creación de administradores adicionales se realiza mediante el mecanismo CLI existente, salvo aprobación de un cambio de diseño.

## 7. Formato de respuestas HTTP

Mantener el formato actual:

Respuesta exitosa:

`{ data: ... }`

Respuesta con error:

`{ error: { message, code, details? } }`

Respetar los códigos HTTP adecuados:

- 400: entrada inválida.
- 401: falta autenticación o credenciales inválidas.
- 403: usuario autenticado sin permisos.
- 404: recurso inexistente.
- 409: conflicto.
- 500: error interno.

No devolver trazas, secretos ni información interna al cliente.

## 8. Dinero e inventario

Reglas del dominio:

- El dinero se representa internamente mediante centavos enteros.
- La API utiliza valores decimales como strings cuando corresponda.
- El backend es la fuente de verdad de los cálculos.
- Utilizar las funciones existentes de `money.js`.
- No utilizar operaciones de punto flotante para cálculos monetarios sensibles.
- Los descuentos deben respetar la representación actual en puntos básicos.
- Las operaciones de stock deben evitar inconsistencias y actualizaciones concurrentes incorrectas.
- Las ventas deben conservar snapshots de los datos relevantes.
- Los movimientos de inventario deben ser inmutables según el diseño aprobado.
- Las anulaciones deben respetar las reglas de reposición de stock.

No cambiar estas reglas sin aprobación.

## 9. Pruebas

Antes de dar por terminado un subgrupo:

1. Crear o actualizar pruebas unitarias.
2. Crear o actualizar pruebas de integración cuando corresponda.
3. Ejecutar las pruebas específicas del subgrupo.
4. Ejecutar la suite completa cuando sea viable.
5. Informar cantidad de pruebas aprobadas y fallidas.
6. Investigar cualquier fallo antes de declarar el trabajo terminado.
7. No eliminar pruebas existentes para conseguir que la suite pase.

Comando principal:

`npm test`

Si se ejecuta `npm audit`, informar los resultados y distinguir vulnerabilidades preexistentes de las introducidas por los cambios.

No solucionar vulnerabilidades actualizando dependencias mayores sin autorización.

## 10. Documentación

Actualizar `docs/security.md` cuando se incorporen cambios relevantes de seguridad.

Mantener la documentación coherente con la implementación real.

No marcar una funcionalidad como completada o aprobada si no se implementó, revisó y probó.

## 11. Límites de actuación

No realizar sin aprobación explícita:

- Cambios de arquitectura.
- Migraciones de versiones.
- Instalación de nuevas dependencias.
- Eliminación o reescritura de funcionalidades existentes.
- Cambios en configuración de MongoDB.
- Cambios en autenticación, cookies o CSRF.
- Implementación de funcionalidades fuera del subgrupo aprobado.
- Avance al siguiente subgrupo.

Si una instrucción contradice estas reglas, detenerse y consultar.

## 12. Informe final obligatorio

Al terminar una tarea, presentar un resumen con:

### Implementación
- Qué se hizo.
- Archivos creados.
- Archivos modificados.

### Funcionamiento
- Explicación sencilla del recorrido.
- Decisiones técnicas relevantes.

### Verificación
- Pruebas ejecutadas.
- Resultados.
- Auditoría de dependencias, si corresponde.

### Pendientes
- Problemas detectados.
- Riesgos.
- Decisiones que necesitan aprobación.

### Estado
Indicar una sola opción:

- Implementado, pendiente de revisión.
- Implementado y revisado, pendiente de aprobación.
- Aprobado y cerrado.

Nunca avanzar automáticamente a la siguiente tarea.