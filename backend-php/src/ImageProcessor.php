<?php
declare(strict_types=1);
namespace XPoint;

/** GD decode/re-encode only. No SVG, remote path, executable or caller-selected output path. */
final class ImageProcessor
{
    public static function prepare(string $bytes,string $declared): array
    {
        if(strlen($bytes)>10485760) throw new ApiError(413,'حداکثر حجم عکس ۱۰ مگابایت است.');
        if(!extension_loaded('gd') || !function_exists('imagewebp') || !gd_info()['WebP Support']) throw new ApiError(503,'پردازش WebP در هاست فعال نیست.');
        $size=@getimagesizefromstring($bytes); $types=[IMAGETYPE_JPEG=>'image/jpeg',IMAGETYPE_PNG=>'image/png',IMAGETYPE_WEBP=>'image/webp'];
        if(!$size || !isset($types[$size[2]]) || !hash_equals($types[$size[2]],$declared)) throw new ApiError(400,'فقط فایل واقعی JPEG، PNG و WebP مجاز است.');
        [$width,$height]=$size; if($width<1 || $height<1 || max($width,$height)>8000 || $width*$height>16000000) throw new ApiError(400,'ابعاد عکس بیش از حد مجاز است.');
        if($size[2]===IMAGETYPE_PNG && str_contains($bytes,'acTL')) throw new ApiError(400,'عکس متحرک مجاز نیست.');
        if($size[2]===IMAGETYPE_WEBP) {
            if(substr($bytes,0,4)!=='RIFF' || substr($bytes,8,4)!=='WEBP' || unpack('V',substr($bytes,4,4))[1]+8!==strlen($bytes)) throw new ApiError(400,'ساختار WebP معتبر نیست.');
            for($at=12;$at+8<=strlen($bytes);) { $kind=substr($bytes,$at,4); $length=unpack('V',substr($bytes,$at+4,4))[1]; if(in_array($kind,['ANIM','ANMF'],true)) throw new ApiError(400,'عکس متحرک مجاز نیست.'); if($length>strlen($bytes)-$at-8) throw new ApiError(400,'ساختار WebP معتبر نیست.'); $at+=8+$length+($length%2); }
        }
        $memory=ini_get('memory_limit'); if(is_string($memory) && preg_match('/\A(\d+)([KMG]?)\z/i',$memory,$m)) { $budget=(int)$m[1]*1024**([''=>0,'K'=>1,'M'=>2,'G'=>3][strtoupper($m[2])]); if($width*$height*12+32*1024*1024>$budget-memory_get_usage(true)) throw new ApiError(503,'حافظه مجاز هاست برای این عکس کافی نیست؛ ابعاد را کوچک‌تر کنید.'); }
        $source=@imagecreatefromstring($bytes); if($source===false) throw new ApiError(400,'عکس قابل خواندن نیست.');
        try {
            if($size[2]===IMAGETYPE_JPEG) {
                $info=[]; @getimagesizefromstring($bytes,$info); $orientation=self::orientation($info['APP1'] ?? '');
                if(in_array($orientation,[2,4,5,7],true)) imageflip($source,$orientation===4 ? IMG_FLIP_VERTICAL : IMG_FLIP_HORIZONTAL);
                $angle=match($orientation) { 3=>180,5,8=>90,6,7=>-90,default=>0 };
                if($angle!==0) { $rotated=imagerotate($source,$angle,0); if($rotated===false) throw new ApiError(400,'چرخش عکس ممکن نشد.'); imagedestroy($source); $source=$rotated; }
            }
            $main=self::variant($source,2400,8388608); $thumb=self::variant($source,360,524288);
            return ['source_sha256'=>hash('sha256',$bytes),'source_format'=>$types[$size[2]],'width'=>$main['width'],'height'=>$main['height'],'main'=>$main,'thumb'=>$thumb];
        } finally { imagedestroy($source); }
    }
    private static function variant(\GdImage $source,int $maximum,int $limit): array
    {
        $scale=min(1,$maximum/max(imagesx($source),imagesy($source))); $width=max(1,(int)round(imagesx($source)*$scale)); $height=max(1,(int)round(imagesy($source)*$scale));
        $target=imagecreatetruecolor($width,$height); if($target===false) throw new ApiError(503,'ساخت نسخه عکس ممکن نیست.');
        try { imagealphablending($target,false); imagesavealpha($target,true); imagefill($target,0,0,imagecolorallocatealpha($target,0,0,0,127)); if(!imagecopyresampled($target,$source,0,0,0,0,$width,$height,imagesx($source),imagesy($source))) throw new ApiError(400,'پردازش عکس کامل نشد.');
            ob_start(); try { $ok=imagewebp($target,null,85); $bytes=ob_get_contents(); } finally { ob_end_clean(); }
            if(!$ok || !is_string($bytes) || $bytes==='' || strlen($bytes)>$limit) throw new ApiError(400,'نسخه پردازش‌شده بیش از حد بزرگ است.');
            $check=@getimagesizefromstring($bytes); if(!$check || $check[2]!==IMAGETYPE_WEBP || $check[0]!==$width || $check[1]!==$height) throw new ApiError(503,'خروجی عکس معتبر نیست.');
            return ['bytes'=>$bytes,'size_bytes'=>strlen($bytes),'sha256'=>hash('sha256',$bytes),'width'=>$width,'height'=>$height];
        } finally { imagedestroy($target); }
    }
    private static function orientation(string $app): int
    {
        if(!str_starts_with($app,"Exif\0\0") || strlen($app)>65535) return 1; $tiff=substr($app,6); $order=substr($tiff,0,2); if(!in_array($order,['II','MM'],true)) return 1;
        $short=static function(int $at) use($tiff,$order):?int { return $at>=0 && $at+2<=strlen($tiff) ? unpack($order==='II' ? 'v' : 'n',substr($tiff,$at,2))[1] : null; };
        $long=static function(int $at) use($tiff,$order):?int { return $at>=0 && $at+4<=strlen($tiff) ? unpack($order==='II' ? 'V' : 'N',substr($tiff,$at,4))[1] : null; };
        if($short(2)!==42) return 1; $start=$long(4); if($start===null) return 1; $count=$short($start); if($count===null || $count>4096) return 1;
        for($i=0;$i<$count;$i++) { $at=$start+2+12*$i; if($at+12>strlen($tiff)) return 1; if($short($at)===0x112 && $short($at+2)===3 && $long($at+4)===1) { $value=$short($at+8); return $value>=1 && $value<=8 ? $value : 1; } } return 1;
    }
}
