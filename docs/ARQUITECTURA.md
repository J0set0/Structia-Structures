# Documentación técnica de STRUCTIA STRUCTURES

## 1. Visión general

Monolito modular con cuatro capas y una regla: cada capa solo conoce a la que tiene debajo.

```
Navegador ── Next.js (interfaz) ──► /api/v1 (FastAPI) ──► servicios ──► dominio económico (puro)
                                                              │
                                                              └──► modelos SQLAlchemy ──► PostgreSQL (RLS)
```

| Capa | Ubicación | Responsabilidad | No hace |
| --- | --- | --- | --- |
| Interfaz | `frontend/src` | Pantallas, formularios, formato | Calcular dinero, decidir permisos |
| API | `backend/app/api/v1` | HTTP, validación, autorización, paginación | Lógica de negocio |
| Servicios | `backend/app/services` | Casos de uso y transacciones | Aritmética económica |
| Dominio | `backend/app/domain` | Precios, costes, márgenes, impuestos, tarifas | HTTP, base de datos, E/S |
| Persistencia | `backend/app/models`, `alembic` | Esquema, restricciones, RLS, inmutabilidad | — |

**Stack:** Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · componentes shadcn/ui (Radix) ·
TanStack Query y TanStack Table · React Hook Form · Zod · FastAPI · Pydantic 2 · SQLAlchemy 2 ·
PostgreSQL 16 · Alembic · Redis · Playwright/Chromium (PDF) · Pytest · Vitest · Playwright ·
Docker Compose · Caddy.

## 2. Dominio económico (`backend/app/domain`)

Código puro, sin dependencias de infraestructura; es lo que cubre la mayor parte de las pruebas.

| Módulo | Contenido |
| --- | --- |
| `money.py` | `Decimal` obligatorio (un `float` lanza error), `unit6` (6 decimales), `money` (2 decimales, redondeo mitad hacia arriba), validaciones |
| `enums.py` | Unidades (m², m³, kg, ml, ud, h), tipos de recurso, responsables, estados, transiciones, regímenes fiscales |
| `tariffs.py` | Resolución de tarifa por jerarquía y vigencia; coeficientes por tramos |
| `materials.py` | Responsable efectivo de un recurso: excepción de partida > configuración global |
| `margins.py` | Precio por margen, beneficio, margen sobre venta, recargo sobre coste, descuentos |
| `taxes.py` | Base imponible, cuota y total por régimen |
| `calculator.py` | Cálculo completo de un presupuesto y avisos |

### Fórmulas

```
precio unitario ajustado = precio base × f.volumen × f.plantas × f.dificultad × f.ubicación   (6 decimales)
importe base             = cantidad × precio unitario ajustado                               (2 decimales)
importe final            = importe base + adicionales − descuentos

coste de partida         = Σ cantidad de recurso × coste unitario      (solo recursos imputables a Livanza)
coste total              = directos + subcontratas + indirectos        (indirectos = % sobre directos + subcontratas)

precio objetivo          = coste total / (1 − margen objetivo)
precio mínimo            = coste total / (1 − margen mínimo autorizado)
beneficio                = venta − coste total
margen sobre venta (%)   = beneficio / venta × 100
recargo sobre coste (%)  = beneficio / coste total × 100
```

El total del presupuesto es la suma de las líneas ya redondeadas, de modo que el documento siempre
cuadra con lo que ve el cliente.

### Reglas

- **Tarifas.** Prioridad: obra → cliente → provincia → general. Solo se consideran las vigentes en
  la fecha del presupuesto. Si no hay ninguna, la partida queda **sin precio** y bloquea la emisión;
  si la mejor candidata está caducada se devuelve con aviso y exige confirmación. Revisar una tarifa
  cierra la vigencia anterior y abre otra: el historial no se sobrescribe.
- **Coeficientes.** Reglas por tramo de superficie, número de plantas, dificultad y provincia, con
  validación de solapes. Un coeficiente no definido vale 1.
- **Sin doble contabilización.** Cada recurso se clasifica en un único cubo: coste directo,
  subcontrata, aportado por el cliente o no incluido. Un recurso repetido en una partida se rechaza.
- **Partidas cubiertas por la tarifa base.** La partida «estructura completa por m²» declara qué
  códigos cubre. Si se añaden como detalle, se marcan como incluidas (importe 0) y su coste medido
  sustituye al estimado de la partida base en lugar de sumarse.
- **Materiales.** Lo aportado por el cliente o por un subcontratista no se imputa como coste de
  Livanza, pero se conserva y aparece en la oferta como obligación. «Pendiente» se imputa por
  prudencia y bloquea la emisión.
- **Coste incompleto.** Una partida con importe y sin coste marca el cálculo como incompleto
  (`COST_MISSING`): la rentabilidad no se presenta como fiable.
- **Aprobación.** Se exige si el descuento efectivo supera el máximo configurado o el precio queda
  por debajo del mínimo autorizado. La aprueba un usuario con `quotes.approve`.

### Avisos del cálculo

`PRICE_MISSING`, `ZERO_QUANTITY`, `COST_MISSING`, `COST_ESTIMATED`, `TARIFF_NOTICE`,
`TAX_NOT_VALIDATED`, `ALREADY_IN_BASE`, `INCLUDED_WITHOUT_BASE`, `DOUBLE_COST_RISK`,
`DUPLICATE_ITEM`, `RESPONSIBLE_PENDING`, `SELLING_AT_LOSS`, `DISCOUNT_EXCEEDS_AMOUNT`,
`EMPTY_QUOTE`, `ZERO_TOTAL`. Cada aviso tiene gravedad `info`, `warning` o `blocking`; los
bloqueantes impiden emitir.

## 3. Modelo de datos

27 tablas. Todas las de negocio llevan `id` UUID, `company_id`, `created_at` y `updated_at`.

| Grupo | Tablas |
| --- | --- |
| Organización | `companies`, `users`, `roles`, `password_reset_tokens`, `audit_logs`, `import_jobs` |
| Maestros | `clients`, `client_contacts`, `projects`, `resources`, `catalog_items`, `catalog_item_resources`, `price_tariffs`, `tariff_rules` |
| Presupuestos | `quote_headers`, `quote_versions`, `quote_chapters`, `quote_items`, `item_resources`, `material_assignments`, `quote_calculations`, `quote_documents`, `quote_templates`, `quote_sequences` |
| Comercial y análisis | `sales_activities`, `quote_status_history`, `actual_costs` |

- **Dinero** en `NUMERIC`; unitarios con 6 decimales e importes con 2.
- **Claves foráneas compuestas** `(company_id, id)`: la base de datos impide relacionar registros de
  empresas distintas.
- **Restricciones `CHECK`** para estados, cantidades no negativas, porcentajes y coherencias
  (por ejemplo, un presupuesto aceptado debe tener versión aceptada).
- **Numeración** por empresa y año con `quote_sequences`, sin duplicados bajo concurrencia.

### Presupuesto, versiones e inmutabilidad

```
quote_headers 1 ── n quote_versions 1 ── n quote_chapters 1 ── n quote_items 1 ── n item_resources
                         │                                          └── n material_assignments (excepciones)
                         ├── n material_assignments (configuración global)
                         ├── 1 quote_calculations (snapshot)
                         └── n quote_documents (PDF)
```

Al **emitir** una versión, en una única transacción:

1. se recalcula y se validan los avisos bloqueantes y la aprobación;
2. se guarda el **snapshot** completo (partidas, precios, coeficientes, tarifa de origen, costes,
   materiales, impuestos, condiciones) con su **hash SHA-256**;
3. se genera el PDF, se guarda con su propio SHA-256, el usuario y la fecha;
4. la versión pasa a `issued` y queda bloqueada.

Desde ese momento, *triggers* de PostgreSQL rechazan cualquier `UPDATE` o `DELETE` sobre la versión
y sus capítulos, partidas, recursos, materiales y cálculo. `audit_logs`, `quote_status_history` y
`quote_documents` son de solo inserción. Modificar una oferta emitida significa crear una versión
nueva. Las partidas guardan el precio y la tarifa con que se valoraron, así que un cambio de tarifas
no altera ni versiones emitidas ni borradores (un borrador solo se revalora con la acción explícita
«Reaplicar tarifas vigentes»). La aceptación guarda `accepted_version_id`.

## 4. Seguridad

| Aspecto | Implementación |
| --- | --- |
| Contraseñas | Argon2id; política de fortaleza; bloqueo temporal tras intentos fallidos |
| Sesión | Token de acceso JWT de 30 min **en memoria** (no en `localStorage`); refresco en cookie `httpOnly`, `SameSite=Strict`, limitada a `/api/v1/auth`; cambiar la contraseña o desactivar el usuario invalida sus sesiones |
| CSRF | Cookie `SameSite=Strict` + cabecera `X-Requested-With` obligatoria en las rutas que usan cookie; el resto se autentica con `Authorization` |
| XSS | React escapa por defecto; plantilla del PDF con autoescape; `Content-Security-Policy`, `X-Frame-Options`, `nosniff` |
| Inyección SQL | Todo el acceso mediante SQLAlchemy con parámetros; ordenación y filtros contra listas cerradas |
| Multiempresa | `company_id` en cada tabla + **Row Level Security**: la aplicación conecta con el rol `structia_app` (sin `BYPASSRLS` ni propiedad de tablas) y fija `app.current_company_id` por transacción |
| Permisos | 24 permisos comprobados en cada endpoint; roles de sistema protegidos; no se puede dejar la empresa sin administrador |
| Confidencialidad de costes | Sin `costs.view` la API no serializa costes, márgenes ni recursos valorados; el PDF nunca los contiene |
| Limitación de peticiones | Por IP y por cuenta, con Redis; la IP real se toma del proxy propio (`FORWARDED_HOPS`), nunca de una cabecera enviada por el cliente |
| Auditoría | Altas, cambios, borrados, accesos y cambios de estado, con usuario e IP; tabla de solo inserción |
| Cifrado | En tránsito, HTTPS automático con Caddy. En reposo, las contraseñas y los tokens de recuperación solo se guardan como *hash*; el cifrado del disco y de las copias corresponde a la infraestructura donde se despliegue |
| Copias | Servicio `backup` (perfil opcional) con `pg_dump` diario y retención |

Antes de conocer la empresa de un usuario (inicio de sesión, recuperación de contraseña) la
aplicación no puede leer `users` por RLS: se usan dos funciones `SECURITY DEFINER`
(`auth_find_user`, `auth_find_reset_token`) que devuelven solo los identificadores necesarios.

### Roles de sistema

| Rol | Alcance |
| --- | --- |
| Administrador | Todo |
| Dirección | Todo salvo gestión de usuarios |
| Presupuestista | Presupuestos, maestros e importación, con visibilidad de costes; sin editar tarifas ni aprobar |
| Comercial | Clientes, obras, presupuestos y CRM, **sin costes ni márgenes** |
| Consulta | Solo lectura, sin costes |

Se pueden crear roles propios combinando permisos.

## 5. API REST

Base `/api/v1`. Documentación interactiva en `/api/docs` y esquema en `/api/openapi.json`.

- **Respuestas:** `{"data": …}` o `{"data": […], "meta": {page, page_size, total, pages}}`.
- **Errores:** `{"error": {"code", "message", "details"}}` con códigos estables
  (`VALIDATION_ERROR`, `NOT_FOUND`, `FORBIDDEN`, `VERSION_CONFLICT`, `ISSUE_BLOCKED`,
  `APPROVAL_REQUIRED`, `INVALID_TRANSITION`, `TARIFF_OVERLAP`, `IN_USE`, `RATE_LIMITED`…).
- **Listados:** `page`, `page_size`, `sort` (`campo` o `-campo`), `q` y filtros por recurso.
- **Decimales** como cadenas (`"42134.40"`), nunca como números en coma flotante.
- **Concurrencia optimista:** las escrituras sobre una versión envían `If-Match: <lock_version>`;
  si otro usuario guardó antes, la API responde `409 VERSION_CONFLICT`.

| Recurso | Rutas principales |
| --- | --- |
| Autenticación | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password` |
| Maestros | `/clients` (+ contactos, histórico), `/projects`, `/resources`, `/catalog`, `/tariffs` (+ `/resolve`, `/revise`), `/tariff-rules` |
| Presupuestos | `/quotes` (+ `/copy`, `/status`, `/versions`, `/convert-to-project`), `/quote-versions/{id}` (capítulos, partidas, recursos, materiales, `/reorder`, `/items/bulk`, `/import`, `/reprice`, `/templates`, `/approve`, `/issue`, `/preview`, `/pdf`), `/quote-documents/{id}`, `/quote-templates` |
| Comercial | `/crm/pipeline`, `/crm/activities`, `/crm/expire-overdue` |
| Análisis | `/dashboard`, `/reports/conversion`, `/reports/profitability`, `/actual-costs` |
| Sistema | `/company`, `/company/settings`, `/users`, `/roles`, `/audit-logs`, `/imports`, `/meta` |

## 6. Frontend

- **App Router** con un grupo `(app)` protegido por sesión y una ruta `/api/[...path]` que reenvía al
  backend en el mismo origen: no hace falta CORS y la cookie de refresco es `SameSite=Strict`.
- **Estado de servidor** con TanStack Query; **formularios** con React Hook Form + Zod; **tablas**
  con TanStack Table (v8, fijada: es la versión estable compatible con los componentes usados).
- **Dinero en el navegador:** nunca `number`. `src/lib/decimal.ts` analiza y formatea cadenas
  decimales con aritmética entera (`BigInt`) para las pocas estimaciones que se muestran antes de
  guardar; el importe definitivo es siempre el que devuelve el servidor.
- **Editor de presupuestos** (`src/components/quotes`): capítulos, tabla de mediciones con edición
  en celda, panel de detalle de partida, pestañas de materiales, resumen económico, vista comercial y
  oferta PDF. Autoguardado por campo con `If-Match`.
- **Permisos en pantalla** derivados de `/auth/me`; son comodidad de interfaz: la autorización real
  está en la API.
- **Diseño:** tema claro, Midnight `#172B42`, teal `#287C72`, fondo `#F4F6F8`, tipografía Inter,
  iconos Lucide, barra lateral compacta (se reduce a iconos dentro del editor).

## 7. Documentos PDF

`backend/app/templates/offer.html` (Jinja2) se rellena **solo con el snapshot** de la versión y se
convierte a PDF con Chromium. Formatos: global (alcance e importe total) y desglosado (capítulos,
partidas, mediciones y precios). Incluye materiales y medios a cargo del cliente, exclusiones,
condiciones, validez, y en el pie la referencia, la versión y el inicio del hash. La tipografía Inter
(SIL OFL 1.1) va incrustada, por lo que el resultado no depende de las fuentes del servidor.

## 8. Importación Excel/CSV

Flujo en cuatro pasos sobre `import_jobs`: **subir** (`.xlsx` o `.csv`, hasta 5 MB y 5 000 filas) →
**mapear** columnas (con propuesta automática) → **previsualizar** (cada fila queda como válida,
duplicada o con error, con su motivo) → **confirmar**. Entidades: clientes, recursos, partidas del
catálogo y tarifas. Una tarifa importada nunca sobrescribe una vigencia existente: los solapes se
marcan como error. Cada importación queda registrada con usuario, fecha y resultado.

## 9. Despliegue

`docker-compose.yml` levanta `proxy` (Caddy, único servicio publicado), `frontend`, `backend`,
`scheduler`, `db`, `redis` y, opcionalmente, `backup`. El backend aplica las migraciones al arrancar
y se niega a iniciar en producción con una `SECRET_KEY` débil o si la conexión de la aplicación
tiene privilegios que anularían RLS. Los contenedores de aplicación se ejecutan con usuarios sin
privilegios. Instrucciones en el [`README`](../README.md).

## 10. Preparación para multiempresa, ERP e IA

- **Multiempresa:** el aislamiento por `company_id` + RLS ya está activo y probado; dar de alta otra
  empresa es una orden (`create-company`). No hay datos ni parámetros de Livanza escritos en el código.
- **STRUCTIA ERP:** la integración natural es la API REST. Una oferta aceptada expone la versión
  exacta, su snapshot y su obra; los costes reales pueden llegar por `/actual-costs`.
- **IA (fase 7):** `backend/app/ai/contracts.py` define `PlanDocument`, `MeasurementSuggestion`,
  `OmissionWarning`, `PlanAnalysis` y el protocolo del proveedor. Las sugerencias nacen
  `pending_review`, no llevan precio y solo una persona puede aceptarlas o rechazarlas.

## 11. Decisiones y sus motivos

| Decisión | Motivo |
| --- | --- |
| Cálculo solo en servidor | Una única fuente de verdad para el dinero; el navegador no puede divergir |
| Snapshot + hash al emitir | La oferta histórica es reproducible y verificable aunque cambien tarifas o catálogo |
| Inmutabilidad por *trigger* | La garantía no depende de que el código de la aplicación sea correcto |
| RLS además de filtros en código | Un filtro olvidado no expone datos de otra empresa (hay una prueba que lo simula) |
| PDF dentro de la transacción de emisión | Versión, snapshot y documento se confirman o se descartan juntos |
| Sin Celery | No hay trabajos largos; evita un componente más que operar. Se añadirá si la fase 7 lo requiere |
| Proxy `/api` en el mismo origen | Cookies `SameSite=Strict` sin CORS y un solo dominio que publicar |
| Parámetros de empresa «pendientes de validación» | La aplicación no da por buenos márgenes ni condiciones que la empresa no ha confirmado |
