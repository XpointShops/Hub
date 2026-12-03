<?php
declare(strict_types=1);
namespace XPoint;

final class HostProfile
{
    public static function inspect(): array
    {
        $extensions = [];
        foreach (['pdo_mysql', 'mbstring', 'intl', 'fileinfo', 'zip', 'gd', 'openssl', 'bcmath'] as $name) $extensions[$name] = extension_loaded($name);
        $drivers = class_exists(\PDO::class) ? \PDO::getAvailableDrivers() : [];
        return [
            'php_version' => PHP_VERSION, 'php_83_or_newer' => PHP_VERSION_ID >= 80300,
            'runtime_64_bit' => PHP_INT_SIZE === 8, 'extensions' => $extensions,
            'mysql_pdo_driver' => in_array('mysql', $drivers, true),
            'argon2id' => in_array('argon2id', password_algos(), true),
            'webp_encoding' => function_exists('imagewebp'),
            'xml_reader'=>class_exists(\XMLReader::class),
            'local_process_api'=>function_exists('proc_open'),
            'file_sync_api'=>function_exists('fsync'),
            'posix_identity_api'=>function_exists('posix_geteuid'),
            'memory_limit'=>ini_get('memory_limit'),
            'max_execution_time'=>ini_get('max_execution_time'),
            'upload_max_filesize'=>ini_get('upload_max_filesize'),
            'post_max_size'=>ini_get('post_max_size'),
            'video_processor_tested'=>false,
            'database_tested' => false, 'public_release_ready' => false,
        ];
    }
}
