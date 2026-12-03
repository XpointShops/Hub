import type { Campaign } from './campaign-model';
export function calendarEvents(items: Campaign[]) {
  return items.filter(item => item.starts_at || item.ends_at).map(item => ({ id: item.id,
    title: `${item.is_enabled ? '' : 'غیرفعال · '}${!item.starts_at ? 'فقط پایان · ' : ''}${item.title}`,
    start: item.starts_at ?? item.ends_at!, end: item.starts_at ? item.ends_at ?? undefined : undefined,
    color: item.is_enabled ? '#a64414' : '#53616c', allDay: false }));
}
export function overlappingCampaigns(items: Campaign[]) {
  const pairs: [Campaign, Campaign][] = [];
  for (const placement of ['banner', 'festival']) {
    const ordered = items.filter(item => item.is_enabled && item.placement === placement).map(item => ({ item,
      start: item.starts_at ? Date.parse(item.starts_at) : -Infinity, end: item.ends_at ? Date.parse(item.ends_at) : Infinity }))
      .sort((left, right) => left.start - right.start);
    let open: typeof ordered = [];
    for (const current of ordered) {
      open = open.filter(previous => previous.end > current.start);
      for (const previous of open) {
        pairs.push([previous.item, current.item]); if (pairs.length >= 50) return pairs;
      }
      open.push(current);
    }
  }
  return pairs;
}
