#!/usr/bin/env bash
set -euo pipefail

for tmpl in /etc/asterisk/templates/*.conf.tmpl; do
  name="$(basename "$tmpl" .tmpl)"
  envsubst < "$tmpl" > "/etc/asterisk/$name"
  chown asterisk:asterisk "/etc/asterisk/$name"
done

exec "$@"
