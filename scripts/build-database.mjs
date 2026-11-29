
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

const OUT = path.join(ROOT, 'data', 'films.json');
const MANUAL = path.join(ROOT, 'data', 'manual-films.json');
const CATEGORIES = path.join(ROOT, 'data', 'film-categories.json');

const TOKEN = process.env.TMDB_READ_ACCESS_TOKEN;
const API = 'https://api.themoviedb.org/3';
const IMAGE = 'https://image.tmdb.org/t/p/w500';

const MAX_PAGES = Number(process.env.TMDB_MAX_PAGES || 500);
const CONCURRENCY = Number(process.env.TMDB_CONCURRENCY || 4);

const MIN_RUNTIME = 60;

if (!TOKEN) {
  console.error('\nMissing TMDB_READ_ACCESS_TOKEN.');
  console.error('PowerShell: $env:TMDB_READ_ACCESS_TOKEN="YOUR_TOKEN"\n');
  process.exit(1);
}

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function tmdb(endpoint, params = {}, attempt = 0) {
  const url = new URL(`${API}${endpoint}`);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/json'
    }
  });

  if (
    (response.status === 429 || response.status >= 500) &&
    attempt < 5
  ) {
    const retryAfter = Number(
      response.headers.get('retry-after') || 0
    );

    await sleep(
      Math.max(retryAfter * 1000, 1000 * (attempt + 1))
    );

    return tmdb(endpoint, params, attempt + 1);
  }

  if (!response.ok) {
    throw new Error(
      `TMDB ${response.status} at ${endpoint}: ${await response.text()}`
    );
  }

  return response.json();
}

// MOVIE DISCOVERY ONLY. No TV endpoint.
async function discoverMovies() {
  const results = [];
  let totalPages = 1;

  for (
    let page = 1;
    page <= Math.min(totalPages, MAX_PAGES);
    page++
  ) {
    const data = await tmdb('/discover/movie', {
      page,
      with_origin_country: 'PH',
      include_adult: false,
      sort_by: 'primary_release_date.asc',
      'vote_count.gte': 0
    });

    totalPages = Math.min(
      Number(data.total_pages || 1),
      MAX_PAGES
    );

    results.push(...(data.results || []));

    console.log(
      `Discovered movies: page ${page}/${totalPages} (${results.length} titles)`
    );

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

      try {
        output[index] = await worker(items[index], index);
      } catch (error) {
        console.warn(
          `Skipped ${items[index].title}: ${error.message}`
        );

        output[index] = null;
      }

      if (index % 25 === 0) {
        console.log(
          `Processed ${index + 1}/${items.length}`
        );
      }

      await sleep(180);
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(limit, items.length) },
      run
    )
  );

  return output.filter(Boolean);
}

function uniqueCast(entries) {
  const seen = new Set();

  return entries
    .filter(person => {
      if (!person?.id || !person?.name) return false;

      const key = String(person.id);

      if (seen.has(key)) return false;

      seen.add(key);
      return true;
    })
    .map(person => ({
      id: String(person.id),
      name: person.name
    }));
}

// GET MOVIE DETAILS + RUNTIME + CAST.
async function getMovie(item) {
  const [details, credits] = await Promise.all([
    tmdb(`/movie/${item.id}`, {
      language: 'en-US'
    }),

    tmdb(`/movie/${item.id}/credits`, {
      language: 'en-US'
    })
  ]);

  const runtime = Number(details.runtime || 0);

  // Exclude movies that are 60 minutes or shorter.
  // Exclude movies without a recorded runtime.
  if (runtime <= MIN_RUNTIME) {
    return null;
  }

  // Exclude TMDB TV Movie genre.
  const genres = details.genres || [];

  if (genres.some(genre => genre.id === 10770)) {
    return null;
  }

  const year = Number(
    (details.release_date || '').slice(0, 4)
  );

  if (!year) return null;

  const cast = uniqueCast(credits.cast || []);

  if (!cast.length) return null;

  return {
    id: String(details.id),
    source: 'movie',
    type: 'movie',
    title: details.title || details.original_title,
    year,
    runtime,
    category: 'unclassified',
    poster: details.poster_path
      ? `${IMAGE}${details.poster_path}`
      : null,
    cast
  };
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function main() {
  console.log('Starting TMDB Philippine MOVIE discovery…');

  const movies = await discoverMovies();

  console.log(
    `\nFound ${movies.length} movies. Fetching details, runtime and cast…`
  );

  const built = await mapLimit(
    movies,
    CONCURRENCY,
    getMovie
  );

  // Optional manually added movies.
  const manual = await readJson(MANUAL, []);

  // Optional manual category classifications.
  const categories = await readJson(CATEGORIES, {});

  const merged = new Map();

  for (const film of [
    ...built,
    ...(Array.isArray(manual) ? manual : [])
  ]) {
    if (!film?.id || !film?.title) continue;

    // Accept movie records only.
    if (film.source && film.source !== 'movie') continue;
    if (film.type && film.type !== 'movie') continue;

    const runtime = Number(film.runtime || 0);

    // Strictly more than 60 minutes.
    if (runtime <= MIN_RUNTIME) continue;

    if (!Array.isArray(film.cast) || !film.cast.length) {
      continue;
    }

    const key = `movie:${film.id}`;

    merged.set(key, {
      ...film,
      id: String(film.id),
      source: 'movie',
      type: 'movie',
      runtime,
      category: categories[key] || film.category || 'unclassified',
      cast: uniqueCast(film.cast)
    });
  }

  const films = [...merged.values()]
    .filter(film =>
      film.source === 'movie' &&
      film.type === 'movie' &&
      film.runtime > MIN_RUNTIME &&
      film.year &&
      film.cast.length > 0
    )
    .sort((a, b) =>
      a.year - b.year ||
      a.title.localeCompare(b.title)
    );

  await fs.mkdir(path.dirname(OUT), {
    recursive: true
  });

  await fs.writeFile(
    OUT,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      provider: 'The Movie Database (TMDB)',
      filter: {
        source: 'movie',
        minimumRuntimeExclusive: MIN_RUNTIME,
        excludesTvMovies: true
      },
      count: films.length,
      films
    }, null, 2) + '\n'
  );

  console.log('\nDATABASE GENERATED');
  console.log('------------------------------');

  console.log(`Total movies: ${films.length}`);

  console.log(
    `Mainstream: ${films.filter(f => f.category === 'mainstream').length}`
  );

  console.log(
    `Independent: ${films.filter(f => f.category === 'independent').length}`
  );

  console.log(
    `Unclassified: ${films.filter(f => f.category === 'unclassified').length}`
  );

  console.log(
    `\nSaved to: ${path.relative(ROOT, OUT)}`
  );
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
