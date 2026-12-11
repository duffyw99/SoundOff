# Deploying to Cloud Run (M0-7)

**Issue:** M0-7 **Refs:** NFR-2, NFR-11, Section 6.5 of `docs/requirements.md`
**Prerequisite:** the Google Cloud setup in `docs/infra.md` (Parts 1 to 8) is done for the dev project.

> **Public repository.** Real project IDs, project numbers, and account emails stay out of the repo.
> Placeholders below look like `<DEV_PROJECT_ID>`. The values the workflow needs are stored as GitHub
> **environment secrets**, which GitHub masks in the (public) workflow logs. They are identifiers, not
> credentials: **there is no Google key anywhere** in this setup.

## How it works

1. A push to `main` starts `.github/workflows/deploy.yml`. Pull requests and forks never run it.
2. GitHub gives the job a short-lived OIDC token. Google's Workload Identity Federation checks that the
   token comes from **this repository (by numeric ID) and the `main` branch**, then lets the job act as the
   `soundoff-deployer` service account for a few minutes.
3. The job builds the `Dockerfile` (web app plus a single-file server bundle), pushes the image to
   Artifact Registry, and deploys it to the `soundoff-dev` Cloud Run service with minimum instances 0,
   maximum 2, the `soundoff-run` runtime account, and the three secrets attached from Secret Manager.
4. The dev build includes the throwaway playback test page at `/spikes/s1-playback.html`.

Nothing here touches the prod project. Prod deployment comes later (Milestone 5 or 6).

## One-time setup (dev project)

> **Placeholder rule.** Before you press Enter on any command in this guide, scan it for `<` and `>`. Anything
> in angle brackets must be replaced with a real value. Google accepts a binding with a placeholder in it
> without complaint, but it matches nothing, and the failure appears later as a permission error.

> **Cloud Shell forgets shell variables** when a session times out or restarts. At the start of every session,
> re-run the `PROJECT=`, `PROJECT_NUMBER=`, and `REPO_ID=` lines, and `echo` each one to confirm it is not
> empty. A blank variable silently produces a wrong condition or a wrong member name. Use the **numeric**
> repository ID (from `api.github.com/repos/<OWNER>/<REPO>`, the top-level `"id"`), **not** the `owner` ID
> that appears further down the same page.

### 1. Collect values (keep them in a private note)

- `DEV_PROJECT_ID` and its project number (Console, project selector, or the command below)
- The repository's numeric ID. It is public information:
  `https://api.github.com/repos/<OWNER>/<REPO>` shows `"id"` near the top.

### 2. Create the Workload Identity pool and provider (Cloud Shell, dev project)

```sh
PROJECT=<DEV_PROJECT_ID>
REPO_ID=<NUMERIC_REPO_ID>
gcloud config set project $PROJECT
PROJECT_NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')

gcloud iam workload-identity-pools create github \
  --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc github-oidc \
  --location=global --workload-identity-pool=github \
  --display-name="GitHub OIDC" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository_id=='${REPO_ID}' && assertion.ref=='refs/heads/main'"
```

The attribute condition is the important safety control: tokens from any other repository, fork, or branch
are rejected before they can do anything. It uses the numeric repository ID, so a renamed or
re-created repository with the same name cannot impersonate this one.

**Check what Google actually stored.** Cloud Shell forgets shell variables when a session times out, and a
placeholder left in place or an empty `REPO_ID` produces a condition that rejects every token. Run:

```sh
gcloud config get-value project    # must be the DEV project
gcloud iam workload-identity-pools providers describe github-oidc \
  --location=global --workload-identity-pool=github --format='value(attributeCondition)'
```

It must print exactly (with your real numeric ID):

```
assertion.repository_id=='<NUMERIC_REPO_ID>' && assertion.ref=='refs/heads/main'
```

If it does not, fix it. Type the real values here rather than relying on shell variables:

```sh
gcloud iam workload-identity-pools providers update-oidc github-oidc \
  --location=global --workload-identity-pool=github \
  --attribute-condition="assertion.repository_id=='<NUMERIC_REPO_ID>' && assertion.ref=='refs/heads/main'"
```

Changes can take a minute or two to apply. Then re-run the failed workflow (Actions, the run, **Re-run all jobs**).

- [x] Pool and provider created

### 3. Let the repository act as the deployer account, and give it only what it needs

```sh
DEPLOYER="soundoff-deployer@${PROJECT}.iam.gserviceaccount.com"
RUNTIME="soundoff-run@${PROJECT}.iam.gserviceaccount.com"

# Only workflows from this repository (already limited to main by the provider) may use the deployer:
gcloud iam service-accounts add-iam-policy-binding $DEPLOYER \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository/duffyw99/SoundOff"

# Deploy Cloud Run services:
gcloud projects add-iam-policy-binding $PROJECT \
  --member="serviceAccount:${DEPLOYER}" --role="roles/run.developer"

# Push images to this one repository only:
gcloud artifacts repositories add-iam-policy-binding soundoff --location=us-east1 \
  --member="serviceAccount:${DEPLOYER}" --role="roles/artifactregistry.writer"

# Run the service as the runtime account (and nothing else):
gcloud iam service-accounts add-iam-policy-binding $RUNTIME \
  --member="serviceAccount:${DEPLOYER}" --role="roles/iam.serviceAccountUser"
```

**Verify the first binding** (the one that lets GitHub act as the deployer):

```sh
gcloud iam service-accounts get-iam-policy $DEPLOYER
gcloud iam workload-identity-pools describe github --location=global --format='value(name)'
```

The policy must contain `roles/iam.workloadIdentityUser` with a member that is the pool name printed by the
second command followed by `/attribute.repository/duffyw99/SoundOff`. Capitalization matters, and the project
part must be the project **number**, not the project ID. Also check that the `GCP_DEPLOY_SA` secret is exactly
the deployer's email address.

- [x] Four bindings applied

Do **not** grant `roles/owner` or `roles/editor` to the deployer.

### 4. Create the GitHub environment and secrets

In the repository: **Settings, Environments, New environment**, name it exactly `dev`.

- [x] Under **Deployment branches and tags**, choose **Selected branches and tags**, and add `main`.
- [x] Add three **environment secrets**:

| Secret | Value |
| --- | --- |
| `GCP_PROJECT_ID` | `<DEV_PROJECT_ID>` |
| `GCP_DEPLOY_SA` | `soundoff-deployer@<DEV_PROJECT_ID>.iam.gserviceaccount.com` |
| `GCP_WIF_PROVIDER` | the full provider name, printed by the command below |

```sh
gcloud iam workload-identity-pools providers describe github-oidc \
  --location=global --workload-identity-pool=github --format='value(name)'
# looks like: projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github/providers/github-oidc
```

### 5. First deploy

- [ ] Merge the PR that adds the Dockerfile and workflow. The push to `main` starts the deploy.
- [ ] Watch **Actions, Deploy (dev)**. The first run takes a few minutes.
- [ ] Expect a **warning** at the end ("service is not public yet"). That is normal: new Cloud Run
      services require authentication until you allow public access.

### 6. Make the dev service public (once)

The deployer deliberately cannot change access policy, so do this yourself in Cloud Shell:

```sh
gcloud run services add-iam-policy-binding soundoff-dev \
  --region=us-east1 --member="allUsers" --role="roles/run.invoker"
```

- [ ] Public access enabled. If this is refused with an organization-policy error, your account is inside
      an organization that forbids public services. Tell me and we will plan around it.

> **`<SERVICE_URL>` means the whole address, including `https://`,** with no trailing slash. For example
> `https://soundoff-dev-xxxx-ue.a.run.app`. Do not put another `https://` in front of it: a doubled scheme gives the
> error "The remote name could not be resolved: 'https'".

**Finding the service URL.** Any of these works:

1. **Console:** make sure the project picker shows the **dev** project, open **Cloud Run**, check that the
   **Region** filter is not hiding `us-east1`, and click **soundoff-dev**. The URL is at the top of the page.
2. **Cloud Shell:**

   ```sh
   gcloud run services describe soundoff-dev --region=us-east1 --project=<DEV_PROJECT_ID> --format='value(status.url)'
   ```

   If it says the service was not found, `gcloud run services list --project=<DEV_PROJECT_ID>` shows what exists.
   A service in a different project or region means the `GCP_PROJECT_ID` secret or the workflow's `REGION` is wrong.
3. **By pattern:** `https://soundoff-dev-<PROJECT_NUMBER>.us-east1.run.app`. This is derived from Cloud Run's
   naming pattern, so trust the console value if they differ.

The workflow deliberately does not print the URL into the (public) run log.

**Confirm access took effect:**

```sh
gcloud run services get-iam-policy soundoff-dev --region=us-east1 --project=<DEV_PROJECT_ID>
```

It must list `allUsers` with `roles/run.invoker`. The workflow's own smoke test runs **before** you do this
step, so its first-run "not public yet" warning is expected and does not mean the step failed.

## Verify

- [ ] `<SERVICE_URL>/api/health` returns `{"status":"ok"}`
- [ ] `<SERVICE_URL>/` shows the SoundOff placeholder page, with "Server: ok"
- [ ] A page refresh on a made-up path such as `/leagues/abc` still shows the app (single-page fallback)
- [ ] **Scaling:** Cloud Run, the service, **Revisions** shows minimum instances 0 and maximum 2.
      (CLI: `gcloud run services describe soundoff-dev --region=us-east1 --format="yaml(spec.template.metadata.annotations)"`
      shows `autoscaling.knative.dev/minScale` and `maxScale`.)
- [ ] **Secrets attached:** the revision's **Variables & Secrets** tab lists `YOUTUBE_API_KEY`,
      `TOKEN_HASH_PEPPER`, `TOKEN_SIGNING_SECRET` as secret references. (Their values are never shown.)
- [ ] **Logs:** Cloud Run, Logs shows entries with a severity and a message (`Server listening at ...`)
- [ ] **No long-lived credentials:** GitHub, Settings, Secrets shows only the three identifiers above, and
      the `soundoff-deployer` account has no keys (IAM, Service accounts, Keys is empty)
- [ ] **Branch safety:** from a throwaway branch, run the workflow manually (Actions, Run workflow). It must
      be blocked by the environment's branch rule or rejected at the authentication step.

### Cold start measurement

Wait about 15 to 20 minutes with **no requests of any kind** (a browser tab, a health check, or a manual curl
all count) so the instance scales to zero, then in PowerShell. If a command fails with a DNS or other error,
it never reached the service: ignore its timing and wait again before retrying, because any request that does
reach the service warms it.

```powershell
# Your full service URL (it already contains https://), followed by /api/health. The scheme must appear once.
# Example: $u = "https://soundoff-dev-xxxx-ue.a.run.app/api/health"
$u = "<SERVICE_URL>/api/health"
$u    # print it and check it before continuing
1..3 | ForEach-Object { (Measure-Command { Invoke-WebRequest $u -UseBasicParsing | Out-Null }).TotalMilliseconds }
```

The first number includes the cold start. Record all three below.

| Request | Time (ms) |
| --- | --- |
| 1 (cold) | 2333 |
| 2 | 79 |
| 3 | 57 |

Measured 2026-12-10 from a home connection in Florida to `us-east1`. The cold request took about 2.3 seconds, of
which roughly 100 to 120 ms is connection setup (DNS and TLS) on the client side, so the container itself needs
about 2.2 seconds to start and answer. Warm requests take 55 to 80 ms. Two earlier attempts looked like cold
starts but were not: one hit an instance that was still running (172 ms), and one failed before reaching the
service. Check instance starts in Cloud Logging, not just the first request time.

Once the scheduler job from `docs/scheduler.md` exists, it calls the service every 5 minutes, so an instance is
almost always warm and cold starts are limited to the first request after a deploy or an outage.

## Production-origin test for playback and embeds

The S1 and S2 spikes found that embeds failed from IP-address origins and worked from `localhost` and
GitHub Pages. This is the first test from the real deployed origin.

1. On desktop and on a phone, open `<SERVICE_URL>/spikes/s1-playback.html`.
2. Paste the links from `docs/spikes/s2-sample.txt` into the queue box, tap **Load queue**, and play through them.
3. Record which videos play and which fail (error 150 or other). **Any difference from the GitHub Pages
   results matters**, so report it.
4. This page is served over HTTPS, so the **Keep screen awake** option can now be tested on the phone:
   play a track and leave the phone untouched for 3 to 5 minutes. Record whether the screen stayed on and the
   music kept playing.

Add the results to `docs/spikes/s1-playback.md` and `docs/spikes/s2-embeddability.md`.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Auth step: `unauthorized_client`, "rejected by the attribute condition" | Google refused the token. A run on `main` from the right repository should pass, so the stored condition is usually wrong (empty or placeholder repository ID, wrong project, or a typo). Run the `describe` command in step 2, compare the condition with the repository's real numeric ID, and fix it with `update-oidc`. Also make sure the run was a push to `main`, not a manual run from another branch. If the condition is right, check that `GCP_WIF_PROVIDER` is the full provider name printed in step 4 and belongs to the same project. |
| `getAccessToken` denied (often during `docker push` or `gcloud auth`, after the Authenticate step succeeds) | The GitHub identity was accepted but may not act as the deployer account. Run the verify block under step 3. Typical causes: the `workloadIdentityUser` binding is missing or is on the wrong service account; the member still contains a placeholder such as `<OWNER>/<REPO>`, a project ID instead of the project number, or the wrong capitalization; the `GCP_DEPLOY_SA` secret names an account that does not exist; or a blank Cloud Shell variable produced a wrong member. Fix the binding, wait a minute or two, then re-run the failed job. |
| `docker push` denied | The `artifactregistry.writer` binding in step 3 is missing, or the repository is in another region or project. |
| Deploy: "Permission 'iam.serviceaccounts.actAs' denied" | The `serviceAccountUser` binding on the runtime account is missing. |
| Deploy: secret permission error | The runtime account `soundoff-run` needs `secretmanager.secretAccessor` on each of the three secrets (`docs/infra.md`, Part 8). If the message names the *deployer*, add `roles/secretmanager.viewer` to it. |
| Smoke test gets a Google-branded 404 for `/healthz`, with nothing in the request logs | Cloud Run reserves some paths ending in `z`, `/healthz` among them, and answers before the request reaches the container. The health check is `/api/health`. Test `/` too: if it loads, the service is fine. |
| Deploy succeeds but the URL returns 403 | Not public yet. Run step 6. |
| Revision fails to start | Open **Cloud Run, Logs** for the revision. A missing secret version or a typo in a secret name is the usual cause. |
| `npm ci` fails in the image build | A dependency conflict. Reproduce locally with `npm ci` and fix it in a PR. |

## Rollback and teardown

- **Roll back a bad deploy:** Cloud Run, the service, **Revisions**, choose an earlier revision, **Manage
  traffic**, send 100 percent to it.
- **Remove the dev deployment:** delete the Cloud Run service. Optionally delete the Workload Identity
  pool (`gcloud iam workload-identity-pools delete github --location=global`) and the
  environment secrets in GitHub.
