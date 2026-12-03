<?php
declare(strict_types=1);
namespace XPoint;

/** Validate whole taxonomy before writing. Never guess a product's category from its name. */
final class CategoryTree
{
    public readonly array $rows;
    public readonly array $paths;
    private readonly string $revision;
    public function __construct(array $rows)
    {
        if (count($rows) > 5000) throw new ApiError(400, 'ساختار دسته‌ها بیش از حد بزرگ است.');
        $indexed = []; foreach ($rows as $row) { $row['level'] = (int) $row['level']; $row['sort_order'] = (int) $row['sort_order']; $row['is_enabled'] = (bool) $row['is_enabled']; $row['revision_no'] = (int) $row['revision_no']; unset($row['parent_key']); $indexed[$row['id']] = $row; }
        ksort($indexed); $paths = []; $siblings = []; $slugs = [];
        foreach ($indexed as $id => $row) {
            $chain = []; $seen = []; $cursor = $row;
            while ($cursor !== null) {
                if (isset($seen[$cursor['id']]) || count($chain) >= 3) throw new ApiError(400, 'دسته‌بندی چرخه دارد یا از سه سطح بیشتر می‌شود.');
                $seen[$cursor['id']] = true; array_unshift($chain, $cursor);
                if ($cursor['parent_id'] !== null && !isset($indexed[$cursor['parent_id']])) throw new ApiError(400, 'والد دسته پیدا نشد.');
                $cursor = $cursor['parent_id'] === null ? null : $indexed[$cursor['parent_id']];
            }
            foreach ($chain as $index => $node) if ($node['level'] !== $index + 1) throw new ApiError(400, 'سطح دسته با والد آن هماهنگ نیست.');
            $key = ($row['parent_id'] ?? 'ROOT') . ':' . CatalogInput::nameKey($row['name']);
            if (isset($siblings[$key]) || isset($slugs[$row['slug']])) throw new ApiError(409, 'نام دسته در این والد یا شناسه مسیر تکراری است.');
            $siblings[$key] = true; $slugs[$row['slug']] = true; $paths[$id] = $chain;
        }
        $this->rows = $indexed; $this->paths = $paths; $this->revision = CatalogInput::fingerprint(array_values($indexed));
    }
    public function enabled(?string $id): bool { if ($id === null || !isset($this->paths[$id])) return false; foreach ($this->paths[$id] as $node) if (!$node['is_enabled']) return false; return true; }
    public function names(?string $id): array { return array_column($this->paths[$id ?? ''] ?? [], 'name'); }
    public function descendants(string $id): array
    {
        if (!isset($this->rows[$id])) throw new ApiError(400, 'دسته پیدا نشد.');
        $ids = []; foreach ($this->paths as $key => $chain) if (in_array($id, array_column($chain, 'id'), true)) $ids[] = $key; return $ids;
    }
    public function view(string $id): array
    {
        $row = $this->rows[$id] ?? throw new ApiError(404, 'دسته پیدا نشد.'); $view = $row;
        unset($view['name_key'], $view['revision_no']);
        return $view + ['path'=>$this->names($id),'effective_enabled'=>$this->enabled($id),'revision'=>CatalogInput::fingerprint(['node'=>$row,'tree'=>$this->revision])];
    }
    public function move(string $id, array $changes): self
    {
        $row = $this->rows[$id] ?? throw new ApiError(404, 'دسته پیدا نشد.'); $planned = $this->rows;
        $planned[$id] = array_replace($row, $changes); $parent = $planned[$id]['parent_id'];
        if ($parent !== null && !isset($planned[$parent])) throw new ApiError(400, 'والد انتخاب‌شده وجود ندارد.');
        $delta = ($parent === null ? 1 : $planned[$parent]['level'] + 1) - $row['level'];
        foreach ($this->descendants($id) as $key) $planned[$key]['level'] += $delta;
        return new self(array_values($planned));
    }
}
