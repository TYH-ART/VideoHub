const HOP_KEYFRAMES: Keyframe[] = [
  { transform: 'translateY(0)', offset: 0, easing: 'ease-out' },
  { transform: 'translateY(-5px)', offset: 0.38, easing: 'ease-out' },
  { transform: 'translateY(1px)', offset: 0.72, easing: 'ease-out' },
  { transform: 'translateY(0)', offset: 1 },
];

const HOP_OPTIONS: KeyframeAnimationOptions = {
  duration: 380,
};

const activeHops = new WeakMap<Element, Animation>();

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function supportsHover(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover)').matches
  );
}

function resolveTarget(node: HTMLElement): Element {
  return node.querySelector('[data-nav-hop]') ?? node;
}

export function triggerNavHop(target: Element | null | undefined): void {
  if (!target || prefersReducedMotion() || typeof target.animate !== 'function') {
    return;
  }
  activeHops.get(target)?.cancel();
  const animation = target.animate(HOP_KEYFRAMES, HOP_OPTIONS);
  activeHops.set(target, animation);
  const clear = () => {
    if (activeHops.get(target) === animation) {
      activeHops.delete(target);
    }
  };
  animation.onfinish = clear;
  animation.oncancel = clear;
}

export function navHop(node: HTMLElement): { destroy: () => void } {
  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || !supportsHover()) {
      return;
    }
    triggerNavHop(resolveTarget(node));
  };

  const onClick = () => {
    triggerNavHop(resolveTarget(node));
  };

  node.addEventListener('pointerenter', onPointerEnter);
  node.addEventListener('click', onClick);

  return {
    destroy() {
      node.removeEventListener('pointerenter', onPointerEnter);
      node.removeEventListener('click', onClick);
      const target = resolveTarget(node);
      activeHops.get(target)?.cancel();
      activeHops.delete(target);
    },
  };
}
