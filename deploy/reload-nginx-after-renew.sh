#!/usr/bin/env bash
# Candidate deploy hook: execute only after Certbot reports successful renewal.
set -euo pipefail
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
