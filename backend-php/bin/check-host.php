<?php
declare(strict_types=1);
// Run from Terminal/Cron outside public_html. Never expose phpinfo or a web diagnostic.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/bootstrap.php';
echo json_encode(\XPoint\HostProfile::inspect(), JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR) . PHP_EOL;
