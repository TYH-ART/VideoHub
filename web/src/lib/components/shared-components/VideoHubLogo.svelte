<script lang="ts">
  type Size = 'tiny' | 'small' | 'medium' | 'large' | 'giant' | 'landing';
  type Variant = 'icon' | 'inline' | 'stacked';

  interface Props {
    variant?: Variant;
    size?: Size;
    class?: string;
  }

  const { variant = 'icon', size = 'medium', class: className = '' }: Props = $props();

  const uid = $props.id();

  const iconSizeClasses: Record<Size, string> = {
    tiny: 'h-8 w-8',
    small: 'h-10 w-10',
    medium: 'h-12 w-12',
    large: 'h-16 w-16',
    giant: 'h-24 w-24',
    landing: 'h-64 w-64',
  };

  const inlineHeightClasses: Record<Size, string> = {
    tiny: 'h-7',
    small: 'h-8',
    medium: 'h-9',
    large: 'h-12',
    giant: 'h-16',
    landing: 'h-24',
  };

  const textSizeClasses: Record<Size, string> = {
    tiny: 'text-base',
    small: 'text-lg',
    medium: 'text-xl',
    large: 'text-3xl',
    giant: 'text-4xl',
    landing: 'text-5xl',
  };
</script>

{#snippet playIcon(svgClass: string, decorative: boolean)}
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    fill="none"
    class={svgClass}
    role={decorative ? undefined : 'img'}
    aria-label={decorative ? undefined : 'VideoHub'}
    aria-hidden={decorative ? 'true' : undefined}
  >
    <defs>
      <linearGradient id="vh-grad-{uid}" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1e83f7" />
        <stop offset="38%" stop-color="#ed79b5" />
        <stop offset="72%" stop-color="#fa2921" />
        <stop offset="100%" stop-color="#ffb400" />
      </linearGradient>
      <linearGradient id="vh-accent-{uid}" x1="16" y1="58" x2="58" y2="28" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#18c249" stop-opacity="0.92" />
        <stop offset="100%" stop-color="#1e83f7" stop-opacity="0" />
      </linearGradient>
    </defs>
    <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#vh-grad-{uid})" />
    <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#vh-accent-{uid})" />
    <path
      d="M20 4H44C52.8366 4 60 11.1634 60 20V24C48 15 32 13 14 21C10.2 22.7 6.8 24.8 4 27V20C4 11.1634 11.1634 4 20 4Z"
      fill="white"
      fill-opacity="0.16"
    />
    <path
      d="M25.5 21.4C25.5 19.3 27.8 18.1 29.6 19.2L46.1 29.8C47.7 30.8 47.7 33.2 46.1 34.2L29.6 44.8C27.8 45.9 25.5 44.7 25.5 42.6V21.4Z"
      fill="white"
    />
  </svg>
{/snippet}

{#if variant === 'inline'}
  <span class="inline-flex items-center gap-2.5 select-none {inlineHeightClasses[size]} {className}">
    {@render playIcon('h-full w-auto shrink-0', true)}
    <span class="leading-none font-bold tracking-tight text-gray-900 dark:text-white {textSizeClasses[size]}">
      Video<span class="text-primary">Hub</span>
    </span>
  </span>
{:else if variant === 'stacked'}
  <span class="inline-flex flex-col items-center gap-2 select-none {className}">
    {@render playIcon(iconSizeClasses[size], true)}
    <span class="leading-none font-bold tracking-tight text-gray-900 dark:text-white {textSizeClasses[size]}">
      Video<span class="text-primary">Hub</span>
    </span>
  </span>
{:else}
  {@render playIcon(`${iconSizeClasses[size]} shrink-0 ${className}`, false)}
{/if}
