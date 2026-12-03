<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli') exit(1);
require dirname(__DIR__).'/bootstrap.php';
try {
    $value=json_decode(stream_get_contents(STDIN,16*1024*1024),true,16,JSON_THROW_ON_ERROR);
    $bytes=base64_decode($value['content64'],true); if($bytes===false) throw new RuntimeException('Invalid fixture');
    $reader=new \XPoint\SpreadsheetReader(); $result=$reader->read($bytes,$value['filename'],$value['sheet'] ?? null);
    echo json_encode(['status'=>200,'table'=>$result],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
} catch(\XPoint\ApiError $error) { echo json_encode(['status'=>$error->status,'detail'=>$error->getMessage()],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR); }
