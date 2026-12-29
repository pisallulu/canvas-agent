@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is missing. Install the LTS version from https://nodejs.org and try again. & pause & exit /b)
node server.mjs
pause
