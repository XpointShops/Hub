export function branchDigits(text: string): string {
  return text.replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) - (c >= '۰' ? 1776 : 1632)));
}
/** Explicit destination coordinates only; never use a map camera or guess a city center. */
export function branchPin(text: string): [number, number] | null {
  text = branchDigits(text).trim();
  const locations = [...text.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  const destination = text.match(/^https:\/\/neshan\.org\/maps\/routing\/car\/destination\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  const raw = text.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  const pair = locations.at(-1) ?? destination ?? raw;
  if (!pair) return null;
  const latitude = Number(pair[1]), longitude = Number(pair[2]);
  return latitude >= 24 && latitude <= 40 && longitude >= 44 && longitude <= 64 ? [latitude, longitude] : null;
}
export function branchPhones(text: string): string[] {
  return [...new Set(branchDigits(text).split(/[،,;؛\n/]+/).map(p => p.replace(/[^0-9+]/g, '')).filter(Boolean)
    .map(p => p.startsWith('+98') ? '0' + p.slice(3) : p.startsWith('0098') ? '0' + p.slice(4) : p))];
}
