#!/usr/bin/env bash
# Candidate: local backup only; an encrypted off-server copy is a separate gate.
set -euo pipefail
umask 077
if [[ ${EUID} -ne 0 ]]; then
  printf '%s\n' 'Run this backup as root (uses the local postgres peer account).' >&2
  exit 1
fi
backup_dir=/var/backups/paper-wall
install -d -m 700 "$backup_dir"
backup_stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup_file="$backup_dir/paper_wall-$backup_stamp-$$.dump"
backup_temporary="$backup_file.part"
trap 'rm -f -- "$backup_temporary"' EXIT
runuser -u postgres -- pg_dump --format=custom --no-owner --no-acl paper_wall > "$backup_temporary"
pg_restore --list "$backup_temporary" > /dev/null
mv -- "$backup_temporary" "$backup_file"
sha256sum "$backup_file" > "$backup_file.sha256"
printf '%s\n' "Local backup created: $backup_file"
# No automatic deletion: retention and off-server storage must be approved first.
