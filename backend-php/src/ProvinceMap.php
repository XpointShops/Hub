<?php
declare(strict_types=1);
namespace XPoint;

/** Same supplied polygons as the existing locator, bundled locally and checksum-locked. */
final class ProvinceMap
{
    private array $features=[];
    public function __construct()
    {
        $file=__DIR__.'/../resources/branch-provinces.json'; if(is_link($file) || !is_file($file) || filesize($file)>1048576 || hash_file('sha256',$file)!=='f862e396999f1324092dcbabb62d8ba5680699349fc5115d43f426ee2c3adffc') throw new ApiError(503,'نقشه محلی استان‌ها در دسترس یا معتبر نیست.');
        $data=json_decode(file_get_contents($file),true,64,JSON_THROW_ON_ERROR); foreach($data['features'] as $feature) $this->features[$feature['properties']['name:fa']]=$feature;
    }
    public function names():array { return array_keys($this->features); }
    private static function inRing(float $lon,float $lat,array $ring):bool { if(count($ring)<3) return false; $inside=false; $previous=$ring[count($ring)-1]; foreach($ring as [$xi,$yi]) { [$xj,$yj]=$previous; if(($yi>$lat)!==($yj>$lat) && $lon<($xj-$xi)*($lat-$yi)/($yj-$yi)+$xi) $inside=!$inside; $previous=[$xi,$yi]; } return $inside; }
    public function contains(string $province,float $lat,float $lon):bool
    {
        $feature=$this->features[$province] ?? null; if($feature===null) return false; $geometry=$feature['geometry']; $polygons=$geometry['type']==='MultiPolygon' ? $geometry['coordinates'] : [$geometry['coordinates']];
        foreach($polygons as $rings) { if(!self::inRing($lon,$lat,$rings[0])) continue; $hole=false; foreach(array_slice($rings,1) as $ring) if(self::inRing($lon,$lat,$ring)) { $hole=true; break; } if(!$hole) return true; } return false;
    }
}
