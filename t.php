<?php
declare(strict_types=1);

// Receptor de eventos del navegador (clic en WhatsApp o telefono, etapa del hero). POST JSON pequeno, responde 204.
require_once __DIR__ . '/app/events.php';
require_once __DIR__ . '/app/ratelimit.php';
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') { header('Allow: POST'); http_response_code(405); exit; }
header('Cache-Control: no-store');
// Otros sitios o mas de 60 eventos en 10 minutos desde la misma IP: 204 sin registrar nada.
if (obra_cross_site_request()) { http_response_code(204); exit; }
$ua = strtolower((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''));
if ($ua === '' || preg_match('/bot|crawl|spider|slurp|headless|curl|python|wget/', $ua)) { http_response_code(204); exit; }
if (obra_rate_limited('events', 60, 600)) { http_response_code(204); exit; }
$raw = file_get_contents('php://input', false, null, 0, 600);
$data = json_decode((string) $raw, true);
if (is_array($data) && in_array($data['e'] ?? '', ['page_view', 'whatsapp_click', 'tel_click', 'hero_step'], true)) {
    obra_event_log((string) $data['e'], (string) ($data['p'] ?? ''), (string) ($data['u'] ?? ''), (string) ($data['s'] ?? ''));
}
http_response_code(204);
