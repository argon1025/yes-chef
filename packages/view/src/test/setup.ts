import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Since the global functions of vitest were not enabled, the Testing Library cannot automatically clean up on its
// own.
afterEach(() => {
  cleanup();
  window.location.hash = '';
});
