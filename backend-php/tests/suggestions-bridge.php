<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
$v=json_decode(stream_get_contents(STDIN,65536),true,12,JSON_THROW_ON_ERROR);
echo XPoint\CatalogInput::json(XPoint\CategorySuggestions::suggest($v['name'],$v['paths']));
