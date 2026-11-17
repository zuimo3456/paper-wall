#!/usr/bin/env bash
set -euo pipefail
if [[ ! -t 0 ]]; then
  printf '%s\n' 'Open the server terminal to enter your own account details.' >&2
  exit 1
fi
read -r -p 'Your email address: ' owner_email
read -r -s -p 'New password (12–128 characters): ' owner_password
printf '\n'
read -r -s -p 'Repeat new password: ' owner_repeat
printf '\n'
release_dir=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
printf '%s\n' "$owner_email" "$owner_password" "$owner_repeat" | \
  sudo -n -u paper-wall /usr/local/bin/node --env-file=/etc/paper-wall/accounts.env \
  "$release_dir/accounts-server/provision-owner.ts"
