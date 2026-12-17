@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
echo ==================================================
echo   立案進度紀錄筆記 - 建置免安裝版
echo ==================================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 goto :no_node
if exist "node_modules\.bin\electron-builder.cmd" goto :build
echo [1/2] 安裝建置工具...
call npm install --no-audit --no-fund
if %errorlevel% neq 0 goto :fail
node node_modules\electron\install.js
:build
echo [2/2] 建置執行檔（約 1~2 分鐘）...
call npm run dist
if %errorlevel% neq 0 goto :fail
echo.
echo 完成！發行版在 release\立案進度紀錄筆記 資料夾。
echo 把整個資料夾複製到想放的位置，雙擊「立案進度紀錄筆記.exe」即可使用。
start "" "%~dp0release\立案進度紀錄筆記"
pause
goto :eof
:no_node
echo [錯誤] 建置需要 Node.js 22 以上：https://nodejs.org/
pause
goto :eof
:fail
echo.
echo [錯誤] 建置失敗，請查看上方訊息。
pause
