#!/bin/sh
# Собирает приложение и выкладывает dist/ в ветку gh-pages (её раздаёт GitHub Pages).
set -e
cd "$(dirname "$0")"
node build.mjs
REMOTE=$(git -C .. remote get-url origin)
REV=$(git -C .. rev-parse --short HEAD)
TMP=$(mktemp -d)
cp -R ../dist/. "$TMP"/
cd "$TMP"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD/.." log -1 --format=%an)" -c user.email="$(git -C "$OLDPWD/.." log -1 --format=%ae)" \
  commit -q -m "Сборка $REV" -m "Co-authored-by: Perplexity <noreply@perplexity.ai>"
git push -q -f "$REMOTE" gh-pages
cd /
rm -rf "$TMP"
echo "Опубликовано: сборка $REV"
