#!/usr/bin/env bash
set -euo pipefail

# Run the installed command on the AWS host as its operator.
mode=${1:---stage}
catalog=${2:-}
if [[ "$mode" != --stage && "$mode" != --publish ]]; then
  echo "Usage: bash scripts/aws/deploy-student.sh [--stage|--publish] [PUBLISHED_CATALOG_DIRECTORY]" >&2
  exit 2
fi
if [[ "$EUID" == 0 ]]; then
  echo "Run as the AWS operator, using sudo only for installation." >&2
  exit 2
fi

root=/home/eduflow/workspace/EduFlow
webroot=/var/www/eduflow-student
release="student-$(date -u +%Y%m%d%H%M%S)-$(openssl rand -hex 4)"
work=$(mktemp -d)
trap 'sudo rm -rf -- "$work"' EXIT
chmod 755 "$work"
sudo chown eduflow "$work"
build_as_eduflow() {
  sudo -u eduflow env PATH="/opt/eduflow-raminga-trial/node/bin:$PATH" bash -c 'cd "$1"; shift; exec "$@"' bash "$root" "$@"
}
build_as_eduflow node_modules/.bin/tsc --noEmit
if [[ -n "$catalog" ]]; then
  catalog=$(realpath "$catalog")
  build_as_eduflow node scripts/aws/build-student.mjs "$work/build" "$release" "$catalog"
else
  build_as_eduflow node scripts/aws/build-student.mjs "$work/build" "$release"
fi

# The Vite base points to this entire release. Keep prior trees for open tabs.
build_as_eduflow rm -rf -- "$work/build/.vite"
build_as_eduflow find "$work/build" -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.css' \) -size +4k -exec brotli -q 6 -k {} +
# Stage on the same filesystem as the live assets and switch HTML last.
sudo install -d -m 755 "$webroot/assets"
staged=$(sudo mktemp -d "$webroot/.student-release.XXXXXXXX")
trap 'sudo rm -rf -- "$staged" "$work"' EXIT
sudo cp -R "$work/build/." "$staged/"
sudo chmod -R u=rwX,go=rX "$staged"
sudo mv -T "$staged" "$webroot/assets/$release"
echo "Staged $root at /assets/$release/index.html"

if [[ "$mode" == --publish ]]; then
  if [[ -n "$catalog" ]]; then
    sudo install -m 644 "$webroot/assets/$release/browser-offline.js" "$webroot/.browser-offline.$release"
    sudo mv -T "$webroot/.browser-offline.$release" "$webroot/browser-offline.js"
    sudo install -d -m 755 "$webroot/published"
    manifest=$(sudo mktemp "$webroot/published/.manifest.XXXXXXXX")
    sudo install -m 644 "$webroot/assets/$release/published/manifest.json" "$manifest"
    sudo mv -T "$manifest" "$webroot/published/manifest.json"
  fi
  candidate=$(sudo mktemp "$webroot/.student-index.XXXXXXXX")
  sudo install -m 644 "$webroot/assets/$release/index.html" "$candidate"
  sudo mv -T "$candidate" "$webroot/index.html"
  echo "Published $release."
fi
