<?php
declare(strict_types=1);
ini_set('display_errors','0');
try {
    // Fixed sibling private root, never request-selected PHP/config files.
    $private=dirname(__DIR__,2).DIRECTORY_SEPARATOR.'xpoint-private';
    $bootstrap=$private.DIRECTORY_SEPARATOR.'app'.DIRECTORY_SEPARATOR.'bootstrap.php';
    if(is_link($private) || is_link($bootstrap) || !is_file($bootstrap)) throw new RuntimeException('Private installation not configured');
    require $bootstrap;
    $public=realpath(dirname(__DIR__)); if($public===false) throw new RuntimeException('Public root unavailable');
    $configuration=\XPoint\PrivateConfig::application($private.DIRECTORY_SEPARATOR.'application.json',$public); $app=$configuration['application'];
    $input=\XPoint\HttpInput::request($_SERVER,$app['origins']);
    $corsOrigins=\XPoint\HttpInput::corsOrigins($input['path'],$app['origins'],$app['public_origins'] ?? []);
    $response=\XPoint\HttpInput::preflight($input['method'],$input['headers'],$corsOrigins);
    if($response===null) { $body=$input['multipart'] ? '' : file_get_contents('php://input',false,null,0,524289); if($body===false || strlen($body)>524288) throw new \XPoint\ApiError(413,'حجم درخواست بیش از حد مجاز است.'); $files=\XPoint\HttpInput::uploads($_FILES); $response=(new \XPoint\Application($app))->handle($input['method'],$input['path'],$input['headers'],$_COOKIE,$body,$_GET,$files,$_POST,$input['peer']); }
    \XPoint\HttpInput::emit($response,$input['headers']['origin'] ?? null,$corsOrigins);
} catch(Throwable $e) {
    $status=$e instanceof \XPoint\ApiError ? $e->status : 503;
    http_response_code($status); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff');
    echo json_encode(['detail'=>$e instanceof \XPoint\ApiError ? $e->getMessage() : 'نصب خصوصی هنوز آماده نیست؛ تنظیمات را بررسی کنید.'],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
}
