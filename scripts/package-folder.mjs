// Copies the built app (release/win-unpacked) into release/立案進度紀錄筆記/
// together with the end-user guide, ready to be copied anywhere.
import fs from 'node:fs';
import path from 'node:path';

const APP_NAME = '立案進度紀錄筆記';
const src = path.resolve('release', 'win-unpacked');
const dest = path.resolve('release', APP_NAME);

if (!fs.existsSync(path.join(src, `${APP_NAME}.exe`))) {
  console.error(`找不到 ${src}\\${APP_NAME}.exe，請先執行 electron-builder。`);
  process.exit(1);
}
if (fs.existsSync(path.join(dest, 'CaseNoteData'))) {
  console.error(`${dest} 裡有 CaseNoteData（使用中的資料），為了安全不覆蓋，請先把它移走。`);
  process.exit(1);
}

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });

// End-user guide: the developer section is left out.
const guide = fs.readFileSync('使用說明.md', 'utf8');
const cut = guide.indexOf('## 自行建置執行檔');
fs.writeFileSync(
  path.join(dest, '使用說明.md'),
  (cut >= 0 ? guide.slice(0, cut).trimEnd() : guide).replace(/\r?\n/g, '\r\n') + '\r\n'
);

console.log(`完成：${dest}`);
