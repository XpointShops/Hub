<?php
declare(strict_types=1);

// No Composer, shell command, external service or production configuration is loaded here.
if (PHP_VERSION_ID < 80300 || PHP_INT_SIZE !== 8) {
    throw new RuntimeException('PHP 8.3+ on a 64-bit runtime is required.');
}
spl_autoload_register(static function (string $class): void {
    $prefix = 'XPoint\\';
    if (!str_starts_with($class, $prefix)) return;
    $relative = substr($class, strlen($prefix));
    if (!preg_match('/\A[A-Za-z][A-Za-z0-9]*\z/D', $relative)) return;
    $file = __DIR__ . '/src/' . $relative . '.php';
    if (is_file($file)) require_once $file;
});
