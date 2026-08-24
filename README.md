# supabase-free-tier-keepalive-agent

Supabase pauses free-tier projects after roughly a week without database
activity. This runs one `select` against a single table once a day to keep the
project awake, and reports the outcome of the last attempt at `/health` so an
uptime monitor can tell you when it stops working.

A failed fetch retries on a short interval until it succeeds, then returns to
the daily schedule. Each run is offset by a random amount so the request doesn't
land on the same second every day.

## Configuration

Copy `.env.example` to `.env` and set the first three. The rest have defaults.

| Variable | Default | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | | Anon key, not the service role key |
| `SUPABASE_TABLE_NAME` | | Table to read |
| `PORT` | `3000` | Port the health endpoint listens on |
| `FETCH_TIME` | `03:00` | Daily run time as `HH:MM`, 24-hour |
| `FETCH_JITTER_MINUTES` | `15` | Random ± offset around `FETCH_TIME`, capped at 29 |
| `RETRY_INTERVAL_MINUTES` | `15` | Wait between attempts after a failure |
| `TZ` | `UTC` | Timezone `FETCH_TIME` is interpreted in |

`FETCH_TIME` uses container-local time, which is UTC unless you set `TZ`. The
startup log prints the timezone it resolved, so check there if runs land at an
unexpected hour.

The table has to be readable by the `anon` role. With RLS enabled and no select
policy for `anon`, every fetch fails. Confirm before deploying:

```
curl "$SUPABASE_URL/rest/v1/$SUPABASE_TABLE_NAME?select=*&limit=1" \
  -H "apikey: $SUPABASE_ANON_KEY"
```

## Running

```
docker compose up -d --build
```

It fetches once on startup and then daily. `Fetched data:` followed by
`Next scheduled fetch at ...` in the logs means it's working.

`/health` returns 200 if the last fetch succeeded and 500 if it didn't, so point
Uptime Kuma at `http://<host>:3000/health`. The endpoint is unauthenticated. It
only ever returns `OK` or `Error`, but if the host is internet-facing, bind it to
`127.0.0.1:3000:3000` or drop the port mapping and reach it over the Docker
network instead.
