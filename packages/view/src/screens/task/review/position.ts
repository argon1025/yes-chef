import type { Location } from '@yes-chef/core/api';

const anchors: Record<Location['kind'], string> = {
  point: '.cp-marker[data-active="true"] .cp-pin',
  area: '.cp-marker[data-active="true"] .cp-pin',
  text: 'mark[data-active="true"]',
  cell: '.cp-table button[aria-pressed="true"]',
  time: '.cp-time',
  page: 'input[type="number"]',
};

// The panel lives outside the scrolling preview so a mark at the image edge can use the surrounding space.
export function followAnchor(panel: HTMLElement, kind?: Location['kind']) {
  const stage = panel.parentElement!;
  const preview = stage.querySelector<HTMLElement>('.cp-preview')!;
  const tools = stage.querySelector<HTMLElement>('.rv-actions')!;
  function position() {
    const anchor = kind && preview.querySelector(anchors[kind]);
    const bounds = stage.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const pin = (anchor || tools).getBoundingClientRect();
    const area = kind === 'area' && anchor ? anchor.parentElement?.querySelector('.cp-area') : null;
    const rect = area?.getBoundingClientRect() ?? pin;
    const gap = 10;
    // Put a bubble outside the entire selection, on the side closest to the pin.
    const right = Math.max(rect.right, pin.right) - bounds.left + gap;
    const left = Math.min(rect.left, pin.left) - bounds.left - width - gap;
    const below = Math.max(rect.bottom, pin.bottom) - bounds.top + gap;
    const above = Math.min(rect.top, pin.top) - bounds.top - height - gap;
    const preferLeft = area || pin.left < bounds.left + bounds.width / 2;
    const side = (preferLeft ? [left, right] : [right, left]).find((x) => x >= gap && x + width + gap <= bounds.width);
    const useSide = anchor && side !== undefined && kind !== 'text' && kind !== 'page';
    const x = useSide ? side : anchor ? (left + right) / 2 : bounds.width - width - gap;
    const y = useSide ? pin.top - bounds.top - 8 : below + height + gap <= bounds.height || above < gap ? below : above;
    panel.style.left = Math.max(gap, Math.min(x, bounds.width - width - gap)) + 'px';
    panel.style.top = Math.max(gap, Math.min(y, bounds.height - height - gap)) + 'px';
  }
  position();
  const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
  size?.observe(stage);
  size?.observe(panel);
  size?.observe(preview);
  // Image dimensions and highlighted text can arrive after the file request finishes.
  const content = new MutationObserver(position);
  content.observe(preview, { childList: true, subtree: true });
  preview.addEventListener('load', position, true);
  preview.addEventListener('scroll', position, true);
  return () => {
    size?.disconnect();
    content.disconnect();
    preview.removeEventListener('load', position, true);
    preview.removeEventListener('scroll', position, true);
  };
}
