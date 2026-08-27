// @ts-check
// Shared TypeScript + Prettier baseline for Node-style (non-Next.js) workspaces.
// Consumed by apps/backend today; apps/web uses eslint-config-next instead since its
// TS/JSX rules come bundled with the Next preset.
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import tseslint from 'typescript-eslint';

export const baseConfig = tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    rules: {
      'prettier/prettier': ['error', { endOfLine: 'auto' }],
    },
  },
);
