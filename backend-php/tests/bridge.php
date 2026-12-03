<?php
declare(strict_types=1);
// stdin/stdout test bridge; never deployed, never reads config, never creates accounts.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/bootstrap.php';
try {
    $request = json_decode(stream_get_contents(STDIN, 65536), true, 32, JSON_THROW_ON_ERROR);
    $files = new \XPoint\PrivateFiles($request['root'], $request['web_root']);
    $api = new \XPoint\PublicCatalog(new \XPoint\SnapshotReader($files));
    $response = $api->handle($request['method'], $request['path'], $request['headers'] ?? []);
    echo json_encode(['status' => $response->status, 'headers' => $response->headers, 'body64' => base64_encode($response->body)], JSON_THROW_ON_ERROR);
} catch (\XPoint\ApiError $error) { echo json_encode(['status' => $error->status, 'headers' => [], 'body64' => ''], JSON_THROW_ON_ERROR); }
