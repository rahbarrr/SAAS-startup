#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."

qa_docker_socket="${FIELDTRACK_QA_DOCKER_SOCKET:-$HOME/.colima/fieldtrack-qa/docker.sock}"
[[ -S "$qa_docker_socket" ]] || {
  echo "Start the dedicated local FieldTrack Colima profile first." >&2
  exit 1
}
export DOCKER_HOST="unix://$qa_docker_socket"
qa_dir=$(mktemp -d /tmp/fieldtrack-supabase.XXXXXX)
mkdir "$qa_dir/supabase"
cp -R supabase/migrations supabase/seed.sql "$qa_dir/supabase/"
cat > "$qa_dir/supabase/config.toml" <<'CONFIG'
project_id = "fieldtrack-redesign-local"
[api]
port = 55421
[db]
port = 55422
shadow_port = 55420
major_version = 17
[db.seed]
enabled = true
sql_paths = ["./seed.sql"]
[studio]
enabled = false
[auth]
site_url = "http://127.0.0.1:3102"
[auth.email]
enable_confirmations = false
[local_smtp]
port = 55424
[storage]
enabled = true
CONFIG

qa_network=fieldtrack-redesign-loopback
docker network inspect "$qa_network" >/dev/null 2>&1 ||
  docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$qa_network" >/dev/null
[[ "$(docker network inspect --format '{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}' "$qa_network")" == 127.0.0.1 ]] || {
  echo "The QA Docker network must bind to loopback." >&2
  exit 1
}
printf 'Disposable workdir: %s\n' "$qa_dir"
npx --yes supabase@3.4.0 start --workdir "$qa_dir" --network-id "$qa_network" \
  -x realtime,imgproxy,studio,edge-runtime,logflare,vector,supavisor,postgres-meta > "$qa_dir/start.log" 2>&1
docker exec -i supabase_db_fieldtrack-redesign-local psql -X -U postgres -d postgres \
  -v ON_ERROR_STOP=1 < tools/redesign-qa/fixtures.sql
npx --yes supabase@3.4.0 status --workdir "$qa_dir" -o json > "$qa_dir/status.json"
node tools/redesign-qa/configure.cjs "$qa_dir"
