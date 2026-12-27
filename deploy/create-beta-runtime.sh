#!/usr/bin/env bash
# First-run private Beta isolated identities; no changes to formal app/database.
set -euo pipefail
umask 077
[[ $EUID == 0 ]] || exit 1
role=paper-wall-beta
db=paper_wall_beta
for p in /opt/paper-wall-beta /etc/paper-wall-beta /var/backups/paper-wall-beta; do [[ ! -e $p && ! -L $p ]] || { echo 'Existing Beta namespace; inspect before continuing.' >&2; exit 1; }; done
! getent passwd "$role" >/dev/null && ! getent group "$role" >/dev/null || { echo 'Existing service identity; stop.' >&2; exit 1; }
psql() { runuser -u postgres -- psql -X --no-password -h /var/run/postgresql -A -t -v ON_ERROR_STOP=1 "$@"; }
[[ -z $(psql -d postgres -c "SELECT datname FROM pg_database WHERE datname='paper_wall_beta'; SELECT rolname FROM pg_roles WHERE rolname='paper-wall-beta';") ]] || { echo 'Database identity is not free.' >&2; exit 1; }
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$role"
install -d -m 0755 /opt/paper-wall-beta /opt/paper-wall-beta/releases
install -d -m 0750 -o root -g "$role" /etc/paper-wall-beta
install -d -m 0700 /var/backups/paper-wall-beta
psql -d postgres -c 'CREATE ROLE "paper-wall-beta" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 6;'
psql -d postgres -c 'CREATE DATABASE paper_wall_beta OWNER "paper-wall-beta";'
psql -d postgres -c 'REVOKE ALL ON DATABASE paper_wall_beta FROM PUBLIC;'
psql -d paper_wall_beta -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC;'
identity=$(runuser -u "$role" -- psql -X --no-password -h /var/run/postgresql -U "$role" -d "$db" -A -t -c "SELECT current_user||':'||current_database();")
[[ $identity == 'paper-wall-beta:paper_wall_beta' ]] || { echo 'Peer identity mismatch.' >&2; exit 1; }
# Never access the formal database; only verify that its CONNECT privilege is denied.
[[ $(psql -d postgres -c "SELECT has_database_privilege('paper-wall-beta','paper_wall','CONNECT');") == f ]] || { echo 'Formal database access is unexpectedly granted; stop before service activation.' >&2; exit 1; }
owner=$(openssl rand -hex 16)
secret=$(openssl rand -hex 48)
printf '%s\n' 'NODE_ENV=production' 'ACCOUNTS_DEPLOYMENT_MODE=beta-private' 'ACCOUNTS_URL=https://beta.zhishangwall.cn' 'DATABASE_URL=postgresql://paper-wall-beta@localhost/paper_wall_beta?host=/var/run/postgresql' 'ACCOUNTS_MAIL_MODE=disabled' 'SES_DELIVERY_ENABLED=0' "BETA_OWNER_ID=$owner" "BETTER_AUTH_SECRET=$secret" 'ACCOUNTS_ICP_NUMBER=辽ICP备2026027770号-1' > /etc/paper-wall-beta/accounts.env
chmod 0640 /etc/paper-wall-beta/accounts.env; chown root:"$role" /etc/paper-wall-beta/accounts.env
printf '%s\n' 'private-beta-runtime-v1' > /opt/paper-wall-beta/.managed-beta
chmod 0644 /opt/paper-wall-beta/.managed-beta
printf '%s\n' 'BETA_RUNTIME_CREATED peer_isolated=true formal_db_connect=false credentials_generated_on_server=true'
