# Checklist de lanzamiento — Obra.com.py

## Identidad y contacto

- [x] WhatsApp configurado por defecto (`595992279599`, único número; ver `docs/seo/obra-com-py-site-structure.md`). `tools/check-wa.mjs` falla ante cualquier otro número en el sitio o el repo.
- [ ] Crear `config/local.php` en el servidor con email, razón social, RUC y domicilio reales.
- [ ] Confirmar la zona principal (`area`, por defecto "Asunción y Gran Asunción").
- [ ] Documentar condiciones reales de pago y garantía antes de publicarlas.

## Leads y medición

- [ ] Crear la entrada del sitio en VenderCRM y guardar la API key solo en `config/local.php`.
- [ ] Enviar un lead real y verificar contacto, negocio y los campos `terrain` y `financing` en `fields` (vacíos si no se respondieron).
- [ ] Verificar que llega el aviso por email (`mail()` de Hostinger) al buzón configurado.
- [-] GA4: omitido por decisión de Anton (`analytics_id` queda vacío; no se carga Google Analytics).
- [ ] Probar el envío desde Chrome: la redirección a `wa.me` depende de `form-action` en la CSP.

## Leads pendientes (CRM caído)

Cuando el CRM no acepta un lead, `form.php` lo guarda en `storage/leads-pending/<idempotency_key>.json` (bloqueado por `.htaccess` y `storage/.htaccess`) y deja una línea `obra-crm status=… curl=…` en el log de errores de PHP, sin datos personales.

- [ ] Confirmar que `public_html/tools/replay-leads.php` llegó con el zip (`tools/package.mjs` lo incluye como única excepción de `tools/`; la carpeta está bloqueada por HTTP y el script se niega a correr fuera de la consola).
- [ ] Programar en Hostinger (hPanel → Avanzado → Cron Jobs) una vez por semana, o correrlo a mano: `php ~/public_html/tools/replay-leads.php`. Imprime una línea `replay-leads: N pending, N sent, N kept, N invalid`; borra cada archivo que el CRM acepta (2xx) y conserva el resto. El mismo `idempotency_key` evita duplicados.
- [ ] Si `kept` no baja a 0, revisar las líneas `obra-crm` del log de errores y la configuración de VenderCRM.

## Contenido y prueba

- [ ] Reemplazar imágenes referenciales con obras reales autorizadas cuando existan (ver `IMAGE-PRODUCTION.md`).
- [ ] Agregar reseñas únicamente con fuente y permiso.
- [ ] Confirmar que los 13 servicios se ofrecen realmente (supervisión y presupuesto son nuevos).
- [ ] Pasar `partner_sites.pozo` y `partner_sites.prestamo` a `live => true` cuando esos dominios estén publicados.
- [ ] Rutas de sitios hermanos: `NODE_USE_ENV_PROXY=1 node tools/check-partners.mjs` hace HEAD a cada `link` con `path` y escribe `config/partner-live-paths.json` (lo lee `config/site.php`). 2026-10-12: carpinteria `/aluminio/`, `/cocinas/`, `/portones/`, `/ventanas/` en vivo; las de arq.com.py (`/minimalista/`, `/carpeta/`, `/estructural/`, `/regularizacion/`, `/estilos/`, `/comercial/`) todavía dan 404/301 y se muestran como texto. Volver a correrlo cuando arq publique esas páginas.
- [ ] Decidir `/credito/` y `/obras/` después del Keyword Planner y con obras reales.

## Hostinger

- [ ] Subir el contenido del zip a `public_html/` (`index.php` y `.htaccess` en la raíz). No subir `sitemap.xml` estático ni `router.php`.
- [ ] Verificar PHP 8.1+ y extensiones `curl` y `mbstring`.
- [ ] Abrir todas las rutas y las redirecciones 301 (`/contacto/`, `/servicios/piscinas/`, `/piscinas`) en el dominio real.
- [ ] Verificar canonical, `/sitemap.xml` (dinámico) y `/robots.txt` en producción; `/app/` y `/config/` deben dar 404.
- [ ] Purgar caché y volver a comprobar el HTML servido.
- [ ] Confirmar redirección HTTPS y dominio sin `www`.
- [-] Search Console: omitido por decisión de Anton.

## Estado de esta entrega

- [x] 74 URLs indexables renderizadas (14 hubs + 37 especialidades + 16 guías + 7 páginas fijas; recuento del sitemap al 2026-12-01), sin avisos PHP; todos los enlaces internos verificados.
- [x] Menú de servicios en tres niveles y menú de guías, verificados en escritorio y móvil.
- [x] SEO técnico: canonical, 301 sin barra final y desde URLs viejas, sitemap dinámico con lastmod, schemas `GeneralContractor` + `Service` + `FAQPage` + `BreadcrumbList`.
- [x] Responsive verificado a 390 y 1280 px, sin scroll horizontal.
- [x] Formulario con validación, honeypot, dos preguntas de calificación opcionales y salto a CRM + email + WhatsApp.
- [x] `tools/qa.ps1` y `tools/package-hostinger.ps1` ejecutados con éxito.
- [ ] Publicación en Hostinger no realizada ni verificada.

## Fundación 2026-09-30 (sesión 1)

- [x] `tools/verify.sh` / `tools/verify.ps1` en verde: php -l, 74 rutas 200, 14 redirecciones 301, rutas internas 404, matriz del formulario (mock success/fail/sin definir), check-wa, audit + seo-diff contra `docs/audit/audit-before.json`, Playwright 1366 y 390.
- [x] Mapa de mensajes de WhatsApp (`app/wa-messages.php`), sin selector "¿Cómo seguimos?", barra fija móvil, enlace `tel:`.
- [x] Contenido partido en `app/content/sub/` y `app/content/guides/` (HTML idéntico antes/después).
- [x] 30 meta descriptions ≤155 caracteres (`docs/audit/approved-changes.json`).
- [x] Imágenes con `srcset` 480/960; `og-obra.png` eliminado.
- [x] Sitemap con `lastmod` por página.
- [x] Especificación de contenido y briefs para la sesión 2 (`docs/seo/CONTENT-SPEC.md`, `docs/seo/content-briefs/`).
- [ ] Páginas de confianza (/nosotros/, /como-trabajamos/, /cotizar/) con datos reales: esperan los datos públicos del negocio (D8).
- [ ] Verificación en vivo después del deploy (el entorno de nube no llega a obra.com.py): ver los comandos en `docs/reports/BUILD-REPORT-20260930-foundation.md`.
- [ ] Al subir el zip, los archivos viejos `app/content-sub.php` y `app/content-guides.php` pueden borrarse del servidor (ya no se usan; igual quedan bloqueados por .htaccess).

## Sesión de cierre 2026-09-30
- [x] Enlace a carpinteria corregido: `/aberturas/` no existe; ahora `/ventanas/` (quinchos cerrados).
- [x] `/casas/minimalistas/` ya es una página de construcción con un solo enlace a arq; el selector "¿Cómo seguimos?" ya no existe (un toque a WhatsApp).
- [ ] Verificación en vivo (O1): NO EJECUTADA, obra.com.py no es alcanzable desde el contenedor (403 del proxy).
- [ ] `live_paths` de arq y carpinteria: siguen vacíos hasta confirmar HEAD 200 en vivo (`/aluminio/ /ventanas/ /cocinas/ /portones/` en carpinteria).
- [ ] Datos públicos del negocio (D8) y páginas de confianza: sin datos, NO EJECUTADO.
- [x] Deploy por zip: `node tools/package.mjs` arma el zip y se sube a mano a `public_html/`. Un merge a `main` no publica nada. `version.txt` dentro del zip lleva la fecha del build (`live-check rAAAAMMDD obra`) para confirmar qué versión está en vivo.
- [x] Endpoint de VenderCRM por defecto en `config/site.php` (`https://crm.clientes.com.py/api/v1/leads`). Falta solo `crm_api_key` en `config/local.php` del servidor (archivo no versionado; el zip no lo incluye y subirlo no lo pisa).
- [ ] Imágenes con Higgsfield (presupuesto 50 créditos): NO EJECUTADO, el contenedor no descarga de `*.cloudfront.net` (403). Ver `higgsfield-image-pipeline`, Rule 2.
- [x] /nosotros/ y /como-trabajamos/: experiencia del responsable de obra (más de 20 años) y equipo propio numeroso, sin cifras ni nombres inventados. Razón social, RUC, email y domicilio siguen vacíos hasta `config/local.php`.
- [x] 3 guías de búsqueda con intención de compra, sin precios: `/guias/costo-quincho/`, `/guias/costo-piscina/`, `/guias/techo-losa-chapa/` (59 URLs indexables). Pendiente: revisar con el responsable de obra que el contenido técnico coincida con su práctica.
- [x] 6 guías más (65 URLs indexables): `elegir-constructora`, `costo-ampliacion`, `costo-muro-perimetral`, `costo-tinglado`, `humedad-paredes`, `impermeabilizar-losa`. Sin precios ni plazos. El responsable de obra debe revisar el contenido técnico.
- [ ] Después de cada deploy con páginas nuevas: `node tools/indexnow.mjs` (avisa a Bing/Yandex; la clave pública está en el archivo `<clave>.txt` de la raíz, no borrarlo). Bing Webmaster Tools: enviar `https://obra.com.py/sitemap.xml`.
- [ ] Medición propia (sin Google): en `config/local.php` del servidor agregar `'stats_token' => '<16+ caracteres al azar>'` y abrir `https://obra.com.py/stats.php`, escribir el token en el formulario (sesión de 1 hora; `?meses=N` amplía el período hasta 13 meses, y los archivos de más de 13 meses se borran solos) para ver clics de WhatsApp/teléfono y envíos del formulario por página, ubicación del botón y servicio. Sin token configurado, `/stats.php` da 404. Los eventos se guardan en `storage/` (bloqueado por HTTP, sin IP ni cookies). Si la carpeta no es escribible en Hostinger, permisos 755/775.
