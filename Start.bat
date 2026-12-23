@echo off
pushd %~dp0
set NODE_ENV=production
call pnpm install --prod --frozen-lockfile --loglevel=error || call npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts
node server.js %*
pause
popd
