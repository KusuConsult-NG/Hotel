#!/usr/bin/env bash
# Docker production smoke test (REQ-045). Needs docker, node 22+ and openssl.
# Builds the repository Dockerfile, then checks, against real containers in NODE_ENV=production:
#   1. a weak JWT_SECRET makes the container refuse to start;
#   2. the container becomes healthy, serves the SPA and API, has no dev seed data,
#      and runs a full setup flow (property, room, guest, check-in, TV pairing, image upload);
#   3. after `docker restart` the data, media and device token survive on the volume;
#   3b. `npm run backup` in the running container, restore onto an empty volume, and the restored
#       container passes the same checks with the same JWT_SECRET; with a new one TVs must re-pair;
#   4. without DEFAULT_ADMIN_PASSWORD a one-time password is printed once and works;
#   5. docker-compose.yml refuses to render without JWT_SECRET.
# Writes JSON results and logs to OUT_DIR (default ./docker-smoke-out).
set -euo pipefail

cd "$(dirname "$0")/../.."
OUT_DIR="${OUT_DIR:-$PWD/docker-smoke-out}"
IMAGE="${IMAGE:-smart-hotel-tv:smoke}"
PORT="${SMOKE_PORT:-3301}"
mkdir -p "$OUT_DIR"
SUMMARY="$OUT_DIR/summary.txt"
: > "$SUMMARY"
fail=0
note() { echo "$1" | tee -a "$SUMMARY"; }
pass() { note "PASS $1"; }
bad() { note "FAIL $1"; fail=1; }

cleanup() {
  docker rm -f hotel-smoke hotel-smoke-otp hotel-smoke-weak hotel-smoke-restored >/dev/null 2>&1 || true
  docker volume rm hotel-smoke-data hotel-smoke-otp-data hotel-smoke-restore >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

wait_healthy() {
  local name="$1"
  for _ in $(seq 1 60); do
    local h
    h="$(docker inspect -f '{{.State.Health.Status}}' "$name" 2>/dev/null || echo missing)"
    [ "$h" = healthy ] && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = true ] || return 1
    sleep 2
  done
  return 1
}
health_log() { docker inspect -f '{{json .State.Health}}' "$1" 2>&1 | tee -a "$SUMMARY"; docker logs "$1" 2>&1 | tail -30; }

note "== build"
if [ "${SKIP_BUILD:-0}" = 1 ]; then
  note "SKIP build (SKIP_BUILD=1, using prebuilt $IMAGE)"
else
  docker build -t "$IMAGE" . > "$OUT_DIR/build.log" 2>&1 && pass "docker build" || { bad "docker build"; tail -50 "$OUT_DIR/build.log"; exit 1; }
fi
docker image inspect "$IMAGE" -f 'size={{.Size}} user={{.Config.User}} cmd={{.Config.Cmd}}' | tee -a "$SUMMARY"

note "== weak JWT_SECRET is refused"
set +e
docker run --name hotel-smoke-weak -e NODE_ENV=production -e JWT_SECRET=changeme -e DEFAULT_ADMIN_PASSWORD='Weak-Test-Strong-Pass-1!' "$IMAGE" > "$OUT_DIR/weak-secret.log" 2>&1
code=$?
set -e
if [ "$code" -ne 0 ] && grep -q "Refusing to start" "$OUT_DIR/weak-secret.log"; then pass "weak JWT_SECRET refused (exit $code)"; else bad "weak JWT_SECRET not refused (exit $code)"; fi

note "== production container"
ADMIN_PASSWORD="Smoke-$(openssl rand -hex 12)-Pass!"
docker volume create hotel-smoke-data >/dev/null
JWT_SECRET_LIVE="$(openssl rand -hex 32)"
docker run -d --name hotel-smoke -p "$PORT:3001" \
  -e NODE_ENV=production -e JWT_SECRET="$JWT_SECRET_LIVE" \
  -e DEFAULT_ADMIN_EMAIL=smoke-admin@example.test -e DEFAULT_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -v hotel-smoke-data:/app/data "$IMAGE" >/dev/null
if wait_healthy hotel-smoke; then pass "container healthy"; else bad "container never became healthy"; health_log hotel-smoke; exit 1; fi

export BASE="http://localhost:$PORT" ADMIN_EMAIL=smoke-admin@example.test ADMIN_PASSWORD STATE_FILE="$OUT_DIR/state.json"
PHASE=setup OUT="$OUT_DIR/setup.json" node tests/deploy/docker-smoke.mjs && pass "setup checks" || bad "setup checks"

note "== restart persistence"
docker restart hotel-smoke >/dev/null
if wait_healthy hotel-smoke; then pass "healthy after restart"; else bad "unhealthy after restart"; health_log hotel-smoke; fi
PHASE=verify OUT="$OUT_DIR/verify.json" node tests/deploy/docker-smoke.mjs && pass "persistence checks" || bad "persistence checks"
docker logs hotel-smoke > "$OUT_DIR/container.log" 2>&1

note "== backup and restore onto a fresh volume"
if docker exec hotel-smoke npm run --silent backup > "$OUT_DIR/backup.log" 2>&1; then
  bdir="$(sed -n 's/^Backup written: //p' "$OUT_DIR/backup.log" | head -1)"
  pass "backup taken in the running container ($(basename "$bdir"))"
  rm -rf "$OUT_DIR/backup-copy" && docker cp "hotel-smoke:$bdir" "$OUT_DIR/backup-copy" >/dev/null
  docker volume create hotel-smoke-restore >/dev/null
  if docker run --rm -v hotel-smoke-restore:/app/data -v "$OUT_DIR/backup-copy:/restore:ro" --entrypoint sh "$IMAGE" \
      -c 'npm run --silent restore -- /restore --verify-only && npm run --silent restore -- /restore' > "$OUT_DIR/restore.log" 2>&1; then
    pass "backup verified and restored onto an empty volume"
    docker stop hotel-smoke >/dev/null
    # Restore with the same JWT_SECRET: staff tokens and paired TVs carry on as before.
    docker run -d --name hotel-smoke-restored -p "$PORT:3001" -e NODE_ENV=production -e JWT_SECRET="$JWT_SECRET_LIVE" \
      -v hotel-smoke-restore:/app/data "$IMAGE" >/dev/null
    if wait_healthy hotel-smoke-restored; then
      PHASE=verify OUT="$OUT_DIR/verify-restored.json" node tests/deploy/docker-smoke.mjs && pass "restored container passes the persistence checks" || bad "restored container checks"
    else
      bad "restored container never became healthy"; health_log hotel-smoke-restored
    fi
    docker rm -f hotel-smoke-restored >/dev/null 2>&1 || true
    # Same backup with a different JWT_SECRET: data comes back, but every TV must be paired again
    # (device tokens are signed with the secret). Recorded so the restore guide can say so plainly.
    docker run -d --name hotel-smoke-restored -p "$PORT:3001" -e NODE_ENV=production -e JWT_SECRET="$(openssl rand -hex 32)" \
      -v hotel-smoke-restore:/app/data "$IMAGE" >/dev/null
    if wait_healthy hotel-smoke-restored; then
      dtok="$(node -e 'const s=require(process.argv[1]);process.stdout.write(s.deviceToken+" "+s.roomId)' "$STATE_FILE")"
      tv="$(curl -s -o /dev/null -w '%{http_code}' -H "x-device-token: ${dtok%% *}" "http://localhost:$PORT/api/tv/${dtok##* }")"
      login="$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
        -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}" "http://localhost:$PORT/api/auth/login")"
      if [ "$tv" = 401 ] && [ "$login" = 200 ]; then pass "new JWT_SECRET: staff sign in again (200), paired TVs must re-pair (401)"
      else bad "new JWT_SECRET: login $login, TV $tv (expected 200 and 401)"; fi
    else
      bad "restored container (new secret) never became healthy"; health_log hotel-smoke-restored
    fi
    docker rm -f hotel-smoke-restored >/dev/null 2>&1 || true
    docker start hotel-smoke >/dev/null
  else
    bad "restore failed"; cat "$OUT_DIR/restore.log"
  fi
else
  bad "backup failed"; cat "$OUT_DIR/backup.log"
fi

note "== one-time bootstrap password"
docker volume create hotel-smoke-otp-data >/dev/null
docker run -d --name hotel-smoke-otp -p "$((PORT + 1)):3001" -e NODE_ENV=production -e JWT_SECRET="$(openssl rand -hex 32)" \
  -v hotel-smoke-otp-data:/app/data "$IMAGE" >/dev/null
if wait_healthy hotel-smoke-otp; then
  otp="$(docker logs hotel-smoke-otp 2>&1 | sed -n 's/^ *password: *//p' | head -1)"
  status="$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    -d "{\"email\":\"admin@smarthoteltv.com\",\"password\":\"$otp\"}" "http://localhost:$((PORT + 1))/api/auth/login")"
  if [ -n "$otp" ] && [ "$status" = 200 ]; then pass "one-time password printed and accepted"; else bad "one-time password login returned $status"; fi
  docker restart hotel-smoke-otp >/dev/null
  wait_healthy hotel-smoke-otp || true
  if [ "$(docker logs hotel-smoke-otp 2>&1 | grep -c 'password:')" = 1 ]; then pass "one-time password printed only once"; else bad "one-time password printed again after restart"; fi
else
  bad "otp container never became healthy"; health_log hotel-smoke-otp
fi

note "== docker compose"
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  if JWT_SECRET="$(openssl rand -hex 32)" docker compose config > /dev/null 2> "$OUT_DIR/compose.log"; then pass "compose renders with JWT_SECRET"; else bad "compose config failed"; fi
  if env -u JWT_SECRET docker compose config > /dev/null 2>> "$OUT_DIR/compose.log"; then bad "compose renders without JWT_SECRET"; else pass "compose refuses without JWT_SECRET"; fi
else
  note "SKIP docker compose not installed"
fi

note "== result: $([ $fail = 0 ] && echo PASS || echo FAIL)"
exit $fail
