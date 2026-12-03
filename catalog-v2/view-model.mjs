/** Compatibility view for the existing public UI. Taxonomy comes only from the snapshot. */
export function deriveSnapshotView(published, visualPresets = []) {
  const { data, dataUrl } = published;
  const nodes = new Map([['همه', { id: 'همه', label: 'همه', parent: null, children: [], matches: () => true }]]);
  const categories = [...data.categories].sort((a, b) => a.level - b.level || a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fa'));
  const byId = new Map(categories.map(row => [row.id, row]));
  const assetUrl = path => new URL(path, dataUrl).href;
  const campaignTags = new Map();
  for (const campaign of activeCampaigns(published)) for (const id of campaign.product_ids ?? []) {
    const names = campaignTags.get(id) ?? [];
    names.push(campaign.title); campaignTags.set(id, names);
  }
  const groups = [{ name: 'همه', label: 'همه', description: 'تمام محصولات کاتالوگ منتشرشده', image: visualPresets.find(item => item.name === 'همه')?.image || '', children: [] }];
  for (const row of categories) {
    nodes.set(row.id, { id: row.id, label: row.name, parent: row.parent_id ?? 'همه', children: [],
      matches: product => product.categoryIds.includes(row.id) });
    if (row.parent_id === null) {
      const visual = visualPresets.find(item => item.name === row.name);
      groups.push({ name: row.id, label: row.name, description: visual?.description || row.path.join(' / '),
        image: row.thumbnail ? assetUrl(row.thumbnail.main) : visual?.image || '', children: [], imageCategories: [] });
    }
  }
  for (const row of categories) nodes.get(row.parent_id ?? 'همه').children.push(row.id);
  const products = data.products.map((row, index) => {
    const chain = []; let category = byId.get(row.category_id);
    while (category) { chain.unshift(category); category = byId.get(category.parent_id); }
    const orderedImages = [...row.images].sort((left, right) => Number(right.role === 'primary') - Number(left.role === 'primary'));
    const specifications = Object.entries(row.specifications).map(([name, value]) => `• ${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    return { id: row.id, code: row.sku, name: row.name, brand: row.brand_name || 'بدون برند',
      categoryId: row.category_id, categoryIds: chain.map(item => item.id), group: chain[0]?.name || '',
      category: chain[1]?.name || chain[0]?.name || '', subcategory: chain[2]?.name || '',
      stock: row.availability_status, price_rial: row.price_rial, price: row.price_rial === null || row.price_rial === '0' ? 0 : row.price_rial,
      description: [row.description, ...specifications].filter(Boolean).join('\n'), tags: [...new Set([...(campaignTags.get(row.id) ?? []), ...row.tags])],
      image: orderedImages[0] ? assetUrl(orderedImages[0].thumbnail) : '', images: orderedImages.map(item => assetUrl(item.main)),
      video: row.video ? assetUrl(row.video.main) : '', videoPoster: row.video ? assetUrl(row.video.poster) : '', catalogOrder: index };
  });
  return { groups, nodes, products };
}

export function activeCampaigns(published, now = Date.now()) {
  return published.data.campaigns.filter(row => row.placement !== 'credit_partner' && (!row.starts_at || Date.parse(row.starts_at) <= now) && (!row.ends_at || Date.parse(row.ends_at) > now));
}

/** A referral, not an exclusive collection: all other catalog products remain available. */
export function campaignReferral(published, url, now = Date.now()) {
  const id = new URL(url).searchParams.get('festival');
  return published && id ? activeCampaigns(published, now).find(row => row.id === id && row.product_ids?.length) ?? null : null;
}

/** Deepest shared category, using IDs only. Mixed root/uncategorized selections open all. */
export function campaignDestination(published, campaign) {
  if (!published || !campaign) return 'همه';
  const ids = new Set(campaign.product_ids), categories = new Map(published.data.categories.map(row => [row.id, row]));
  const chains = published.data.products.filter(row => ids.has(row.id)).map(row => {
    const chain = []; let cursor = categories.get(row.category_id);
    while (cursor) { chain.unshift(cursor.id); cursor = categories.get(cursor.parent_id); }
    return chain;
  });
  if (!chains.length) return 'همه';
  let destination = 'همه';
  for (const [index, id] of chains[0].entries()) {
    if (!chains.every(chain => chain[index] === id)) break;
    destination = id;
  }
  return destination;
}

/** Honest schedule: a percentage only exists when both boundaries are known. */
export function campaignTimeline(campaign, now = Date.now()) {
  if (!campaign || !campaign.starts_at && !campaign.ends_at) return null;
  const start = campaign.starts_at ? Date.parse(campaign.starts_at) : null;
  const end = campaign.ends_at ? Date.parse(campaign.ends_at) : null;
  return { start, end, remainingMs: end === null ? null : Math.max(0, end - now),
    progress: start !== null && end !== null && end > start ? Math.max(0, Math.min(100, (now - start) / (end - start) * 100)) : null };
}
