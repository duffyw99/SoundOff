# The scheduled tick (M0-8)

**Issue:** M0-8 **Refs:** FR-3.4, NFR-9, Section 6.1 of `docs/requirements.md`, risk R6

Cloud Scheduler calls `POST /internal/tick` on the dev service every 5 minutes. Later, that endpoint advances
due round phases and auto-submits saved ballots. For now it does one safe thing to prove the plumbing: it
counts ticks in Firestore (`system/tick`) exactly once per 5-minute slot.

> **Public repository.** Use placeholders such as `<DEV_PROJECT_ID>` and `<SERVICE_URL>` in anything you commit.

## How it is protected

1. The scheduler job runs as the `soundoff-scheduler` service account and sends a **Google-signed ID token**
   whose audience is the service URL.
2. The server checks, before reading the request body, that the token's signature, issuer and expiry are valid,
   that it was issued for this service's URL (`INTERNAL_TICK_AUDIENCE`), and that its verified email is the
   scheduler's account (`INTERNAL_TICK_CALLER`).
3. No token or a bad one gives **401**. A genuine token from the wrong account gives **403**. If the audience or
   caller is not configured the endpoint gives **503**: it fails closed. Responses never say why.
4. Duplicates are harmless. The scheduler can deliver a tick twice and two instances can receive it at once.
   The slot check runs inside a Firestore transaction, so only one request makes the change. Real round
   transitions will be guarded the same way.
5. `ALLOW_UNAUTHENTICATED_TICK=true` skips authentication for local testing only. The server refuses to start
   if it is set while `NODE_ENV` is anything other than `development`.

## One-time setup (dev)

### 1. Add the audience as a GitHub secret (before merging the M0-8 PR)

The deploy workflow passes `INTERNAL_TICK_AUDIENCE` and `INTERNAL_TICK_CALLER` to the service. The caller is
derived from the project ID. The audience is your service URL.

- [ ] Find the URL: `gcloud run services describe soundoff-dev --region=us-east1 --project=<DEV_PROJECT_ID> --format='value(status.url)'`
- [ ] In GitHub, **Settings, Environments, dev**, add the environment secret `TICK_AUDIENCE` set to that URL,
      with **no trailing slash and no path** (for example `https://soundoff-dev-xxxx-ue.a.run.app`).

### 2. Merge and deploy, then check the endpoint is closed

- [ ] Merge the PR. The push to `main` redeploys the service.
- [ ] In **Cloud Run, soundoff-dev, the latest revision, Variables & Secrets**, confirm `INTERNAL_TICK_AUDIENCE`
      and `INTERNAL_TICK_CALLER` are set.
- [ ] Call the endpoint without a token (PowerShell, using the real `curl.exe`):

```powershell
curl.exe -s -o NUL -w "%{http_code}`n" -X POST -d "" <SERVICE_URL>/internal/tick
```

It must print **401**. The `-d ""` matters: without a body, curl sends no `Content-Length` header and Google's
front end answers **411 Length Required** before the request reaches the app. A **503** means the two variables are
missing (step 1 or the deploy). A **404** or an HTML page means the new revision is not live yet.

### 3. Measure the cold start BEFORE creating the job

A job that fires every 5 minutes keeps an instance warm, so it hides cold starts. If you still owe the
cold-start numbers from `docs/deploy.md`, take them now (about 20 minutes with no requests, then the three
PowerShell requests). Afterwards, cold starts will be rare at essentially no cost, since idle instances are not
billed under request-based billing.

### 4. Create the scheduler job (Cloud Shell, dev project)

```sh
PROJECT=<DEV_PROJECT_ID>
SERVICE_URL=<SERVICE_URL>      # exactly the value of the TICK_AUDIENCE secret

gcloud scheduler jobs create http soundoff-tick \
  --project=$PROJECT --location=us-east1 \
  --schedule="*/5 * * * *" --time-zone="Etc/UTC" \
  --uri="$SERVICE_URL/internal/tick" --http-method=POST \
  --oidc-service-account-email="soundoff-scheduler@$PROJECT.iam.gserviceaccount.com" \
  --oidc-token-audience="$SERVICE_URL" \
  --attempt-deadline=60s
```

Do not add a message body or a content-type header: the server accepts what Cloud Scheduler sends by default.
The service is public, so the scheduler account needs no Cloud Run invoker role. If you later make the service
private, grant that account `roles/run.invoker`.

- [ ] Job created

### 5. Verify

```sh
gcloud scheduler jobs run soundoff-tick --location=us-east1 --project=$PROJECT
gcloud logging read 'resource.type="cloud_run_revision" AND jsonPayload.message="tick processed"' \
  --project=$PROJECT --limit=5 --freshness=1h --format='value(timestamp,jsonPayload.changed,jsonPayload.count)'
```

- [ ] The log shows `tick processed` with `changed` true on the first run
- [ ] Run the job again right away: the second line shows `changed` **false** (same 5-minute slot). That is
      idempotency working against real Firestore
- [ ] **Firestore, Data, `system`, `tick`** shows `count`, `slot` and `lastTickAt`
- [ ] After about 15 minutes the count has grown by roughly one per 5 minutes
- [ ] Unauthenticated and forged calls still give 401 (step 2's command)

## Results (dev, verified 2026-12-10)

Log lines for `tick processed` (time in UTC, `changed`, `count`), from the verification step:

| Time | changed | count | What it was |
| --- | --- | --- | --- |
| 02:44:41 | true | 1 | manual run |
| 02:45:05 | true | 2 | **scheduled** tick, new 5-minute window |
| 02:47:25 | false | 2 | manual re-run in the same window, ignored |
| 02:47:49 | false | 2 | manual re-run in the same window, ignored |
| 02:50:05 | true | 3 | **scheduled** tick, next window |

What this shows:

- Cloud Scheduler's real Google-signed token is accepted: the scheduled ticks only log if the audience, signature
  and service account all verified. The job did not hit the 411 problem.
- Idempotency holds against real Firestore: repeat deliveries in one window do not change the count, and each
  new window adds exactly one.
- The counter persists in Firestore (`system/tick`) across requests and instances.
- The job fires a few seconds after each 5-minute mark (Cloud Scheduler adds small jitter).

## Operating it

```sh
gcloud scheduler jobs pause  soundoff-tick --location=us-east1 --project=$PROJECT
gcloud scheduler jobs resume soundoff-tick --location=us-east1 --project=$PROJECT
gcloud scheduler jobs delete soundoff-tick --location=us-east1 --project=$PROJECT
```

Cloud Scheduler's free allowance is 3 jobs per billing account, and a paused job still counts. One job each for
dev and prod uses 2. At one request every 5 minutes the traffic is about 8,600 requests a month, far inside the
Cloud Run free tier.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| The job's logs show 401 | The token's audience does not match. `--oidc-token-audience`, the `TICK_AUDIENCE` secret and the revision's `INTERNAL_TICK_AUDIENCE` must be identical (same URL, no trailing slash). Redeploy after changing the secret. |
| The job's logs show 403 | The token is genuine but from another account. The job must run as `soundoff-scheduler@<DEV_PROJECT_ID>...`, which is what `INTERNAL_TICK_CALLER` expects. The server log line says which email it saw. |
| The job's logs show 503 | `INTERNAL_TICK_AUDIENCE` or `INTERNAL_TICK_CALLER` is empty on the revision. Set the secret and redeploy. |
| 500 from `/internal/tick` and Firestore errors in the log | The runtime account `soundoff-run` lacks `roles/datastore.user`, the Firestore database does not exist in this project, or Firestore is not enabled (`docs/infra.md`, Parts 4, 5 and 8). |
| `gcloud scheduler jobs create` is denied | Your account needs permission to act as the scheduler service account, and the Cloud Scheduler API must be enabled (`docs/infra.md`, Part 4). |
| The job runs but nothing appears in Logs | Check the log filter's project and time range, and that `jsonPayload.message` is searchable in the Logs Explorer. |
| 411 Length Required | Comes from Google's front end, not the app: a POST arrived with no `Content-Length`. For a manual `curl`, add `-d ""`. If the scheduler job itself gets a 411, update the job with `--message-body="{}"`. (The job as created in this guide has not hit this.) |
| 415 Unsupported Media Type | Should not happen: the route accepts any content type. If a header or body was added to the job, remove it. |
