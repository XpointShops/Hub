<?php
declare(strict_types=1);
// Test-only adapter behind a loopback TLS gateway. NEVER copied into hosting packages.
if(PHP_SAPI!=='cli-server' || ($_SERVER['REMOTE_ADDR'] ?? '')!=='127.0.0.1') { http_response_code(404); exit; }
if(str_starts_with(explode('?',$_SERVER['REQUEST_URI'] ?? '',2)[0],'/api/v1/')) {
    $_SERVER['HTTPS']='on'; // Trusted test gateway, not an incoming X-Forwarded-Proto header.
    require $_SERVER['DOCUMENT_ROOT'].'/api/index.php';
    return true;
}
return false;
