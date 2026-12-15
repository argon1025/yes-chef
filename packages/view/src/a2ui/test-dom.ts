import { vi } from 'vitest';

/**
 * Mocks batch API methods missing from jsdom. Required by React Flow for rendering. Since `unstubGlobals` is
 * reset between tests, it is invoked in `beforeEach`.
 */
export function stubLayoutApis(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22: number;
      constructor(transform?: string) {
        const scale = /scale\(([\d.]+)\)/.exec(transform ?? '');
        this.m22 = scale ? Number(scale[1]) : 1;
      }
    },
  );
}
