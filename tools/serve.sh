#!/bin/bash
# Serve the site on the local network so a phone on the same Wi-Fi can open it (port 8000 is allowed in ufw)
cd "$(dirname "$0")/../site" || exit 1
echo "open on your phone: http://$(ip -4 -o addr show wlan0 | awk '{print $4}' | cut -d/ -f1):8000"
exec python3 -m http.server 8000 --bind 0.0.0.0
