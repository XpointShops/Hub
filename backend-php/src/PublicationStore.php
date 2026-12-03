<?php
declare(strict_types=1);
namespace XPoint;

/** Durable activation journal and immutable versions in the existing Python reader format. */
final class PublicationStore
{
    private readonly PrivateWriter $writer;
    public readonly SnapshotReader $reader;
    public function __construct(string $root,string $webRoot) { $files=new PrivateFiles($root,$webRoot); $this->writer=new PrivateWriter($root,$webRoot); $this->reader=new SnapshotReader($files); }
    public function locked(callable $operation):mixed { return $this->writer->publicationLock($operation); }
    public function create(array $files,string $source,int $count):array
    {
        if(!isset($files['data.json']) || !preg_match('/\A[0-9a-f]{64}\z/D',$source) || $count<0 || $count>20000 || count($files)>100001) throw new ApiError(503,'نسخه آماده معتبر نیست.'); ksort($files); $entries=[]; $hashes=[]; $total=0;
        foreach($files as $name=>$bytes) {
            if($name!=='data.json' && !preg_match('~\Amedia/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/(?:(?:main|thumb|poster)\.webp|main\.mp4)\z~D',$name)) throw new ApiError(503,'نام فایل نسخه معتبر نیست.'); $maximum=$name==='data.json' ? 32*1024*1024 : (str_ends_with($name,'/main.mp4') ? 64 : 8)*1024*1024;
            if(!is_string($bytes) || $bytes==='' || strlen($bytes)>$maximum) throw new ApiError(413,'اندازه فایل نسخه معتبر نیست.'); $total+=strlen($bytes); if($total>544*1024*1024) throw new ApiError(413,'حجم انتشار از حد مجاز بیشتر است.'); $hashes[$name]=hash('sha256',$bytes); $entries[$name]=['size'=>strlen($bytes),'sha256'=>$hashes[$name]];
        }
        $version='v1-'.CatalogInput::fingerprint(['source_revision'=>$source,'files'=>$hashes]); $manifest=['format_version'=>1,'version'=>$version,'source_revision'=>$source,'product_count'=>$count,'files'=>$entries]; $encoded=CatalogInput::json($manifest); if(strlen($encoded)>2*1024*1024) throw new ApiError(413,'فهرست نسخه بیش از حد بزرگ است.');
        // An existing ready version may be reused only after every checksum matches.
        try { $existing=$this->reader->verifyPrepared($version); if(CatalogInput::fingerprint($existing)!==CatalogInput::fingerprint($manifest)) throw new ApiError(409,'نسخه آماده موجود متفاوت است.'); return $manifest; } catch(ApiError $e) { if($e->status!==404) throw $e; }
        if(!$this->writer->claimVersion($version)) throw new ApiError(409,'پوشه نسخه ناقص قبلی موجود است؛ بدون بررسی بازنویسی یا ترمیم نمی‌شود.');
        foreach($files as $name=>$bytes) $this->writer->immutable('versions/'.$version.'/'.$name,$bytes);
        $this->writer->immutable('versions/'.$version.'/manifest.json',$encoded); $this->reader->verifyPrepared($version); return $manifest;
    }
    public function journal():?array
    {
        try { $value=json_decode($this->writer->read('.activation.json',4096),true,16,JSON_THROW_ON_ERROR); }
        catch(ApiError $e) { if($e->status===404) return null; throw $e; } catch(\JsonException) { throw new ApiError(503,'گزارش انتشار معتبر نیست.'); }
        if(!is_array($value)) throw new ApiError(503,'گزارش انتشار معتبر نیست.'); $keys=array_keys($value); sort($keys); $expected=['format_version','version','before_revision','before_pointer','token']; sort($expected);
        if($keys!==$expected || $value['format_version']!==1 || !is_string($value['version']) || !preg_match(SnapshotReader::VERSION,$value['version']) || !is_string($value['token']) || !preg_match('/\A[a-f0-9]{64}\z/D',$value['token'])) throw new ApiError(503,'گزارش انتشار معتبر نیست.');
        if($value['before_pointer']!==null) { if(!is_array($value['before_pointer'])) throw new ApiError(503,'گزارش انتشار معتبر نیست.'); $before=$this->reader->validatePointer($value['before_pointer']); if($before['revision']!==$value['before_revision']) throw new ApiError(503,'اشاره‌گر قبلی با گزارش هماهنگ نیست.'); }
        elseif($value['before_revision']!==null) throw new ApiError(503,'گزارش انتشار معتبر نیست.'); return $value;
    }
    public function begin(array $pointer,?array $before):void { $this->reader->validatePointer($pointer); if($this->journal()!==null) throw new ApiError(409,'انتشار قبلی ابتدا باید تطبیق داده شود.'); $this->writer->control('.activation.json',CatalogInput::json(['format_version'=>1,'version'=>$pointer['version'],'before_revision'=>$before['revision'] ?? null,'before_pointer'=>$before,'token'=>$pointer['revision']]),true); }
    public function mark(string $version):void { $manifest=$this->reader->verifyPrepared($version); $this->writer->immutable('versions/'.$version.'/activated.json',CatalogInput::json(['version'=>$version,'data_sha256'=>$manifest['files']['data.json']['sha256']])); }
    public function remember(?array $before,array $current):void { if($before!==null && $before['version']!==$current['version']) $this->writer->control('previous.json',CatalogInput::json($before)); }
    public function activate(array $pointer):void { $this->reader->verifyPrepared($pointer['version']); $this->reader->validatePointer($pointer); $journal=$this->journal(); if($journal===null || $journal['version']!==$pointer['version'] || $journal['token']!==$pointer['revision']) throw new ApiError(409,'درخواست انتشار تأیید‌شده وجود ندارد.'); $this->writer->control('current.json',CatalogInput::json($pointer)); $this->mark($pointer['version']); $this->remember($journal['before_pointer'],$pointer); }
    public function finish(string $token):void { $this->writer->closeActivation($token); }
}
