#!/usr/bin/env bash
# Names the APKs of an EAS build after their processor type. EAS delivers a single APK as it is, and
# several as one .tar.gz.
# Usage: scripts/unpack-apks.sh <downloaded file> <name prefix> <output folder>
set -euo pipefail
file=$1 prefix=$2 out=$3
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

if gzip -t "$file" 2>/dev/null; then tar -xzf "$file" -C "$work"; else cp "$file" "$work/app.apk"; fi

count=0
while IFS= read -r apk; do
  # The processor types an APK is for are the folders in its lib/.
  abis=$(unzip -Z1 "$apk" 'lib/*' | cut -d/ -f2 | sort -u)
  case "$abis" in
    *$'\n'*) name="$prefix" ;;
    armeabi-v7a) name="$prefix-32bit" ;;
    *) name="$prefix" ;;
  esac
  if [ -e "$out/$name.apk" ]; then
    echo "Two APKs would both be called $name.apk" >&2
    exit 1
  fi
  cp "$apk" "$out/$name.apk"
  echo "$out/$name.apk ($(du -h "$apk" | cut -f1 | tr -d ' '), $(echo $abis))"
  count=$((count + 1))
done < <(find "$work" -name '*.apk')

if [ "$count" -eq 0 ]; then
  echo "No APK in $file" >&2
  exit 1
fi
