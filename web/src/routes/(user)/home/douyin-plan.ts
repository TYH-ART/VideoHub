export function planDouyin(raw: string, known: ReadonlySet<string>) {
  const seen = new Set<string>();
  const missing: string[] = [];
  const existing: string[] = [];
  const invalid: string[] = [];
  let repeated = 0;
  for (const line of raw
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean)) {
    const id =
      /^(\d{19})(?:\.mp4)?$/i.exec(line)?.[1] ??
      /https?:\/\/(?:www\.|m\.)?douyin\.com\/video\/(\d{19})(?!\d)/i.exec(line)?.[1];
    if (!id) {
      invalid.push(line);
      continue;
    }
    if (seen.has(id)) {
      repeated++;
      continue;
    }
    seen.add(id);
    (known.has(id) ? existing : missing).push(id);
  }
  return { missing, existing, invalid, repeated };
}
