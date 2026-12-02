<?php
declare(strict_types=1);
// Router para el servidor embebido de PHP (solo desarrollo local).
// Imita las reglas de .htaccess: estaticos directos, /sitemap.xml dinamico, resto a index.php.
// php -S no atiende Range en los estaticos y Chrome no deja hacer seek en un mp4 sin Range (el scrub del hero lo necesita); el hosting real si.
function obra_serve_mp4(string $file): void
{
    $size = (int) filesize($file); $start = 0; $end = $size - 1; $status = 200;
    if (preg_match('/^bytes=(\d*)-(\d*)$/', (string) ($_SERVER['HTTP_RANGE'] ?? ''), $m) === 1 && ($m[1] !== '' || $m[2] !== '')) {
        if ($m[1] === '') { $start = max(0, $size - (int) $m[2]); } else { $start = (int) $m[1]; if ($m[2] !== '') { $end = min($end, (int) $m[2]); } }
        if ($start > $end) { http_response_code(416); header('Content-Range: bytes */' . $size); return; }
        $status = 206;
    }
    http_response_code($status);
    header('Content-Type: video/mp4'); header('Accept-Ranges: bytes'); header('Content-Length: ' . ($end - $start + 1));
    if ($status === 206) { header("Content-Range: bytes $start-$end/$size"); }
    $fh = fopen($file, 'rb'); fseek($fh, $start); $left = $end - $start + 1;
    while ($left > 0 && !feof($fh)) { $chunk = (string) fread($fh, min(65536, $left)); echo $chunk; $left -= strlen($chunk); }
    fclose($fh);
}

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if ($path === '/sitemap.xml') { require __DIR__ . '/sitemap.php'; return true; }
if ($path === '/sitemap.php') { header('Location: /sitemap.xml', true, 301); return true; }
if (preg_match('#^/(app|config|docs|tools|storage)(/|$)#', $path)) { http_response_code(404); return true; }
if (preg_match('#\.md$#i', $path)) { http_response_code(404); return true; }
$file = __DIR__ . str_replace('/', DIRECTORY_SEPARATOR, $path);
if ($path !== '/' && is_file($file)) {
    if (str_ends_with($path, '.mp4')) { obra_serve_mp4($file); return true; }
    return false;
}
require __DIR__ . '/index.php';
