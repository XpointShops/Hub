<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
$value=json_decode(stream_get_contents(STDIN,16384),true,8,JSON_THROW_ON_ERROR);
echo json_encode(['category'=>\XPoint\CatalogInput::nameKey($value['value']),'brand'=>\XPoint\CatalogInput::brandKey($value['value'])],JSON_THROW_ON_ERROR);
