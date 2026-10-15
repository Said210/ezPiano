import { defineConfig } from 'vite';

// .mid is not a built-in asset type, so Vite needs telling.
export default defineConfig({ assetsInclude: ['**/*.mid'] });
