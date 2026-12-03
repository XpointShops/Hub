<?php
declare(strict_types=1);
namespace XPoint;

/** Immutable, private, bounded reads. No API in this class can publish or write a file. */
final class PrivateFiles
{
    private string $root;

    public function __construct(string $root, string $webRoot)
    {
        if ($root === '' || $webRoot === '' || str_contains($root, "\0") || str_contains($webRoot, "\0")) throw new ApiError(503, 'مسیر خصوصی معتبر نیست.');
        $resolved = realpath($root);
        $public = realpath($webRoot);
        if ($resolved === false || $public === false || !is_dir($resolved) || !is_dir($public) || is_link($root)) {
            throw new ApiError(503, 'انبار خصوصی پیکربندی نشده است.');
        }
        $this->root = rtrim($resolved, DIRECTORY_SEPARATOR);
        $original = rtrim(str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $root), DIRECTORY_SEPARATOR);
        if (PHP_OS_FAMILY === 'Windows' ? strcasecmp($original, $this->root) !== 0 : $original !== $this->root) throw new ApiError(503, 'مسیر خصوصی باید مطلق و بدون پیوند باشد.');
        if (self::within($resolved, $public) || self::within($public, $resolved)) {
            throw new ApiError(503, 'انبار داده باید جدا از مسیر عمومی سایت باشد.');
        }
        $this->checkPrivateDirectory($this->root);
    }

    private static function within(string $candidate, string $parent): bool
    {
        if (PHP_OS_FAMILY === 'Windows') { $candidate = strtolower($candidate); $parent = strtolower($parent); }
        return $candidate === $parent || str_starts_with($candidate, rtrim($parent, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR);
    }

    private function checkPrivateDirectory(string $path): void
    {
        $info = lstat($path);
        if ($info === false || is_link($path) || !is_dir($path)) throw new ApiError(503, 'پوشهٔ خصوصی معتبر نیست.');
        if (PHP_OS_FAMILY !== 'Windows' && (($info['mode'] & 0077) !== 0 || (function_exists('posix_geteuid') && $info['uid'] !== posix_geteuid()))) {
            throw new ApiError(503, 'مجوز یا مالک پوشهٔ خصوصی امن نیست.');
        }
    }

    public function read(string $relative, int $maximum): string
    {
        if ($maximum < 1 || $maximum > 64 * 1024 * 1024 || !preg_match('~\A[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*\z~D', $relative)) {
            throw new ApiError(503, 'مسیر فایل مجاز نیست.');
        }
        $parts = explode('/', $relative); $path = $this->root;
        foreach ($parts as $index => $part) {
            if ($part === '.' || $part === '..') throw new ApiError(503, 'مسیر فایل مجاز نیست.');
            $path .= DIRECTORY_SEPARATOR . $part;
            clearstatcache(true, $path);
            if (is_link($path)) throw new ApiError(503, 'پیوند در انبار داده مجاز نیست.');
            if (!file_exists($path)) throw new ApiError(404, 'نسخه منتشرشده پیدا نشد.');
            if ($index < count($parts) - 1) $this->checkPrivateDirectory($path);
        }
        $resolved = realpath($path); $info = lstat($path);
        if ($resolved === false || !self::within($resolved, $this->root) || $info === false || ($info['mode'] & 0170000) !== 0100000 || $info['size'] < 1 || $info['size'] > $maximum) {
            throw new ApiError(503, 'اندازه یا نوع فایل معتبر نیست.');
        }
        if (PHP_OS_FAMILY !== 'Windows' && ($info['mode'] & 0077) !== 0) throw new ApiError(503, 'مجوز فایل خصوصی امن نیست.');
        $stream = fopen($path, 'rb');
        if ($stream === false) throw new ApiError(503, 'خواندن فایل ممکن نشد.');
        try {
            $opened = fstat($stream);
            if ($opened === false || $opened['ino'] !== $info['ino'] || $opened['dev'] !== $info['dev']) throw new ApiError(503, 'فایل حین خواندن تغییر کرده است.');
            $bytes = stream_get_contents($stream, $maximum + 1);
            if ($bytes === false || strlen($bytes) !== $info['size'] || strlen($bytes) > $maximum) throw new ApiError(503, 'خواندن فایل کامل نشد.');
            return $bytes;
        } finally { fclose($stream); }
    }
}
