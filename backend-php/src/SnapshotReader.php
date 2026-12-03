<?php
declare(strict_types=1);
namespace XPoint;

/** Reads the existing Python publisher's byte-for-byte snapshot format, including V4 data. */
final class SnapshotReader
{
    public const VERSION = '~\Av1-[a-f0-9]{64}\z~D';
    private const ASSET = '~\Amedia/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/(?:(?:main|thumb|poster)\.webp|main\.mp4)\z~D';
    private const HASH = '~\A[a-f0-9]{64}\z~D';

    public function __construct(private readonly PrivateFiles $files) {}

    private static function keys(array $data, array $keys): bool
    {
        $actual = array_keys($data); sort($actual); sort($keys); return $actual === $keys;
    }

    private static function decode(string $bytes): array
    {
        try { $value = json_decode($bytes, true, 64, JSON_THROW_ON_ERROR); }
        catch (\JsonException) { throw new ApiError(503, 'فایل انتشار معتبر نیست.'); }
        if (!is_array($value) || array_is_list($value)) throw new ApiError(503, 'فایل انتشار معتبر نیست.');
        return $value;
    }

    private static function validHash(mixed $value): bool { return is_string($value) && preg_match(self::HASH, $value) === 1; }
    private static function version(string $value): void { if (!preg_match(self::VERSION, $value)) throw new ApiError(404, 'نسخه منتشرشده پیدا نشد.'); }
    private static function limit(string $name): int { return $name === 'data.json' ? 32 * 1024 * 1024 : (str_ends_with($name, '/main.mp4') ? 64 : 8) * 1024 * 1024; }

    private function manifest(string $version): array
    {
        self::version($version);
        $value = self::decode($this->files->read("versions/$version/manifest.json", 2 * 1024 * 1024));
        if (!self::keys($value, ['format_version', 'version', 'source_revision', 'product_count', 'files']) || $value['format_version'] !== 1 || $value['version'] !== $version || !self::validHash($value['source_revision']) || !is_int($value['product_count']) || $value['product_count'] < 0 || $value['product_count'] > 20000 || !is_array($value['files']) || !isset($value['files']['data.json']) || count($value['files']) > 100001) {
            throw new ApiError(503, 'فهرست نسخه معتبر نیست.');
        }
        foreach ($value['files'] as $name => $entry) {
            if (!is_string($name) || ($name !== 'data.json' && preg_match(self::ASSET, $name) !== 1) || !is_array($entry) || !self::keys($entry, ['size', 'sha256']) || !is_int($entry['size']) || $entry['size'] < 1 || $entry['size'] > self::limit($name) || !self::validHash($entry['sha256'])) {
                throw new ApiError(503, 'فهرست فایل‌های نسخه معتبر نیست.');
            }
        }
        return $value;
    }

    public function current(): ?array
    {
        return $this->pointer('current.json');
    }
    public function previous(): ?array { return $this->pointer('previous.json'); }
    private function pointer(string $name): ?array
    {
        try { $bytes = $this->files->read($name, 4096); }
        catch (ApiError $error) { if ($error->status === 404) return null; throw $error; }
        return $this->validatePointer(self::decode($bytes));
    }
    public function validatePointer(array $value): array
    {
        if (!self::keys($value, ['format_version', 'version', 'data_sha256', 'product_count', 'activated_at', 'revision']) || $value['format_version'] !== 1 || !is_string($value['version']) || !self::validHash($value['data_sha256']) || !self::validHash($value['revision']) || !is_int($value['product_count']) || !is_string($value['activated_at']) || !preg_match('~\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})\z~D', $value['activated_at']) || strtotime($value['activated_at']) === false) {
            throw new ApiError(503, 'اشاره‌گر انتشار معتبر نیست.');
        }
        $manifest = $this->manifest($value['version']);
        try { new \DateTimeImmutable($value['activated_at']); $dateErrors = \DateTimeImmutable::getLastErrors(); }
        catch (\Exception) { throw new ApiError(503, 'تاریخ اشاره‌گر معتبر نیست.'); }
        if ($dateErrors !== false && ($dateErrors['warning_count'] > 0 || $dateErrors['error_count'] > 0)) throw new ApiError(503, 'تاریخ اشاره‌گر معتبر نیست.');
        if ($value['product_count'] !== $manifest['product_count'] || !hash_equals($manifest['files']['data.json']['sha256'], $value['data_sha256'])) throw new ApiError(503, 'نسخه و اشاره‌گر هماهنگ نیستند.');
        return $value;
    }

    /** Administration only. PublicCatalog deliberately uses publicFile, never this method. */
    public function preparedFile(string $version,string $name):array
    {
        if($name!=='data.json' && !preg_match(self::ASSET,$name)) throw new ApiError(404,'فایل نسخه پیدا نشد.'); return $this->verifiedPrepared($version,$name,$this->manifest($version));
    }
    private function verifiedPrepared(string $version,string $name,array $manifest):array { $entry=$manifest['files'][$name] ?? null; if($entry===null) throw new ApiError(404,'فایل نسخه پیدا نشد.'); $bytes=$this->files->read("versions/$version/$name",$entry['size']); if(strlen($bytes)!==$entry['size'] || !hash_equals(hash('sha256',$bytes),$entry['sha256'])) throw new ApiError(503,'checksum نسخه هماهنگ نیست.'); return ['bytes'=>$bytes,'sha256'=>$entry['sha256']]; }
    public function verifyPrepared(string $version):array { $manifest=$this->manifest($version); $total=0; foreach($manifest['files'] as $name=>$entry) { $total+=$entry['size']; if($total>544*1024*1024) throw new ApiError(503,'حجم نسخه بیش از حد مجاز است.'); $this->verifiedPrepared($version,$name,$manifest); } return $manifest; }

    public function publicFile(string $version, string $name): array
    {
        if ($name !== 'data.json' && !preg_match(self::ASSET, $name)) throw new ApiError(404, 'فایل پیدا نشد.');
        $manifest = $this->manifest($version); $current = $this->current();
        if ($current === null || $current['version'] !== $version) {
            try { $marker = self::decode($this->files->read("versions/$version/activated.json", 1024)); }
            catch (ApiError $error) { if ($error->status === 404) throw new ApiError(404, 'این نسخه منتشر نشده است.'); throw $error; }
            if (!self::keys($marker, ['version', 'data_sha256']) || $marker['version'] !== $version || $marker['data_sha256'] !== $manifest['files']['data.json']['sha256']) throw new ApiError(503, 'نشانگر انتشار معتبر نیست.');
        }
        $entry = $manifest['files'][$name] ?? null;
        if ($entry === null) throw new ApiError(404, 'فایل پیدا نشد.');
        $bytes = $this->files->read("versions/$version/$name", $entry['size']);
        if (strlen($bytes) !== $entry['size'] || !hash_equals($entry['sha256'], hash('sha256', $bytes))) throw new ApiError(503, 'checksum نسخه هماهنگ نیست.');
        return ['bytes' => $bytes, 'sha256' => $entry['sha256']];
    }
}
