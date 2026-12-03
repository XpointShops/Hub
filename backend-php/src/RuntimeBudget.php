<?php
declare(strict_types=1);
namespace XPoint;

/** Fail before known large allocations. Never raises PHP/hosting memory limits. */
final class RuntimeBudget
{
    public static function ensure(int $additional):void { if($additional<0) throw new \LogicException('Invalid memory reservation'); $setting=ini_get('memory_limit'); if($setting==='-1') return; if(!is_string($setting) || !preg_match('/\A([0-9]+)([KMG]?)\z/iD',trim($setting),$m)) throw new ApiError(503,'محدودیت حافظه هاست مشخص نیست.'); $limit=(int)$m[1]*1024**([''=>0,'K'=>1,'M'=>2,'G'=>3][strtoupper($m[2])]); if($additional+16777216>$limit-memory_get_usage(true)) throw new ApiError(503,'حافظه مجاز هاست برای این عملیات کافی نیست؛ عملیات انجام نشد.'); }
}
