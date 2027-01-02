import type { AssetResponseDto } from '@immich/sdk';

type Rules = Record<string, string>;
let current = $state.raw<{ key: string; rules: Rules }>({ key: '', rules: {} });
const cache = new Map<string, Rules>();
const prefix = 'videohub:folderAuthors:';

export function directory(asset: AssetResponseDto) {
  const meta = (asset as AssetResponseDto & { videohub?: { path?: string; kind?: string } }).videohub;
  const path = (meta?.path || asset.originalPath || '').replace(/^\/videohub\//, '').normalize('NFC');
  return meta?.kind === 'slideshow' ? path : path.split('/').slice(0, -1).join('/');
}

export function rulesFor(owner: string): Rules {
  const key = prefix + owner;
  if (current.key === key) return current.rules;
  if (cache.has(key)) return cache.get(key)!;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    const rules = Object.fromEntries(
      Object.entries(parsed).filter(([path, value]) => path && typeof value === 'string' && value.trim()),
    ) as Rules;
    cache.set(key, rules);
    return rules;
  } catch {
    return {};
  }
}

export function saveRules(owner: string, rules: Rules) {
  const key = prefix + owner;
  localStorage.setItem(key, JSON.stringify(rules));
  cache.set(key, rules);
  current = { key, rules };
}

export function folderAuthor(asset: AssetResponseDto) {
  const rules = rulesFor(asset.ownerId);
  if (!Object.keys(rules).length) return '';
  const parts = directory(asset).split('/');
  while (parts.length) {
    const path = parts.join('/');
    if (Object.hasOwn(rules, path)) return rules[path];
    parts.pop();
  }
  return '';
}
