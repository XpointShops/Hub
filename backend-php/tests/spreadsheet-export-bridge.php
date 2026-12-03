<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
$v=json_decode(stream_get_contents(STDIN,1048576),true,12,JSON_THROW_ON_ERROR);
$export=new XPoint\SpreadsheetExport($v['private'],$v['public']);
echo base64_encode($export->workbook($v['rows']));
