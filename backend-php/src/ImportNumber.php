<?php
declare(strict_types=1);
namespace XPoint;

/** Decimal/exponent input is expanded as text, never via float or Excel-number rounding. */
final class ImportNumber
{
    public static function integer(mixed $value,bool $empty=false,int $maximumDigits=19): ?string
    {
        if($value===null || $value==='') { if($empty) return null; CatalogInput::invalid('مقدار عددی خالی است.'); }
        if(!is_string($value) && !is_int($value)) CatalogInput::invalid('عدد صحیح معتبر نیست.');
        $text=preg_replace('/[\s,،٬]/u','',CatalogInput::digits(CatalogInput::text((string)$value,80,true))); if($text==='') { if($empty) return null; CatalogInput::invalid('مقدار عددی خالی است.'); }
        if(!preg_match('/\A([+\-]?)(\d+)(?:\.(\d*))?(?:[eE]([+\-]?\d{1,3}))?\z/D',$text,$m)) CatalogInput::invalid('عدد صحیح معتبر نیست.');
        $fraction=$m[3] ?? ''; $exponent=(int)($m[4] ?? 0); if(abs($exponent)>80) CatalogInput::invalid('عدد خارج از محدوده است.');
        $digits=$m[2].$fraction; $places=$exponent-strlen($fraction);
        if($places<0) { $drop=-$places; if($drop>=strlen($digits)) { if(trim($digits,'0')!=='') CatalogInput::invalid('عدد اعشاری صحیح نیست.'); $digits='0'; } else { if(trim(substr($digits,-$drop),'0')!=='') CatalogInput::invalid('عدد باید صحیح باشد.'); $digits=substr($digits,0,-$drop); } }
        else $digits.=str_repeat('0',$places);
        $digits=ltrim($digits,'0') ?: '0'; if(strlen($digits)>$maximumDigits || ($maximumDigits===19 && strlen($digits)===19 && strcmp($digits,'9000000000000000000')>0)) CatalogInput::invalid('عدد خارج از محدوده است.');
        return ($m[1]==='-' && $digits!=='0' ? '-' : '').$digits;
    }
    public static function sku(mixed $value): string
    {
        if(!is_string($value) && !is_int($value)) CatalogInput::invalid('کد محصول معتبر نیست.'); $value=CatalogInput::digits(CatalogInput::text((string)$value,80));
        if(preg_match('/\A[+\-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+\-]?\d+\z/D',$value)) $value=self::integer($value,false,80);
        return CatalogInput::sku($value);
    }
    public static function money(mixed $value,string $currency): string { $amount=self::integer($value); if(str_starts_with($amount,'-')) CatalogInput::invalid('قیمت منفی مجاز نیست.'); return CatalogInput::amount($amount,$currency)[1]; }
}
