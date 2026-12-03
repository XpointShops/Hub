<?php
declare(strict_types=1);
namespace XPoint;

/** Strict boundary validation. No float arithmetic for prices or SKU coercion. */
final class CatalogInput
{
    public const AVAILABILITY = ['موجود', 'ناموجود', 'عدم نمایش'];
    public const PRODUCT_FIELDS = ['name','brand_id','category_id','description','specifications','is_draft','visibility_override'];

    public static function invalid(string $message = 'ورودی معتبر نیست.'): never { throw new ApiError(422, $message); }
    public static function keys(array $input, array $allowed): void { if (array_diff(array_keys($input), $allowed)) self::invalid('فیلد ناشناخته در درخواست وجود دارد.'); }
    public static function text(mixed $value, int $max, bool $empty = false): string
    {
        if (!is_string($value) || !mb_check_encoding($value, 'UTF-8')) self::invalid();
        if (!class_exists(\Normalizer::class)) throw new ApiError(503, 'افزونه استانداردسازی متن در هاست فعال نیست.');
        $normalized=\Normalizer::normalize($value,\Normalizer::FORM_KC); if($normalized===false) self::invalid(); $value=$normalized;
        $value = preg_replace('/[\x{200e}\x{200f}\x{202a}-\x{202e}]/u', '', $value);
        $value = trim(preg_replace('/\s+/u', ' ', $value));
        if ((!$empty && $value === '') || mb_strlen($value) > $max || preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u', $value)) self::invalid();
        return $value;
    }
    public static function digits(string $text): string { return strtr($text, array_combine(mb_str_split('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'), str_split('01234567890123456789'))); }
    public static function nameKey(string $value): string
    {
        $value = self::text($value, 500);
        $value=trim(preg_replace('/[\x{200c}\s_-]+/u',' ',strtr($value,['ي'=>'ی','ك'=>'ک'])));
        return hash('sha256',mb_convert_case($value,MB_CASE_FOLD,'UTF-8'));
    }
    public static function brandKey(string $value): string { return hash('sha256',mb_convert_case(strtr(self::text($value,160),['ي'=>'ی','ك'=>'ک']),MB_CASE_FOLD,'UTF-8')); }
    public static function sku(mixed $value): string
    {
        $value = self::digits(self::text($value, 80));
        if (preg_match('/\A[=+\-@#]/u', $value) || preg_match('/\p{C}/u', $value) || in_array(strtolower($value), ['null','none','nan','inf','infinity'], true)) self::invalid('کد محصول معتبر نیست.');
        // Ambiguous scientific/decimal text is rejected, never rounded into a different SKU.
        if (preg_match('/\A[0-9.]+e[+\-]?[0-9]+\z/i', $value)) self::invalid('کد کالا را به صورت متن کامل وارد کنید.');
        return preg_replace('/\A(\d+)\.0+\z/D', '$1', $value);
    }
    public static function uuid(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/D', $value)) self::invalid();
        return $value;
    }
    public static function boolean(mixed $value): bool { if (!is_bool($value)) self::invalid(); return $value; }
    public static function integer(mixed $value, int $min, int $max): int { if (!is_int($value) || $value < $min || $value > $max) self::invalid(); return $value; }
    public static function confirmed(array $value): void { if (($value['confirmed'] ?? null) !== true) throw new ApiError(400, 'این تغییر به تأیید صریح نیاز دارد.'); }
    public static function revision(mixed $value, string $actual): void
    {
        if (!is_string($value) || !preg_match('/\A[0-9a-f]{64}\z/D', $value)) self::invalid('نسخه اطلاعات معتبر نیست.');
        if (!hash_equals($actual, $value)) throw new ApiError(409, 'اطلاعات تغییر کرده؛ صفحه را بازخوانی کنید.');
    }
    public static function json(mixed $value): string { return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION); }
    public static function fingerprint(mixed $value): string
    {
        $sort = static function (mixed $node) use (&$sort): mixed { if (is_object($node)) { $items = get_object_vars($node); ksort($items); return (object) array_map($sort, $items); } if (!is_array($node)) return $node; if (!array_is_list($node)) ksort($node); return array_map($sort, $node); };
        return hash('sha256', self::json($sort($value)));
    }
    public static function specifications(mixed $value): object
    {
        if (is_array($value) && $value === []) $value = (object) [];
        if (!is_object($value) || strlen(self::json($value)) > 50000) self::invalid('مشخصات باید یک شیء با حجم محدود باشد.');
        $nodes = 0;
        $walk = static function (mixed $node, int $depth) use (&$walk, &$nodes): void {
            if (++$nodes > 512 || $depth > 5) CatalogInput::invalid('مشخصات بیش از حد تو در تو است.');
            if (is_object($node) || is_array($node)) foreach ($node as $key => $child) { if (is_string($key) && mb_strlen($key) > 160) CatalogInput::invalid(); $walk($child, $depth + 1); }
            elseif (!is_null($node) && !is_scalar($node)) CatalogInput::invalid();
        };
        $walk($value, 0); return $value;
    }
    public static function productChanges(array $input): array
    {
        self::keys($input, self::PRODUCT_FIELDS); if (!$input) self::invalid('تغییری انتخاب نشده است.'); $out = [];
        foreach ($input as $key => $value) $out[$key] = match ($key) {
            'name' => self::text($value, 500),
            'brand_id','category_id' => $value === null ? null : self::uuid($value),
            'description' => $value === null ? null : self::text($value, 20000, true),
            'specifications' => self::specifications($value),
            'is_draft' => self::boolean($value),
            'visibility_override' => in_array($value, ['inherit','visible','hidden'], true) ? $value : self::invalid(),
        };
        return $out;
    }
    public static function amount(mixed $value, mixed $currency): array
    {
        if (!is_string($value) || mb_strlen($value) > 80 || !in_array($currency, ['rial','toman'], true)) self::invalid('قیمت و واحد آن معتبر نیست.');
        $amount = preg_replace('/[\s,،٬]/u', '', self::digits($value));
        if (!preg_match('/\A\d+\z/D', $amount)) self::invalid('قیمت باید عدد صحیح نامنفی باشد.');
        $amount = ltrim($amount, '0') ?: '0';
        $rial = $currency === 'toman' && $amount !== '0' ? $amount . '0' : $amount;
        if (strlen($rial) > 19 || (strlen($rial) === 19 && strcmp($rial, '9000000000000000000') > 0)) self::invalid('قیمت از محدوده مجاز خارج است.');
        return [$amount, $rial];
    }
    public static function date(mixed $value, string $today, ?string $previous): string
    {
        if (!is_string($value) || !preg_match('/\A\d{4}-\d{2}-\d{2}\z/D', $value) || !checkdate((int) substr($value,5,2), (int) substr($value,8,2), (int) substr($value,0,4)) || $value > $today) self::invalid('تاریخ قیمت روز معتبر نیست.');
        if ($previous !== null && $value < $previous) throw new ApiError(409, 'قیمت قدیمی نباید جایگزین قیمت فعال شود.');
        return $value;
    }
}
