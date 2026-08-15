#!/usr/bin/env sh
set -eu

port="${1:-18080}"
while ss -ltnH "sport = :$port" 2>/dev/null | grep -q .; do
  port=$((port + 1))
done

echo "$port"
