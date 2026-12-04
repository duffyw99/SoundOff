/**
 * Spike S2 (M0-5): checks a list of YouTube links against the YouTube Data API and reports which
 * can be embedded and played in SoundOff.
 *
 * Usage (from the repository root):
 *   npm run spike:s2 -w server -- docs/spikes/s2-sample.txt
 *   npm run spike:s2 -w server -- docs/spikes/s2-sample.txt --region US --max-duration 600 --out docs/spikes/s2-results.md
 *
 * The API key is read from the YOUTUBE_API_KEY environment variable or from a git-ignored `.env`
 * file. It is never printed or written anywhere.
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assessVideo, parseYouTubeUrl } from '@soundoff/shared';
import { formatReport, type ReportRow } from './s2-report';
import { fetchVideos, YouTubeApiError } from '../youtube/videosApi';

interface CliArgs {
  file: string;
  region: string | undefined;
  maxDurationSeconds: number | undefined;
  out: string | undefined;
}

function parseArgs(argv: string[]): CliArgs | null {
  let file: string | undefined;
  let region: string | undefined;
  let maxDurationSeconds: number | undefined;
  let out: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === '--region') region = argv[++i];
    else if (arg === '--max-duration') maxDurationSeconds = Number(argv[++i]);
    else if (arg === '--out') out = argv[++i];
    else if (arg.startsWith('--')) return null;
    else file = arg;
  }
  if (!file) return null;
  if (maxDurationSeconds !== undefined && !(maxDurationSeconds > 0)) return null;
  return { file, region, maxDurationSeconds, out };
}

/** Reads one KEY=value from the first .env file found. Minimal parser; no variable expansion. */
async function readEnvFile(name: string, baseDir: string): Promise<string | undefined> {
  const candidates = [
    resolve(baseDir, '.env'),
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '..', '.env'),
  ];
  for (const path of new Set(candidates)) {
    if (!existsSync(path)) continue;
    for (const rawLine of (await readFile(path, 'utf8')).split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1 || line.slice(0, eq).trim() !== name) continue;
      return line
        .slice(eq + 1)
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return undefined;
}

/** One link or ID per line. Lines starting with # and trailing " # comment" are ignored. */
function readLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+#.*$/, '').trim())
    .filter((line) => line && !line.startsWith('#'));
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error(
      'Usage: npm run spike:s2 -w server -- <file> [--region US] [--max-duration 600] [--out report.md]',
    );
    return 2;
  }

  const baseDir = process.env.INIT_CWD ?? process.cwd();
  const apiKey = process.env.YOUTUBE_API_KEY ?? (await readEnvFile('YOUTUBE_API_KEY', baseDir));
  if (!apiKey || apiKey.startsWith('replace-me')) {
    console.error(
      'YOUTUBE_API_KEY is not set. Put it in a local .env file (git-ignored) or your environment.\n' +
        'See docs/spikes/s2-embeddability.md for how to create a restricted key.',
    );
    return 2;
  }

  const inputPath = resolve(baseDir, args.file);
  if (!existsSync(inputPath)) {
    console.error(`Input file not found: ${inputPath}`);
    return 2;
  }
  const lines = readLines(await readFile(inputPath, 'utf8'));
  if (lines.length === 0) {
    console.error('The input file has no links. Add one YouTube link per line.');
    return 2;
  }

  // Parse every line with the same parser the app will use.
  const parsed = lines.map((input) => ({ input, result: parseYouTubeUrl(input) }));
  const ids = parsed.flatMap((p) => (p.result.ok ? [p.result.videoId] : []));

  // Testing hook only: lets the CLI run against a local fake server.
  const baseUrl = process.env.YOUTUBE_API_BASE_URL;
  let fetched;
  try {
    fetched = await fetchVideos(ids, baseUrl ? { apiKey, baseUrl } : { apiKey });
  } catch (err) {
    if (err instanceof YouTubeApiError) {
      console.error(err.message);
      if (err.status === 400 && err.reason === 'keyInvalid') {
        console.error('The API key was rejected. Check that it was copied correctly.');
      } else if (err.status === 403) {
        console.error(
          "Access denied. Check that the YouTube Data API v3 is enabled for the key's project, " +
            'that the key is not restricted to websites (HTTP referrers), and that the daily quota is not used up.',
        );
      }
    } else {
      console.error(err instanceof Error ? err.message : 'Unexpected error');
    }
    return 1;
  }

  const seen = new Set<string>();
  const rows: ReportRow[] = [];
  for (const { input, result } of parsed) {
    if (!result.ok) {
      rows.push({ input, parseFailure: result.reason });
      continue;
    }
    if (seen.has(result.videoId)) continue; // report each video once
    seen.add(result.videoId);
    const video = fetched.videos.get(result.videoId);
    const options = {
      ...(args.region ? { region: args.region } : {}),
      ...(args.maxDurationSeconds ? { maxDurationSeconds: args.maxDurationSeconds } : {}),
    };
    rows.push({
      input,
      videoId: result.videoId,
      video,
      assessment: assessVideo(video, options),
    });
  }

  const report = formatReport(rows, {
    generatedAt: new Date().toISOString().slice(0, 10),
    apiCalls: fetched.apiCalls,
    region: args.region,
    maxDurationSeconds: args.maxDurationSeconds,
  });
  console.log(report);
  if (args.out) {
    const outPath = resolve(baseDir, args.out);
    await writeFile(outPath, report, 'utf8');
    console.error(`Report written to ${outPath}`);
  }
  return 0;
}

process.exitCode = await main();
