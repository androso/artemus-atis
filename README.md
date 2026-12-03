# Artemus App — Sistema de Distribución de Vivienda 2D

### US-09 — Revisión por arquitecto

La pestaña **6. Revisión** abre automáticamente para arquitectos. Consolida terreno,
espacios, preferencias, versión aceptada e historial; permite inspeccionar el plano y
descargar PDF/DXF. Solo un arquitecto puede emitir `APROBADO` o `REQUIERE_AJUSTES`
sobre una versión `ACEPTADA`. Requerir ajustes exige al menos 20 caracteres de
observaciones, sin espacios exteriores. El dictamen, los estados de proyecto y
propuesta y la notificación al propietario se guardan en una sola transacción.

Rutas autenticadas: `GET /api/proyectos/<id>/auditoria`,
`POST /api/proyectos/<id>/revision`, `GET /api/notificaciones` y
`POST /api/notificaciones/<nid>/leer`. El servidor obtiene el destinatario desde la
sesión y no permite leer notificaciones de otras cuentas. El propietario recibe
tarjetas de notificaciones pendientes y puede marcarlas como leídas.

`tests/test_web_e2e.py` ejecuta US-01 a US-10 contra HTTP real en un puerto efímero,
incluyendo edición geométrica, restauración, aceptación, ambas descargas y revisión.
`tests/test_architecture.py` verifica las dependencias entre capas y que el SQL
permanezca en los modelos.

> **Proyecto Integrador ATIS — Universidad de Oriente (UNIVO)**  
> **Ciclo 02/2026 — Planificación Ágil (Sprint 0), Modelado UML y Arquitectura en Capas**  
> **Tablero de GitHub Projects:** [Artemus App — ATIS Capstone](https://github.com/users/androso/projects/9)

---

## Arquitectura en tres capas

La aplicación sigue la arquitectura de la Práctica 06. Las vistas reciben solicitudes,
llaman a los controladores y preparan las respuestas. Los controladores aplican las
reglas de negocio y coordinan las transacciones. Los DAO de `src/models/` poseen el
SQL y acceden a SQLite a través de `ConexionBD`.

```text
Frontend ──HTTP──> src/views/ ──> src/controllers/ ──> src/models/ ──> SQLite
                         │              │                  │
                  validar formato   reglas y flujo      SQL y datos
```

`src/bootstrap.py` crea la conexión, los controladores y las vistas y los conecta con
el servidor HTTP. El código de planos libres sigue las mismas capas: sus DAO están en
`src/models/`, la validación y la exportación se coordinan desde `src/controllers/`,
y `src/views/web_server.py` expone la API autenticada. Los módulos de `backend/` solo
mantienen compatibilidad con imports existentes; no implementan SQL ni reglas.

Las pruebas de `tests/test_architecture.py` protegen la dirección de dependencias,
verifican que los modelos sean los únicos módulos de la aplicación que contienen SQL
y `sqlite3`, y comprueban los puntos de entrada y el endpoint de salud.

## Iniciar Artemus

Desde la raíz del repositorio, instala las dependencias de la interfaz e inicia el
servidor de la aplicación:

```sh
npm --prefix frontend ci
python run.py --port 8000
```

`run.py` delega en `app.py`, que construye la aplicación desde `src/bootstrap.py` y
arranca el servidor de `src/views/web_server.py`. El servidor responde en
`http://127.0.0.1:8000`; la ruta `/api/health` permite comprobar que está activo.
Si `frontend/dist` existe, el servidor entrega la interfaz compilada. Para desarrollar
la interfaz con Vite, en otra terminal ejecuta:

```sh
npm --prefix frontend run dev
```

Abre la dirección que muestra Vite y registra una cuenta de propietario o arquitecto.
Al iniciar sesión, Artemus abre el panel asociado a la cuenta.

Opciones del servidor:

- `--db` el archivo SQLite para proyectos Artemus y autenticación.
- `--plans-db` el archivo SQLite de planos libres.
- `--exports-dir` el destino de las exportaciones de proyectos.
- `--no-seed` desactiva los planos libres de ejemplo. `--seed-demo` crea las cuentas y el proyecto de ejemplo de Artemus.

Para correr la aplicación sin datos de demostración, usa `python run.py --no-seed`.
Usa bases de datos locales para cualquier prueba con las cuentas demo.

## Ejecutar registro e inicio de sesión

El primer inicio de sesión requiere una conexión a la API y a la base SQLite configurada.
Registra una cuenta como propietario o arquitecto. Al iniciar sesión, la aplicación abre
el panel correspondiente al rol de la cuenta.

### API de autenticación

| Método y ruta | Resultado |
|---|---|
| `POST /api/auth/register` | Crea una cuenta e inicia la sesión. |
| `POST /api/auth/login` | Inicia la sesión con correo y contraseña. |
| `GET /api/auth/me` | Devuelve el usuario y la ruta de su panel si tiene una sesión activa. |
| `POST /api/auth/logout` | Revoca la sesión actual y borra la cookie. |

La API guarda el JWT en una cookie `HttpOnly` con `SameSite`. La sesión se cierra tras 60 minutos sin actividad autenticada en la API o al alcanzar siete días de vigencia.

Para servir la API por HTTPS, configura `ARTEMUS_COOKIE_SECURE=1` y un secreto persistente de al menos 32 bytes en `ARTEMUS_JWT_SECRET`. Sirve la interfaz y la API en el mismo origen. La API puede restaurar sesiones activas tras reiniciarse si conserva la base de datos y el secreto.

### Planos libres de SpacePlanner (US-11)

Inicia sesión y abre **Planos libres** para crear, importar u organizar planos. Puedes importar los JSON exportados desde la rama demo. El servidor guarda los planos en `spaceplanner.db`. Puedes elegir otro archivo con `--plans-db` y desactivar los ejemplos con `--no-seed`.

Quien crea el plano puede compartirlo con otra cuenta por su correo de Artemus y elegir lectura o edición. Puede cambiar el permiso o revocarlo desde el mismo menú. Los planos usan la API autenticada `/api/plans`. Si alguien guardó una revisión más reciente, vuelve a abrir el plano antes de continuar la edición.

### API de proyectos y terreno (US-02)

Todas las rutas requieren una sesión activa. El propietario solo ve y modifica sus proyectos. El arquitecto puede leer todos los proyectos, pero no modificarlos.

| Método y ruta | Resultado |
|---|---|
| `GET /api/proyectos` | Lista los proyectos visibles para el usuario. |
| `POST /api/proyectos` | Crea un proyecto con `nombre` y `descripcion`. Solo para propietarios. |
| `GET /api/proyectos/<id>` | Devuelve un proyecto. |
| `DELETE /api/proyectos/<id>` | Elimina el proyecto y su terreno. Solo para su propietario. |
| `GET /api/proyectos/<id>/terreno` | Devuelve el terreno (o `null` si aún no se registró) y `margen_consistencia`. |
| `PUT /api/proyectos/<id>/terreno` | Registra o actualiza `frente`, `fondo`, `area_total`, `orientacion` y `retiro`. Solo para el propietario. |

Reglas del terreno:

- `frente` y `fondo` deben estar entre 1 y 1 000 m, y `area_total` entre 1 y 1 000 000 m². El `retiro` debe ser 0 o más, y menor que la mitad del lado más corto.
- Si el área total difiere de frente × fondo más que `margen_consistencia` (15 % por defecto), la API guarda el terreno como irregular y devuelve una `advertencia`. El formulario toma el margen de la respuesta del `GET`, así que muestra el mismo aviso que el servidor.
- `area_construible_planta` es una estimación: `(frente − 2·retiro) × (fondo − 2·retiro) × mín(1, área total ÷ (frente × fondo))`. En un terreno rectangular es el rectángulo que queda dentro del retiro. En un terreno irregular más pequeño que frente × fondo se reduce en la misma proporción, así que nunca supera el área total. Sin la forma real del terreno no hay un valor exacto.

Los errores de validación responden 400 con el detalle de cada campo en `campos`.

### API de propuesta conceptual 2D (US-05)

La propuesta se genera con los datos guardados del proyecto: terreno, espacios y preferencias. El cuerpo del `POST` va vacío (o `{}`).

| Método y ruta | Resultado |
|---|---|
| `GET /api/proyectos/<id>/propuesta` | Devuelve la `propuesta` (o `null`), todas las `versiones` (la más reciente primero, cada una con su `geometria` y `es_activa`), la `version_activa` y los `pendientes`. |
| `POST /api/proyectos/<id>/propuesta/generar` | Genera la siguiente versión mayor (`v1.0`, `v2.0`, …) y responde 201. Solo para el propietario. |

Reglas de la generación (`src/controllers/propuesta_controller.py`). Todo ocurre en una sola transacción: si una regla falla, se hace rollback y no queda escrita ninguna propuesta, versión ni cambio de estado.

- Requisitos: terreno, preferencias de vivienda, al menos un espacio de la zona social, un dormitorio y un baño. Si falta algo responde 400 con la lista en `detalles.pendientes`; el `GET` devuelve esa misma lista en `pendientes`.
- Cada espacio debe cumplir su área mínima habitable del catálogo (400).
- Sobreocupación: si el área solicitada supera el área construible total (`area_construible_planta × numero_plantas`), responde 422 con `area_solicitada`, `area_construible_total` y `exceso_m2` en `detalles`.
- Al generar, la propuesta queda en `BORRADOR`, las versiones en `BORRADOR` anteriores pasan a `OBSOLETA` (una `ACEPTADA` no cambia) y el proyecto pasa a `CON_PROPUESTA`.
- La versión activa es la `ACEPTADA`, o la más reciente si no hay ninguna.
- Una versión no se puede modificar: un trigger de la base de datos rechaza cualquier cambio salvo el de `estado` (para US-07).

Cómo se distribuye cada planta (`src/controllers/layout_engine.py`, funciones puras):

- Las medidas están en metros. `x` recorre el frente y `y` va de la calle (0) al fondo.
- Se generan todas las plantas de `1` a `numero_plantas`. Cada recinto va en su `planta_preferida` (la distribución por niveles de US-04). Una planta sin recintos conserva la escalera y un descanso. Si hay más de una planta, la escalera ocupa las mismas coordenadas en todas.
- Los recintos se ordenan en filas por zona desde la calle. Un vestíbulo recorre un costado y los pasillos separan las filas, así que cada fila da a un pasillo.
- Para cada planta el motor prueba varios planes: filas por zona, una fila por zona o pocas filas compactas, con y sin pasillos. Se queda con el plan válido que conserva más área: todos los recintos miden al menos 0,9 m de lado y tienen acceso. Si ningún plan es válido, la API responde 422. Un recinto que sola sería una franja angosta se apila con otro de su fila, como un baño en suite.
- Cada regeneración usa la siguiente variante (`variante = versión mayor − 1`; las ediciones y restauraciones no cuentan): alterna el orden de las zonas servicio/privada y el lado del vestíbulo, así que dos versiones con los mismos datos no son iguales.
- Los `estacionamientos` de las preferencias se ubican en planta baja (frente a la vivienda o en una columna lateral, la opción que reduzca menos los recintos), salvo que ya exista una Cochera entre los espacios.
- Con `ampliacion`, `zona_ampliacion` reserva la franja libre más grande de la planta baja; si no queda espacio, se agrega una advertencia.
- Si el área solicitada cabe en el área construible pero no queda lugar para pasillos, todos los recintos de la planta se reducen en la misma proporción y una advertencia lo indica (`factor_escala`). Si tendrían que quedar por debajo del 25 % de su área, la API responde 422.
- `puertas` tiene dos tipos. `tipo: 'paso'` es un vano sin hoja en cada muro donde se tocan dos piezas de circulación (vestíbulo, pasillos y escalera), así que forman una sola red. `tipo: 'puerta'` une cada recinto con la circulación, o con un recinto que ya tiene acceso. La puerta `principal` va en un muro exterior de la circulación (o de un recinto social), el más cercano a la calle. Desde ella se llega a todos los espacios de todas las plantas, pasando por la escalera. `ventanas` se ubican en los muros exteriores.
- `validar_geometria` comprueba que ningún recinto salga del área construible ni se solape con otro de la misma planta (tolerancia de 2 cm), y que cada recinto mida al menos 0,9 m de lado (`DIMENSION_INVALIDA`).
- `validar_accesos` recorre las puertas y los vanos desde la puerta principal, y pasa de una planta a otra por la escalera. Devuelve `SIN_ENTRADA` si no hay puerta principal y `SIN_ACCESO` por cada espacio al que no se llega. Antes de guardar, el controlador ejecuta las dos validaciones sobre cada distribución generada. Si alguna falla, responde 422 con los conflictos en `detalles.conflictos` y no guarda nada.
- `balance_areas` compara el área solicitada con la obtenida de cada recinto y suma la circulación.

El frontend convierte una versión al formato de plano de SpacePlanner 2D con `artemusVersionToSpacePlan` (`frontend/src/utils/artemusToPlan.ts`, tipos en `frontend/src/types/plan.ts`): centímetros, una `Floor` por planta, muros compartidos sin duplicar y puertas, vanos (`passthrough`) y ventanas alojados en su muro. La pestaña Propuesta 2D lo descarga en JSON con **Exportar a SpacePlanner 2D**, hasta que el editor (US-12) esté en `main`.

### Editar, regenerar, restaurar y comparar versiones (US-06)

Cada acción crea una versión nueva en `BORRADOR` y no modifica ni borra el historial. Los borradores anteriores pasan a `OBSOLETA`; una versión `ACEPTADA` no cambia.

| Método y ruta | Resultado |
|---|---|
| `POST /api/proyectos/<id>/propuesta/regenerar` | Genera otra alternativa: la siguiente versión mayor (`v2.0`, `v3.0`, …), con la siguiente variante. 201. Solo para el propietario; 422 si aún no hay propuesta. |
| `POST /api/proyectos/<id>/versiones/<vid>/editar` | Cuerpo `{"espacios": [{"id", "x", "y", "ancho", "alto", "planta"}]}` con los recintos movidos o redimensionados. Guarda una versión menor (`v1.1`, `v1.2`, …) y responde 201. Solo para el propietario. |
| `POST /api/proyectos/<id>/versiones/<vid>/restaurar` | Copia esa versión como nueva versión de trabajo, una versión menor de su versión mayor, y responde 201. Solo para el propietario; 422 si la versión ya es el borrador de trabajo. |
| `GET /api/proyectos/<id>/propuesta/comparar?v1=<vid>&v2=<vid>` | `comparacion`: por recinto, `area_v1`, `area_v2`, `delta_area` y `desplazamiento_m` (distancia entre centros), más `diferencia_area_total` y un `resumen`. |

Reglas de la edición (`PropuestaController.editar_layout` y `aplicar_edicion` en `layout_engine.py`):

- Una versión `ACEPTADA` es de solo lectura (422). Puede restaurarse como una copia de trabajo editable sin modificar el original.
- Solo se mueven y redimensionan recintos. El vestíbulo, los pasillos y la escalera quedan fijos (`CIRCULACION_FIJA`), porque la escalera coincide en todas las plantas.
- La edición se valida igual que una distribución generada: dentro de los retiros y del rectángulo construible (`FUERA_DE_LIMITES`), sin solaparse con otro recinto ni con un estacionamiento (`SOLAPE`), con un lado mínimo de 0,9 m (`DIMENSION_INVALIDA`) y con acceso desde la puerta principal a todos los espacios (`SIN_ACCESO`). Si algo falla, responde 422 con `detalles.conflictos` y no guarda nada. Los datos mal formados (un `id` que no es de la versión, medidas que no son números, una planta inexistente) responden 400.
- Si la edición es válida, se recalculan las puertas, las ventanas, la reserva de ampliación y el balance de áreas. La geometría guarda `editado_manualmente` y `version_origen` (por ejemplo `"v1.0"`); una restauración guarda `restaurada_desde`.
- `numero` sigue siendo secuencial. El código `vM.m` sale de `version_mayor` y `version_menor`, que se guardan en la geometría. Las versiones anteriores a US-06 no los tienen y se muestran como `v<numero>.0`.

En la pestaña Propuesta 2D:
- **Regenerar alternativa** crea la siguiente versión mayor.
- **Editar distribución** activa el modo edición del canvas. Un recinto se arrastra para moverlo y se arrastra su esquina superior derecha para cambiar su tamaño, en pasos de 5 cm. Un borde a menos de 15 cm de otro se pega a él. Con el teclado, las flechas mueven el recinto y Mayús + flechas cambian su tamaño. Las medidas también se escriben en la barra de edición.
- Los recintos que chocan o se salen del terreno se pintan en rojo, la barra se pone roja con la lista de conflictos y el guardado queda bloqueado. Los conflictos que devuelve el servidor, como un recinto sin acceso, se marcan igual.
- El **historial** lista cada versión con su estado y su origen (generada, editada o restaurada), con las acciones **Abrir 2D** y **Restaurar**.
- El **comparador** muestra la tabla de diferencias entre dos versiones.

`spacePlanToArtemusSpaces(plan, baseVersion)` convierte un plano editado en SpacePlanner de vuelta a espacios en metros. Conserva `id`, `zona`, `tipo` y `area_solicitada`. Queda listo para el botón "Guardar versión en Artemus" del editor de US-12, que se conecta cuando ese editor esté en `main`.

### Aceptar una propuesta conceptual (US-07)

`POST /api/proyectos/<id>/versiones/<vid>/aceptar` recibe `{"confirmado": true}` y responde 200 con la versión actualizada, el historial y `estado_proyecto`. Solo el propietario puede aceptar un borrador de su proyecto. Una confirmación ausente o distinta del booleano `true` responde 400. Una versión que no está en borrador o presenta conflictos responde 422. Los conflictos se devuelven en `detalles.conflictos`.

La aceptación marca la versión como `ACEPTADA` y el proyecto y la propuesta como `ACEPTADA_PENDIENTE_REVISION` en la misma transacción. Los borradores restantes pasan a `OBSOLETA`. La versión aceptada sigue activa y es inmutable; el propietario puede restaurar una copia, editar otros borradores o generar alternativas sin alterar el estado de revisión. No se permite una segunda aceptación mientras exista una versión aceptada. Los requisitos (terreno, espacios y preferencias) quedan bloqueados durante la revisión. Cada nueva geometría incluye una firma de los requisitos que la generaron; si cambian o una versión anterior no tiene firma, se exige regenerar antes de aceptar.

El propietario confirma desde el plano o su historial. La pestaña **Revisión** enlaza al plano aceptado y el arquitecto puede abrirlo desde su lista de proyectos.

### Exportación técnica de la propuesta aceptada

| Método y ruta | Archivo |
|---|---|
| `GET /api/proyectos/<id>/exportar/pdf?version_id=<vid>` | PDF 1.4 con ficha, balance y un plano acotado por planta. |
| `GET /api/proyectos/<id>/exportar/dxf?version_id=<vid>` | DXF ASCII 2000 con capas editables y metros a escala 1:1. |

Las rutas exigen una sesión del propietario del proyecto o de un arquitecto con acceso según las reglas del proyecto. Sin `version_id` se usa la versión aceptada. Los borradores no se pueden exportar. Las descargas usan `[Proyecto]_[Version]_[Fecha]` y se guardan en `exports/<proyecto_id>/<version_id>/`, con fecha de El Salvador. La exportación conserva la geometría y el estado **Aceptada — Pendiente de revisión**, incluyendo los límites construibles, los estacionamientos y la reserva para ampliación cuando existan.

#### Prueba manual

1. Desde la raíz, ejecuta `python -m src.views.web_server --port 8000 --db artemus.db`. En otra terminal ejecuta `npm --prefix frontend run dev` y abre la dirección de Vite.
2. Inicia sesión como propietario, crea un proyecto y registra el terreno, los espacios y las preferencias. Para probar varios niveles, selecciona dos plantas y asigna recintos a ambas antes de generar.
3. Abre **Propuesta 2D** y genera el borrador. Junto a **Exportar a SpacePlanner 2D**, comprueba que los botones PDF y DXF estén deshabilitados. Selecciona **Aceptar propuesta** y confirma.
4. Descarga **Exportar PDF** y **Exportar DXF (CAD 1:1)**. Comprueba los nombres, por ejemplo `Casa_San_Miguel_v1_20261203.pdf` y `Casa_San_Miguel_v1_20261203.dxf`, con la fecha del día y la versión elegida.
5. Abre el PDF en Acrobat Reader. Comprueba la carátula, el resumen y la escala gráfica. Verifica que haya un plano por planta. Abre el DXF en AutoCAD o LibreCAD. Comprueba las capas y mide en metros un borde cuya longitud conozcas. En un proyecto de varias plantas, verifica que cada nivel esté rotulado y desplazado horizontalmente.
6. Recarga el proyecto y comprueba que sigue **Aceptada — Pendiente de revisión**. Inicia sesión como arquitecto, abre el proyecto y repite las descargas desde la propuesta aceptada.

El editor SpacePlanner todavía no está integrado en esta rama. La acción **Exportar a SpacePlanner 2D** sigue descargando el JSON. El historial de exportaciones queda pendiente por decisión del responsable de la implementación.

### Resumen de requisitos (US-10)

La pestaña **Resumen** reúne el terreno, el programa de espacios y las preferencias guardadas del proyecto. El balance muestra el área solicitada, la capacidad estimada y las alertas. Cada bloque abre su pestaña de origen dentro del mismo proyecto.

La ruta `GET /api/proyectos/<id>/resumen` devuelve el resumen al propietario del proyecto y al arquitecto. La ficha indica si se cumplen los requisitos previos para intentar generar una propuesta 2D. La generación comprueba la geometría y los accesos al calcular la distribución.

### Agregar tablas a la base de datos

Cada módulo de `src/models/` define sus tablas en una constante `ESQUEMA_SQL`. Para agregar tablas nuevas, define esa constante en el DAO y agrega el nombre del módulo al final de `MODULOS_ESQUEMA` en `src/models/conexion.py`. `ConexionBD` crea las tablas en ese orden, así que un módulo debe ir después de los módulos cuyas tablas referencia.

### Ejecutar las pruebas

```sh
python -m unittest discover -s tests -v
npm --prefix frontend test
npm --prefix frontend run build
```

---

## 1. Descripción del Producto

**Artemus** es una aplicación web interactiva de diseño y distribución arquitectónica residencial en dos dimensiones (2D). Permite a propietarios y arquitectos ingresar dimensiones de terreno, definir el programa arquitectónico residencial y registrar preferencias estéticas y funcionales para generar de manera automatizada propuestas conceptuales de layouts habitables, iterar sobre alternativas, aceptar una propuesta y exportarla a formatos profesionales (PDF y DXF), incorporando una etapa formal de revisión técnica por arquitectos colegiados.

---

## 2. Equipo de Trabajo y Distribución de Responsabilidades

El equipo del proyecto integrador está compuesto por los siguientes integrantes, con los roles Scrum y responsabilidades definidos en el Laboratorio 2:

| Integrante | Rol Scrum | Responsabilidad Principal | Historias a Cargo |
|---|---|---|---|
| **Steisy Benítez** | Product Owner (PO) | Definición de visión de producto, requerimientos de cliente y priorización de negocio | US-02 *(US-01: Equipo base)* |
| **Aníbal Campos** | Scrum Master (SM) | Facilitación de ceremonias ágiles, eliminación de impedimentos y gestión de tableros | Facilitación y seguimiento Scrum |
| **Anderson Fuentes** | Development Team (Dev) | Captura de espacios/preferencias, motor de generación 2D e interactividad en canvas | US-03, US-04, US-05, US-06 |
| **Elmer Garcia** | Development Team (Dev) | Flujos de formalización, exportación documental PDF e interoperabilidad DXF | US-07, US-08 |
| **Isaac Medrano** | Development Team (Dev) | Consola de auditoría técnica del arquitecto y consolidación de requisitos | US-09, US-10 |

> *Nota de evaluación:* Conforme a las directrices del Laboratorio 2, las historias **US-01 a US-08** representan el conjunto base obligatorio de 8 historias de usuario para un equipo de 4 integrantes. Se incorporan **US-09 y US-10** para cubrir la totalidad de los 5 integrantes del equipo ATIS.

---

## 3. Configuración del Tablero en GitHub Projects

El tablero oficial del proyecto está configurado en **GitHub Projects (v2)** bajo el nombre **Artemus App — ATIS Capstone**:

- **URL del Tablero:** [https://github.com/users/androso/projects/9](https://github.com/users/androso/projects/9)
- **Columnas de Flujo de Trabajo:**
  1. `Backlog` (Elementos listos para ser refinados o seleccionados para desarrollo).
  2. `En progreso` (Elementos en desarrollo activo).
  3. `En revisión` (Pull Requests en revisión técnica de pares y validación funcional).
  4. `Hecho` (Elementos que cumplen en su totalidad la *Definition of Done*).
- **Campos Personalizados Configurados:**
  - `Prioridad`: Tipo selección única (`Alta`, `Media`, `Baja`).
  - `Story Points`: Tipo numérico (Escala Fibonacci acordada en Planning Poker: 1, 2, 3, 5, 8).
  - `Sprint`: Tipo selección única (`Sprint 0`, `Backlog`).
  - `Status`: Tipo selección única (`Backlog`, `En progreso`, `En revisión`, `Hecho`).

---

## 4. Planificación del Sprint 0

### 4.1. Objetivo del Sprint 0 (*Sprint Goal*)
> *"Establecer la infraestructura base, arquitectura del sistema, entorno de desarrollo y la implementación del núcleo de captura de requisitos residenciales (autenticación segura, dimensiones del terreno, programa de espacios y preferencias arquitectónicas), dejando el backlog priorizado, estimado y validado para la generación del layout 2D."*

### 4.2. Elementos Seleccionados para el Sprint 0
Para el Sprint 0 se seleccionaron **6 historias de usuario fundamentales** que totalizan **32 Story Points** (además de la tarea base de arquitectura `ARCH-01` en [#15](https://github.com/androso/artemus-atis/issues/15)):

| ID | Historia de Usuario | Responsable | Prioridad | Story Points | Justificación para Sprint 0 |
|---|---|---|:---:|:---:|---|
| **US-01** | Registro e inicio de sesión | Equipo (base) | Alta | 5 | Base de autenticación, seguridad y control de acceso basado en roles (RBAC). |
| **US-02** | Registrar terreno del proyecto | Steisy Benítez | Alta | 5 | Modelo dimensional y restricciones geométricas indispensables para todo el sistema. |
| **US-03** | Definir espacios y habitaciones | Anderson Fuentes | Alta | 8 | Catálogo de recintos y reglas de validación de área construible versus área de terreno. |
| **US-04** | Capturar preferencias de vivienda | Anderson Fuentes | Alta | 3 | Parámetros de estilo, plantas y estacionamiento que alimentan el algoritmo de layout. |
| **US-05** | Generar propuesta conceptual 2D | Anderson Fuentes | Alta | 8 | Motor de generación conceptual 2D sin solapes y versionado inicial (v1) a partir de terreno, espacios y preferencias. |
| **US-10** | Resumen de requisitos del proyecto | Isaac Medrano | Media | 3 | Vista consolidada para validar la integridad de los datos antes de pasar a la generación 2D. |

*Total Sprint 0:* **32 Story Points**  
*Total Product Backlog:* **56 Story Points** (10 historias) / **48 Story Points** (8 historias base).

---

## 5. Definition of Done (DoD) Común

Toda historia de usuario del proyecto Artemus debe cumplir obligatoriamente los siguientes criterios para transicionar a la columna **Hecho**:

1. **Criterios de Aceptación Verificados:** Todos los criterios de aceptación individuales definidos en la historia de usuario han sido probados y aprobados por el Product Owner y el equipo de pruebas.
2. **Estándares de Código y Linter:** El código fuente respeta la guía de estilos establecida, no genera advertencias críticas de linter ni errores de compilación/transpilación.
3. **Pruebas Automatizadas:** Se han implementado y ejecutado pruebas unitarias e integrales para la lógica de negocio, con una cobertura mínima del 80% sobre los módulos impactados.
4. **Revisión de Código (*Code Review*):** Todo cambio ha sido canalizado a través de un Pull Request con la aprobación de al menos un revisor técnico independiente del autor.
5. **Documentación Técnica:** El código cuenta con documentación interna de funciones clave, endpoints API documentados y el ticket/issue correspondiente en GitHub actualizado con notas técnicas.
6. **Despliegue en Entorno de Pruebas:** La funcionalidad está desplegada y operativa en el entorno de staging/pruebas sin provocar regresiones en funcionalidades existentes.

---

## 6. Backlog de Historias de Usuario

A continuación se detallan las 10 historias de usuario creadas, vinculadas a los issues `#1` a `#10` de este repositorio y reflejadas en el tablero de GitHub Projects:

### Resumen Consolidado

| ID | Título | Actor | Prioridad | SP | Responsable | Estado Inicial |
|:---:|---|---|:---:|:---:|---|:---:|
| **US-01** | Registro e inicio de sesión | Propietario / Arquitecto | Alta | 5 | Equipo (base) | Backlog (Sprint 0) |
| **US-02** | Registrar terreno del proyecto | Propietario | Alta | 5 | Steisy Benítez | Backlog (Sprint 0) |
| **US-03** | Definir espacios y habitaciones | Propietario | Alta | 8 | Anderson Fuentes | Backlog (Sprint 0) |
| **US-04** | Capturar preferencias de vivienda | Propietario | Alta | 3 | Anderson Fuentes | Backlog (Sprint 0) |
| **US-05** | Generar propuesta conceptual 2D | Propietario | Alta | 8 | Anderson Fuentes | Backlog (Sprint 0) |
| **US-06** | Editar y regenerar el layout | Propietario | Media | 8 | Anderson Fuentes | Backlog |
| **US-07** | Aceptar propuesta conceptual | Propietario | Alta | 3 | Elmer Garcia | Backlog |
| **US-08** | Exportar a PDF y DXF | Propietario / Arquitecto | Alta | 8 | Elmer Garcia | Backlog |
| **US-09** | Revisión por arquitecto | Arquitecto | Media | 5 | Isaac Medrano | Backlog |
| **US-10** | Resumen de requisitos del proyecto | Propietario / Arquitecto | Media | 3 | Isaac Medrano | Backlog (Sprint 0) |

---

### Detalle de las Historias de Usuario

#### US-01 — Registro e inicio de sesión
- **Issue:** [#1](https://github.com/androso/artemus-atis/issues/1)
- **Actor:** Propietario o Arquitecto
- **Necesidad:** Registrarse e iniciar sesión con correo electrónico y contraseña.
- **Beneficio:** Acceder a mis proyectos y funcionalidades según mi rol en el sistema.
- **Prioridad:** Alta | **Estimación:** 5 SP | **Responsable:** Equipo (base)
- **Criterios de Aceptación:**
  1. *Validación de credenciales:* Si las credenciales son incorrectas, el sistema muestra un mensaje de error claro ("Credenciales inválidas") y deniega el acceso sin exponer detalles del error en el servidor.
  2. *Control de acceso por rol:* Tras autenticarse correctamente, el sistema redirige al usuario al panel de control correspondiente a su rol (vista de proyectos residenciales para propietarios o consola de revisión técnica para arquitectos).
  3. *Validación de formato y seguridad:* El sistema valida que el correo cumpla formato estándar RFC 5322 y que la contraseña posea un mínimo de 8 caracteres (al menos una mayúscula, un número y un símbolo especial) antes de enviar la solicitud.
  4. *Persistencia y expiración de sesión:* La sesión genera un token seguro (JWT) almacenado de forma protegida; la sesión expira tras 60 minutos de inactividad o de inmediato al cerrar sesión voluntariamente.

#### US-02 — Registrar terreno del proyecto
- **Issue:** [#2](https://github.com/androso/artemus-atis/issues/2)
- **Actor:** Propietario
- **Necesidad:** Ingresar frente, fondo, área total y orientación cardinal del terreno.
- **Beneficio:** Que la propuesta arquitectónica conceptual se adapte a las dimensiones físicas reales.
- **Prioridad:** Alta | **Estimación:** 5 SP | **Responsable:** Steisy Benítez (PO)
- **Criterios de Aceptación:**
  1. *Validación dimensional:* El sistema rechaza valores menores o iguales a cero en frente, fondo o área total, mostrando mensajes de error en los campos respectivos y bloqueando el registro.
  2. *Consistencia geométrica:* El área total ingresada no puede diferir en más de un margen configurable respecto a la multiplicación de frente por fondo para terrenos regulares, alertando al usuario ante inconsistencias geométricas.
  3. *Orientación cardinal obligatoria:* El usuario debe seleccionar obligatoriamente la orientación cardinal del frente (Norte, Sur, Este u Oeste), la cual queda vinculada a la orientación espacial del layout.
  4. *Persistencia y asociación:* Al guardar, los datos del terreno quedan enlazados unívocamente al proyecto activo y se reflejan de inmediato en el resumen de requisitos.

#### US-03 — Definir espacios y habitaciones
- **Issue:** [#3](https://github.com/androso/artemus-atis/issues/3)
- **Actor:** Propietario
- **Necesidad:** Indicar los espacios requeridos indicando tipo, cantidad y área deseada.
- **Beneficio:** Comunicar mis necesidades funcionales y de distribución del hogar.
- **Prioridad:** Alta | **Estimación:** 8 SP | **Responsable:** Anderson Fuentes (Dev)
- **Criterios de Aceptación:**
  1. *Catálogo de espacios zonificados:* El usuario puede seleccionar habitaciones de una lista clasificada en zonas (social: sala/comedor; privada: dormitorios; servicio: cocina/baños) o crear un espacio personalizado con nombre válido.
  2. *Operaciones CRUD en borrador:* El usuario puede agregar, editar dimensiones/cantidades y eliminar espacios antes de generar la distribución 2D.
  3. *Regla de área útil y advertencia:* Si la suma de las áreas deseadas supera el área máxima construible del terreno, el sistema emite una advertencia visual de sobreocupación indicando el exceso en m².
  4. *Restricciones mínimas habitables:* Cada espacio debe poseer un área mínima reglamentaria mayor a cero (ej. mínimo 9 m² para dormitorios principales y 3 m² para baños completos).

#### US-04 — Capturar preferencias de vivienda
- **Issue:** [#4](https://github.com/androso/artemus-atis/issues/4)
- **Actor:** Propietario
- **Necesidad:** Registrar estilo arquitectónico, número de plantas, plazas de estacionamiento y previsión de ampliación.
- **Beneficio:** Orientar la generación del layout según mis expectativas de vida y crecimiento.
- **Prioridad:** Alta | **Estimación:** 3 SP | **Responsable:** Anderson Fuentes (Dev)
- **Criterios de Aceptación:**
  1. *Campos requeridos y rangos válidos:* El formulario exige seleccionar el número de plantas (mínimo 1, máximo 3) y la cantidad de plazas de estacionamiento (mínimo 0) antes de habilitar la generación del diseño.
  2. *Selección de estilo y ampliación futura:* El usuario selecciona el estilo arquitectónico deseado y marca si requiere dejar previstas áreas o núcleos estructurales para futuras ampliaciones.
  3. *Distribución por niveles:* Si el usuario elige dos o más plantas, el sistema permite definir qué espacios se asignan preferentemente a planta baja o a plantas superiores.
  4. *Consolidación en ficha técnica:* Todas las preferencias quedan almacenadas y asociadas al proyecto, mostrándose en el resumen de requisitos.

#### US-05 — Generar propuesta conceptual 2D
- **Issue:** [#5](https://github.com/androso/artemus-atis/issues/5)
- **Actor:** Propietario
- **Necesidad:** Generar una distribución conceptual 2D a partir del terreno, los espacios y las preferencias definidas.
- **Beneficio:** Visualizar una alternativa arquitectónica funcional y clara de mi vivienda.
- **Prioridad:** Alta | **Estimación:** 8 SP | **Responsable:** Anderson Fuentes (Dev)
- **Criterios de Aceptación:**
  1. *Validación previa de requisitos:* El sistema verifica que existan datos válidos de terreno, al menos un área social, un dormitorio y un baño antes de iniciar el cálculo; si falta información, bloquea la acción y señala los pendientes.
  2. *Disposición poligonal sin solapes:* El motor coloca los recintos dentro de los límites del terreno sin superposición física entre habitaciones, respetando retiros de linderos e insertando circulaciones de conexión.
  3. *Renderizado 2D y versionado:* El plano se dibuja en un canvas interactivo 2D con etiquetas de nombres y áreas por habitación, generando automáticamente un código de versión inmutable (ej. Layout v1.0).
  4. *Balance dimensional:* La interfaz muestra un panel comparativo entre el área solicitada por el usuario y el área real obtenida en la propuesta generada.

#### US-06 — Editar y regenerar el layout
- **Issue:** [#6](https://github.com/androso/artemus-atis/issues/6)
- **Actor:** Propietario
- **Necesidad:** Ajustar manualmente la posición o dimensiones de las habitaciones o regenerar una propuesta alternativa.
- **Beneficio:** Acercar el diseño a mis necesidades particulares antes de aceptarlo formalmente.
- **Prioridad:** Media | **Estimación:** 8 SP | **Responsable:** Anderson Fuentes (Dev)
- **Criterios de Aceptación:**
  1. *Edición interactiva con detección de colisiones:* El usuario puede arrastrar y reacomodar habitaciones en el canvas; si un recinto invade otro o excede el límite del terreno, el sistema alerta visualmente en color rojo y bloquea el guardado.
  2. *Historial inmutable de versiones:* Cada acción de regeneración o guardado de edición crea una nueva versión secuencial (v1.1, v1.2, v2.0) sin sobreescribir ni eliminar las versiones anteriores.
  3. *Comparador y retorno de versiones:* El usuario puede navegar entre las versiones generadas y restaurar cualquier versión anterior como la versión activa de trabajo.

#### US-07 — Aceptar propuesta conceptual
- **Issue:** [#7](https://github.com/androso/artemus-atis/issues/7)
- **Actor:** Propietario
- **Necesidad:** Marcar formalmente una versión de propuesta como aceptada.
- **Beneficio:** Habilitar su exportación técnica y la posterior revisión por parte del arquitecto.
- **Prioridad:** Alta | **Estimación:** 3 SP | **Responsable:** Elmer Garcia (Dev)
- **Criterios de Aceptación:**
  1. *Restricción de estado inicial:* Solo se puede aceptar una versión que se encuentre en estado válido (generada o editada) y libre de conflictos o colisiones espaciales.
  2. *Bloqueo contra modificaciones posteriores:* Al aceptar, la propuesta seleccionada se congela en modo de solo lectura y cambia su estado a "Aceptada — Pendiente de revisión".
  3. *Modal de confirmación explícita:* El sistema solicita confirmación mediante un cuadro de diálogo antes de ejecutar el cambio de estado, notificando al usuario que la versión quedará bloqueada.
  4. *Habilitación de acciones posteriores:* Al completar la aceptación, se desbloquean automáticamente los botones de exportación (PDF/DXF) y el envío a la bandeja de revisión del arquitecto.

#### US-08 — Exportar a PDF y DXF
- **Issue:** [#8](https://github.com/androso/artemus-atis/issues/8)
- **Actor:** Propietario o Arquitecto
- **Necesidad:** Exportar la propuesta aceptada en formatos PDF de presentación y DXF editable.
- **Beneficio:** Disponer de documentación formal impresa y facilitar el modelado en herramientas CAD profesionales.
- **Prioridad:** Alta | **Estimación:** 8 SP | **Responsable:** Elmer Garcia (Dev)
- **Criterios de Aceptación:**
  1. *Documento PDF estructurado:* El archivo PDF exportado incluye carátula con datos del proyecto, cuadro resumen de requerimientos y el plano 2D acotado con escala gráfica legible.
  2. *Formato DXF estandarizado por capas:* El archivo DXF organiza los elementos en capas normalizadas (MUROS, PUERTAS, VENTANAS, TEXTOS, COTAS) en escala métrica 1:1.
  3. *Generación descargable y validada:* Los archivos se descargan desde el navegador con nomenclatura estandarizada (`[Proyecto]_[Version]_[Fecha].pdf/dxf`) y abren sin errores de sintaxis en visores estándar (Acrobat Reader, AutoCAD, LibreCAD).

#### US-09 — Revisión por arquitecto
- **Issue:** [#9](https://github.com/androso/artemus-atis/issues/9)
- **Actor:** Arquitecto
- **Necesidad:** Auditar técnicamente una propuesta aceptada y emitir un dictamen formal con observaciones.
- **Beneficio:** Validar la factibilidad constructiva y orientar al cliente en ajustes previos al diseño final.
- **Prioridad:** Media | **Estimación:** 5 SP | **Responsable:** Isaac Medrano (Dev)
- **Criterios de Aceptación:**
  1. *Acceso a ficha técnica completa:* El arquitecto puede visualizar el plano 2D aceptado, especificaciones del terreno, listado de espacios y memoria de preferencias en una sola vista de auditoría.
  2. *Opciones de dictamen regladas:* El arquitecto puede seleccionar exclusivamente entre dos dictámenes: "Aprobado" o "Requiere Ajustes".
  3. *Observaciones técnicas obligatorias:* Si el dictamen es "Requiere Ajustes", el sistema exige ingresar comentarios técnicos detallados (mínimo 20 caracteres) antes de permitir el registro.
  4. *Registro de auditoría y notificación:* El dictamen queda registrado con fecha, hora e identificación del arquitecto, y se notifica al propietario para su consulta en el sistema.

#### US-10 — Resumen de requisitos del proyecto
- **Issue:** [#10](https://github.com/androso/artemus-atis/issues/10)
- **Actor:** Propietario o Arquitecto
- **Necesidad:** Consultar un resumen técnico estructurado de terreno, programa arquitectónico y preferencias.
- **Beneficio:** Auditar de forma integral la coherencia de los datos del proyecto antes y después del diseño.
- **Prioridad:** Media | **Estimación:** 3 SP | **Responsable:** Isaac Medrano (Dev)
- **Criterios de Aceptación:**
  1. *Consolidación en vista única:* La pantalla agrupa de forma clara los datos del terreno, la lista tabular de espacios (con totales de metros cuadrados) y las preferencias de diseño.
  2. *Alertas de datos pendientes o discordantes:* El sistema evalúa y resalta en amarillo advertencias si faltan campos recomendados o si detecta desproporción entre áreas de espacios y tamaño del terreno.
  3. *Navegación directa para correcciones:* Cada bloque del resumen dispone de un botón directo de edición que conduce al formulario específico sin perder el contexto del proyecto.

---

## 7. Proceso de Estimación (Planning Poker)

El equipo aplicó la técnica de **Planning Poker** utilizando la secuencia de Fibonacci modificada (1, 2, 3, 5, 8). Durante la sesión:
1. Se identificaron y eliminaron ambigüedades en la descripción del valor y los criterios de aceptación.
2. Se resolvió la división de funcionalidades grandes, manteniendo la generación del plano (US-05) como una de las tareas de mayor complejidad algorítmica (8 SP).
3. Se llegó a un consenso unánime sobre los valores finales registrados en las tarjetas y campos de GitHub Projects (56 SP totales).

---

## 8. Documentación y Arquitectura (`docs/`)

Los entregables del Proyecto Integrador y el diseño técnico se encuentran organizados en `docs/`:

- **Contexto consolidado:** `docs/ATIS_Artemus_Capstone/01_Context/artemus_capstone_full_context.md` y `docs/ATIS_Artemus_Capstone/01_Context/capstone.md`
- **Lab 1 — Concepción RUP:** `docs/ATIS_Artemus_Capstone/02_Deliverables/Artemus App tecnicas(1).docx`
- **Lab 2 — Plan Ágil / Sprint 0:** `README.md` y tablero de GitHub Projects
- **Práctica 03 / Lab 3 — Modelado UML:** `docs/uml/diagrama_clases_artemus.mmd` y `docs/ATIS_Artemus_Capstone/02_Deliverables/Laboratorio3_ArtemusApp_Equipo_Corregido.pdf`
- **Práctica 06 — Arquitectura en Capas:** `docs/ATIS_Artemus_Capstone/02_Deliverables/Practica06_Arquitectura_Capas_Equipo.pdf`
- **Estructura objetivo en 3 capas (`ARCH-01`, [#15](https://github.com/androso/artemus-atis/issues/15)):** `src/views/`, `src/controllers/` y `src/models/` (pendiente de implementación).
