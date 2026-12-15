#!/usr/bin/env bash
set -euo pipefail

# Associate the new Elastic IP with the existing secondary ENI address first.
if [[ "$EUID" != 0 || "$#" != 2 ]]; then
  echo "Usage: sudo bash scripts/aws/set-student-origin.sh NEW_PUBLIC_IPV4 PRIVATE_IPV4" >&2
  exit 2
fi
ip=$1
private_ip=$2
nginx_config=${EDUFLOW_NGINX_CONFIG:?Set the Nginx site configuration path}
acme_root=${EDUFLOW_ACME_ROOT:?Set the ACME webroot}
cert_name=${EDUFLOW_CERT_NAME:?Set the certificate name}
certbot=${EDUFLOW_CERTBOT_BIN:-certbot}
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
python3 - "$ip" "$private_ip" "$nginx_config" "$work/nginx.conf" <<'PY'
import ipaddress
import re
import sys
from pathlib import Path

try:
    new_ip = ipaddress.IPv4Address(sys.argv[1])
    private_ip = ipaddress.IPv4Address(sys.argv[2])
except ipaddress.AddressValueError as error:
    raise SystemExit(str(error)) from error
if not new_ip.is_global:
    raise SystemExit("The HTTPS entry requires a public IPv4 address.")
if not private_ip.is_private or private_ip.is_unspecified:
    raise SystemExit("The HTTPS check requires a private IPv4 address.")
config = Path(sys.argv[3]).read_text()
names = set(re.findall(r"(?m)^\s*server_name ([0-9.]+);", config))
if len(names) != 1:
    raise SystemExit("Expected one existing student IPv4 server name.")
old_ip = names.pop()
config = re.sub(rf"(?m)^(\s*server_name ){re.escape(old_ip)};", rf"\g<1>{new_ip};", config)
updated = config.replace(f"https://{old_ip}", f"https://{new_ip}")
Path(sys.argv[4]).write_text(updated)
PY

"$certbot" certonly --non-interactive --agree-tos \
  --preferred-profile shortlived --webroot -w "$acme_root" \
  --ip-address "$ip" --cert-name "$cert_name"

cp -p "$nginx_config" "$work/previous.conf"
install -m 644 "$work/nginx.conf" "$nginx_config"
if ! nginx -t || ! systemctl reload nginx; then
  install -m 644 "$work/previous.conf" "$nginx_config"
  nginx -t && systemctl reload nginx
  exit 1
fi

curl --noproxy '*' --fail --silent --show-error --max-time 20 \
  --resolve "$ip:443:$private_ip" "https://$ip/login" >/dev/null
printf 'HTTPS active at https://%s/\n' "$ip"
