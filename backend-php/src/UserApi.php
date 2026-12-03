<?php
declare(strict_types=1);
namespace XPoint;

final class UserApi
{
    public function __construct(private readonly UserService $users,private readonly AuthService $auth,private readonly array $origins) {}
    public function handle(string $method,string $path,array $headers,array $cookies,string $body,array $query=[]):Response
    {
        try {
            if(!preg_match('~\A/api/v1/admin/(users|audit|access-profiles)(?:/([0-9a-f-]{36}))?(?:/(password))?\z~D',$path,$m) || ($m[1]!=='users' && isset($m[2]))) throw new ApiError(404,'مسیر پیدا نشد.'); $resource=$m[1]; $id=$m[2] ?? null; $password=($m[3] ?? '')==='password'; $allowed=$resource!=='users' ? ['GET'] : ($password ? ['POST'] : ($id===null ? ['GET','POST'] : ['PATCH']));
            if(!in_array($method,$allowed,true)) return Response::json(['detail'=>'روش درخواست مجاز نیست.'],405,['Allow'=>implode(', ',$allowed)]);
            $token=$cookies['xpoint_admin_session'] ?? ''; if(!is_string($token)) throw new ApiError(401,'ورود به پنل لازم است.'); $actor=$this->auth->authenticate($token); $value=[];
            if($method!=='GET') { AuthProtocol::requireOrigin($headers['origin'] ?? null,$this->origins); AuthProtocol::requireCsrf($headers['x-csrf-token'] ?? '',$actor['csrf_token']); if(strlen($body)>16384) throw new ApiError(413,'حجم درخواست بیش از حد مجاز است.'); if(strtolower(trim(explode(';',$headers['content-type'] ?? '')[0]))!=='application/json') throw new ApiError(415,'نوع درخواست معتبر نیست.'); try { $object=json_decode($body,false,8,JSON_THROW_ON_ERROR); } catch(\JsonException) { CatalogInput::invalid(); } if(!is_object($object)) CatalogInput::invalid(); $value=get_object_vars($object); }
            if($resource==='access-profiles') $result=$this->users->profiles($token);
            elseif($resource==='audit') { $actorId=$query['actor_id'] ?? null; if($actorId!==null && !is_string($actorId)) CatalogInput::invalid(); $result=$this->users->auditPage($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100),$actorId); }
            elseif($password) $result=$this->users->password($token,$id,$value);
            elseif($method==='PATCH') $result=$this->users->patch($token,$id,$value);
            elseif($method==='POST') $result=$this->users->create($token,$value);
            else $result=$this->users->list($token,self::number($query['offset'] ?? '0',0,2147483647),self::number($query['limit'] ?? '25',1,100));
            return Response::json($result,$resource==='users' && $id===null && $method==='POST' ? 201 : 200);
        } catch(ApiError $error) { return Response::json(['detail'=>$error->getMessage()],$error->status); }
        catch(\Throwable) { return Response::json(['detail'=>'مدیریت دسترسی موقتاً در دسترس نیست.'],503); }
    }
    private static function number(mixed $value,int $min,int $max):int { if(!is_string($value) || !preg_match('/\A\d{1,10}\z/D',$value)) CatalogInput::invalid(); return CatalogInput::integer((int)$value,$min,$max); }
}
