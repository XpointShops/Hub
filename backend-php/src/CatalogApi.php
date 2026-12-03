<?php
declare(strict_types=1);
namespace XPoint;

/** Existing React catalog-management contract, without publicly installing a front controller. */
final class CatalogApi
{
    public function __construct(private readonly CatalogService $service, private readonly AuthService $auth, private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[]): Response
    {
        try {
            $pattern='~\A/api/v1/admin/(products|brands|categories)(?:/(bulk|[0-9a-f-]{36}))?(?:/(archive|price|prices|inventory|inventory-history))?\z~D';
            if(!preg_match($pattern,$path,$parts)) throw new ApiError(404,'مسیر پیدا نشد.');
            $resource=$parts[1]; $id=$parts[2] ?? ''; $action=$parts[3] ?? '';
            $allowed = $id==='' ? ['GET','POST'] : ($id==='bulk' ? ['PATCH'] : ($action==='' ? ($resource==='products' ? ['GET','PATCH'] : ['PATCH']) : (in_array($action,['prices','inventory-history'],true) ? ['GET'] : ['POST'])));
            if(($id==='bulk' && $resource!=='products') || ($action!=='' && ($resource!=='products' || $id==='' || $id==='bulk'))) throw new ApiError(404,'مسیر پیدا نشد.');
            if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.');
            $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') {
                AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins);
                AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']);
                if(strlen($body)>131072) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.');
                if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.');
                try { $object=json_decode($body,false,12,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); }
                if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object);
                if(isset($value['items']) && is_array($value['items'])) $value['items']=array_map(static fn(mixed $item): mixed=>is_object($item) ? get_object_vars($item) : $item,$value['items']);
                if(isset($value['changes']) && is_object($value['changes'])) $value['changes']=get_object_vars($value['changes']);
            }
            $offset=self::number($query['offset'] ?? '0',0,2147483647); $limit=self::number($query['limit'] ?? ($resource==='categories' ? '100' : '25'),1,100);
            if($method==='GET' && $id==='') {
                if($resource==='brands') $result=$this->service->listBrands($token,$offset,$limit,self::string($query['q'] ?? ''));
                elseif($resource==='categories') $result=$this->service->listCategories($token,$offset,$limit);
                else { $filters=$query; $filters['offset']=$offset; $filters['limit']=$limit; foreach(['missing_price','missing_images','latest_import'] as $flag) if(isset($filters[$flag])) $filters[$flag]=self::flag($filters[$flag]); $result=$this->service->listProducts($token,$filters); }
            } elseif($method==='POST' && $id==='') $result=match($resource) { 'products'=>$this->service->createProduct($token,$value),'brands'=>$this->service->createBrand($token,$value),'categories'=>$this->service->createCategory($token,$value) };
            elseif($resource==='products' && $id==='bulk') $result=$this->service->patchProducts($token,$value);
            elseif($resource==='brands') $result=$this->service->patchBrand($token,$id,$value);
            elseif($resource==='categories') $result=$this->service->patchCategory($token,$id,$value);
            elseif($method==='GET' && $action==='') $result=$this->service->getProduct($token,$id);
            elseif($method==='GET') $result=$this->service->history($token,$id,$action,$offset,$limit);
            else $result=match($action) { ''=>$this->service->patchProduct($token,$id,$value),'archive'=>$this->service->archiveProduct($token,$id,$value),'price'=>$this->service->changePrice($token,$id,$value),'inventory'=>$this->service->changeInventory($token,$id,$value),default=>throw new ApiError(404,'مسیر پیدا نشد.') };
            return Response::json($result,$method==='POST' && $id==='' ? 201 : 200);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'مدیریت کاتالوگ موقتاً در دسترس نیست.'],503); }
    }
    private static function string(mixed $value): string { if(!is_string($value)) CatalogInput::invalid(); return $value; }
    private static function number(mixed $value,int $min,int $max): int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
    private static function flag(mixed $value): bool { return match($value) { 'true','1'=>true,'false','0'=>false,default=>CatalogInput::invalid() }; }
}
