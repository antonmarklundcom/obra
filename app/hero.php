<?php
declare(strict_types=1);

// Hero animado "recorrido": una obra en cinco etapas. Dos presentaciones del mismo texto:
//  - 'film' ("/"): un bloque de una pantalla con una pelicula en bucle detras del texto.
//  - 'scroll' ("/recorrido/"): escenario fijo y clips guiados por el scroll nativo.
// Todo lo que dice el hero en palabras vive en app/hero/recorrido.json;
// los textos de WhatsApp viven en app/wa-messages.php. El comportamiento esta en assets/hero/hero.js.

/** @return array<string, mixed> */
function obra_hero_config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $raw = @file_get_contents(__DIR__ . '/hero/recorrido.json');
        $decoded = $raw === false ? null : json_decode($raw, true);
        $cfg = is_array($decoded) ? $decoded : [];
    }
    return $cfg;
}

/**
 * @param array<string, mixed> $cfg
 * @return array<string, mixed>|null
 */
function obra_hero_still(array $cfg, string $id): ?array
{
    foreach ((array) ($cfg['stills'] ?? []) as $still) {
        if (is_array($still) && ($still['id'] ?? '') === $id) { return $still; }
    }
    return null;
}

/** @param array<string, mixed> $still */
function obra_hero_still_srcset(array $still): string
{
    $parts = [];
    foreach ((array) ($still['widths'] ?? []) as $w) {
        $parts[] = $still['src'] . '-' . (int) $w . '.webp ' . (int) $w . 'w';
    }
    return implode(', ', $parts);
}

// Origen (https://host[:puerto]) de los videos si mediaBase es absoluto: obra_security_headers lo suma a img-src y media-src. Vacio si es relativo.
function obra_hero_media_origin(): string
{
    $base = (string) (obra_hero_config()['mediaBase'] ?? '');
    return preg_match('#^https://[a-z0-9.-]+(?::\d+)?(?=/|$)#i', $base, $m) === 1 ? $m[0] : '';
}

// Imagen del primer cuadro de un modo: en 'film' la casa terminada (modes.film.poster), en 'scroll' el terreno (poster.still).
/** @return array<string, mixed>|null */
function obra_hero_poster_still(string $mode): ?array
{
    $cfg = obra_hero_config();
    $id = $mode === 'film' ? (string) ($cfg['modes']['film']['poster'] ?? '') : (string) ($cfg['poster']['still'] ?? '');
    return obra_hero_still($cfg, $id);
}

// URL, srcset y sizes de la imagen del primer cuadro (la misma que precarga index.php).
/** @return array{href: string, srcset: string, sizes: string}|null */
function obra_hero_poster(string $mode = 'scroll'): ?array
{
    $still = obra_hero_poster_still($mode);
    if ($still === null) { return null; }
    $widths = array_map('intval', (array) ($still['widths'] ?? []));
    if ($widths === []) { return null; }
    return [
        'href' => $still['src'] . '-' . min($widths) . '.webp',
        'srcset' => obra_hero_still_srcset($still),
        'sizes' => (string) (obra_hero_config()['poster']['sizes'] ?? '100vw'),
    ];
}

// $opts: eyebrow, h1 (obligatorios), deck, method (opcionales: reemplazan lo del JSON). $mode: 'film' o 'scroll'.
/**
 * @param array<string, mixed> $config
 * @param array<string, mixed> $opts
 */
function obra_hero_recorrido(array $config, string $path, array $opts, string $mode = 'scroll'): string
{
    $cfg = obra_hero_config();
    $film = $mode === 'film';
    $stills = obra_hero_poster_still($mode);
    if ($stills === null) { return ''; }
    $cta = (array) ($cfg['cta'] ?? []);
    $steps = array_values(array_filter((array) ($cfg['steps'] ?? []), 'is_array'));
    $filmCfg = (array) ($cfg['modes']['film'] ?? []);
    $hud = $steps; // etapas del HUD, en orden: en 'film' las que marcan los cues
    if ($film) {
        $byId = [];
        foreach ($steps as $s) { $byId[(string) ($s['id'] ?? '')] = $s; }
        $hud = [];
        foreach ((array) ($filmCfg['cues'] ?? []) as $cue) {
            if (is_array($cue) && isset($byId[(string) ($cue['step'] ?? '')])) { $hud[] = $byId[(string) $cue['step']]; }
        }
    }
    $card = (array) (((array) ($cfg['cards'] ?? []))[0] ?? []);
    $deck = (string) ($opts['deck'] ?? $cta['offer'] ?? '');
    $method = (array) ($opts['method'] ?? $cta['method'] ?? []);
    $btnLabel = (string) ($cta['button']['label'] ?? 'Consultar mi proyecto');
    $note = (string) ($cta['illustrativeNote'] ?? '');
    $proof = trim((string) ($cta['proof'] ?? ''));
    $showProof = $proof !== '' && !str_starts_with($proof, '[COMPLETAR]');
    $wa = obra_whatsapp($config, obra_wa_text($path, 'hero'));
    $waEnd = obra_whatsapp($config, obra_wa_text($path, (string) ($card['button']['placement'] ?? 'fin')));
    $formHref = (string) ($cta['form']['href'] ?? '/cotizar/') . '?origen=' . rawurlencode($path);
    $poster = obra_hero_poster($mode);
    $doorLabel = '';
    foreach ($film ? [] : (array) ($cfg['clips'] ?? []) as $clip) {
        if (is_array($clip) && ($clip['on'] ?? '') === 'click') { $doorLabel = (string) ($clip['button']['label'] ?? ''); break; }
    }
    $count = count($hud);
    $pad = static fn(int $n): string => sprintf('%02d', $n);
    // Lo que lee hero.js: en 'film' solo lo que necesita la pelicula; en 'scroll' toda la configuracion.
    $js = $film
        ? ['mode' => 'film', 'stage' => $cfg['stage'] ?? [], 'mediaBase' => $cfg['mediaBase'] ?? '', 'film' => $filmCfg, 'analytics' => $cfg['analytics'] ?? []]
        : ['mode' => 'scroll'] + array_diff_key($cfg, ['modes' => 1]);
    // Con mediaBase local, un clip cuyo archivo no esta en el servidor queda sin src: esa etapa usa el fundido de fotos y no se pide un archivo inexistente.
    $base = (string) ($cfg['mediaBase'] ?? '');
    if (!$film && str_starts_with($base, '/') && !str_starts_with($base, '//')) {
        foreach ((array) ($js['clips'] ?? []) as $i => $clip) {
            foreach (is_array($clip) ? (array) ($clip['src'] ?? []) : [] as $file) {
                if (!is_file(dirname(__DIR__) . $base . $file)) { $js['clips'][$i]['src'] = ''; break; }
            }
        }
    }

    ob_start();
    ?>
<div class="rc-copy" data-rc-copy>
<div class="rc-copy-in">
<p class="eyebrow"><?= h((string) ($opts['eyebrow'] ?? '')) ?></p>
<h1><?= h((string) ($opts['h1'] ?? '')) ?></h1>
<p class="hero-deck"><?= h($deck) ?></p>
<div class="action-row"><a class="btn btn-primary" href="<?= h($wa ?: '/cotizar/') ?>"<?= $wa ? obra_wa_attrs('hero') : '' ?>><?= h($btnLabel) ?> <span aria-hidden="true">↗</span></a><a class="text-link" href="<?= h($formHref) ?>"><?= h((string) ($cta['form']['label'] ?? '')) ?></a></div>
<?php if ($showProof): ?><p class="rc-proof"><?= h($proof) ?></p>
<?php endif; ?>
<p class="hero-response"><?= h((string) ($cta['response'] ?? '')) ?></p>
<ul class="hero-notes"><?php foreach ((array) ($cta['notes'] ?? []) as $n): ?><li><?= h((string) $n) ?></li><?php endforeach; ?></ul>
<?php if ($method !== []): ?><a class="hero-method" href="<?= h((string) ($method['href'] ?? '')) ?>"><?= h((string) ($method['label'] ?? '')) ?></a>
<?php endif; ?>
</div></div>
<?php
    $copyHtml = (string) ob_get_clean();

    ob_start();
    ?>
<div class="rc-hud-top"><div class="rc-label" aria-hidden="true"><?php foreach ($hud as $i => $s): ?><p class="rc-label-item<?= $film && $i === $count - 1 ? ' is-active' : '' ?>" data-rc-label="<?= $i ?>"><span class="rc-num"><?= $pad($i + 1) ?><i>/<?= $pad($count) ?></i></span><span class="rc-name"><?= h((string) ($s['title'] ?? '')) ?></span></p><?php endforeach; ?></div>
<ol class="rc-progress" aria-label="Etapas de la obra"><?php foreach ($hud as $i => $s): ?><li data-rc-seg="<?= $i ?>"><span class="rc-sr"><?= h((string) ($s['title'] ?? '')) ?></span><i></i></li><?php endforeach; ?></ol></div>
<p class="rc-note"><?= h($note) ?></p>
<?php
    $hudHtml = (string) ob_get_clean();

    ob_start();
    ?>
<section class="rc-hero<?= $film ? ' rc-film' : '' ?>" data-rc-hero aria-label="Una obra, etapa por etapa">
<?php if ($film): ?>
<div class="rc-stage" data-rc-stage>
<?php else: ?>
<div class="rc-track" data-rc-track><div class="rc-stage" data-rc-stage>
<?php endif; ?>
<figure class="hero-media rc-plane" data-rc-plane><img src="<?= h($poster['href'] ?? '') ?>" srcset="<?= h($poster['srcset'] ?? '') ?>" sizes="<?= h($poster['sizes'] ?? '100vw') ?>" alt="<?= h((string) ($stills['alt'] ?? '')) ?>" width="<?= (int) ($cfg['poster']['width'] ?? 1920) ?>" height="<?= (int) ($cfg['poster']['height'] ?? 1080) ?>" loading="eager" fetchpriority="high" decoding="async"></figure>
<div class="rc-scrim" data-rc-scrim></div>
<?= $copyHtml ?>
<?php if ($film): ?>
<div class="rc-hud" data-rc-hud>
<?= $hudHtml ?><button type="button" class="rc-pause" data-rc-pause data-label-pause="Pausar el video" data-label-play="Reproducir el video" hidden><span class="rc-sr">Pausar el video</span></button></div>
</div>
<?php else: ?>
<div class="rc-hud" data-rc-hud>
<?= $hudHtml ?><div class="rc-end" data-rc-end><p class="rc-end-title"><?= h((string) ($card['title'] ?? '')) ?></p><p class="rc-end-text"><?= h((string) ($card['text'] ?? '')) ?></p><div class="rc-end-actions"><a class="btn btn-primary" href="<?= h($waEnd ?: '/cotizar/') ?>"<?= $waEnd ? obra_wa_attrs((string) ($card['button']['placement'] ?? 'fin')) : '' ?>><?= h((string) ($card['button']['label'] ?? '')) ?> <span aria-hidden="true">↗</span></a><?php if ($doorLabel !== ''): ?><button type="button" class="btn rc-door" data-rc-door hidden><?= h($doorLabel) ?></button><?php endif; ?></div></div>
</div>
</div></div>
<?php endif; ?>
<div class="rc-fallback" data-rc-fallback>
<ol class="rc-list" aria-label="Las cinco etapas de una obra"><?php foreach ($steps as $i => $s): $st = obra_hero_still($cfg, (string) ($s['id'] ?? '')); if ($st === null) { continue; } ?><li><figure><img src="<?= h($st['src'] . '-960.webp') ?>" srcset="<?= h(obra_hero_still_srcset($st)) ?>" sizes="(min-width:1024px) 20vw, (min-width:640px) 33vw, 50vw" alt="<?= h((string) ($st['alt'] ?? '')) ?>" width="960" height="540" loading="lazy" decoding="async"><figcaption><span><?= $pad($i + 1) ?></span> <?= h((string) ($s['title'] ?? '')) ?></figcaption></figure></li><?php endforeach; ?></ol>
<p class="rc-list-note"><?= h($note) ?></p>
</div>
<script type="application/json" data-rc-config><?= obra_json($js) ?></script>
</section>
<?php
    return (string) ob_get_clean();
}

/**
 * Pagina /recorrido/: el mismo hero y un cierre corto con enlaces a "/" y "/cotizar/".
 *
 * @param array<string, mixed> $config
 * @param array<string, mixed> $route
 */
function obra_page_recorrido(array $config, array $route): void
{
    echo obra_hero_recorrido($config, '/recorrido/', [
        'eyebrow' => 'Constructora · ' . (string) $config['area'],
        'h1' => (string) $route['h1'],
        'method' => ['label' => 'Ver todos los servicios →', 'href' => '/servicios/'],
    ], 'scroll');
    ?>
<section class="section rc-closing"><div><p class="eyebrow">Después del recorrido</p><h2>Cada obra es distinta.</h2><p>Las etapas son siempre las mismas: terreno, limpieza y nivelación, fundación, estructura y terminaciones. Lo que cambia es el terreno, el proyecto y cómo lo vas a usar. Contanos el tuyo y lo vemos juntos.</p></div><div class="action-row"><a class="btn btn-primary" href="/cotizar/?origen=%2Frecorrido%2F">Cotizar mi obra <span aria-hidden="true">↗</span></a><a class="text-link" href="/">Volver al inicio</a></div></section>
<?php
}
