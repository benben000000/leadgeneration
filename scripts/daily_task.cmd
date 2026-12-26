@echo off
rem Windows Task Scheduler entry: runs hourly, scrapes only when the US-time
rem end-of-day window (SCRAPE_AT / SCRAPE_TZ) is due and not yet run today.
setlocal
cd /d "%~dp0.."
if not exist "data" mkdir "data"
"C:\Program Files\nodejs\node.exe" scripts\daily.mjs --if-due >> "data\daily.log" 2>&1
