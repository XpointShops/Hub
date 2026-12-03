<?php
declare(strict_types=1);
namespace XPoint;

final class BranchApi
{
    public function __construct(private readonly BranchService $branches,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body):Response
    {
        try {
            if(!in_array($path,['/api/v1/branches','/api/v1/admin/branches','/api/v1/admin/branches/publish'],true)) throw new ApiError(404,'مسیر پیدا نشد.'); $public=$path==='/api/v1/branches'; $publish=str_ends_with($path,'/publish'); $allowed=$public ? ['GET'] : ($publish ? ['POST'] : ['GET','PUT']); if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            if($public) return Response::json($this->branches->public()); $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token);
            if($method==='GET') return Response::json($this->branches->get($token)); AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']); if(strlen($body)>10485760) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,16,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); return Response::json($publish ? $this->branches->publish($token,$value) : $this->branches->save($token,$value));
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'اطلاعات شعب موقتاً در دسترس نیست.'],503); }
    }
}
