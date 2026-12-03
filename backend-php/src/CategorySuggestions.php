<?php
declare(strict_types=1);
namespace XPoint;

/** Existing category paths only. A suggestion never changes a product or creates a category. */
final class CategorySuggestions
{
    private static function words(string $text):string { $text=CatalogInput::text($text,1000,true); $text=strtr($text,['ي'=>'ی','ك'=>'ک']); $text=preg_replace('/[\x{200c}\s_-]+/u',' ',$text); $text=mb_convert_case($text,MB_CASE_FOLD,'UTF-8'); return trim(preg_replace('/\s+/u',' ',preg_replace('/[^\p{L}\p{N}_\s]/u',' ',$text))); }
    public static function suggest(string $name,array $paths):array { $title=' '.self::words($name).' '; $candidates=[]; foreach($paths as $path) { $depth=0; $score=0; foreach(array_slice($path,1) as $i=>$segment) { $phrase=self::words($segment); if(mb_strlen($phrase)<3 || in_array($phrase,['سایر','سایر مدل ها','سایر محصولات'],true)) continue; if(str_contains($title,' '.$phrase.' ')) { $depth=$i+2; $score+=mb_strlen($phrase); } } if($depth>0) { $candidate=array_slice($path,0,$depth); $key=CatalogInput::json($candidate); $candidates[$key]=['path'=>$candidate,'score'=>max($candidates[$key]['score'] ?? 0,$score)]; } } $leaves=[]; foreach($candidates as $candidate) { $hasChild=false; foreach($candidates as $child) if(count($child['path'])>count($candidate['path']) && array_slice($child['path'],0,count($candidate['path']))===$candidate['path']) { $hasChild=true; break; } if(!$hasChild) $leaves[]=$candidate; } usort($leaves,static function(array $a,array $b):int { if($a['score']!==$b['score']) return $b['score']<=>$a['score']; foreach($a['path'] as $i=>$part) { $order=strcmp($part,$b['path'][$i] ?? ''); if($order!==0) return $order; } return count($a['path'])<=>count($b['path']); }); return array_column(array_slice($leaves,0,3),'path'); }
}
