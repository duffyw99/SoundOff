# Infrastructure setup (M0-6): Google Cloud projects, guardrails, and secrets

**Issue:** M0-6 **Refs:** NFR-2, R8, Section 6.5 of `docs/requirements.md`
**Free-tier figures checked:** 2026-12-04. Prices and free tiers change, so re-check the linked pages
before relying on them.

> **Public repository.** Never put real project IDs, keys, secret values, or billing details in this file or
> anywhere in the repo. This document uses placeholders such as `<DEV_PROJECT_ID>`. Keep the real values
> in a private note, your local `.env`, or GitHub Actions *variables* (not committed files).

## Decisions

| Topic | Decision | Why |
| --- | --- | --- |
| Projects | Two: `dev` and `prod`, on one billing account | Firestore gives the free quota to only one database per project, so separate projects give each environment its own free database. |
| Region | `us-east1` (South Carolina) for Cloud Run, Firestore, and Artifact Registry | Closest to a Florida player base, and a lower-priced "Tier 1" Cloud Run region. Firestore location cannot be changed later. |
| Firestore | Standard edition, Native mode, the `(default)` database | The first database in a project gets the free quota. Named databases do not. |
| Budgets | Alerts-only budget on the billing account (spend-cap budget optional, see Part 2) | Alerts do not stop spending. They tell you early. |
| Credentials | No downloaded service-account JSON keys, ever | Deployments use Workload Identity Federation (M0-7). |
| Container scanning | Leave off | Enabling vulnerability scanning in Artifact Registry is billed separately. |

## What the free tiers cover

| Service | Free allowance | Scope | Fits SoundOff? |
| --- | --- | --- | --- |
| Cloud Run (request-based billing) | 180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests per month; 1 GiB North America egress | Per billing account, across projects | Yes, for 10 to 20 players with min instances 0 |
| Firestore (Standard) | 1 GiB stored; 50,000 reads, 20,000 writes, 20,000 deletes per day; 10 GiB egress per month | Per project, for one database | Yes |
| Secret Manager | 6 active secret versions, 10,000 access operations per month | Per billing account, across projects | Exactly at the limit with 3 secrets in each of 2 projects (see Part 6) |
| Cloud Scheduler | 3 jobs per month (paused jobs count) | Per billing account | Yes: one job in dev, one in prod |
| Artifact Registry | 0.5 GB storage per month | Per billing account, across projects | Probably a few cents at worst. Keep only recent images |

Sources: cloud.google.com/run/pricing, cloud.google.com/firestore/pricing,
cloud.google.com/secret-manager/pricing, cloud.google.com/scheduler/pricing,
cloud.google.com/artifact-registry/pricing.

Firestore daily quotas reset around midnight Pacific time.

## Checklist

### Part 1: Secure the account

- [ ] Turn on 2-Step Verification for the Google account that will own the billing account.
- [ ] Decide who is billing admin. Use your own account, or a dedicated Google account for this project.

### Part 2: Billing and budget alert (do this BEFORE enabling services)

- [x] Console: **Billing**. Create or choose the billing account, and add a payment method.
- [x] **Billing, Budgets & alerts, Create budget**
  - Name: `soundoff-monthly`
  - Scope: the whole billing account (all projects), all services
  - Budget type: specified amount, **monthly**, for example **$5**
  - Alert thresholds: actual spend at **50%**, **90%**, and **100%**. Optionally also forecasted spend at 100%. Keep the list short so alerts stay noticeable.
  - Notifications: email billing admins and users. Add a second email address you actually read.
- [x] Understand the limits: an alerts-only budget **does not cap or stop spending**. It also cannot be tested while spend is $0, so just confirm the recipients and thresholds in the console. Cost data can lag by many hours.
- [x] **Optional, to consider later:** Google offers *spend cap* budgets that pause usage of a chosen service in a chosen project when spending passes the budget. A cap is not instant and you stay responsible for overage, and pausing Cloud Run would take the app offline. Check the console to see which services it supports before deciding.

### Part 3: Create the projects

- [x] Project selector, **New project**: name `SoundOff Dev`, ID `soundoff-dev-<suffix>`. Billing account: the one above. Write the real ID in your private note.
- [ ] Repeat for `SoundOff Prod` with ID `soundoff-prod-<suffix>`.
- [x] Confirm both projects show the billing account (Billing, Account management).

### Part 4: Enable APIs (repeat in each project)

Easiest in **Cloud Shell** (the terminal icon at the top right of the console; nothing to install):

```sh
gcloud config set project <PROJECT_ID>
gcloud services enable \
  run.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  cloudscheduler.googleapis.com \
  artifactregistry.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  cloudresourcemanager.googleapis.com \
  youtube.googleapis.com
```

- [x] Dev project done
- [x] Prod project done
- [x] Do **not** enable Container Scanning or Cloud Build. GitHub Actions will build the images (M0-7).

### Part 5: Firestore (repeat in each project)

- [x] Console: **Firestore, Create database**
  - Edition: **Standard**; mode: **Native**
  - Database ID: `(default)` (do not create named databases: they get no free quota)
  - Location: **Region, `us-east1`**. This cannot be changed later.
  - Security rules: **Production mode** (locks out direct client access, which is what we want: only the server reads and writes)
- [x] Dev database created
- [x] Prod database created

### Part 6: Secret Manager (repeat in each project)

Secret values never go in chat, the repo, issues, or shell history. Generate them locally and paste straight into the console.

Generate a random value (PowerShell):

```powershell
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

- [x] Console: **Security, Secret Manager, Create secret** for each name below, with **automatic** replication.
  - `token-hash-pepper`: a generated random value
  - `token-signing-secret`: a different generated random value
  - `youtube-api-key`: the restricted YouTube Data API v3 key (see `docs/spikes/s2-embeddability.md`). Create a separate key in each project.
- [x] Use **different values** for dev and prod.
- [x] Count check: 3 secrets x 2 projects = 6 active versions, which is exactly the free allowance. Adding a new version (for example to rotate a secret) goes over until you **destroy** the old version. Disabled versions still count. Going over costs cents.
- [x] Do not grant access to anyone else yet.

### Part 7: Artifact Registry (repeat in each project)

```sh
gcloud artifacts repositories create soundoff \
  --repository-format=docker --location=us-east1 \
  --description="SoundOff container images"
```

- [x] Dev repository created
- [x] Prod repository created
- [x] Console: the repository, **Cleanup policies**, add **Keep most recent versions: 2**, and leave vulnerability scanning off. (Storage over 0.5 GB per billing account costs $0.10 per GB per month, so this matters little, but it keeps things tidy.)

### Part 8: Service accounts (repeat in each project)

Names only for now. Cloud Run invoker and deployer roles come in M0-7 and M0-8, once the service exists.

```sh
PROJECT=<PROJECT_ID>
gcloud iam service-accounts create soundoff-run       --display-name="SoundOff Cloud Run runtime"
gcloud iam service-accounts create soundoff-deployer  --display-name="SoundOff GitHub Actions deployer"
gcloud iam service-accounts create soundoff-scheduler --display-name="SoundOff Cloud Scheduler caller"

# The runtime account may use Firestore:
gcloud projects add-iam-policy-binding $PROJECT \
  --member="serviceAccount:soundoff-run@$PROJECT.iam.gserviceaccount.com" \
  --role="roles/datastore.user"

# ...and read only these three secrets:
for s in youtube-api-key token-hash-pepper token-signing-secret; do
  gcloud secrets add-iam-policy-binding $s \
    --member="serviceAccount:soundoff-run@$PROJECT.iam.gserviceaccount.com" \
    --role="roles/secretmanager.secretAccessor"
done
```

- [x] Dev service accounts and bindings done
- [x] Prod service accounts and bindings done
- [x] **Do not create or download any service-account keys.**

### Part 9: Cloud Run limits (completed in M0-7)

A service has to exist before it can be limited, so these happen at first deploy:

- [ ] Minimum instances **0**, maximum instances **2**
- [ ] Region `us-east1`, request-based billing (the default), runtime service account `soundoff-run`
- [ ] Secrets attached from Secret Manager, not baked into the image

### Part 10: Verify

- [ ] Budget exists, with the right scope, amount, thresholds, and recipients
- [ ] Both projects: the APIs listed in Part 4 are enabled (APIs & Services, Enabled APIs)
- [ ] Both projects: a Firestore `(default)` database in `us-east1`, Production mode
- [ ] Both projects: three secrets, each with exactly one enabled version
- [ ] Both projects: an Artifact Registry repo `soundoff` in `us-east1`, with the cleanup policy
- [ ] Both projects: the three service accounts exist, with no keys (IAM, Service accounts, Keys tab is empty)
- [ ] Nothing sensitive in the repo: `git status` clean, and `git grep -i "AIza"` finds nothing

## Record of resources (placeholders only)

| Item | Dev | Prod |
| --- | --- | --- |
| Project ID | `<DEV_PROJECT_ID>` | `<PROD_PROJECT_ID>` |
| Region | `us-east1` | `us-east1` |
| Firestore database | `(default)` | `(default)` |
| Artifact Registry repo | `soundoff` | `soundoff` |
| Cloud Run service | (M0-7) | (M0-7) |
| Scheduler job | (M0-8) | (M0-8) |

## Teardown

To stop all spending: delete each project (Console, IAM & Admin, Settings, **Shut down**). Google keeps a
deleted project recoverable for about 30 days. Delete the budget separately if you wish.
