#!/usr/bin/env bash
# Only the existing dedicated Beta service. Stage with registration paused,
# verify through HTTPS, then open the 49 remaining seats in a separate step.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 ]]
base=/opt/paper-wall-beta
envfile=/etc/paper-wall-beta/accounts.env
unit=paper-wall-beta.service
domain=beta.zhishangwall.cn
cd "$base"
[[ -L current && -f "$envfile" ]]
grep -qx "ACCOUNTS_URL=https://$domain" "$envfile"
grep -qx 'ACCOUNTS_MAIL_MODE=disabled' "$envfile"
grep -qx 'DATABASE_URL=postgresql://paper-wall-beta@localhost/paper_wall_beta?host=/var/run/postgresql' "$envfile"
[[ $(systemctl show -p User --value "$unit") == paper-wall-beta ]]
db(){ runuser -u postgres -- psql -XqAtv ON_ERROR_STOP=1 -d paper_wall_beta "$@"; }
check(){
  curl -fsS --max-time 8 --resolve "$domain:443:127.0.0.1" "https://$domain/api/runtime" |
    python3 -c 'import sys,json
r=json.load(sys.stdin)
assert r["stage"]=="beta-community" and r["emailMode"]=="disabled"
assert r["beta"]==dict(community=True,limit=50,paused=True,remaining=49)'
}
if [[ $1 == open ]]; then
  grep -qx 'ACCOUNTS_DEPLOYMENT_MODE=beta-community' "$envfile"
  check
  db <<'SQL'
  BEGIN;
  SELECT pg_advisory_xact_lock(200,50);
  DO $$BEGIN
    IF (SELECT count(*) FROM "user")<>1 OR NOT EXISTS (
      SELECT 1 FROM beta_control c JOIN beta_seats s ON s.user_id=c.owner_id WHERE c.paused
    ) THEN RAISE EXCEPTION 'Owner or seat state changed'; END IF;
    UPDATE beta_control SET paused=false,revision=revision+1;
    INSERT INTO beta_events(actor,action) SELECT owner_id,'开放反馈内测注册（共 50 个账号）' FROM beta_control;
  END$$;
  COMMIT;
SQL
  echo BETA_OPEN
  exit
fi
[[ $1 == stage && -f $2 && $3 =~ ^[0-9a-f]{64}$ ]]
grep -qx 'ACCOUNTS_DEPLOYMENT_MODE=beta-private' "$envfile"
old=$(readlink -f current)
[[ "$old" == "$base"/releases/* && -d "$old/node_modules" ]]
[[ $(db -c 'SELECT count(*) FROM "user"') == 1 ]]
[[ $(db -c 'SELECT count(*) FROM beta_control WHERE owner_id IS NOT NULL AND paused') == 1 ]]
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup=/var/backups/paper-wall-beta/feedback-$stamp
new="$base/releases/feedback-$stamp"
mkdir -m 700 "$backup"
install -m 600 "$2" "$backup/release.tar.gz"
echo "$3  $backup/release.tar.gz" | sha256sum -c -
cp -p "$envfile" "$backup/accounts.env"
printf '%s\n' "$old" > "$backup/previous"
mkdir -m 755 "$new"
tar --no-same-owner -xzf "$backup/release.tar.gz" -C "$new"
python3 - "$new" "$old" <<'PY'
from pathlib import Path
import sys,hashlib,json
n,o=map(Path,sys.argv[1:])
manifest=json.loads((n/"manifest.json").read_text())
assert manifest["mode"]=="beta-community" and manifest["version"]=="0.2.2"
for entry in manifest["files"]:
    path=n/entry["name"]
    assert path.resolve().is_relative_to(n) and not path.is_symlink()
    assert hashlib.sha256(path.read_bytes()).hexdigest()==entry["sha256"]
lock=lambda p:json.loads((p/"package-lock.json").read_text())["packages"]
a,b=lock(n),lock(o)
assert {k:v.get("version") for k,v in a.items() if k}=={k:v.get("version") for k,v in b.items() if k}
PY
cp -a "$old/node_modules" "$new/"
chown -R root:paper-wall-beta "$new"
chmod -R u=rwX,g=rX,o= "$new"
runuser -u paper-wall-beta -- /usr/local/bin/node --check "$new/accounts-server/beta-private-server.ts"
runuser -u postgres -- pg_dump -Fc -d paper_wall_beta > "$backup/beta.dump"
pg_restore --list "$backup/beta.dump" > "$backup/contents"
grep -q 'TABLE DATA public beta_seats' "$backup/contents"
sha256sum "$backup/beta.dump" > "$backup/dump.sha256"
sha256sum -c "$backup/dump.sha256"
echo "Backup verified: $backup"
swap(){ ln -s "$1" "$base/link-$stamp" && mv -Tf "$base/link-$stamp" "$base/current"; }
rollback(){
  trap - ERR
  cp -p "$backup/accounts.env" "$envfile"
  swap "$old"
  systemctl restart "$unit"
  echo 'Reverted application and configuration. Database retained.'
  exit 1
}
trap rollback ERR
sed -i 's/^ACCOUNTS_DEPLOYMENT_MODE=beta-private$/ACCOUNTS_DEPLOYMENT_MODE=beta-community/' "$envfile"
swap "$new"
systemctl restart "$unit"
for attempt in {1..25}; do
  if check 2>/dev/null; then
    echo BETA_STAGED_PAUSED
    exit 0
  fi
  sleep 1
done
rollback
