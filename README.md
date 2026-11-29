# Filipino Film Survivor

A static HTML/CSS/JavaScript cast-guessing game for GitHub Pages. The website itself needs no server. A separate Node.js script builds a local JSON database from TMDB so your private API Read Access Token never goes into the public website code.

## Game rules

- One Filipino movie or Philippine TV title appears per round.
- Name one credited cast member using the autocomplete list.
- 10 seconds per title. The multiplier starts at 1.5× and drops by 0.1× every second until it reaches 1.0×, where it stays for the rest of the timer.
- Correct answers score 150, 140, 130, 120, 110, or 100 points.
- Wrong answer, pass, or timeout = one strike. Three strikes end the game.
- Each title is removed from the current run's pool after it appears.
- Era weighting is 80% from 2000 onward, 10% from 1970–1999, and 10% before 1970. If an era has no eligible titles, the game falls back to the available catalog.
- Best score is saved in the player's browser using localStorage.

## 1. Get a TMDB API Read Access Token

1. Create/sign in to a TMDB account.
2. Open account settings and find the API section.
3. Request API access and copy the **API Read Access Token**.
4. Keep the token private. Do not paste it into `script.js`, `index.html`, or any public GitHub file.

TMDB authentication documentation: https://developer.themoviedb.org/docs/authentication-application

## 2. Generate the database on your computer

You need Node.js 18 or newer (the script uses the built-in `fetch`). Open a terminal in this project folder.

### Windows PowerShell

```powershell
$env:TMDB_READ_ACCESS_TOKEN="PASTE_YOUR_TMDB_READ_ACCESS_TOKEN"
npm run build:database
```

### macOS / Linux

```bash
export TMDB_READ_ACCESS_TOKEN="PASTE_YOUR_TMDB_READ_ACCESS_TOKEN"
npm run build:database
```

The script discovers Philippine-origin movie and TV entries, retrieves their credited cast, and writes `data/films.json`. It can take a while because it retrieves credits title by title. You can reduce the number of discovery pages for a quick test:

```powershell
$env:TMDB_MAX_PAGES="2"
npm run build:database
```

The default is up to 500 pages per catalog endpoint. Run the builder again when you want to refresh the database. The API token is only used by the local script and is not written to the JSON output.

## 3. Add missing or manually curated titles

TMDB's catalog is not a complete record of every Filipino feature, short, documentary, or TV production. Add missing titles to `data/manual-films.json` using this format, then rerun the database builder:

```json
[
  {
    "id": "manual-example-001",
    "source": "manual",
    "type": "movie",
    "title": "Example Filipino Film",
    "year": 2024,
    "poster": null,
    "cast": [
      { "id": "person-1", "name": "Actor One" },
      { "id": "person-2", "name": "Actor Two" }
    ]
  }
]
```

For manually added records, use unique IDs and only list credited cast members. `type` can be `movie`, `tv`, or `tv_movie`. The game uses the `cast` list to validate answers and populate suggestions.

## 4. Test locally

Do not open `index.html` by double-clicking it because browsers may block local JSON fetches. Start a local static server from the project folder:

```bash
npx serve .
```

Open the local URL printed in the terminal. Or use the Live Server extension in Visual Studio Code.

## 5. Publish with GitHub Pages

1. Create a new public GitHub repository, e.g. `filipino-film-survivor`.
2. Upload the project files and folders to the repository root. Make sure the generated `data/films.json` is included.
3. Open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Select branch `main` and folder `/ (root)`, then Save.
6. Wait for deployment. Your project URL will look like `https://YOUR-USERNAME.github.io/filipino-film-survivor/`.

GitHub Pages documentation: https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site

## Database notes and attribution

- The game reads `data/films.json`; the database builder is not needed by players.
- Movie and TV catalog coverage depends on TMDB's Philippine-origin metadata. Some short films, older titles, documentaries, and independent productions may be missing or have incomplete credits. Use `manual-films.json` to supplement them.
- The builder keeps all unique cast entries returned by the TMDB credits endpoint for each title.
- This product uses the TMDB API but is not endorsed or certified by TMDB. Add the TMDB logo/required attribution according to TMDB's current branding and attribution requirements before public release. See https://www.themoviedb.org/about/logos-attribution
- This is a static quiz, not an official TMDB database mirror. Check TMDB's current API terms and usage requirements before publishing or using commercially.
