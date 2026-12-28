#!/usr/bin/env bash
set -eu
profile=$(mktemp -d)
export XDG_DATA_HOME="$profile/data" XDG_CONFIG_HOME="$profile/config" XDG_CACHE_HOME="$profile/cache"
echo "Isolated profile $profile"
start=$SECONDS
npm run tauri dev 2>&1 | grep --line-buffered -E 'Finished .*profile|Running .*target/debug|native_sql=|^error\[E[0-9]+\]' | cut -c1-140 &
while kill -0 $! 2>/dev/null; do
 echo "elapsed=$((SECONDS-start))"
 ps -u "$USER" -o pid,etimes,rss,%cpu,comm | awk '$5~/^(flashki|WebKit)/'
 grep -E '^Swap(Free|Total)' /proc/meminfo
 sleep 2
done
