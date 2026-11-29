import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'films.json');
const MANUAL = path.join(ROOT, 'data', 'manual-films.json');
const TOKEN = process.env.TMDB_READ_ACCESS_TOKEN;
const API = 'https://api.themoviedb.org/3';
const IMAGE = 'https://image.tmdb.org/t/p/w500';
const MAX_PAGES = Number(process.env.TMDB_MAX_PAGES || 500);
const CONCURRENCY = Number(process.env.TMDB_CONCURRENCY || 4);

if (!TOKEN) {
  console.error('\nMissing TMDB_READ_ACCESS_TOKEN. Set your TMDB API Read Access Token first.');
  console.error('PowerShell: $env:TMDB_READ_ACCESS_TOKEN="YOUR_TOKEN"');
  console.error('macOS/Linux: export TMDB_READ_ACCESS_TOKEN="YOUR_TOKEN"\n');
  process.exit(1);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function tmdb(endpoint, params = {}, attempt = 0) {
  const url = new URL(`${API}${endpoint}`);
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } });
  if ((response.status === 429 || response.status >= 500) && attempt < 5) {
    const retryAfter = Number(response.headers.get('retry-after') || 0);
    await sleep(Math.max(retryAfter * 1000, 1000 * (attempt + 1)));
    return tmdb(endpoint, params, attempt + 1);
  }
  if (!response.ok) throw new Error(`TMDB ${response.status} at ${endpoint}: ${await response.text()}`);
  return response.json();
}

async function discover(kind) {
  const endpoint = kind === 'movie' ? '/discover/movie' : '/discover/tv';
  const results = [];
  let totalPages = 1;
  for (let page = 1; page <= Math.min(totalPages, MAX_PAGES); page++) {
    const data = await tmdb(endpoint, {
      page,
      with_origin_country: 'PH',
      include_adult: false,
      sort_by: kind === 'movie' ? 'primary_release_date.asc' : 'first_air_date.asc',
      'vote_count.gte': 0
    });
    totalPages = Math.min(Number(data.total_pages || 1), MAX_PAGES);
    results.push(...(data.results || []).map(item => ({ ...item, source: kind })));
    console.log(`Discovered ${kind}: page ${page}/${totalPages} (${results.length} titles)`);
    await sleep(120);
  }
  return results;
}

async function mapLimit(items, limit, worker) {
  const output = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try { output[index] = await worker(items[index], index); }
      catch (error) { console.warn(`Skipped ${items[index].title || items[index].name}: ${error.message}`); output[index] = null; }
      if (index % 25 === 0) console.log(`Fetched cast for ${index + 1}/${items.length}`);
      await sleep(180);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return output.filter(Boolean);
}

function uniqueCast(entries) {
  const seen = new Set();
  return entries.filter(person => {
    if (!person?.id || !person?.name) return false;
    const key = String(person.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(person => ({ id: String(person.id), name: person.name }));
}

async function getMovie(item) {
  const credits = await tmdb(`/movie/${item.id}/credits`, { language: 'en-US' });
  const year = Number((item.release_date || '').slice(0, 4));
  if (!year) return null;
  const genres = item.genre_ids || [];
  return {
    id: String(item.id), source: 'movie', type: genres.includes(10770) ? 'tv_movie' : 'movie',
    title: item.title || item.original_title, year,
    poster: item.poster_path ? `${IMAGE}${item.poster_path}` : null,
    cast: uniqueCast(credits.cast || [])
  };
}

async function getTv(item) {
  const credits = await tmdb(`/tv/${item.id}/aggregate_credits`, { language: 'en-US' });
  const year = Number((item.first_air_date || '').slice(0, 4));
  if (!year) return null;
  const cast = (credits.cast || []).map(person => ({ id: person.id, name: person.name, order: person.order }));
  cast.sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999));
  return {
    id: String(item.id), source: 'tv', type: 'tv', title: item.name || item.original_name, year,
    poster: item.poster_path ? `${IMAGE}${item.poster_path}` : null,
    cast: uniqueCast(cast)
  };
}

async function main() {
  console.log('Starting TMDB Philippine title discovery…');
  const [movies, tv] = await Promise.all([discover('movie'), discover('tv')]);
  const all = [...movies, ...tv];
  console.log(`\nFound ${all.length} catalog entries. Retrieving cast credits…`);
  const built = await mapLimit(all, CONCURRENCY, item => item.source === 'movie' ? getMovie(item) : getTv(item));

  let manual = [];
  try { manual = JSON.parse(await fs.readFile(MANUAL, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const merged = new Map();
  for (const film of [...built, ...(Array.isArray(manual) ? manual : [])]) {
    if (!film?.id || !film?.title || !Array.isArray(film.cast) || !film.cast.length) continue;
    const key = `${film.source || 'movie'}:${film.id}`;
    merged.set(key, { ...film, cast: uniqueCast(film.cast) });
  }
  const films = [...merged.values()].filter(f => f.year && f.cast.length).sort((a, b) => a.year - b.year || a.title.localeCompare(b.title));
  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), provider: 'The Movie Database (TMDB)', count: films.length, films }, null, 2) + '\n');
  console.log(`\nDone. Wrote ${films.length} titles to ${path.relative(ROOT, OUT)}.`);
  console.log('Note: TMDB coverage depends on its catalog. Add missing titles to data/manual-films.json and rerun this script.');
}

main().catch(error => { console.error(error); process.exit(1); });
