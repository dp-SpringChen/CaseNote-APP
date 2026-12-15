@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ==================================================
echo   案卷筆記 CaseNote - 桌機免登入攜帶版啟動器
echo ==================================================
echo.

if exist "dist\CaseNoteData" echo [資料保護] 正在同步保存舊版 dist\CaseNoteData 至外層 CaseNoteData...
if exist "dist\CaseNoteData" xcopy /e /i /y "dist\CaseNoteData" "CaseNoteData" >nul
if exist "dist\CaseNoteBackup" echo [資料保護] 正在同步保存舊版 dist\CaseNoteBackup 至外層 CaseNoteBackup...
if exist "dist\CaseNoteBackup" xcopy /e /i /y "dist\CaseNoteBackup" "CaseNoteBackup" >nul

where node >nul 2>nul
if %errorlevel% neq 0 goto :check_dist_without_node

if not exist "package.json" goto :launch_dist

if exist "node_modules\.bin\vite.cmd" goto :build_dist

echo [1/2] 首次啟動：正在安裝套件相依模組...
call npm install --legacy-peer-deps --no-audit --no-fund
if %errorlevel% neq 0 goto :install_fail

:build_dist
echo [2/2] 正在重新建置最新版本單檔攜帶版 (dist\index.html)...
call npm run build
if %errorlevel% neq 0 goto :build_fail

:launch_dist
if not exist "dist\index.html" goto :no_node
echo.
echo 正在啟動 案卷筆記 CaseNote...
if exist "dist\啟動案卷筆記.bat" goto :launch_dist_bat
start "" "%~dp0dist\index.html"
goto :eof

:check_dist_without_node
if exist "dist\index.html" goto :launch_dist
goto :no_node

:launch_dist_bat
call "%~dp0dist\啟動案卷筆記.bat"
goto :eof

:no_node
echo [提示] 尚未建置 dist\index.html，且目前電腦未安裝 Node.js。
echo 請於有 Node.js 環境的電腦執行一次「啟動案卷筆記.bat」，
echo 再將產生的 dist 資料夾整份複製，即可於任意電腦直接雙擊 index.html 使用。
echo.
pause
goto :eof

:install_fail
echo.
echo [錯誤] 套件安裝失敗，請確認網路連線或 Node.js 版本後再試一次。
pause
goto :eof

:build_fail
echo.
echo [錯誤] 建置失敗，請查看上方錯誤訊息。
pause
goto :eof
