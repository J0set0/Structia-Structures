# Plan de ejecución de STRUCTIA STRUCTURES

Estado a 17/12/2026. Documento vivo: se actualiza al cierre de cada fase.

## Punto de partida

El repositorio solo contenía un `README.md` con el título. No había código previo que conservar ni
migrar, por lo que toda la aplicación se ha construido desde cero siguiendo las fases del encargo.

## Resumen por fases

| Fase | Alcance | Estado |
| --- | --- | --- |
| 1 | Infraestructura, autenticación, base de datos y catálogos | Completada |
| 2 | Motor de cálculo y tarifas | Completada |
| 3 | Editor de presupuestos y materiales mixtos | Completada |
| 4 | PDF, versiones y ofertas | Completada |
| 5 | CRM y seguimiento | Completada |
| 6 | Costes reales e informes | Completada |
| 7 | IA y lectura asistida de planos | Arquitectura preparada (no es requisito del MVP) |

Verificación global en el cierre: 104 pruebas de backend, 17 unitarias de frontend y 2 de extremo a
extremo en verde; `ruff`, `tsc` y `eslint` sin incidencias; compilación de producción del frontend
correcta; pila completa de Docker Compose construida y arrancada, con las pruebas de extremo a
extremo ejecutadas contra ella a través del proxy.

---

## Fase 1 · Infraestructura, autenticación, base de datos y catálogos

**Hecho**

- Monolito modular: `domain` (cálculo puro) → `services` (casos de uso) → `api/v1` (HTTP) →
  `models` (persistencia). El frontend solo habla con la API.
- Esquema PostgreSQL con Alembic (2 migraciones): 27 tablas con UUID, marcas de tiempo, claves
  foráneas compuestas por empresa, índices y restricciones `CHECK`. Importes en `NUMERIC`.
- Aislamiento multiempresa con **Row Level Security** en todas las tablas de empresa y un rol de aplicación sin privilegios
  (`structia_app`); la conexión propietaria solo se usa para migraciones, alta inicial y las dos
  funciones de autenticación.
- Autenticación: Argon2, token de acceso de vida corta en memoria y token de refresco en cookie
  `httpOnly`/`SameSite=Strict`, bloqueo por intentos fallidos, recuperación de contraseña por correo
  y revocación de sesiones.
- Roles y permisos granulares (24 permisos, 5 roles de sistema), auditoría de solo inserción y
  limitación de peticiones.
- Maestros: clientes y contactos, obras, recursos, catálogo estándar de 22 partidas de estructura.
- Importación Excel/CSV de clientes, recursos, partidas y tarifas con mapeo, validación, duplicados,
  previsualización, confirmación y registro.

**Decisiones**

- La API es síncrona (FastAPI + SQLAlchemy 2 + psycopg 3): el trabajo es transaccional y de corta
  duración; simplifica la gestión de transacciones y del contexto RLS.
- **Celery no se usa.** El encargo lo pedía «cuando sea necesario» y no lo es: el PDF se genera en
  pocos segundos dentro de la transacción de emisión (así la versión, el snapshot y el documento se confirman
  o se descartan juntos) y la única tarea periódica, caducar ofertas, es una orden diaria del
  servicio `scheduler`. Redis se usa para los contadores de limitación de peticiones.
- Las relaciones validan la empresa en la propia base de datos: cada clave foránea es compuesta
  `(company_id, id)`, de modo que un registro no puede enlazar con otro de una empresa distinta ni
  por error de programación.

## Fase 2 · Motor de cálculo y tarifas

**Hecho**

- Motor económico en `backend/app/domain`, sin HTTP, base de datos ni E/S. Solo `Decimal`
  (los `float` se rechazan), seis decimales en unitarios y redondeo comercial (mitad hacia arriba)
  a dos decimales en importes.
- Precio ajustado, importes, descuentos de línea y global, costes por recursos, costes directos,
  subcontratas e indirectos, margen sobre venta, recargo sobre coste, precio objetivo y precio mínimo.
- Tarifas con jerarquía obra → cliente → provincia → general, vigencias, historial y coeficientes
  por tramos (superficie, plantas, dificultad, ubicación). Sin tarifa aplicable no hay precio.
- Regímenes fiscales por operación: IVA general, reducido, inversión del sujeto pasivo, exento y
  tipo personalizado, con base, cuota y total separados.

**Decisiones**

- Cada recurso cae en exactamente un cubo de coste (directo, subcontrata, aportado por el cliente o
  excluido): la doble contabilización es imposible por construcción, no por comprobación posterior.
- Los costes indirectos se calculan como porcentaje sobre directos + subcontratas.
- Una partida con importe y sin coste propio nunca queda «a margen 100 %» en silencio: marca el
  cálculo como incompleto y emite el aviso `COST_MISSING`.
- Una partida ya cubierta por la tarifa base (p. ej. pilares dentro del precio por m²) se marca como
  incluida y no suma importe; su detalle medido sustituye al coste estimado de la partida base en
  lugar de sumarse a él.
- Revisar una tarifa crea una vigencia nueva y cierra la anterior; nunca se sobrescribe.

## Fase 3 · Editor de presupuestos y materiales mixtos

**Hecho**

- Asistente de nuevo presupuesto en cuatro pasos (cliente y obra; tipo y condiciones; trabajos;
  materiales) con vista previa de la tarifa aplicable y sus coeficientes.
- Editor como pantalla principal: capítulos, tabla editable, panel de resumen económico, panel de
  detalle de partida (recursos, materiales, notas), añadir desde catálogo o personalizada, duplicar,
  reordenar, edición en bloque, plantillas, copia de presupuestos, importación de mediciones.
- Materiales: responsable global por tipo de recurso y excepción por partida, que prevalece.
- Autoguardado con concurrencia optimista (`If-Match` / `lock_version`); ante conflicto se avisa y
  se recarga, nunca se pisa el trabajo de otro usuario.
- Vista comercial (lo que verá el cliente) separada del resumen económico interno.

**Decisiones**

- El navegador no calcula dinero: cada cambio se envía y el servidor devuelve el estado recalculado.
  Los importes viajan como cadenas decimales y en pantalla solo se formatean.
- Un recurso con responsable «pendiente» se imputa como coste (criterio prudente) y **bloquea la
  emisión** hasta decidir quién lo aporta.
- Sin el permiso `costs.view` la API omite costes, márgenes y recursos valorados de la respuesta.

## Fase 4 · PDF, versiones y ofertas

**Hecho**

- Oferta global o desglosada generada desde HTML con Chromium (Playwright); vista previa de borrador
  con marca de agua. Tipografía Inter incrustada en el documento.
- Emisión en una sola transacción: validación, snapshot completo del cálculo, hash SHA-256 del
  snapshot y del PDF, usuario y fecha, y bloqueo de la versión.
- Versiones emitidas inmutables mediante *triggers* en la base de datos (ni la propia aplicación
  puede modificarlas). Cualquier cambio posterior crea una versión nueva.
- Verificación de integridad del snapshot y aprobación previa cuando el descuento supera el límite
  o el precio queda por debajo del mínimo autorizado (lo que incluye vender bajo coste, que además
  se advierte expresamente).

**Decisiones**

- La emisión se bloquea ante: presupuesto vacío o a cero, partida sin precio, responsable pendiente,
  tarifa caducada sin confirmar, descuento que supera el importe o **tratamiento fiscal sin validar**.
- El PDF se guarda en la base de datos: la copia de seguridad de la base incluye los documentos.

## Fase 5 · CRM y seguimiento

**Hecho**

- Estados y transiciones válidas del ciclo comercial con historial de solo inserción.
- Pipeline por estado, actividades y tareas (llamada, correo, reunión, visita, nota), próximos
  seguimientos, caducidad automática de ofertas vencidas.
- La aceptación queda vinculada a la versión exacta aceptada. Si el presupuesto tiene obra, esta
  pasa a adjudicada con el importe contratado; si no la tiene, «Convertir en obra» la crea.

## Fase 6 · Costes reales e informes

**Hecho**

- Registro de costes reales por obra y categoría.
- Panel: presupuestos, ofertas, obras ganadas, importe ofertado y contratado, tasa de conversión,
  margen y tareas pendientes.
- Informe de conversión por periodo y de rentabilidad prevista frente a real por obra.

## Fase 7 · IA y lectura asistida de planos

No forma parte del MVP. Queda definida la arquitectura en `backend/app/ai/contracts.py`: contratos
de documento, medición propuesta y aviso de omisión, y la regla de negocio —cubierta por una
prueba— de que **la IA solo puede producir sugerencias «pendientes de revisión»**: una medición no
llega a un presupuesto sin que una persona la acepte, y las sugerencias nunca contienen precios.

---

## Pruebas obligatorias del encargo

| Nº | Comprobación | Prueba |
| --- | --- | --- |
| 1 | 800 m² × 48 €/m² = 38.400 € | `test_1_importe_base_800m2_a_48`, `test_modo_rapido_800m2_sin_coeficientes` |
| 2 | 48 × 0,95 × 1,05 × 1,10 = 52,668 €/m² → 42.134,40 € | `test_2_precio_ajustado_por_factores`, `test_modo_rapido_con_tres_coeficientes`, e2e |
| 3 | Coste 27.000 € y margen 25 % → 36.000 € | `test_3_venta_objetivo_por_margen` |
| 4 | 40.000 € con descuento 5 % → 38.000 € | `test_4_descuento_5_por_ciento`, `test_descuento_global_recalcula_rentabilidad` |
| 5 | Materiales Livanza 10.000 € + cliente 15.000 € → imputable 10.000 € | `test_5_materiales_cliente_no_imputan_coste`, `test_materiales_cliente_no_imputan_y_excepcion_prevalece` |
| 6 | Sin duplicar costes ni partidas | `test_6_…` a `test_6f_…`, `test_partida_incluida_en_tarifa_base_no_se_duplica` |
| 7 | Las tarifas modificadas no alteran versiones emitidas | `test_emision_bloquea_y_tarifas_posteriores_no_alteran`, `test_snapshot_manipulado_se_detecta` |
| 8 | Aislamiento entre empresas y permisos | `test_empresa_b_no_ve_ni_modifica_datos_de_a`, `test_rls_filtra_aunque_el_codigo_olvide_el_filtro`, `test_claves_foraneas_exigen_misma_empresa`, `test_comercial_no_recibe_costes_ni_margenes` |
| 9 | Cero, negativos, descuentos excesivos, márgenes inválidos | `test_9_…` (11 pruebas) |
| 10 | Redondeos, impuestos y concurrencia | `test_10_…` (5 pruebas), `test_concurrencia_optimista`, `test_escrituras_simultaneas_solo_gana_una`, `test_emision_doble_simultanea` |

---

## Tareas pendientes

**Dependen de la empresa (datos de negocio que la aplicación no inventa)**

- Validar los parámetros de empresa (márgenes, descuento máximo, indirectos, fiscalidad, condiciones).
- Cargar tarifas vigentes, costes de recursos y descomposiciones de partidas reales.
- Completar datos fiscales de la empresa y textos legales del pie de oferta.
- Configurar el servidor de correo para la recuperación de contraseñas.

**Mejoras identificadas, no bloqueantes**

- Filtro por tipo de actividad en el listado de actividades del CRM.
- El total de costes reales se suma en el navegador recorriendo todas las páginas del filtro; para
  volúmenes grandes conviene devolverlo calculado desde la API.
- En Configuración, los cambios sin guardar se pierden al cambiar de pestaña (no hay aviso).
- La importación de tarifas, recursos y partidas está cubierta por pruebas de API; la de clientes,
  además, se ha probado desde la interfaz.
- Las pantallas se han revisado en escritorio; en móvil la interfaz es adaptable pero el editor de
  mediciones está pensado para pantallas anchas.
- La imagen del backend parte de la imagen oficial de Playwright (incluye tres navegadores) y es
  grande; puede reducirse instalando solo Chromium sobre una imagen base ligera.
- Almacenamiento externo de documentos (S3 o similar) si el volumen de PDF crece.
- Integración con STRUCTIA ERP: la API REST y el modelo multiempresa están preparados; falta definir
  el contrato de intercambio.
- Fase 7 (IA): implementar un proveedor sobre los contratos existentes y la pantalla de revisión.
