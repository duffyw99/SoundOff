# YouTube API key runbook

Song links are checked on the server with the YouTube Data API (`videos.list`, 1 quota unit per
song). The key never leaves the server and is never committed. **Never paste it into chat, an issue,
a PR, or any file that is committed.**

## Where it lives

- Secret Manager secret `youtube-api-key` (created in `docs/infra.md`, part 6).
- The deploy workflow attaches it to Cloud Run as `YOUTUBE_API_KEY`.
- Locally it goes in your git-ignored `.env`. Without it, local development uses a fake provider.

## Check it is set up (no secret values shown)

```powershell
gcloud secrets versions list youtube-api-key --project <DEV_PROJECT_ID>
gcloud secrets get-iam-policy youtube-api-key --project <DEV_PROJECT_ID>
```

The first should show an enabled version. The second should list the Cloud Run runtime account with
`roles/secretmanager.secretAccessor`. In the Cloud console, under APIs & Services > Credentials,
the key's API restriction should be "YouTube Data API v3" only.

## When it is missing or broken

The server still starts. It logs a warning at startup, and every song lookup is refused with
"Song lookup is not set up on this server yet." If the daily quota (10,000 units, about 10,000 songs)
is used up, lookups say "Song lookup has reached its daily limit" and recover on their own after the
quota resets (midnight Pacific time). Other network or server trouble says "not available right now".

## Rotating the key

1. Create a new key restricted to the YouTube Data API v3.
2. Add it as a new version of `youtube-api-key` (`gcloud secrets versions add youtube-api-key --data-file=-`
   and type or pipe the value in; do not put it in a file you commit).
3. Deploy again (the secret is attached as `latest`), then delete the old key in the console.
