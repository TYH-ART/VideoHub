<script lang="ts">
  interface Props {
    active?: boolean;
    class?: string;
  }

  let { active = false, class: className = 'size-5' }: Props = $props();
</script>

<svg viewBox="0 0 24 24" fill="none" class={className} aria-hidden="true">
  <g transform="rotate(-11 4 8.5)">
    <rect
      x="3"
      y="4.2"
      width="17.8"
      height="3.9"
      rx="1.15"
      fill={active ? 'currentColor' : 'none'}
      fill-opacity={active ? '0.24' : undefined}
      stroke="currentColor"
      stroke-width="1.65"
    />
    <path
      d="M7.2 4.3 5.7 8M11.6 4.3 10.1 8M16 4.3 14.5 8"
      stroke="currentColor"
      stroke-width="1.55"
      stroke-linecap="round"
    />
  </g>
  <rect
    x="3"
    y="9.5"
    width="18"
    height="11"
    rx="2.1"
    fill={active ? 'currentColor' : 'none'}
    fill-opacity={active ? '0.16' : undefined}
    stroke="currentColor"
    stroke-width="1.7"
  />
  <path
    d="M10.3 12.6v4.8l4.4-2.4-4.4-2.4Z"
    fill="currentColor"
    stroke="currentColor"
    stroke-width="0.6"
    stroke-linejoin="round"
  />
</svg>
