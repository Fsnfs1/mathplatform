@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo ============================================================
echo   澳門新華學校 29 週年校慶 · 3D 虛擬校史館本機啟動器
echo ============================================================
echo 正在啟動本機伺服器 http://127.0.0.1:18929/anniversary29/index.html ...
echo （關閉此視窗即可停止本機伺服器）
echo.
start "" "http://127.0.0.1:18929/anniversary29/index.html"
python -m http.server 18929 --bind 127.0.0.1
pause
