d=/home/claude/qa/h3/home/.config/autostart; mkdir -p "$d"; rm -f "$d"/*
w() { printf '[Desktop Entry]\nType=Application\nName=%s\nExec=%s\n%s' "$2" "$3" "$4" > "$d/$1.desktop"; }
w spotify Spotify "/home/claude/qa/h3/home/apps/sync --minimized" ""
w discord Discord "/home/claude/qa/h3/home/apps/sync --start-minimized" ""
w onedrive OneDrive "/home/claude/qa/h3/home/apps/sync /background" ""
w steam Steam "/home/claude/qa/h3/home/apps/sync -silent" "Hidden=true
"
w oldtool "Old printer tool" "/opt/printer-tool/tray.exe" ""
