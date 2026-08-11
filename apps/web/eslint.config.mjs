import coreWebVitals from 'eslint-config-next/core-web-vitals';
import typescript from 'eslint-config-next/typescript';

/**
 * Next 16 removed `next lint` in favour of running ESLint directly, and
 * `eslint-config-next` now ships native flat-config entry points — so no
 * FlatCompat shim is needed.
 */
const config = [
  { ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts'] },
  ...coreWebVitals,
  ...typescript,
];

export default config;
