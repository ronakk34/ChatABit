@echo off
cd /d "C:\proj\ChatABit"
taskkill /F /IM node.exe >nul 2>&1
start "" http://localhost:3000
node server.js