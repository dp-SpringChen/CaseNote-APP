@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ==================================================
echo   案卷筆記 CaseNote - 桌機免登入攜帶版啟動器
echo ==================================================
echo.

if exist "dist\index.html" goto :launch_dist

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [提示] 尚未建置 dist\index.html，且目前電腦未安裝 Node.js。
  echo 請於有 Node.js 環境的電腦執行一次「npm install」與「npm run build」
  echo 或將建置後的 dist 資料夾整份複製至本機直接雙擊 index.html 使用。
  echo.
  pause
  goto :eof
)

if not exist "node_modules" (
  echo [1/2] 首次啟動：正在安裝套件相依模組...
  call npm install
  if %errorlevel% neq 0 (
    echo 套件安裝失敗，請檢查網路或 Node.js 環境。
    pause
    goto :eof
  )
)

echo [2/2] 正在打包單檔攜帶版 (dist\index.html)...
call npm run build
if %errorlevel% neq 0 (
  echo 建置失敗，請查看上方錯誤訊息。
  pause
  goto :eof
)

:launch_dist
echo 正在啟動 案卷筆記 CaseNote...
if exist "dist\啟動案卷筆記.bat" (
  call "dist\啟動案卷筆記.bat"
) else (
  start "" "%~dp0dist\index.html"
)
