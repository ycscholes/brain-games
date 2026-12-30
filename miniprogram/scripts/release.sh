#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

usage() {
  cat <<'USAGE'
Usage (from miniprogram/):
  bash scripts/release.sh build
  bash scripts/release.sh wechat VERSION DESCRIPTION
  TAPTAP_DEV_ID=... TAPTAP_APP_ID=... bash scripts/release.sh taptap

Run npm run verify before uploading. See the repository README for review and release.
USAGE
}

case "${1:-}" in
  build) [[ $# == 1 ]] || { usage >&2; exit 2; } ;;
  wechat)
    [[ $# == 3 && "$2" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && -n "$3" ]] || { usage >&2; exit 2; }
    wechat_cli=${WECHAT_DEVTOOLS_CLI:-/Applications/wechatwebdevtools.app/Contents/MacOS/cli}
    [[ -x "$wechat_cli" ]] || { echo "Set WECHAT_DEVTOOLS_CLI to the Developer Tools CLI path." >&2; exit 2; }
    ;;
  taptap)
    [[ $# == 1 ]] || { usage >&2; exit 2; }
    : "${TAPTAP_DEV_ID:?Set the TapTap developer ID}"
    : "${TAPTAP_APP_ID:?Set the TapTap app ID}"
    taptap_cli=${TAPTAP_CLI:-taptap-cli}
    command -v "$taptap_cli" >/dev/null
    ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "Commit tracked changes before building a release." >&2
  exit 1
fi
revision=$(git rev-parse --short HEAD)
echo "Building from Git commit $revision"

case "$1" in
  build)
    npm run build:weapp
    npm run build:taptap
    ;;
  wechat)
    npm run build:weapp
    "$wechat_cli" upload --project "$PWD" --version "$2" --desc "$3 ($revision)"
    ;;
  taptap)
    npm run build:taptap
    args=(upload-h5-package dist-taptap/brain-h5.zip --dev-id "$TAPTAP_DEV_ID"
      --app-id "$TAPTAP_APP_ID" --screen-orientation 1)
    "$taptap_cli" "${args[@]}" --dry-run
    "$taptap_cli" "${args[@]}" --idempotency-key "brain-games-h5-$(git rev-parse HEAD)" --yes
    ;;
esac
