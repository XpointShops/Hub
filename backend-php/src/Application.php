<?php
declare(strict_types=1);
namespace XPoint;

/** Private-hosting composition root. The immutable public reader never opens a database. */
final class Application
{
    private \Closure $connect;
    public function __construct(private readonly array $config,?callable $connect=null)
    {
        CatalogInput::keys($config,['public_root','storage_root','publication_root','temporary_root','secret_key','origins','public_origins','database','customer_service_phone','customer_service_extension','environment','recovery_root']);
        foreach(['public_root','storage_root','publication_root','temporary_root','secret_key'] as $key) if(!is_string($config[$key] ?? null)) throw new ApiError(503,'پیکربندی خصوصی کامل نیست.'); if(strlen($config['secret_key'])<32 || !is_array($config['origins'] ?? null) || !array_is_list($config['origins']) || !$config['origins']) throw new ApiError(503,'پیکربندی خصوصی کامل نیست.');
        foreach($config['origins'] as $origin) AuthProtocol::requireOrigin($origin,[$origin]);
        $publicOrigins=$config['public_origins'] ?? []; if(!is_array($publicOrigins) || !array_is_list($publicOrigins) || count($publicOrigins)>4) throw new ApiError(503,'مبدأ کاتالوگ معتبر نیست.'); foreach($publicOrigins as $origin) AuthProtocol::requireOrigin($origin,[$origin]);
        $this->connect=$connect===null ? fn():\PDO=>Database::connect($this->config['database'] ?? []) : \Closure::fromCallable($connect);
    }
    private function reader():SnapshotReader { return new SnapshotReader(new PrivateFiles($this->config['publication_root'],$this->config['public_root'])); }
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[],array $files=[],array $form=[],string $peer='unknown'):Response
    {
        try {
            if(!preg_match('~\A/api/v1/[a-zA-Z0-9_./-]+\z~D',$path) || str_contains($path,'..') || strlen($path)>512) throw new ApiError(404,'مسیر پیدا نشد.');
            if(isset($headers['origin'])) AuthProtocol::requireOrigin($headers['origin'],HttpInput::corsOrigins($path,$this->config['origins'],$this->config['public_origins'] ?? []));
            if(str_starts_with($path,'/api/v1/catalog/')) return (new PublicCatalog($this->reader()))->handle($method,$path,$headers);
            if($path==='/api/v1/health/live') return $method==='GET' ? Response::json(['status'=>'ok']) : Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>'GET']);
            if($path==='/api/v1/admin/video-uploads/config') { $auth=new AuthService(($this->connect)(),$this->config['secret_key']); $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $auth->authenticate($token); if($method!=='GET') return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>'GET']); return Response::json(['enabled'=>false,'max_size'=>67108864,'chunk_size'=>4194304,'on_hold'=>true]); }
            if($path==='/api/v1/admin/system/status') { if($method!=='GET') return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>'GET']); $db=($this->connect)(); $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); return Response::json((new OperationsStatus($db,new AuthService($db,$this->config['secret_key']),$this->config))->get($token)); }
            $known=$path==='/api/v1/health/ready' || str_starts_with($path,'/api/v1/auth/') || in_array($path,['/api/v1/contact-options','/api/v1/contact-requests','/api/v1/branches','/api/v1/analytics/events'],true) || preg_match('~\A/api/v1/admin/(?:products|brands|categories|tags|media|imports|import-templates|users|access-profiles|audit|campaigns|campaign-products|credit-partners|branches|snapshots|contact-requests|customers|analytics)(?:/|\z)~D',$path);
            if(!$known) throw new ApiError(404,'مسیر پیدا نشد.');
            $db=($this->connect)();
            if($path==='/api/v1/health/ready') { if($method!=='GET') return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>'GET']); if((int)$db->query('SELECT id FROM xp_catalog_mutex WHERE id=1')->fetchColumn()!==1) throw new ApiError(503,'دیتابیس آماده نیست.'); return Response::json(['status'=>'ready']); }
            $origins=$this->config['origins']; $auth=new AuthService($db,$this->config['secret_key']); $catalog=new CatalogService($db,$auth);
            if(str_starts_with($path,'/api/v1/auth/')) return (new AuthApi($auth,$origins))->handle($method,$path,$headers,$cookies,$body,$peer);
            if($path==='/api/v1/branches' || str_starts_with($path,'/api/v1/admin/branches')) return (new BranchApi(new BranchService($db,$auth,$catalog,new ProvinceMap()),$auth,$origins))->handle($method,$path,$headers,$cookies,$body);
            if($path==='/api/v1/analytics/events' || str_starts_with($path,'/api/v1/admin/analytics')) return (new AnalyticsApi(new AnalyticsService($db,$auth,$this->reader(),$this->config['secret_key']),$auth,HttpInput::corsOrigins($path,$origins,$this->config['public_origins'] ?? [])))->handle($method,$path,$headers,$cookies,$body,$query,$peer);
            if(in_array($path,['/api/v1/contact-options','/api/v1/contact-requests'],true) || preg_match('~\A/api/v1/admin/(?:contact-requests|customers)(?:/|\z)~D',$path)) return (new ContactApi(new ContactService($db,$auth,$catalog,$this->reader(),new SpreadsheetExport($this->config['temporary_root'],$this->config['public_root']),$this->config['secret_key']),$auth,HttpInput::corsOrigins($path,$origins,$this->config['public_origins'] ?? []),$this->config['customer_service_phone'] ?? '0214170300',$this->config['customer_service_extension'] ?? '2'))->handle($method,$path,$headers,$cookies,$body,$query,$peer);
            if(preg_match('~\A/api/v1/admin/(?:users|access-profiles|audit)(?:/|\z)~D',$path)) return (new UserApi(new UserService($db,$auth,$catalog),$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query);
            if(preg_match('~\A/api/v1/admin/(?:tags(?:/|\z)|products/(?:tags/|[a-f0-9-]{36}/tags\z))~D',$path)) return (new TagApi(new TagService($db,$auth,$catalog),$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query);
            $store=new PrivateWriter($this->config['storage_root'],$this->config['public_root']); $media=new MediaService($db,$auth,$catalog,$store);
            if(str_starts_with($path,'/api/v1/admin/snapshots')) return (new PublisherApi(new PublisherService($db,$auth,$catalog,new SnapshotBuilder($db,$media),new PublicationStore($this->config['publication_root'],$this->config['public_root'])),$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query);
            if(preg_match('~\A/api/v1/admin/(?:campaigns|campaign-products|credit-partners)(?:/|\z)~D',$path)) return (new MarketingApi(new CampaignService($db,$auth,$catalog,$media),new CreditService($db,$auth,$catalog,$media),$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query);
            if(str_starts_with($path,'/api/v1/admin/import')) { $imports=new ImportService($db,$auth,$catalog,$store); if(str_starts_with($path,'/api/v1/admin/import-templates') || str_starts_with($path,'/api/v1/admin/imports/preview-from-template/')) return (new TemplateApi(new TemplateService($db,$auth,$catalog,$imports),$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query,$files,$form); return (new ImportApi($imports,$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query,$files,$form); }
            if(str_starts_with($path,'/api/v1/admin/media') || preg_match('~\A/api/v1/admin/(?:products/[a-f0-9-]{36}/images|categories/[a-f0-9-]{36}/thumbnail)\z~D',$path)) return (new MediaApi($media,$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query,$files);
            return (new CatalogApi($catalog,$auth,$origins))->handle($method,$path,$headers,$cookies,$body,$query);
        } catch(ApiError $e) { return Response::json(['detail'=>$e->getMessage()],$e->status); } catch(\Throwable) { return Response::json(['detail'=>'سرویس موقتاً در دسترس نیست؛ نتیجه عملیات تأیید نشده است.'],503); }
    }
}
