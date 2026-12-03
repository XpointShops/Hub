<?php
declare(strict_types=1);
namespace XPoint;

/** Private immutable blobs. Only generated/hash-based relative paths reach this boundary. */
final class PrivateWriter
{
    private readonly PrivateFiles $reader;
    private readonly string $root;
    public function __construct(string $root,string $webRoot) { $this->reader=new PrivateFiles($root,$webRoot); $this->root=realpath($root); }
    public function read(string $path,int $maximum): string { return $this->reader->read($path,$maximum); }
    public function sync():void { $this->syncDirectory($this->root); }
    private function syncDirectory(string $path):void
    {
        // Windows unit tests do not establish POSIX directory durability. Hosting gate must.
        if(PHP_OS_FAMILY==='Windows') return;
        $stream=@fopen($path,'r'); if($stream===false) throw new ApiError(503,'همگام‌سازی پوشه خصوصی ممکن نیست.');
        try { if(!@fsync($stream)) throw new ApiError(503,'ذخیره پایدار پوشه خصوصی تأیید نشد.'); } finally { fclose($stream); }
    }
    private function path(string $relative): string
    {
        if(!preg_match('~\A[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_.-]+)*\z~D',$relative)) throw new ApiError(503,'مسیر نوشتن خصوصی معتبر نیست.');
        $parts=explode('/',$relative); $path=$this->root;
        foreach($parts as $index=>$part) {
            if($part==='.' || $part==='..') throw new ApiError(503,'مسیر نوشتن خصوصی معتبر نیست.');
            $path.=DIRECTORY_SEPARATOR.$part; clearstatcache(true,$path);
            if(is_link($path)) throw new ApiError(503,'پیوند در مسیر خصوصی مجاز نیست.');
            if($index===count($parts)-1) break;
            if(!is_dir($path)) { $mask=umask(0077); try { if(!@mkdir($path,0700) && !is_dir($path)) throw new ApiError(503,'ساخت پوشه خصوصی ممکن نیست.'); $this->syncDirectory($path); $this->syncDirectory(dirname($path)); } finally { umask($mask); } }
            $stat=lstat($path); if(!$stat || !is_dir($path) || is_link($path) || (PHP_OS_FAMILY!=='Windows' && (($stat['mode']&0077)!==0 || (function_exists('posix_geteuid') && $stat['uid']!==posix_geteuid())))) throw new ApiError(503,'مجوز پوشه خصوصی امن نیست.');
        }
        return $path;
    }
    public function immutable(string $relative,string $bytes): void
    {
        if($bytes==='' || strlen($bytes)>64*1024*1024) throw new ApiError(413,'حجم فایل خصوصی معتبر نیست.');
        $path=$this->path($relative);
        if(file_exists($path)) { if(!hash_equals(hash('sha256',$bytes),hash('sha256',$this->reader->read($relative,64*1024*1024)))) throw new ApiError(409,'فایل تغییرناپذیر موجود با داده تازه متفاوت است.'); $this->syncDirectory(dirname($path)); return; }
        $temporary=dirname($path).DIRECTORY_SEPARATOR.'.write-'.bin2hex(random_bytes(16)); $mask=umask(0077); $stream=null;
        try {
            $stream=@fopen($temporary,'xb'); if($stream===false) throw new ApiError(503,'نوشتن خصوصی ممکن نیست.');
            if(!chmod($temporary,0600)) throw new ApiError(503,'مجوز فایل خصوصی قابل تنظیم نیست.');
            $offset=0; while($offset<strlen($bytes)) { $written=fwrite($stream,substr($bytes,$offset,1048576)); if(!$written) throw new ApiError(503,'نوشتن فایل کامل نشد.'); $offset+=$written; }
            if(!fflush($stream) || !fsync($stream)) throw new ApiError(503,'ذخیره پایدار فایل ممکن نشد.'); fclose($stream); $stream=null;
            // Hard-link creation is atomic and never replaces an existing destination.
            if(!@link($temporary,$path)) {
                clearstatcache(true,$path); if(!is_file($path) || is_link($path) || !hash_equals(hash('sha256',$bytes),hash('sha256',$this->reader->read($relative,64*1024*1024)))) throw new ApiError(409,'فایل هم‌زمان ایجاد یا تغییر کرده است.');
            }
            $this->syncDirectory(dirname($path));
        } finally { if(is_resource($stream)) fclose($stream); if(is_file($temporary) && !is_link($temporary)) unlink($temporary); umask($mask); }
    }
    /** OS advisory lock shared with the existing publisher; no public reader waits on it. */
    public function publicationLock(callable $operation):mixed
    {
        $path=$this->root.DIRECTORY_SEPARATOR.'.publication.lock'; clearstatcache(true,$path); if(is_link($path)) throw new ApiError(503,'قفل انتشار معتبر نیست.'); $mask=umask(0077); $stream=null;
        try { if(file_exists($path)) { $prior=lstat($path); if(!$prior || ($prior['mode']&0170000)!==0100000 || (PHP_OS_FAMILY!=='Windows' && (($prior['mode']&0077)!==0 || (function_exists('posix_geteuid') && $prior['uid']!==posix_geteuid())))) throw new ApiError(503,'قفل انتشار امن نیست.'); } $stream=@fopen($path,'c+b'); if($stream===false) throw new ApiError(503,'قفل انتشار قابل دسترسی نیست.'); $info=fstat($stream); $onPath=lstat($path); if(!$info || !$onPath || ($info['mode']&0170000)!==0100000 || is_link($path) || $info['ino']!==$onPath['ino'] || $info['dev']!==$onPath['dev'] || (PHP_OS_FAMILY!=='Windows' && (($info['mode']&0077)!==0 || (function_exists('posix_geteuid') && $info['uid']!==posix_geteuid())))) throw new ApiError(503,'قفل انتشار امن نیست.'); if(!flock($stream,LOCK_EX|LOCK_NB)) throw new ApiError(409,'انتشار دیگری در حال اجراست؛ دوباره تلاش کنید.'); return $operation(); }
        finally { if(is_resource($stream)) { flock($stream,LOCK_UN); fclose($stream); } umask($mask); }
    }
    public function claimVersion(string $version):bool
    {
        if(!preg_match(SnapshotReader::VERSION,$version)) throw new ApiError(503,'نسخه انتشار معتبر نیست.'); $path=$this->path('versions/'.$version); $mask=umask(0077);
        try { if(!@mkdir($path,0700)) { if(is_dir($path) && !is_link($path)) return false; throw new ApiError(503,'ساخت پوشه نسخه ممکن نیست.'); } $this->syncDirectory($path); $this->syncDirectory(dirname($path)); return true; } finally { umask($mask); }
    }
    /** Only publication control records are replaceable; never an asset or prepared version. */
    public function control(string $name,string $bytes,bool $newOnly=false):void
    {
        if(!in_array($name,['current.json','previous.json','.activation.json'],true) || $bytes==='' || strlen($bytes)>4096) throw new ApiError(503,'رکورد کنترل انتشار معتبر نیست.'); $path=$this->root.DIRECTORY_SEPARATOR.$name;
        clearstatcache(true,$path); if(is_link($path)) throw new ApiError(503,'پیوند در کنترل انتشار مجاز نیست.'); if(file_exists($path)) { $this->reader->read($name,4096); if($newOnly) throw new ApiError(409,'عملیات انتشار قبلی هنوز باز است.'); }
        $temporary=$this->root.DIRECTORY_SEPARATOR.'.pointer-'.bin2hex(random_bytes(16)); $mask=umask(0077); $stream=null;
        try { $stream=@fopen($temporary,'xb'); if($stream===false || !chmod($temporary,0600)) throw new ApiError(503,'ثبت کنترل انتشار ممکن نیست.'); if(fwrite($stream,$bytes)!==strlen($bytes) || !fflush($stream) || !fsync($stream)) throw new ApiError(503,'ثبت پایدار کنترل انتشار کامل نشد.'); fclose($stream); $stream=null;
            if($newOnly) { if(!@link($temporary,$path)) throw new ApiError(409,'گزارش انتشار هم‌زمان ایجاد شد.'); }
            elseif(!@rename($temporary,$path)) throw new ApiError(503,'جایگزینی اتمیک اشاره‌گر ممکن نیست.');
            $this->syncDirectory($this->root);
        } finally { if(is_resource($stream)) fclose($stream); if(is_file($temporary) && !is_link($temporary)) unlink($temporary); umask($mask); }
    }
    public function closeActivation(string $token):void
    {
        try { $journal=json_decode($this->reader->read('.activation.json',4096),true,16,JSON_THROW_ON_ERROR); } catch(\JsonException) { throw new ApiError(503,'گزارش انتشار معتبر نیست.'); }
        if(!is_string($journal['token'] ?? null) || !hash_equals($journal['token'],$token)) throw new ApiError(409,'گزارش انتشار هم‌زمان تغییر کرده است.');
        // Exact token-owned private journal only. Never removes a version, pointer or user data.
        if(!unlink($this->root.DIRECTORY_SEPARATOR.'.activation.json')) throw new ApiError(503,'بستن گزارش انتشار ممکن نیست.'); $this->syncDirectory($this->root);
    }
}
