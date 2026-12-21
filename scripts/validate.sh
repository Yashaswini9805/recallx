#!/usr/bin/env bash
set -euo pipefail

echo "Checking Lambda JavaScript syntax..."
while IFS= read -r file; do
  node --check "$file"
done < <(find lambdas -type f -name '*.mjs' | sort)

echo "Checking frontend inline JavaScript syntax..."
tmp_file="$(mktemp --suffix=.js)"
trap 'rm -f "$tmp_file"' EXIT
awk '/<script>/{inside=1; next} /<\/script>/{inside=0} inside' frontend/index.html > "$tmp_file"
node --check "$tmp_file"

echo "Checking Lambda package manifests..."
for file in lambdas/*/package.json; do
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$file"
done

echo "Running unit tests..."
npm test

echo "Static checks and unit tests passed. This does not replace SAM validation or AWS integration tests."
