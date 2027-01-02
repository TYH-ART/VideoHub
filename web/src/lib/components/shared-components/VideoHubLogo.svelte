<script lang="ts">
  type Size = 'tiny' | 'small' | 'medium' | 'large' | 'giant' | 'landing';
  type Variant = 'icon' | 'inline' | 'stacked';

  interface Props {
    variant?: Variant;
    size?: Size;
    class?: string;
  }

  const { variant = 'icon', size = 'medium', class: className = '' }: Props = $props();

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

{#snippet playIcon(imgClass: string, decorative: boolean)}
  <img
    src="/videohub-v-192.png"
    alt={decorative ? '' : 'VideoHub'}
    aria-hidden={decorative ? 'true' : undefined}
    draggable="false"
    class="{imgClass} object-contain"
  />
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
