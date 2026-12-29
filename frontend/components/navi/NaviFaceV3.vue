<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { createAvatar, type AvatarController } from '@bible-strong/avatar-web';
import character from './v3/navi.avatar.json';
import library from './v3/navi.library.json';
import type { NaviFaceState } from './NaviFace.vue';

const STATE_TO_AVATAR_STATE: Record<NaviFaceState, string> = {
  idle: 'navi-idle',
  thinking: 'navi-thinking',
  'tool-calling': 'working',
  'awaiting-approval': 'navi-awaiting',
  error: 'navi-error',
  compacting: 'drowsy',
};

const STATE_RING_COLOR: Record<NaviFaceState, string> = {
  idle: '#738f88',
  thinking: '#4ade80',
  'tool-calling': '#4ade80',
  'awaiting-approval': '#3b82f6',
  error: '#ba1a1a',
  compacting: '#f59e0b',
};

const STATE_BODY_COLOR: Record<NaviFaceState, string> = {
  idle: '#738f88',
  thinking: '#4ade80',
  'tool-calling': '#4ade80',
  'awaiting-approval': '#3b82f6',
  error: '#ba1a1a',
  compacting: '#f59e0b',
};

// The character gives each arm a slightly different hex so the two rendered paths can be
// recognised and animated independently; CSS paints them with the current body colour.
const ARM_MARKER_COLORS = {
  left: '#738f8a',
  right: '#738f8b',
} as const;

interface Props {
  state?: NaviFaceState;
  size?: number | string;
  withBackground?: boolean;
  decorations?: boolean;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  state: 'idle',
  size: 240,
  withBackground: true,
  decorations: true,
  ariaLabel: 'Navi agent avatar',
});

const containerRef = ref<HTMLDivElement | null>(null);
let controller: AvatarController | null = null;

const wrapperStyle = computed(() => {
  const sizeCss = typeof props.size === 'number' ? `${props.size}px` : props.size;
  return {
    width: sizeCss,
    height: sizeCss,
    '--navi-ring': STATE_RING_COLOR[props.state],
    '--navi-body': STATE_BODY_COLOR[props.state],
  } as Record<string, string>;
});

function avatarState(state: NaviFaceState): string {
  return STATE_TO_AVATAR_STATE[state];
}

function tagArmPaths(root: HTMLElement) {
  for (const [side, color] of Object.entries(ARM_MARKER_COLORS)) {
    root
      .querySelectorAll<SVGPathElement>(`path[fill="${color}"]`)
      .forEach((path) => path.classList.add('navi-arm', `navi-arm--${side}`));
  }
}

function mountAvatar() {
  if (!containerRef.value) return;
  controller?.destroy();
  controller = createAvatar(containerRef.value, {
    character,
    library,
    state: avatarState(props.state),
    size: props.size,
    className: 'navi-face-v3__avatar',
    ariaLabel: props.ariaLabel,
  });
  tagArmPaths(containerRef.value);
}

watch(
  () => props.state,
  (state) => {
    const ok = controller?.setState(avatarState(state));
    if (ok === false) {
      console.error(`[NaviFaceV3] unknown avatar state for "${state}"`);
    }
  },
);

watch(
  () => props.size,
  () => {
    const el = containerRef.value?.querySelector('.bs-avatar') as HTMLElement | null;
    if (el) {
      const sizeCss = typeof props.size === 'number' ? `${props.size}px` : props.size;
      el.style.width = sizeCss;
      el.style.height = sizeCss;
    }
  },
);

onMounted(mountAvatar);

onBeforeUnmount(() => {
  controller?.destroy();
  controller = null;
});
</script>

<template>
  <div
    :class="[
      'navi-face-v3',
      `is-${state}`,
      {
        'navi-face-v3--background': withBackground,
        'navi-face-v3--decorations': decorations,
      },
    ]"
    :style="wrapperStyle"
  >
    <div ref="containerRef" class="navi-face-v3__mount" />
    <span class="navi-face-v3__shade" aria-hidden="true" />
  </div>
</template>

<style scoped>
.navi-face-v3 {
  position: relative;
  display: inline-block;
  overflow: hidden;
  border-radius: 9999px;
}

.navi-face-v3--background::before {
  content: '';
  position: absolute;
  inset: 20%;
  border-radius: inherit;
  background: radial-gradient(
    120% 120% at 50% 30%,
    rgba(255, 248, 246, 0.95),
    rgba(232, 214, 210, 0.85)
  );
}

.navi-face-v3__mount {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.navi-face-v3__mount :deep(.bs-avatar) {
  display: block;
}

.navi-face-v3--decorations::after {
  content: '';
  position: absolute;
  inset: 12%;
  border-radius: inherit;
  border: 2px solid var(--navi-ring, #738f88);
  opacity: 0.9;
  pointer-events: none;
  filter: drop-shadow(0 0 9px color-mix(in srgb, var(--navi-ring, #738f88) 45%, transparent));
}

.navi-face-v3__shade {
  display: none;
}

.navi-face-v3--decorations .navi-face-v3__shade {
  display: block;
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  background: radial-gradient(70% 70% at 28% 18%, rgba(255, 255, 255, 0.55), transparent 62%);
}

@supports (mix-blend-mode: soft-light) {
  .navi-face-v3--decorations .navi-face-v3__shade {
    mix-blend-mode: soft-light;
  }
}

/* Body colour follows the current state with a smooth CSS transition. */
.navi-face-v3__mount :deep(svg path[fill]:not([fill='none'])) {
  fill: var(--navi-body, #738f88);
  transition: fill 480ms cubic-bezier(0.42, 0, 0.58, 1);
}

/* Arms are real body nodes of the character; CSS swings them around the shoulder while the
   engine keeps them in 3D (position, rotation, occlusion) on every frame. */
.navi-face-v3__mount :deep(path.navi-arm) {
  transform-box: fill-box;
  transform-origin: 50% 18%;
  will-change: transform;
}

.navi-face-v3.is-idle :deep(.navi-arm--left) {
  animation: navi-v3-arm-idle-l 4.4s ease-in-out infinite alternate;
}
.navi-face-v3.is-idle :deep(.navi-arm--right) {
  animation: navi-v3-arm-idle-r 4.4s ease-in-out infinite alternate;
}

.navi-face-v3.is-thinking :deep(.navi-arm--left) {
  animation: navi-v3-arm-think-l 2.8s ease-in-out infinite alternate;
}
.navi-face-v3.is-thinking :deep(.navi-arm--right) {
  animation: navi-v3-arm-think-r 3.4s ease-in-out infinite alternate;
}

.navi-face-v3.is-tool-calling :deep(.navi-arm--left) {
  animation: navi-v3-arm-tool-l 0.44s ease-in-out infinite alternate;
}
.navi-face-v3.is-tool-calling :deep(.navi-arm--right) {
  animation: navi-v3-arm-tool-r 0.44s ease-in-out 0.2s infinite alternate;
}

.navi-face-v3.is-awaiting-approval :deep(.navi-arm--left) {
  animation: navi-v3-arm-idle-l 3.8s ease-in-out infinite alternate;
}
.navi-face-v3.is-awaiting-approval :deep(.navi-arm--right) {
  animation: navi-v3-arm-idle-r 3.8s ease-in-out 0.4s infinite alternate;
}

.navi-face-v3.is-error :deep(.navi-arm--left) {
  animation: navi-v3-arm-error-l 2.8s ease-in-out infinite alternate;
}
.navi-face-v3.is-error :deep(.navi-arm--right) {
  animation: navi-v3-arm-error-r 2.8s ease-in-out infinite alternate;
}

.navi-face-v3.is-compacting :deep(.navi-arm--left) {
  animation: navi-v3-arm-sleep-l 5s ease-in-out infinite alternate;
}
.navi-face-v3.is-compacting :deep(.navi-arm--right) {
  animation: navi-v3-arm-sleep-r 5s ease-in-out infinite alternate;
}

@keyframes navi-v3-arm-idle-l {
  from {
    transform: rotate(-3deg);
  }
  to {
    transform: rotate(2deg);
  }
}
@keyframes navi-v3-arm-idle-r {
  from {
    transform: rotate(3deg);
  }
  to {
    transform: rotate(-2deg);
  }
}
@keyframes navi-v3-arm-think-l {
  from {
    transform: rotate(-8deg);
  }
  to {
    transform: rotate(-27deg);
  }
}
@keyframes navi-v3-arm-think-r {
  from {
    transform: rotate(4deg);
  }
  to {
    transform: rotate(15deg);
  }
}
@keyframes navi-v3-arm-tool-l {
  from {
    transform: rotate(-5deg);
  }
  to {
    transform: rotate(-18deg);
  }
}
@keyframes navi-v3-arm-tool-r {
  from {
    transform: rotate(5deg);
  }
  to {
    transform: rotate(18deg);
  }
}
@keyframes navi-v3-arm-error-l {
  from {
    transform: rotate(-4deg);
  }
  to {
    transform: rotate(9deg);
  }
}
@keyframes navi-v3-arm-error-r {
  from {
    transform: rotate(4deg);
  }
  to {
    transform: rotate(-9deg);
  }
}
@keyframes navi-v3-arm-sleep-l {
  from {
    transform: rotate(-2deg);
  }
  to {
    transform: rotate(4deg);
  }
}
@keyframes navi-v3-arm-sleep-r {
  from {
    transform: rotate(2deg);
  }
  to {
    transform: rotate(-4deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .navi-face-v3__mount :deep(svg path[fill]:not([fill='none'])) {
    transition: none;
  }
  .navi-face-v3__mount :deep(path.navi-arm) {
    animation: none !important;
  }
}
</style>
