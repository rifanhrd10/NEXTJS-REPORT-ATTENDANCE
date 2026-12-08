#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
base=/www/wwwroot/hris.bayaro.id
export PATH="$base/.local-node/bin:/usr/local/bin:/usr/bin:/bin"
export PM2_HOME=/home/ubuntu/.pm2
command=${SSH_ORIGINAL_COMMAND:-${1:-}}
[[ $command =~ ^deploy\ ([0-9a-f]{40})$ ]] || { echo 'Expected deploy <commit SHA>' >&2; exit 2; }
sha=${BASH_REMATCH[1]}
exec 9>"$base/deploy.lock"
flock -n 9 || { echo 'Another deployment is active' >&2; exit 1; }
mkdir -p "$base/releases" "$base/backups" "$base/shared"
release=$(mktemp -d "$base/releases/$sha.XXXXXX")
archive=$(mktemp "$base/shared/upload.XXXXXX")
trap 'rm -f "$archive"' EXIT
cat >"$archive"
tar -xzf "$archive" -C "$release" --no-same-owner
[[ $(cat "$release/REVISION") == "$sha" ]]
test -f "$release/dist/server/index.js"
test -d "$base/shared/state/v3/d1"
previous=$(readlink -f "$base/current")
backup="$base/backups/$(date -u +%Y%m%dT%H%M%SZ)-$sha.tar.gz"
stopped=false
backed_up=false
rollback() {
    status=$?
    trap - ERR
    if $stopped; then
        pm2 stop hris-attendance || true
        if $backed_up; then
            mv "$base/shared/state" "$base/shared/failed-state-$(date +%s)"
            tar -xzf "$backup" -C "$base/shared"
        fi
        ln -sfn "$previous" "$base/current.next"
        mv -Tf "$base/current.next" "$base/current"
        pm2 restart "$base/ecosystem.config.cjs" --update-env || true
    fi
    echo "Deployment failed; previous release restored. Backup: $backup" >&2
    exit "$status"
}
trap rollback ERR
pm2 stop hris-attendance
stopped=true
tar -czf "$backup" -C "$base/shared" state
backed_up=true
python3 "$release/deploy/migrate.py" "$base/shared/state" "$release/drizzle"
if [[ -f "$base/shared/.dev.vars" ]]; then
    ln -s "$base/shared/.dev.vars" "$release/dist/server/.dev.vars"
fi
ln -sfn "$release" "$base/current.next"
mv -Tf "$base/current.next" "$base/current"
pm2 restart "$base/ecosystem.config.cjs" --update-env
healthy=false
for attempt in {1..20}; do
    if curl --fail --silent --max-time 3 http://127.0.0.1:3003/api/health | python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"] is True' 2>/dev/null; then
        healthy=true
        break
    fi
    sleep 2
done
$healthy
pm2 save
trap - ERR
printf 'DEPLOYED %s\n' "$sha"
