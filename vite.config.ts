import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Two pages: the video site, and the portfolio at /portfolio (its own look and much smaller bundle).
    rollupOptions: { input: { main: 'index.html', portfolio: 'portfolio/index.html' } },
  },
});
