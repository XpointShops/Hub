<?php
declare(strict_types=1);
namespace XPoint;

final readonly class Response
{
    public function __construct(public int $status, public array $headers, public string $body = '') {}

    public static function json(array $data, int $status = 200, array $headers = []): self
    {
        return new self($status, $headers + ['Content-Type' => 'application/json', 'Cache-Control' => 'no-store', 'X-Content-Type-Options' => 'nosniff'], json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
    }

    public static function notModified(string $value, string $etag): bool
    {
        foreach (explode(',', $value) as $part) { $part = trim($part); if (str_starts_with($part, 'W/')) $part = substr($part, 2); if ($part === $etag || $part === '*') return true; }
        return false;
    }

    public static function video(string $bytes, array $request, string $method, array $headers): self
    {
        $size = strlen($bytes); $start = 0; $end = $size - 1; $status = 200;
        $headers += ['Accept-Ranges' => 'bytes', 'Content-Disposition' => 'inline; filename="main.mp4"'];
        $range = $request['range'] ?? '';
        if (isset($request['if-range']) && $request['if-range'] !== $headers['ETag']) $range = '';
        if (str_starts_with($range, 'bytes=')) {
            $valid = preg_match('~\Abytes=([0-9]{0,20})-([0-9]{0,20})\z~D', $range, $parts) === 1 && ($parts[1] !== '' || $parts[2] !== '');
            if ($valid && $parts[1] !== '') { $start = (int) $parts[1]; $end = $parts[2] !== '' ? min((int) $parts[2], $end) : $end; $valid = $start <= $end && $start < $size; }
            elseif ($valid) { $suffix = (int) $parts[2]; $valid = $suffix > 0; $start = max(0, $size - $suffix); }
            if (!$valid) return new self(416, $headers + ['Content-Range' => "bytes */$size"]);
            $status = 206; $headers['Content-Range'] = "bytes $start-$end/$size";
        }
        $headers['Content-Length'] = (string) ($end - $start + 1);
        return new self($status, $headers, $method === 'HEAD' ? '' : substr($bytes, $start, $end - $start + 1));
    }
}
