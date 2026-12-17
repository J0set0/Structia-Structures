# STRUCTIA STRUCTURES

Software de presupuestación especializado en **estructuras de hormigón**, desarrollado para
**Encofrados Livanza S.L.** Permite pasar de una solicitud de estructura a una oferta profesional
en pocos pasos: mediciones, trabajos y materiales, costes y márgenes, PDF global o desglosado,
versiones inmutables y seguimiento comercial hasta la adjudicación de la obra.

- **Plan de ejecución y estado por fases:** [`docs/PLAN.md`](docs/PLAN.md)
- **Documentación técnica:** [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md)
- **Documentación de la API (OpenAPI):** `/api/docs` con la aplicación en marcha

---

## 1. Qué incluye

| Área | Funcionalidad |
| --- | --- |
| Presupuestos | Asistente en 4 pasos (rápido por m², personalizado, detallado, combinado), editor de mediciones con capítulos, edición en bloque, plantillas, copia, importación Excel/CSV, descuentos y autoguardado con control de concurrencia |
| Tarifas | Precio base + coeficientes por superficie, plantas, dificultad y ubicación; jerarquía obra → cliente → provincia → general; vigencias con historial; aviso de tarifa inexistente o caducada (nunca se inventa un precio) |
| Costes y márgenes | Descomposición por recursos, directos / subcontratas / indirectos sin doble contabilización, margen sobre venta y recargo sobre coste diferenciados, precio objetivo y precio mínimo, límites de descuento y aprobación |
| Materiales mixtos | Responsable global por tipo de recurso (Livanza, cliente, subcontratista, pendiente, no incluido) y excepciones por partida; lo aportado por el cliente no imputa coste pero queda como obligación contractual en la oferta |
| Ofertas | PDF global o desglosado (HTML + Chromium), versiones emitidas inmutables con snapshot del cálculo y hash SHA-256 |
| Comercial | Pipeline (borrador, preparación, enviada, pendiente, negociación, aceptada, rechazada, caducada), actividades y tareas, conversión en obra adjudicada |
| Análisis | Panel, informe de conversión, costes reales por obra y rentabilidad prevista frente a real |
| Maestros | Clientes y contactos, obras, catálogo de partidas, recursos, tarifas y coeficientes, importación Excel/CSV con mapeo, validación, duplicados y registro |
| Sistema | Usuarios, roles y permisos granulares, parámetros de empresa, auditoría, aislamiento multiempresa con Row Level Security |

Los costes y márgenes son confidenciales: un usuario sin el permiso `costs.view` **no los recibe de
la API** (no es un simple ocultado en pantalla).

---

## 2. Puesta en marcha con Docker Compose

Requisitos: Docker 24+ con Docker Compose v2 y unos 6 GB de disco libres (la imagen del backend
incluye Chromium para generar los PDF).

```bash
cp .env.example .env
```

Edite `.env` y sustituya **todos** los valores marcados con «cambiar». Para generar secretos:

```bash
openssl rand -hex 32
```

Arranque:

```bash
docker compose up -d --build
```

La aplicación queda en <http://localhost:8080>. En el primer arranque el backend, por sí solo:

1. aplica las migraciones de base de datos;
2. fija la contraseña del rol de aplicación (`structia_app`, sin privilegios y sujeto a RLS);
3. crea la empresa **Encofrados Livanza S.L.** con el administrador definido en `ADMIN_EMAIL` /
   `ADMIN_PASSWORD` y carga el **catálogo estándar de partidas de estructura, sin precios**.

Entre con el administrador y revise **Configuración → Parámetros**: márgenes objetivo y mínimo,
descuento máximo, costes indirectos, fiscalidad por defecto y condiciones de oferta nacen marcados
como **pendientes de validación** hasta que la empresa los confirme. Las tarifas y los costes de
recursos se introducen a mano o se importan desde Excel/CSV: la aplicación no trae precios.

### Servicios

| Servicio | Imagen | Función |
| --- | --- | --- |
| `proxy` | `caddy:2-alpine` | Único servicio que publica puertos. HTTPS automático con dominio propio |
| `frontend` | `./frontend` | Next.js (salida *standalone*); reenvía `/api/*` al backend por la red interna |
| `backend` | `./backend` | API FastAPI, motor económico y generación de PDF |
| `scheduler` | `./backend` | Marca a diario como caducadas las ofertas vencidas |
| `db` | `postgres:16-alpine` | PostgreSQL con volumen persistente `pgdata` |
| `redis` | `redis:7-alpine` | Contadores de limitación de peticiones compartidos |
| `backup` | `postgres:16-alpine` | Opcional (perfil `backup`): copia diaria con retención |

### Variables de `.env`

| Variable | Descripción |
| --- | --- |
| `SECRET_KEY` | Firma de sesiones. Obligatoria, mínimo 32 caracteres |
| `POSTGRES_PASSWORD` | Contraseña del propietario de la base de datos (migraciones) |
| `APP_DB_PASSWORD` | Contraseña del rol de aplicación `structia_app` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Administrador inicial. Solo se usan si la empresa aún no existe |
| `SITE_ADDRESS` | `:80` para HTTP, o el dominio para HTTPS automático |
| `PUBLIC_URL` | URL pública (enlaces de recuperación de contraseña, CORS) |
| `HTTP_PORT`, `HTTPS_PORT` | Puertos publicados por el proxy (8080 / 8443 por defecto) |
| `COOKIE_SECURE` | `true` cuando se sirve por HTTPS |
| `FORWARDED_HOPS` | Proxies de confianza delante de la API (1 con el despliegue incluido) |
| `SMTP_*` | Correo saliente para la recuperación de contraseñas |
| `SEED_DEMO`, `DEMO_USERS_PASSWORD` | Datos de demostración (ver apartado 3) |
| `BACKUP_KEEP_DAYS` | Días de retención de las copias |

Use contraseñas alfanuméricas para la base de datos: viajan dentro de URLs de conexión.

### Producción con dominio propio (HTTPS)

En `.env`:

```dotenv
SITE_ADDRESS=presupuestos.midominio.es
PUBLIC_URL=https://presupuestos.midominio.es
HTTP_PORT=80
HTTPS_PORT=443
COOKIE_SECURE=true
```

Caddy obtiene y renueva el certificado automáticamente; el dominio debe apuntar al servidor y los
puertos 80 y 443 deben estar abiertos. Configure también `SMTP_*`: sin servidor de correo la
recuperación de contraseña por enlace no envía nada (un administrador puede restablecer contraseñas
desde **Configuración → Usuarios**).

---

## 3. Datos de demostración

Para evaluar la aplicación sin datos reales, arranque con:

```dotenv
SEED_DEMO=1
DEMO_USERS_PASSWORD=una-contraseña-de-prueba
```

Se cargan clientes, obras, recursos, tarifas y presupuestos **ficticios**. Todos llevan la marca
`DEMO` en pantalla, el indicador `is_demo` en base de datos y el estado «pendiente de validación»;
los nombres incluyen «(ficticia)» o «DEMO» y los correos usan dominios `*.example`.
**Ningún precio o coste de demostración es una tarifa real de Encofrados Livanza S.L.**

Usuarios adicionales de demostración (con `DEMO_USERS_PASSWORD`):

| Usuario | Rol | Para comprobar |
| --- | --- | --- |
| `presupuestos@livanza.demo.example` | Presupuestista | Flujo completo de presupuestación |
| `comercial@livanza.demo.example` | Comercial | Que costes y márgenes no son visibles |

Para eliminar los datos de demostración de una instalación:

```bash
docker compose exec backend python -m app.cli purge-demo
```

No active `SEED_DEMO` en la instalación real.

---

## 4. Operación

**Copias de seguridad** (copia diaria en `./backups`, formato comprimido de `pg_dump`):

```bash
docker compose --profile backup up -d backup
```

**Restaurar una copia:**

```bash
docker compose exec -T db pg_restore -U structia -d structia --clean --if-exists --no-owner < backups/ARCHIVO.dump
```

Guarde las copias fuera del servidor. Los PDF emitidos se almacenan en la base de datos, de modo
que una copia de la base contiene también los documentos.

**Actualizar la aplicación** (las migraciones se aplican solas al arrancar):

```bash
docker compose up -d --build
```

**Registros:**

```bash
docker compose logs -f backend
```

**Órdenes de administración** (`docker compose exec backend python -m app.cli <orden>`):

| Orden | Función |
| --- | --- |
| `bootstrap` | Crea la empresa inicial si no existe |
| `seed-catalog` | Añade las partidas estándar que falten (sin precios) |
| `seed-demo` / `purge-demo` | Carga / elimina datos de demostración |
| `expire-quotes` | Caduca las ofertas vencidas (lo ejecuta `scheduler` a diario) |
| `create-company` | Alta de otra empresa (arquitectura multiempresa) |
| `sync-app-role` | Reaplica la contraseña del rol de aplicación |

---

## 5. Desarrollo local

Requisitos: Python 3.12+, Node.js 22+, PostgreSQL 16.

**Base de datos** (el propietario necesita poder crear el rol de aplicación):

```bash
docker run -d --name structia-pg -p 5432:5432 -e POSTGRES_USER=structia -e POSTGRES_PASSWORD=structia -e POSTGRES_DB=structia postgres:16-alpine
```

```bash
docker exec structia-pg createdb -U structia structia_test
```

**Backend** (desde `backend/`):

```bash
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/playwright install chromium
```

```bash
.venv/bin/alembic upgrade head && .venv/bin/python -m app.cli sync-app-role
```

```bash
ADMIN_EMAIL=admin@livanza.example ADMIN_PASSWORD='Structia-Demo-2026' .venv/bin/python -m app.cli bootstrap
```

```bash
DEMO_USERS_PASSWORD='Structia-Demo-2026' .venv/bin/python -m app.cli seed-demo
```

```bash
.venv/bin/uvicorn app.main:app --reload --port 8000
```

**Frontend** (desde `frontend/`; reenvía `/api` a `BACKEND_URL`, por defecto `http://127.0.0.1:8000`):

```bash
npm ci && npm run dev
```

Abra <http://localhost:3000>.

---

## 6. Pruebas

| Conjunto | Orden | Cubre |
| --- | --- | --- |
| Backend (104) | `cd backend && .venv/bin/python -m pytest` | Motor económico, tarifas, API, emisión e inmutabilidad, aislamiento entre empresas, permisos, concurrencia, importación, CRM |
| Estilo backend | `cd backend && .venv/bin/ruff check app tests` | Lint |
| Frontend (17) | `cd frontend && npm test` | Aritmética decimal exacta, fechas y validaciones |
| Tipos y estilo | `cd frontend && npm run typecheck && npm run lint` | TypeScript y ESLint |
| Extremo a extremo (2) | `cd frontend && npm run e2e` | Asistente → emisión → aceptación → obra adjudicada; confidencialidad de costes para el rol Comercial |

Las pruebas del backend se ejecutan contra PostgreSQL real (`structia_test`), con migraciones, rol de
aplicación sin privilegios y RLS activo: se prueba lo mismo que se despliega.

Las pruebas de extremo a extremo necesitan la aplicación en marcha con datos de demostración.
Variables: `E2E_BASE_URL` (por defecto `http://localhost:3000`), `E2E_ADMIN_EMAIL`,
`E2E_SALES_EMAIL`, `E2E_PASSWORD` y, si Chromium no está en la ruta por defecto, `E2E_CHROMIUM_PATH`.

Las diez pruebas obligatorias del encargo están identificadas por número en
`backend/tests/test_domain.py` (`test_1_…` a `test_10_…`) y verificadas además de extremo a extremo
por la API; el detalle está en [`docs/PLAN.md`](docs/PLAN.md).

---

## 7. Estructura del repositorio

```
backend/
  app/domain/      Motor económico puro (Decimal): precios, costes, márgenes, impuestos, tarifas
  app/services/    Casos de uso: edición, ciclo de vida, tarifas, PDF, importación
  app/api/v1/      API REST
  app/models/      Modelos SQLAlchemy
  app/core/        Configuración, seguridad, permisos, paginación, errores
  app/ai/          Contratos para la futura lectura asistida de planos (fase 7)
  alembic/         Migraciones (esquema, RLS, inmutabilidad)
  tests/           Pruebas
frontend/
  src/app/         Pantallas (Next.js App Router)
  src/components/  Editor de presupuestos, maestros, comercial, sistema y componentes de interfaz
  src/lib/         Cliente de API, sesión, decimales exactos, validaciones
  e2e/             Pruebas de extremo a extremo
deploy/            Proxy Caddy y copia de seguridad
docs/              Plan de ejecución y documentación técnica
docker-compose.yml
```

---

## 8. Pendiente de validar por la empresa

La aplicación no asume datos de negocio que no se le han dado. Antes del uso real conviene:

- confirmar los **parámetros de empresa** (márgenes, descuento máximo, indirectos, fiscalidad, condiciones);
- cargar las **tarifas vigentes** y los **costes de recursos** reales (a mano o por importación);
- completar los **datos fiscales y el pie de oferta** de la empresa (CIF, domicilio, cuenta bancaria);
- revisar el **tratamiento fiscal** de cada operación: cada presupuesto exige validarlo antes de emitir.
