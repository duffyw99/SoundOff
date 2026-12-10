# Spike S2: Embeddability and metadata via `videos.list`

**Issue:** M0-5 (#6) **Refs:** FR-5.2, FR-5.3, FR-5.9, NFR-4, R2, R3
**Status:** first run (12 videos), HTTPS cross-check and deployed-origin check done; the flag matched playback. More varied samples still needed.

## Goal

Measure how often typical song picks would be accepted or rejected, confirm the quota cost, and check
that the API's `embeddable` flag matches what really happens in the player.

## What was built

| Piece | Where | Purpose |
| --- | --- | --- |
| Link parser | `shared/src/youtube.ts` | Turns a pasted link into a video ID (FR-5.1). |
| Video assessment | `shared/src/youtubeVideo.ts` | Decides if a video is playable: embeddable, not private, not live, within the length limit, region rules (FR-5.3, FR-5.9). |
| API client | `server/src/youtube/videosApi.ts` | Calls `videos.list` in batches of up to 50 IDs. One request costs about 1 quota unit, however many IDs it holds. |
| Report script | `server/src/spikes/s2-embeddability.ts` | Reads a list of links and prints a Markdown table of results. |

The assessment rules are the same ones the app will use at submission time (Milestone 2).

## Creating the API key

The key is a secret. **Never paste it into chat, an issue, a PR, or a file that is committed.**

1. In the Google Cloud console, pick the project you made for M0-6 (or create one).
2. Go to **APIs & Services, Library**, find **YouTube Data API v3**, and click **Enable**.
3. Go to **APIs & Services, Credentials, Create credentials, API key**.
4. Click the new key, then **Edit**. Under **API restrictions**, choose **Restrict key** and select only
   **YouTube Data API v3**. Under **Application restrictions**, leave **None** for this local spike
   (a key restricted to websites will not work from a script). Save.
5. Copy `.env.example` to `.env` in the repository root (it is git-ignored) and set
   `YOUTUBE_API_KEY=` to your key. Check with `git status` that `.env` does not appear.

The YouTube Data API has a free daily quota (10,000 units by default, verify in the console). This spike
uses a handful of units.

## Running it

1. Edit `docs/spikes/s2-sample.txt`. Add about 30 links, varied as the comments suggest. Paste links
   from the YouTube or YouTube Music share sheet, the same way friends will.
2. From the repository root:

```sh
npm run spike:s2 -w server -- docs/spikes/s2-sample.txt --region US --max-duration 600 --out docs/spikes/s2-results.md
```

- `--region` is the viewer's two-letter country code. Use yours, then try a friend's if they live
  elsewhere. Leave it out to see regional restrictions as warnings only.
- `--max-duration` is the length limit in seconds (FR-5.9 proposes 600).
- `--out` also saves the report. It lists only public video metadata, so it is safe to commit.

If something is wrong the script says why (missing key, rejected key, quota exceeded, access denied).

## Cross-check against real playback

The API flag is only useful if it matches the player. Using the S1 page on the HTTPS (GitHub Pages) URL:

1. Paste about 5 links the report marked **BLOCKED: not-embeddable** into the queue. Do they fail?
2. Paste about 5 links marked **OK**, including any with warnings. Do they play?
3. Note any mismatch (a video the API says is fine that fails, or the reverse). That decides whether we
   also need the playback-time skip as a safety net (we already plan it).

## Results

### First run (12 videos, region US, max duration 600s)

| Measure | Value |
| --- | --- |
| Videos checked | 12 (the control, five well-known music videos, six "Topic" uploads) |
| Playable by API flags | 11 of 12 (92%) |
| Blocked, by reason | too-long: 1 (the 22-minute control talk, as intended) |
| Warnings | none (US is inside every regional allow-list) |
| Quota used | 1 request, about 1 unit |
| API flag matched real playback | **Yes on an HTTPS origin (12 of 12).** No on LAN-IP origins. See below. |

Observations:

- Every video was `embeddable: true`. Despacito, the Topic uploads and Bohemian Rhapsody carry regional
  lists (allowed in roughly 116 to 249 regions, or blocked in 1). Topic uploads were allowed in only
  about 116 to 123 regions, so results depend on the viewer's country. Run the script with each friend's
  region.
- The control talk correctly tripped the length limit. It is not a good sample for the length rule.

### Cross-check against real playback

- **LAN-IP origin** (`http://<LAN IP>:5173`, desktop Firefox): the Caamp Topic upload played, and the five
  other Topic uploads (Wilco, four Grateful Dead) failed instantly with error 150, although all had
  `embeddable: true`. The five well-known music videos also fail from a LAN IP but play from `localhost`.
- **HTTPS origin** (GitHub Pages): every video played, with the Caamp track both first and last in the queue.
  Desktop Firefox played all 12 videos tried (control, five well-known videos, six Topic uploads). Android
  Firefox played the four it was given. No error 150 appeared anywhere.

So the API flag was right on a real HTTPS origin, and the failures came from the page's origin, not the
videos. The exact rule behind the IP-origin failures is unknown.

**Still open:**

- ~~Test from the deployed Cloud Run origin~~ **Done.** On the deployed `*.run.app` HTTPS origin, the six Topic
  uploads all played on desktop Chrome, and the control plus three well-known videos played on Android
  Firefox, with no error 150. The API flag matched playback there too.
- The sample contained **no** genuinely non-embeddable video, so there is no real failure rate yet and no
  real example of the rejection message. Add about 20 more varied picks (ideally real picks from your
  friends via the share sheet) and rerun, including songs likely to be restricted.
- Run once per friend's country with `--region` (Topic uploads were allowed in only about 116 to 123
  regions).

## Recommendations for the submission screen

_To be completed._ Suggested starting point, to confirm with the data:

- Check the link and metadata when the player taps Submit, and say specifically why a link is rejected
  ("the owner does not allow this video to be played outside YouTube. Try the lyric video or the
  Topic upload").
- Treat `region-restricted` and `age-restricted` as warnings, not rejections, unless the results show
  they usually fail.
- Do not treat `embeddable: true` as a guarantee. Always keep the playback-time skip, and tell players
  when a track failed to play for them.
- Keep the playback-time skip with an "Open on YouTube" link.
