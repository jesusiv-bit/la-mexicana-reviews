#!/bin/bash
set -e

# Start virtual display so Puppeteer can run non-headless on Linux
Xvfb :99 -screen 0 1366x768x24 -ac +extension GLX +render -noreset &
export DISPLAY=:99

exec node index.js
