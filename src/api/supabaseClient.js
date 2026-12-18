import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  !supabaseUrl.includes('your-supabase-project-id') &&
  !supabaseAnonKey.includes('your-supabase-anon-key')
);

if (!isSupabaseConfigured) {
  console.warn(
    '[Supabase Setup Needed] VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing or using placeholder values in .env. Falling back to local storage.'
  );
}

// Supabase (PostgREST) returns at most 1000 rows per request and silently drops the rest. Because the app reads
// whole tables (call_trackers, leads, ...) and works them out in the browser, anything past row 1000 simply vanished
// (e.g. the newest calls -> new leads missing from Today's Followup). This fetch wrapper pages through every plain
// "select all" read (GET, no limit/offset, no single-row, no count request) until a short page comes back, and hands
// supabase-js one merged JSON array — so every existing query is complete without changing any call site.
const PAGE_SIZE = 1000;
const MAX_PAGES = 200; // safety stop: 200k rows

export const paginatedFetch = async (input, init = {}, baseFetch = (...args) => fetch(...args)) => {
  const rawUrl = typeof input === 'string' ? input : (input?.url || String(input));
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return baseFetch(input, init);
  }
  const headers = new Headers(init.headers || {});
  const eligible =
    (init.method || 'GET').toUpperCase() === 'GET' &&
    url.pathname.startsWith('/rest/v1/') &&
    !url.pathname.startsWith('/rest/v1/rpc/') &&
    !url.searchParams.has('limit') &&
    !url.searchParams.has('offset') &&
    !headers.has('Range') &&
    !/pgrst\.object/.test(headers.get('Accept') || '') &&
    !/count=/.test(headers.get('Prefer') || '');
  if (!eligible) return baseFetch(input, init);

  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const pageUrl = new URL(url);
    pageUrl.searchParams.set('limit', String(PAGE_SIZE));
    pageUrl.searchParams.set('offset', String(page * PAGE_SIZE));
    const res = await baseFetch(pageUrl.toString(), init);
    // Errors (and anything that isn't a JSON array) go straight back to supabase-js untouched
    if (!res.ok) return res;
    let chunk;
    try {
      chunk = await res.json();
    } catch {
      return res;
    }
    if (!Array.isArray(chunk)) {
      return new Response(JSON.stringify(chunk), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
  }
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: (input, init) => paginatedFetch(input, init) } })
  : null;
