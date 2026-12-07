@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Opening the download page - install the LTS version, then run this file again.
  start https://nodejs.org
  pause
  exit /b
)
if not exist "node_modules\stripe" (
  echo Installing payment and email packages...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Starting Stegals... keep this window open while the shop is running.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
call npm start
pause
