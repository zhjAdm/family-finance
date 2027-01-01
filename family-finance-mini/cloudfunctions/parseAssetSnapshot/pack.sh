#!/bin/sh
set -eu

if [ "$#" -ne 1 ] || [ "${1#/}" = "$1" ]; then
  echo "Usage: sh pack.sh /absolute/path/parseAssetSnapshot.zip" >&2
  exit 1
fi

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
services_dir="$source_dir/../../../family-finance-server/src/services"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT

cp "$source_dir/index.js" "$source_dir/package.json" "$build_dir/"
cp "$services_dir/savings-validation.js" "$services_dir/linked-snapshot-draft.js" \
  "$services_dir/monthly-model-drafts.js" "$build_dir/"
cd "$build_dir"
zip -q "$1" index.js package.json savings-validation.js linked-snapshot-draft.js monthly-model-drafts.js
