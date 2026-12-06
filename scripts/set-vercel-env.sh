#!/usr/bin/env bash
# Set Firebase + admin env vars on Vercel project rge-hub (prj_D9BYw5cc...).
# Token passed via env var, never echoed. Creates-or-updates each var for
# production/preview/development targets.
set -euo pipefail

VT="${VERCEL_TOKEN:?VERCEL_TOKEN not set}"
PROJECT="prj_D9BYw5cc7MCmj3aEpdQ5lgBZybNO"
API="https://api.vercel.com/v10/projects/${PROJECT}/env"

upsert() {
  local key="$1" value="$2"
  local body
  body=$(python3 -c "
import json, sys
print(json.dumps({
    'key': sys.argv[1],
    'value': sys.argv[2],
    'type': 'encrypted',
    'target': ['production', 'preview', 'development'],
}))
" "$key" "$value")
  # v10 upsert endpoint: PATCH with array of one config; needs upsert=true
  local resp
  resp=$(curl -s -X POST "${API}?upsert=true" \
    -H "Authorization: Bearer ${VT}" \
    -H "Content-Type: application/json" \
    -d "[${body}]")
  local ok
  ok=$(echo "$resp" | python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print('PARSE_ERROR'); raise SystemExit
if isinstance(d, dict) and d.get('error'):
    print('ERROR:' + str(d['error'].get('message', d['error'])))
elif isinstance(d, list):
    bad = [x for x in d if isinstance(x, dict) and x.get('error')]
    print('ERROR:' + str(bad) if bad else 'OK')
else:
    print('OK')
")
  echo "$key: $ok"
}

# Firebase (Google Sign-In) — public client identifiers
upsert NEXT_PUBLIC_FIREBASE_API_KEY "AIzaSyCAsP8q1i4yynFSF4Rl51d-lN3D0pXN1fw"
upsert NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN "email-rge.firebaseapp.com"
upsert NEXT_PUBLIC_FIREBASE_PROJECT_ID "email-rge"
upsert NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET "email-rge.firebasestorage.app"
upsert NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID "815147835852"
upsert NEXT_PUBLIC_FIREBASE_APP_ID "1:815147835852:web:da90273d9efc1294df3d69"

# Root admin (Google account that owns the platform)
upsert ADMIN_EMAIL "k77893301@gmail.com"

echo "--- final env key list ---"
curl -s -H "Authorization: Bearer ${VT}" \
  "https://api.vercel.com/v9/projects/${PROJECT}/env" | python3 -c "
import json, sys
d = json.load(sys.stdin)
for e in sorted(d.get('envs', []), key=lambda x: x['key']):
    print(' ', e['key'])
"
