/** Follows the system's behavior for suppressing actions during graph movement and scrolling, in addition to CSS. */
export function reducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
}

/** Animation duration (in ms) for zooming in, zooming out, and screen panning. */
export function flowDuration(duration = 200) {
  return reducedMotion() ? 0 : duration;
}
