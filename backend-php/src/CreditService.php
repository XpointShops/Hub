<?php
declare(strict_types=1);
namespace XPoint;

final class CreditService
{
    public function __construct(private readonly \PDO $db,private readonly AuthService $auth,private readonly CatalogService $catalog,private readonly MediaService $media) {}
    private function query(string $sql,array $params=[]):\PDOStatement { $q=$this->db->prepare($sql); $q->execute($params); return $q; }
    public function get(string $token):array { $this->auth->requirePermission($token,'campaigns.manage'); $row=$this->query("SELECT draft,revision_no FROM xp_documents WHERE kind='credit'")->fetch(\PDO::FETCH_ASSOC); $document=$row ? json_decode($row['draft'],false,16,JSON_THROW_ON_ERROR) : (object)['partners'=>[]]; return ['document'=>$document,'revision'=>CatalogInput::fingerprint(['document'=>$document,'revision_no'=>$row ? (int)$row['revision_no'] : 0])]; }
    private function document(mixed $value):array
    {
        if(is_object($value)) $value=get_object_vars($value); if(!is_array($value)) CatalogInput::invalid(); CatalogInput::keys($value,['partners']); $partners=$value['partners'] ?? []; if(!is_array($partners) || !array_is_list($partners) || count($partners)>48) CatalogInput::invalid(); $out=[]; $seen=[]; $names=[];
        foreach($partners as $partner) { if(is_object($partner)) $partner=get_object_vars($partner); if(!is_array($partner)) CatalogInput::invalid(); CatalogInput::keys($partner,['id','name','description','is_enabled','logo_media_id']); $id=CatalogInput::uuid($partner['id'] ?? null); $name=CatalogInput::text($partner['name'] ?? null,160); $nameKey=mb_convert_case($name,MB_CASE_FOLD,'UTF-8'); if(isset($seen[$id]) || isset($names[$nameKey])) CatalogInput::invalid('نام یا شناسه همکار تکراری است.'); $seen[$id]=true; $names[$nameKey]=true; $description=$partner['description'] ?? ''; if(!is_string($description) || mb_strlen($description)>4000 || str_contains($description,"\0")) CatalogInput::invalid(); $out[]=['id'=>$id,'name'=>$name,'description'=>trim($description),'is_enabled'=>CatalogInput::boolean($partner['is_enabled'] ?? true),'logo_media_id'=>($partner['logo_media_id'] ?? null)===null ? null : CatalogInput::uuid($partner['logo_media_id'])]; }
        return ['partners'=>$out];
    }
    public function save(string $token,array $payload):array
    {
        CatalogInput::keys($payload,['document','expected_revision','confirmed']); CatalogInput::confirmed($payload); $document=$this->document($payload['document'] ?? null);
        return $this->catalog->write($token,'campaigns.manage',function(array $actor) use($token,$payload,$document):array { $before=$this->get($token); CatalogInput::revision($payload['expected_revision'] ?? null,$before['revision']); foreach($document['partners'] as $partner) if($partner['logo_media_id']!==null) { if($this->media->get($token,$partner['logo_media_id'])['archived']) throw new ApiError(409,'لوگوی انتخاب‌شده آرشیو شده است.'); foreach(['main','thumb'] as $variant) $this->media->content($token,$partner['logo_media_id'],$variant); }
            $now=(new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z'); $exists=$this->query("SELECT kind FROM xp_documents WHERE kind='credit'")->fetchColumn(); if($exists===false) $this->query("INSERT INTO xp_documents (kind,draft,updated_at) VALUES ('credit',?,?)",[CatalogInput::json($document),$now]); else $this->query("UPDATE xp_documents SET draft=?,updated_at=?,revision_no=revision_no+1 WHERE kind='credit'",[CatalogInput::json($document),$now]);
            $this->query("DELETE FROM xp_media_uses WHERE owner_type='credit'"); foreach($document['partners'] as $partner) if($partner['logo_media_id']!==null) $this->query("INSERT INTO xp_media_uses (media_id,owner_type,owner_id) VALUES (?,'credit',?)",[$partner['logo_media_id'],$partner['id']]); $this->query("INSERT INTO xp_catalog_audit (id,actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at) VALUES (?,?,'credit_partners.saved','credit_directory','00000000-0000-0000-0000-000000000001',?,?,?)",[AuthProtocol::uuid(),$actor['user_id'],CatalogInput::json($before['document']),CatalogInput::json($document),$now]); return $this->get($token);
        });
    }
}
