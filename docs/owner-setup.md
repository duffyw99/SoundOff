# Creating the app owner (one-time setup)

**Refs:** FR-1.12, M1-5

The app starts with no accounts. The first account, the **app owner**, is made once, using a setup code that
only you know. The code lives in Secret Manager, never in the repository.

> **Do this before merging the pull request that adds join approval.** The deploy workflow now attaches a
> secret named `owner-setup-token`. If it does not exist, the deploy fails with a "secret not found" error.

> **Public repository.** Never paste the setup code, a recovery link, or a project ID into chat, issues, or commits.

## 1. Make the setup code

Generate a random value locally. PowerShell:

```powershell
$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

Copy it somewhere private for the next step. It must be at least 16 characters.

## 2. Store it in Secret Manager (dev project)

- [ ] Console: **Security, Secret Manager, Create secret**
  - Name: `owner-setup-token`
  - Secret value: the code from step 1
  - Replication: automatic
- [ ] Create it in the **prod** project too when prod is set up (later).

Cost note: this is a fourth secret in dev. The free tier covers 6 active secret versions per billing account, so
dev plus prod will be one over, which costs a few cents a month.

## 3. Let the app read it (Cloud Shell, dev project)

```sh
PROJECT=<DEV_PROJECT_ID>
gcloud secrets add-iam-policy-binding owner-setup-token --project=$PROJECT \
  --member="serviceAccount:soundoff-run@$PROJECT.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

Check the placeholder rule: `<DEV_PROJECT_ID>` must be replaced with the real project ID before you press Enter.

- [ ] Binding added

## 4. Deploy

Merge the pull request. The deploy attaches the secret as the `OWNER_SETUP_TOKEN` environment variable.

- [ ] In **Cloud Run, soundoff-dev, the latest revision, Variables & Secrets**, `OWNER_SETUP_TOKEN` is listed as a secret reference

## 5. Create the owner

The setup screen arrives with the web screens (M1-12). Open `<SERVICE_URL>/setup` in the browser you will use as
the admin, enter the setup code and your display name, and **save the recovery link it shows once**. It is the only
way back into the account if you lose the browser's cookie.

- [ ] Owner created and recovery link stored somewhere safe

After the owner exists, `/api/setup` refuses to run again, even with the right code (HTTP 409).

## 6. Optionally switch setup off completely

Disable the secret version so the endpoint disappears on the next deploy:

```sh
gcloud secrets versions disable 1 --secret=owner-setup-token --project=$PROJECT
```

Later you can also remove the `OWNER_SETUP_TOKEN` line from `deploy.yml`.

## If you lose access to the owner account

1. Use the recovery link on a new browser. This is the normal route.
2. If the recovery link is lost too: in **Firestore, Data**, delete the single document `app/config`, re-enable the
   secret version, and run setup again. The old owner account remains as an ordinary user, and the new one
   becomes the app owner. Leagues are unaffected.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Deploy fails: secret `owner-setup-token` not found | Step 2 was skipped, or it was created in a different project. |
| Deploy or revision fails: permission denied on the secret | Step 3's binding is missing, or the `PROJECT` variable was blank. |
| `/api/setup` answers 404 | No setup code reached the server: the variable is empty, a placeholder, or the secret version is disabled. |
| `/api/setup` answers 401 | The code is wrong. Copy it again without spaces. |
| `/api/setup` answers 409 | The owner already exists. Use the recovery link. |
| `/api/setup` answers 429 | Too many attempts from one address. Wait a minute. |
