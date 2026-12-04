import type { VideoAssessment, YouTubeParseFailure, YouTubeVideoResource } from '@soundoff/shared';
import { parseIsoDuration } from '@soundoff/shared';

export type ReportRow =
  | { input: string; parseFailure: YouTubeParseFailure }
  | {
      input: string;
      videoId: string;
      video: YouTubeVideoResource | undefined;
      assessment: VideoAssessment;
    };

export interface ReportMeta {
  generatedAt: string; // YYYY-MM-DD
  apiCalls: number;
  region?: string | undefined;
  maxDurationSeconds?: number | undefined;
}

function cell(text: string, max = 48): string {
  const clean = text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function formatDuration(iso: string | undefined): string {
  const seconds = iso === undefined ? null : parseIsoDuration(iso);
  if (seconds === null) return '?';
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function regionSummary(video: YouTubeVideoResource | undefined): string {
  const r = video?.contentDetails?.regionRestriction;
  if (!r) return 'none';
  if (r.allowed) return `allow ${r.allowed.length}`;
  if (r.blocked) return `block ${r.blocked.length}`;
  return 'yes';
}

function tally(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} (${n})`)
    .join(', ');
}

/** Builds the Markdown report for the S2 spike. Contains only public video metadata. */
export function formatReport(rows: ReportRow[], meta: ReportMeta): string {
  const checked = rows.filter((r): r is Extract<ReportRow, { videoId: string }> => 'videoId' in r);
  const unparseable = rows.filter(
    (r): r is Extract<ReportRow, { parseFailure: YouTubeParseFailure }> => 'parseFailure' in r,
  );
  const playable = checked.filter((r) => r.assessment.playable);
  const blocked = checked.filter((r) => !r.assessment.playable);
  const pct = checked.length ? Math.round((playable.length / checked.length) * 100) : 0;

  const lines: string[] = [];
  lines.push(`# S2 results (generated ${meta.generatedAt})`, '');
  lines.push(
    `- Lines read: ${rows.length}; unparseable: ${unparseable.length}; videos checked: ${checked.length}`,
  );
  lines.push(
    `- Playable: ${playable.length} of ${checked.length} (${pct}%); blocked: ${blocked.length}`,
  );
  lines.push(
    `- Settings: region ${meta.region ?? 'not set'}, max duration ${
      meta.maxDurationSeconds === undefined ? 'not set' : `${meta.maxDurationSeconds}s`
    }`,
  );
  lines.push(`- API requests made: ${meta.apiCalls} (about ${meta.apiCalls} quota units)`);
  const blockers = checked.flatMap((r) => r.assessment.blockers);
  const warnings = checked.flatMap((r) => r.assessment.warnings);
  if (blockers.length) lines.push(`- Blockers: ${tally(blockers)}`);
  if (warnings.length) lines.push(`- Warnings: ${tally(warnings)}`);
  lines.push('');

  lines.push(
    '| # | Video ID | Title | Channel | Length | Embeddable | Region | Verdict |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  checked.forEach((row, i) => {
    const v = row.video;
    const embeddable = v?.status?.embeddable;
    const verdict = row.assessment.playable
      ? row.assessment.warnings.length
        ? `OK (${row.assessment.warnings.join(', ')})`
        : 'OK'
      : `BLOCKED: ${row.assessment.blockers.join(', ')}`;
    lines.push(
      `| ${i + 1} | ${row.videoId} | ${cell(v?.snippet?.title ?? '(not returned)')} | ${cell(
        v?.snippet?.channelTitle ?? '',
        28,
      )} | ${formatDuration(v?.contentDetails?.duration)} | ${
        embeddable === undefined ? '?' : embeddable ? 'yes' : 'NO'
      } | ${regionSummary(v)} | ${verdict} |`,
    );
  });
  lines.push('');

  if (unparseable.length) {
    lines.push('## Lines that could not be read', '');
    for (const row of unparseable) {
      lines.push(`- \`${cell(row.input, 70).replace(/`/g, "'")}\`: ${row.parseFailure}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
