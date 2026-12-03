<?php
declare(strict_types=1);
// Outside public_html only. No shell, web installer, credentials printed or account seeding.
if(PHP_SAPI!=='cli') { http_response_code(404); exit; }
require dirname(__DIR__).'/bootstrap.php';
use XPoint\ApiError;
use XPoint\BackupEngine;
use XPoint\Database;
use XPoint\HostProfile;
use XPoint\MigrationRunner;
use XPoint\PrivateConfig;
use XPoint\RecoveryReceipts;
use XPoint\CatalogInput;
try {
    $args=[]; foreach(array_slice($argv,1) as $argument) { if(!preg_match('/\A--([a-z-]+)=(.*)\z/sD',$argument,$m) || isset($args[$m[1]]) || !in_array($m[1],['action','config','public-root','confirm','archive','sha256'],true)) throw new ApiError(422,'گزینه فرمان معتبر نیست.'); $args[$m[1]]=$m[2]; } $action=$args['action'] ?? 'host';
    if($action==='host') $result=HostProfile::inspect();
    else {
        if(!in_array($action,['status','migrate','backup','verify-backup','restore'],true)) throw new ApiError(422,'عملیات معتبر نیست.'); $web=$args['public-root'] ?? ''; if($web==='' || realpath($web)!==$web) throw new ApiError(422,'پوشه عمومی مطلق و بدون پیوند لازم است.'); $settings=PrivateConfig::operations($args['config'] ?? '',$web); $db=Database::connect($settings['database']); $runner=new MigrationRunner($db,$settings['database']['database']);
        if($action==='status') $result=$runner->status();
        elseif($action==='migrate') { if(($args['confirm'] ?? '')!=='APPLY-PRIVATE-SCHEMA') throw new ApiError(400,'تأیید نصب خصوصی لازم است.'); $state=$runner->status(); if($state['state']!=='current') { $exists=(int)$db->query("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='xp_users'")->fetchColumn(); if($exists && (int)$db->query('SELECT COUNT(*) FROM xp_users')->fetchColumn()>0) throw new ApiError(409,'ارتقای دیتابیس دارای حساب، به گیت بکاپ/بازیابی تأییدشدهٔ جدا نیاز دارد؛ نصب خودکار متوقف شد.'); } $result=$runner->apply(true); }
        else {
            $app=$settings['config']['application']; $engine=new BackupEngine($db,$app['storage_root'],$app['publication_root'],$settings['config']['backup_root'],$web);
            if($action==='backup') { if(($args['confirm'] ?? '')!=='CREATE-PRIVATE-BACKUP') throw new ApiError(400,'تأیید بکاپ خصوصی لازم است.'); $result=$engine->create(true); }
            else { $archive=$args['archive'] ?? ''; if(!preg_match('/\Abackup-[a-f0-9]{32}\.zip\z/D',$archive)) throw new ApiError(422,'فقط نام آرشیو خصوصی تولیدشده مجاز است.'); $path=$settings['config']['backup_root'].DIRECTORY_SEPARATOR.$archive; $sha=$args['sha256'] ?? ''; if($action==='verify-backup') { $manifest=$engine->verify($path,$sha); $result=['state'=>'verified-private-backup','tables'=>count($manifest['tables']),'files'=>count($manifest['files'])]; } else { if(($args['confirm'] ?? '')!=='RESTORE-FRESH-OFFLINE') throw new ApiError(400,'تأیید مقصد آفلاین تازه لازم است.'); $result=$engine->restore($path,$sha,true); } }
        }
    }
    if(in_array($action,['backup','restore'],true) && isset($app['recovery_root'])) { $archiveName=$action==='backup' ? $result['archive'] : $args['archive']; $archiveHash=$action==='backup' ? $result['sha256'] : $args['sha256']; $manifest=$engine->verify($settings['config']['backup_root'].DIRECTORY_SEPARATOR.$archiveName,$archiveHash); (new RecoveryReceipts($app['recovery_root'],$web))->record($action==='backup' ? 'backup' : 'restore-rehearsal',hash('sha256',CatalogInput::json($manifest))); }
    echo json_encode($result,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR).PHP_EOL;
} catch(ApiError $e) { fwrite(STDERR,json_encode(['state'=>'stopped','status'=>$e->status,'detail'=>$e->getMessage()],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR).PHP_EOL); exit(1); }
catch(Throwable $e) { fwrite(STDERR,json_encode(['state'=>'stopped','error'=>get_class($e),'detail'=>'عملیات تأیید نشد؛ شواهد خصوصی را بررسی کنید.'],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR).PHP_EOL); exit(1); }
