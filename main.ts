// Entry auditor for "Boost make.fun's newest posts on X".
//
// The competition is scored on X itself: up to four public posts, each a
// quote of or direct reply to a different @makefunai pool post. This
// program never touches the network. It reads POSTS.json from the folder
// this file lives in, rejects any list the bounty would reject on shape
// alone, and writes one deterministic record of the accepted list.
//
// Shape rules, mirroring the bounty text:
//   * POSTS.json is an object with a "posts" array of strings;
//   * at most four entries, counted exactly as written — a fifth entry
//     fails even when it merely repeats an earlier one;
//   * every entry is an X status address on x.com or twitter.com, with
//     an optional www. or mobile. host prefix, in either the
//     /<handle>/status/<id> form or the handle-less /i/web/status/<id>
//     share form; the id is digits only, and a query string or fragment
//     (share links carry them) is read past;
//   * no entry belongs to @makefunai, the pool author;
//   * every handle-bearing entry names one and the same account,
//     compared case-insensitively because X handles are.
//
// A post named twice inside the four is read once, as the house reads
// it, and the surviving list is sorted by numeric status id, so two
// runs over the same file produce byte-identical output. POSTS.json is
// located from this file's own path, never from the caller's working
// directory: the grader runs the program from outside the repository.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_POSTS = 4;
const POOL_HANDLE = "makefunai";

const repoDir = dirname(fileURLToPath(import.meta.url));
const manifestPath = join(repoDir, "POSTS.json");
const outDir =
  process.env.MAKEFUN_OUTPUT_DIR ?? process.env.OUTPUT_DIR ?? "/output";

const HANDLE_FORM =
  /^https:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?(?:[?#].*)?$/i;
const WEB_FORM =
  /^https:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/i\/web\/status\/(\d+)\/?(?:[?#].*)?$/i;

interface PostRef {
  handle: string | null;
  id: string;
  url: string;
}

function fail(message: string): never {
  throw new Error(message);
}

function parseManifest(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail("POSTS.json is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail('POSTS.json must hold an object like {"posts": [...]}');
  }
  const posts = (parsed as { posts?: unknown }).posts;
  if (!Array.isArray(posts)) {
    fail('POSTS.json must hold a "posts" array');
  }
  for (const entry of posts) {
    if (typeof entry !== "string") {
      fail("every posts entry must be a string address");
    }
  }
  return posts as string[];
}

function checkId(id: string, position: number): string {
  // X status ids are positive integers written without padding. A
  // leading zero (or the id 0 itself) is a malformed address: the
  // house's read of it would not land on the post the entrant means,
  // so refuse it here instead of canonicalizing it into a guess.
  if (id.length > 1 && id.startsWith("0")) {
    fail(`posts[${position}] has a zero-padded status id: ${id}`);
  }
  if (id === "0") {
    fail(`posts[${position}] has status id 0, which names no post`);
  }
  return id;
}

function parsePost(raw: string, position: number): PostRef {
  const text = raw.trim();
  if (text === "") {
    fail(`posts[${position}] is empty`);
  }
  const handleMatch = HANDLE_FORM.exec(text);
  if (handleMatch) {
    const handle = handleMatch[1];
    const id = checkId(handleMatch[2], position);
    if (handle.toLowerCase() === POOL_HANDLE) {
      fail(`posts[${position}] names @makefunai, which cannot enter`);
    }
    return { handle, id, url: `https://x.com/${handle}/status/${id}` };
  }
  const webMatch = WEB_FORM.exec(text);
  if (webMatch) {
    const id = checkId(webMatch[1], position);
    return { handle: null, id, url: `https://x.com/i/web/status/${id}` };
  }
  fail(`posts[${position}] is not an X status address: ${text}`);
}

function audit(posts: string[]): PostRef[] {
  if (posts.length > MAX_POSTS) {
    fail(
      `POSTS.json names ${posts.length} posts as written; at most ${MAX_POSTS} are allowed`,
    );
  }
  const refs = posts.map((raw, i) => parsePost(raw, i));

  const handles = new Set<string>();
  for (const ref of refs) {
    if (ref.handle !== null) handles.add(ref.handle.toLowerCase());
  }
  if (handles.size > 1) {
    fail(`posts come from ${handles.size} different X accounts; one account only`);
  }

  const byId = new Map<string, PostRef>();
  for (const ref of refs) {
    const seen = byId.get(ref.id);
    if (!seen) {
      byId.set(ref.id, ref);
    } else if (
      seen.handle !== null &&
      ref.handle !== null &&
      seen.handle.toLowerCase() !== ref.handle.toLowerCase()
    ) {
      fail(`status ${ref.id} is named under two different accounts`);
    } else if (seen.handle === null && ref.handle !== null) {
      // Prefer the handle-bearing spelling of the same post.
      byId.set(ref.id, ref);
    }
  }

  return [...byId.values()].sort((a, b) => {
    const x = BigInt(a.id);
    const y = BigInt(b.id);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

async function main(): Promise<void> {
  const raw = await readFile(manifestPath, "utf8");
  const accepted = audit(parseManifest(raw));

  const account =
    accepted.find((r) => r.handle !== null)?.handle ?? null;
  const record = {
    count: accepted.length,
    account,
    posts: accepted.map((r) => r.url),
  };
  const recordText = JSON.stringify(record, null, 2) + "\n";
  const manifestText =
    JSON.stringify({ posts: record.posts }, null, 2) + "\n";

  await mkdir(outDir, { recursive: true });
  const recordPath = join(outDir, "posts.json");
  const manifestOutPath = join(outDir, "POSTS.json");
  await writeFile(recordPath, recordText, "utf8");
  await writeFile(manifestOutPath, manifestText, "utf8");

  // Read both files back: a short or torn write must fail loudly here
  // rather than hand the grader a record this program never approved.
  const recordBack = await readFile(recordPath, "utf8");
  const manifestBack = await readFile(manifestOutPath, "utf8");
  if (recordBack !== recordText || manifestBack !== manifestText) {
    fail("output read-back does not match what was written");
  }

  console.log(`accepted ${accepted.length} post(s)`);
  for (const ref of accepted) console.log(ref.url);
}

await main();
