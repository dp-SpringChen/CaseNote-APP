import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

function extractAttr(tag: string, attrName: string): string | null {
  const match = new RegExp(`\\b${attrName}=["']([^"']+)["']`, 'i').exec(tag);
  return match ? match[1] : null;
}

export default defineConfig(() => {
  return {
    base: './',
    build: {
      emptyOutDir: false,
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      // Packages dist/index.html as a self-contained single file (CSS & JS inlined)
      // so the Electron window can load it from file:// with no extra assets.
      {
        name: 'portable-singlefile-packager',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const htmlPath = path.join(distDir, 'index.html');
          if (!fs.existsSync(htmlPath)) return;

          let html = fs.readFileSync(htmlPath, 'utf-8');
          const filesToRemove = new Set<string>();

          // Inline local stylesheets (attribute-order independent)
          html = html.replace(/<link\b[^>]*>/gi, (fullTag) => {
            const rel = extractAttr(fullTag, 'rel');
            if (!rel) return fullTag;
            if (rel.toLowerCase() === 'modulepreload') {
              return '';
            }
            if (rel.toLowerCase() === 'stylesheet') {
              const href = extractAttr(fullTag, 'href');
              if (href && !/^https?:\/\//i.test(href)) {
                const cleanPath = href.replace(/^\.\//, '').replace(/^\//, '');
                const target = path.join(distDir, cleanPath);
                if (fs.existsSync(target)) {
                  const css = fs.readFileSync(target, 'utf-8');
                  filesToRemove.add(target);
                  return `<style>${css}</style>`;
                }
              }
            }
            return fullTag;
          });

          // Inline local module scripts (attribute-order independent)
          html = html.replace(/<script\b[^>]*><\/script>/gi, (fullTag) => {
            const type = extractAttr(fullTag, 'type');
            const src = extractAttr(fullTag, 'src');
            if (type?.toLowerCase() === 'module' && src && !/^https?:\/\//i.test(src)) {
              const cleanPath = src.replace(/^\.\//, '').replace(/^\//, '');
              const target = path.join(distDir, cleanPath);
              if (fs.existsSync(target)) {
                const js = fs.readFileSync(target, 'utf-8').replace(/<\/script>/gi, '<\\/script>');
                filesToRemove.add(target);
                return `<script type="module">${js}</script>`;
              }
            }
            return fullTag;
          });

          fs.writeFileSync(htmlPath, html, 'utf-8');

          for (const f of filesToRemove) {
            if (fs.existsSync(f)) fs.unlinkSync(f);
          }

          const assetsDir = path.join(distDir, 'assets');
          if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length === 0) {
            fs.rmdirSync(assetsDir);
          }

        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
