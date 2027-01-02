<script lang="ts">
  import { getCinemaCategoryLabel, getPosterPalette, type CinemaCategory } from './CinemaHelpers.ts';

  interface Props {
    title: string;
    category: CinemaCategory;
    cover?: string;
    hasCover?: boolean;
    year?: string;
    subtitle?: string;
    compact?: boolean;
    class?: string;
  }

  let {
    title,
    category,
    cover = '',
    hasCover = true,
    year = '',
    subtitle = '',
    compact = false,
    class: className = '',
  }: Props = $props();

  let imageFailed = $state(false);

  $effect(() => {
    void cover;
    void hasCover;
    imageFailed = false;
  });

  const showImage = $derived(hasCover && Boolean(cover.trim()) && !imageFailed);
  const displayTitle = $derived(title.trim() || '未命名影视');
  const categoryLabel = $derived(getCinemaCategoryLabel(category));
  const eyebrowEn = $derived(category === 'movie' ? 'FEATURE FILM' : 'SERIES ARCHIVE');
  const palette = $derived(getPosterPalette(displayTitle));
</script>

<div class={['relative aspect-2/3 w-full overflow-hidden bg-zinc-950', className]}>
  {#if showImage}
    <img
      src={cover}
      alt={displayTitle}
      loading="lazy"
      decoding="async"
      onerror={() => {
        imageFailed = true;
      }}
      class="size-full object-cover transition-transform duration-500 ease-out group-hover/cinema:scale-[1.04]"
    />
  {:else}
    <div
      data-testid="cinema-text-poster"
      class={`relative flex size-full flex-col justify-between overflow-hidden bg-linear-to-br ${palette.bg} ${compact ? 'p-2.5' : 'p-3.5 sm:p-4'}`}
    >
      <div
        aria-hidden="true"
        class={`pointer-events-none absolute -top-10 -right-10 size-36 rounded-full blur-2xl ${palette.glow}`}
      ></div>
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-2 rounded-lg border border-white/[0.08]"
      ></div>

      <div class="relative z-1 flex items-center justify-between gap-1.5">
        <span
          class={[
            'truncate font-semibold tracking-[0.16em] uppercase',
            palette.accent,
            compact ? 'text-[8px]' : 'text-[9px] sm:text-[10px]',
          ]}
        >
          {eyebrowEn}
        </span>
        {#if year && !compact}
          <span class="shrink-0 text-[10px] font-medium text-white/45 tabular-nums">{year}</span>
        {/if}
      </div>

      <div class="relative z-1 my-auto flex flex-col gap-2 py-2">
        <div class={`h-px w-6 ${palette.rule}`}></div>
        <p
          class={[
            'font-semibold tracking-tight text-white/95 drop-shadow-xs',
            compact ? 'line-clamp-3 text-xs/snug' : 'line-clamp-4 text-sm/snug sm:text-base/snug',
          ]}
        >
          {displayTitle}
        </p>
        {#if subtitle && !compact}
          <p class="line-clamp-1 text-[11px] text-white/55">{subtitle}</p>
        {/if}
      </div>

      <div class="relative z-1 flex items-center justify-between gap-1 border-t border-white/[0.08] pt-2">
        <span class={['font-medium text-white/60', compact ? 'text-[9px]' : 'text-[10px] sm:text-[11px]']}>
          {categoryLabel}
        </span>
        <span class="size-1.5 rounded-full bg-white/30" aria-hidden="true"></span>
      </div>
    </div>
  {/if}
</div>
