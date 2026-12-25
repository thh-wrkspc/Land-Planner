@echo off
rem Land Planner: double-click to run. Closing this window stops the app.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages, the first time only...
  call npm install || (echo Install failed. & pause & exit /b 1)
)
echo Building...
call npm run build || (echo Build failed. & pause & exit /b 1)
start "" /min cmd /c "timeout /t 3 >nul & start http://localhost:5173"
node server/index.mjs
pause
