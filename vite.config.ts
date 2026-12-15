import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

function getPackageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as {
      version?: string;
    };
    return pkg.version || '1.2.0';
  } catch {
    return '1.2.0';
  }
}

function createPortableServerJs(htmlRelativePath: string, appVersion: string): string {
  const defaultEntry = '/' + htmlRelativePath.replace(/\\/g, '/');
  return [
    "const http = require('http');",
    "const fs = require('fs');",
    "const path = require('path');",
    "const cp = require('child_process');",
    '',
    'const root = __dirname;',
    "const isInsideSourceRepo = path.basename(root).toLowerCase() === 'dist' && fs.existsSync(path.join(root, '..', 'package.json'));",
    "const dataBaseDir = isInsideSourceRepo ? path.resolve(root, '..') : root;",
    "const defaultDataDir = path.join(dataBaseDir, 'CaseNoteData');",
    "const defaultBackupDir = path.join(dataBaseDir, 'CaseNoteBackup');",
    `const appVersion = ${JSON.stringify(appVersion)};`,
    `const defaultEntry = ${JSON.stringify(defaultEntry)};`,
    'const mime = {',
    "  '.html': 'text/html; charset=utf-8',",
    "  '.js': 'application/javascript; charset=utf-8',",
    "  '.css': 'text/css; charset=utf-8',",
    "  '.json': 'application/json; charset=utf-8',",
    "  '.png': 'image/png',",
    "  '.jpg': 'image/jpeg',",
    "  '.svg': 'image/svg+xml',",
    '};',
    '',
    'function sendJson(res, status, data) {',
    "  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });",
    '  res.end(JSON.stringify(data));',
    '}',
    '',
    'function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {',
    '  return new Promise((resolve, reject) => {',
    '    let size = 0;',
    '    const chunks = [];',
    "    req.on('data', (chunk) => {",
    '      size += chunk.length;',
    '      if (size > maxBytes) {',
    "        reject(new Error('Payload too large'));",
    '        req.destroy();',
    '        return;',
    '      }',
    '      chunks.push(chunk);',
    '    });',
    "    req.on('end', () => {",
    '      try {',
    "        const raw = Buffer.concat(chunks).toString('utf8');",
    "        resolve(raw ? JSON.parse(raw) : {});",
    '      } catch (err) {',
    '        reject(err);',
    '      }',
    '    });',
    "    req.on('error', reject);",
    '  });',
    '}',
    '',
    'const server = http.createServer(async (req, res) => {',
    "  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');",
    '  let reqPath = parsedUrl.pathname;',
    "  if (reqPath === '/api/local-status' && req.method === 'GET') {",
    '    return sendJson(res, 200, {',
    '      ok: true,',
    '      version: appVersion,',
    '      appDir: root,',
    '      defaultDataDir,',
    '      defaultBackupDir,',
    '    });',
    '  }',
    "  if (reqPath === '/api/shutdown' && req.method === 'POST') {",
    '    sendJson(res, 200, { ok: true });',
    '    setTimeout(() => { try { server.close(); } catch {} process.exit(0); }, 80);',
    '    return;',
    '  }',
    "  if (reqPath === '/api/local-read' && req.method === 'GET') {",
    '    try {',
    "      const rawDir = (parsedUrl.searchParams.get('dirPath') || '').trim();",
    "      const rawName = (parsedUrl.searchParams.get('filename') || '').trim();",
    "      if (!rawDir || !rawName || path.basename(rawName) !== rawName || !rawName.toLowerCase().endsWith('.json')) {",
    "        return sendJson(res, 400, { ok: false, error: '無效的資料夾路徑或檔名' });",
    '      }',
    '      const targetDir = path.isAbsolute(rawDir) ? path.resolve(rawDir) : path.resolve(dataBaseDir, rawDir);',
    '      const targetFile = path.join(targetDir, rawName);',
    '      if (!fs.existsSync(targetFile)) {',
    '        return sendJson(res, 200, { ok: true, exists: false });',
    '      }',
    "      const content = fs.readFileSync(targetFile, 'utf8');",
    '      return sendJson(res, 200, { ok: true, exists: true, fullPath: targetFile, content });',
    '    } catch (err) {',
    "      return sendJson(res, 500, { ok: false, error: err && err.message ? err.message : '讀取失敗' });",
    '    }',
    '  }',
    "  if (reqPath === '/api/local-write' && req.method === 'POST') {",
    '    try {',
    '      const body = await readJsonBody(req);',
    "      const rawDir = typeof body.dirPath === 'string' ? body.dirPath.trim() : '';",
    "      const rawName = typeof body.filename === 'string' ? body.filename.trim() : '';",
    "      const content = typeof body.content === 'string' ? body.content : '';",
    "      if (!rawDir || !rawName || path.basename(rawName) !== rawName || !rawName.toLowerCase().endsWith('.json')) {",
    "        return sendJson(res, 400, { ok: false, error: '無效的資料夾路徑或檔名' });",
    '      }',
    '      const targetDir = path.isAbsolute(rawDir) ? path.resolve(rawDir) : path.resolve(dataBaseDir, rawDir);',
    '      fs.mkdirSync(targetDir, { recursive: true });',
    '      const targetFile = path.join(targetDir, rawName);',
    "      const tmpFile = targetFile + '.tmp';",
    "      fs.writeFileSync(tmpFile, content, 'utf8');",
    '      fs.renameSync(tmpFile, targetFile);',
    '      return sendJson(res, 200, { ok: true, fullPath: targetFile, bytes: Buffer.byteLength(content, "utf8") });',
    '    } catch (err) {',
    "      return sendJson(res, 500, { ok: false, error: err && err.message ? err.message : '寫入失敗' });",
    '    }',
    '  }',
    "  if (reqPath === '/') reqPath = defaultEntry;",
    '  let filePath;',
    '  try {',
    '    filePath = path.resolve(root, "." + decodeURIComponent(reqPath));',
    '  } catch {',
    '    res.writeHead(400);',
    "    return res.end('Bad request');",
    '  }',
    "  const relPath = path.relative(root, filePath);",
    "  if (relPath.startsWith('..') || path.isAbsolute(relPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {",
    '    res.writeHead(404);',
    "    return res.end('Not found');",
    '  }',
    "  const ext = path.extname(filePath).toLowerCase();",
    "  res.writeHead(200, {",
    "    'Content-Type': mime[ext] || 'application/octet-stream',",
    "    'Cache-Control': 'no-store, no-cache, must-revalidate',",
    '  });',
    '  fs.createReadStream(filePath).pipe(res);',
    '});',
    '',
    'const PORT = 18379;',
    'let activePort = PORT;',
    'let triedTakeover = false;',
    '',
    'function startServer(port) {',
    '  activePort = port;',
    "  server.listen(port, '127.0.0.1');",
    '}',
    '',
    "server.on('error', (err) => {",
    "  if (err && err.code === 'EADDRINUSE' && activePort === PORT && !triedTakeover) {",
    '    triedTakeover = true;',
    "    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/shutdown', method: 'POST', timeout: 800 }, () => {",
    '      setTimeout(() => startServer(PORT), 450);',
    '    });',
    "    req.on('error', () => {",
    "      console.error('Port ' + PORT + ' is busy (old server window is still open). Close the old CaseNote window and run again.');",
    '      startServer(PORT + 1);',
    '    });',
    '    req.end();',
    '    return;',
    '  }',
    "  if (err && err.code === 'EADDRINUSE' && activePort < PORT + 10) {",
    '    startServer(activePort + 1);',
    '  } else {',
    '    console.error(err);',
    '    process.exit(1);',
    '  }',
    '});',
    '',
    "server.on('listening', () => {",
    '  const addr = server.address();',
    "  const url = 'http://127.0.0.1:' + addr.port + '/';",
    "  console.log('CaseNote v' + appVersion + ' portable server running at ' + url);",
    "  console.log('Data folder: ' + defaultDataDir);",
    "  console.log('Close this window when you finish using the app.');",
    '  if (process.platform === "win32") {',
    '    cp.exec(\'start "" "\' + url + \'"\');',
    '  }',
    '});',
    '',
    'startServer(PORT);',
    '',
  ].join('\r\n');
}

function createPortableLauncherBat(htmlRelativePath: string): string {
  const cleanHtml = htmlRelativePath.replace(/\\/g, '/');
  return [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    'cd /d "%~dp0"',
    'echo ==========================================',
    'echo   案卷筆記 CaseNote - 桌機免登入攜帶版',
    'echo ==========================================',
    'echo.',
    'where node >nul 2>nul',
    'if %errorlevel% equ 0 goto :use_node',
    'where py >nul 2>nul',
    'if %errorlevel% equ 0 goto :use_py',
    'goto :open_file',
    '',
    ':use_node',
    'echo [本機模式] 檢查並清理舊版背景伺服器以保留固定連線埠 18379...',
    'powershell -NoProfile -Command "try { Get-CimInstance Win32_Process -Filter \\"Name=\'node.exe\'\\" | Where-Object { $_.CommandLine -like \'*local-server.cjs*\' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force } } catch {}" >nul 2>nul',
    'timeout /t 1 >nul',
    'echo [本機模式] 以 Node.js 啟動攜帶伺服器（http://127.0.0.1:18379）...',
    'start "" node "%~dp0local-server.cjs"',
    'goto :eof',
    '',
    ':use_py',
    'echo [本機模式] 以 Python 啟動攜帶伺服器（支援綁定本機資料與備份資料夾）...',
    'start "" cmd /c "py -m http.server 18379 --bind 127.0.0.1"',
    'timeout /t 1 >nul',
    `start "" "http://127.0.0.1:18379/${cleanHtml}"`,
    'goto :eof',
    '',
    ':open_file',
    'echo [離線單檔模式] 直接以預設瀏覽器開啟 index.html...',
    `start "" "%~dp0${htmlRelativePath}"`,
    '',
  ].join('\r\n');
}

function createPortableReadme(): string {
  return [
    '案卷筆記 CaseNote — 桌機免登入攜帶版使用說明',
    '==========================================',
    '',
    '1. 最快開啟方式（不需安裝任何環境、免帳密登入）：',
    '   直接雙擊本資料夾內的「index.html」，即可於瀏覽器離線開啟使用。',
    '',
    '2. 進階開啟方式（啟用本機資料夾自動同步）：',
    '   若電腦有安裝 Node.js 或 Python，雙擊「啟動案卷筆記.bat」會在本機啟動',
    '   http://127.0.0.1 攜帶伺服器，即可於「設定 -> 本機資料與備份路徑」綁定',
    '   電腦上的「資料」與「備份」資料夾進行自動寫入。',
    '',
    '3. 跨電腦攜帶資料：',
    '   可在「設定 -> 本機資料與備份路徑」點擊「打包工作區資料 (.zip)」，',
    '   將所有案件、記事本、任務、連結與附圖打包帶走，於另一台電腦點擊頂部',
    '   「匯入」即可完整還原。',
    '',
  ].join('\r\n');
}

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
      // Packages dist/index.html as a self-contained single-file portable HTML
      // (inlining built CSS & JS so double-clicking via file:// works without CORS errors)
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

          const appVersion = getPackageVersion();
          fs.writeFileSync(
            path.join(distDir, 'local-server.cjs'),
            createPortableServerJs('index.html', appVersion),
            'utf-8'
          );
          fs.writeFileSync(
            path.join(distDir, '啟動案卷筆記.bat'),
            createPortableLauncherBat('index.html'),
            'utf-8'
          );
          fs.writeFileSync(
            path.join(distDir, '使用說明.txt'),
            createPortableReadme(),
            'utf-8'
          );
          const rootManualMd = path.resolve(__dirname, '使用說明.md');
          if (fs.existsSync(rootManualMd)) {
            fs.copyFileSync(rootManualMd, path.join(distDir, '使用說明.md'));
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
