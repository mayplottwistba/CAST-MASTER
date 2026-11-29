(() => {
  'use strict';

  // HulaWho? — 15-second rounds + global cast autocomplete.
  const GAME_SECONDS = 15;
  const BASE_POINTS = 100;
  const MULTIPLIER_START = 1.5;
  const MULTIPLIER_FLOOR = 1.0;
  const MULTIPLIER_STEP_SECONDS = 1;
  const MAINSTREAM_WEIGHT = 0.90;
  const BEST_KEY = 'ffs-best-score-v1';
  const MAX_SUGGESTIONS = 10;

  const $ = (id) => document.getElementById(id);
  const screens = {
    intro: $('introScreen'),
    game: $('gameScreen'),
    over: $('gameOverScreen')
  };

  const ui = {
    start: $('startButton'),
    quit: $('quitButton'),
    again: $('playAgainButton'),
    home: $('homeButton'),
    pass: $('passButton'),
    score: $('scoreValue'),
    rounds: $('roundValue'),
    strikes: $('strikeIcons'),
    type: $('filmType'),
    year: $('filmYear'),
    origin: $('filmOrigin'),
    title: $('filmTitle'),
    input: $('castInput'),
    suggestions: $('suggestions'),
    form: $('answerForm'),
    submit: $('submitButton'),
    feedback: $('feedback'),
    timer: $('timerValue'),
    timerBar: $('timerBar'),
    multiplier: $('multiplierValue'),
    multiplierBar: $('multiplierBar'),
    finalScore: $('finalScore'),
    finalRounds: $('finalRounds'),
    best: $('bestScore')
  };

  let films = [];
  let allCast = [];
  let pool = [];
  let currentFilm = null;

  let score = 0;
  let rounds = 0;
  let strikes = 0;
  let remaining = GAME_SECONDS;

  let timerId = null;
  let deadline = 0;
  let selectedCast = null;
  let suggestionItems = [];
  let activeSuggestion = -1;
  let answered = false;
  let loading = false;
  let transitionId = null;

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle('hidden', key !== name);
    });

    window.scrollTo({
      top: 0,
      left: 0,
      behavior: 'instant'
    });
  }

  function normalize(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function shuffle(array) {
    const copy = array.slice();

    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }

    return copy;
  }

  function updateStats() {
    ui.score.textContent = score.toLocaleString();
    ui.rounds.textContent = rounds.toLocaleString();

    [...ui.strikes.children].forEach((node, index) => {
      node.classList.toggle('active', index < strikes);
    });
  }

  function setFeedback(message, type = '') {
    ui.feedback.textContent = message;
    ui.feedback.className = `feedback ${type}`.trim();
  }

  // Scoring multiplier: 1.5x, 1.4x ... down to 1.0x.
  function getMultiplier(elapsed) {
    const drops = Math.floor(
      Math.max(0, elapsed) / MULTIPLIER_STEP_SECONDS
    );

    return Math.max(
      MULTIPLIER_FLOOR,
      MULTIPLIER_START - drops * 0.1
    );
  }

  function updateClock() {
    if (answered || !currentFilm) return;

    remaining = Math.max(
      0,
      (deadline - Date.now()) / 1000
    );

    const elapsed = GAME_SECONDS - remaining;
    const multiplier = getMultiplier(elapsed);
    const points = Math.round(BASE_POINTS * multiplier);

    ui.timer.textContent = remaining.toFixed(1);

    ui.timerBar.style.width =
      `${(remaining / GAME_SECONDS) * 100}%`;

    ui.timerBar.classList.toggle(
      'warning',
      remaining <= 3
    );

    ui.timer.classList.toggle(
      'warning',
      remaining <= 3
    );

    ui.multiplier.textContent = `${multiplier.toFixed(1)}×`;

    const small = document.createElement('small');
    small.textContent = `${points} PTS`;

    ui.multiplier.appendChild(small);

    ui.multiplierBar.style.width =
      `${((multiplier - MULTIPLIER_FLOOR) /
        (MULTIPLIER_START - MULTIPLIER_FLOOR)) * 100}%`;

    if (remaining <= 0) {
      resolveAnswer(
        false,
        'TIMEOUT! The clock ran out.',
        null
      );
    }
  }

  function stopClock() {
    if (timerId) clearInterval(timerId);
    timerId = null;
  }

  function startClock() {
    stopClock();

    remaining = GAME_SECONDS;
    deadline = Date.now() + GAME_SECONDS * 1000;

    updateClock();

    timerId = setInterval(updateClock, 50);
  }

  function hideSuggestions() {
    ui.suggestions.classList.add('hidden');
    ui.suggestions.replaceChildren();

    suggestionItems = [];
    activeSuggestion = -1;
  }

  // Autocomplete searches the entire film database.
  function renderSuggestions() {
    const query = normalize(ui.input.value);

    selectedCast = null;
    ui.submit.disabled = true;

    if (!query || !currentFilm || answered) {
      return hideSuggestions();
    }

    const matches = allCast
      .filter(person => person.searchName.includes(query))
      .slice(0, MAX_SUGGESTIONS);

    suggestionItems = matches;
    activeSuggestion = -1;

    ui.suggestions.replaceChildren();

    if (!matches.length) {
      return hideSuggestions();
    }

    matches.forEach((person, index) => {
      const button = document.createElement('button');

      button.type = 'button';
      button.className = 'suggestion';
      button.setAttribute('role', 'option');
      button.textContent = person.name;

      button.addEventListener('mousedown', event => {
        event.preventDefault();
      });

      button.addEventListener('click', () => {
        chooseSuggestion(index);
      });

      ui.suggestions.appendChild(button);
    });

    ui.suggestions.classList.remove('hidden');
  }

  function chooseSuggestion(index) {
    const person = suggestionItems[index];

    if (!person || answered) return;

    selectedCast = person;
    ui.input.value = person.name;
    ui.submit.disabled = false;

    hideSuggestions();
    ui.input.focus();
  }

  function filmCategory(film) {
    const value = normalize(
      film.category ||
      film.classification ||
      film.market ||
      ''
    );

    if (
      ['independent', 'indie', 'festival', 'arthouse', 'art house']
        .includes(value)
    ) {
      return 'independent';
    }

    if (
      ['mainstream', 'commercial', 'studio']
        .includes(value)
    ) {
      return 'mainstream';
    }

    return 'unclassified';
  }

  // FILTER: Filipino feature films from 1970 onwards.
  // Only movies are accepted. TV shows, series, episodes,
  // television movies, and shorts are excluded.
  function isEligibleFeature(film) {
    const source = normalize(film.source || 'movie');
    const type = normalize(film.type || 'movie');

    const runtime = Number(
      film.runtime ||
      film.runtimeMinutes ||
      film.duration ||
      0
    );

    const year = Number(film.year || 0);

    // Explicitly reject TV-related sources and types.
    const isTv =
      /\b(tv|television|series|episode|show)\b/.test(source) ||
      /\b(tv|television|series|episode|show)\b/.test(type);

    // Only accept movie records.
    const isMovie =
      source === 'movie' &&
      type === 'movie';

    if (!isMovie) return false;
    if (isTv) return false;

    // 1970 is included.
    if (!year || year < 1970) return false;

    // Exclude shorts and films with missing runtime.
    // Must be strictly greater than 60 minutes.
    if (!runtime || runtime <= 60) return false;

    return true;
  }

  function chooseWeightedFilm(available) {
    const mainstream = available.filter(
      f => f.category === 'mainstream'
    );

    const independent = available.filter(
      f => f.category === 'independent'
    );

    const classified = mainstream.length + independent.length;

    // If categories are not available, use the full eligible pool.
    if (!classified) {
      setFeedback(
        'Database categories not set yet; using all available films.',
        ''
      );

      return available[
        Math.floor(Math.random() * available.length)
      ];
    }

    const chooseMainstream =
      Math.random() < MAINSTREAM_WEIGHT;

    let chosenPool = chooseMainstream
      ? mainstream
      : independent;

    // Fallback if one category has no available films.
    if (!chosenPool.length) {
      chosenPool = chooseMainstream
        ? independent
        : mainstream;
    }

    if (!chosenPool.length) {
      chosenPool = available;
    }

    return chosenPool[
      Math.floor(Math.random() * chosenPool.length)
    ];
  }

  function pickFilm() {
    if (!pool.length) {
      pool = shuffle(films);
    }

    const selected = chooseWeightedFilm(pool);

    if (!selected) return null;

    // Remove selected film so it cannot repeat
    // until the entire pool has been exhausted.
    pool = pool.filter(f =>
      !(f.id === selected.id && f.source === selected.source)
    );

    return selected;
  }

  function loadQuestion() {
    currentFilm = pickFilm();

    if (!currentFilm) {
      return endGame('No more films in the database.');
    }

    answered = false;
    selectedCast = null;

    ui.input.value = '';
    ui.input.disabled = false;
    ui.submit.disabled = true;
    ui.pass.disabled = false;

    ui.type.textContent = 'FILM';
    ui.year.textContent = currentFilm.year || 'YEAR UNKNOWN';
    ui.origin.textContent = 'PHILIPPINES';
    ui.title.textContent = currentFilm.title;

    setFeedback(
      'Start typing any actor name. Suggestions include actors from all films.'
    );

    hideSuggestions();
    startClock();

    ui.input.focus({ preventScroll: true });
  }

  function startGame() {
    if (!films.length || loading) return;

    if (transitionId) {
      clearTimeout(transitionId);
    }

    score = 0;
    rounds = 0;
    strikes = 0;

    pool = shuffle(films);

    updateStats();
    showScreen('game');
    loadQuestion();
  }

  function findCurrentFilmCastMatch(person) {
    if (!person || !currentFilm) return null;

    return currentFilm.cast.find(candidate => {
      const sameId =
        candidate.id &&
        person.id &&
        String(candidate.id) === String(person.id);

      const sameName =
        normalize(candidate.name) === normalize(person.name);

      return sameId || sameName;
    }) || null;
  }

  function resolveAnswer(correct, message, person) {
    if (answered) return;

    answered = true;

    stopClock();
    hideSuggestions();

    ui.input.disabled = true;
    ui.submit.disabled = true;
    ui.pass.disabled = true;

    if (correct) {
      const elapsed =
        GAME_SECONDS -
        Math.max(0, (deadline - Date.now()) / 1000);

      const multiplier = getMultiplier(elapsed);
      const earned = Math.round(BASE_POINTS * multiplier);

      score += earned;
      rounds += 1;

      setFeedback(
        `CORRECT! ${person.name} — +${earned} POINTS (${multiplier.toFixed(1)}×).`,
        'good'
      );
    } else {
      strikes += 1;
      setFeedback(message, 'bad');
    }

    updateStats();

    if (strikes >= 3) {
      transitionId = window.setTimeout(endGame, 1050);
    } else {
      transitionId = window.setTimeout(
        loadQuestion,
        correct ? 650 : 1250
      );
    }
  }

  function submitAnswer(event) {
    event.preventDefault();

    if (answered || !currentFilm) return;

    // Require a dropdown selection.
    if (!selectedCast) {
      setFeedback(
        'Choose an actor from the suggestions first.',
        'bad'
      );
      return;
    }

    const match = findCurrentFilmCastMatch(selectedCast);

    if (match) {
      resolveAnswer(true, '', match);
    } else {
      resolveAnswer(
        false,
        `WRONG ANSWER! ${selectedCast.name} is not in this film's cast.`,
        null
      );
    }
  }

  function passQuestion() {
    if (answered) return;

    resolveAnswer(
      false,
      'PASSED! That counts as a strike.',
      null
    );
  }

  function endGame(reason = '') {
    stopClock();
    hideSuggestions();

    if (reason) {
      setFeedback(reason);
    }

    const previousBest = Number(
      localStorage.getItem(BEST_KEY) || 0
    );

    const best = Math.max(previousBest, score);

    localStorage.setItem(BEST_KEY, String(best));

    ui.finalScore.textContent = score.toLocaleString();
    ui.finalRounds.textContent = rounds.toLocaleString();
    ui.best.textContent = best.toLocaleString();

    showScreen('over');
  }

  function buildGlobalCastIndex(filmList) {
    const people = new Map();

    filmList.forEach(film => {
      film.cast.forEach(person => {
        const key = person.id
          ? `id:${person.id}`
          : `name:${normalize(person.name)}`;

        if (!people.has(key)) {
          people.set(key, {
            id: person.id,
            name: person.name,
            searchName: normalize(person.name)
          });
        }
      });
    });

    return [...people.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  async function loadDatabase() {
    loading = true;

    ui.start.disabled = true;
    ui.start.textContent = 'LOADING FILM DATABASE…';

    try {
      const response = await fetch(
        'data/films.json',
        { cache: 'no-store' }
      );

      if (!response.ok) {
        throw new Error(
          `Could not load data/films.json (${response.status}).`
        );
      }

      const data = await response.json();

      const source = Array.isArray(data)
        ? data
        : data.films;

      films = (source || [])
        .map(film => ({
          id: String(film.id),

          source: normalize(film.source || 'movie'),

          title: String(
            film.title || ''
          ).trim(),

          year: Number(film.year) || null,

          type: normalize(film.type || 'movie'),

          runtime: Number(
            film.runtime ||
            film.runtimeMinutes ||
            film.duration ||
            0
          ),

          category: filmCategory(film),

          cast: (film.cast || [])
            .filter(person => person && person.name)
            .map(person => ({
              id: String(
                person.id || normalize(person.name)
              ),
              name: String(person.name).trim()
            }))
        }))
        .filter(film =>
          film.title &&
          film.cast.length > 0 &&
          film.year &&
          isEligibleFeature(film)
        );

      if (!films.length) {
        throw new Error(
          'No eligible feature films from 1970 onwards with cast members were found in data/films.json. Check that your JSON contains source, type, year, runtime, and cast.'
        );
      }

      allCast = buildGlobalCastIndex(films);

      if (!allCast.length) {
        throw new Error(
          'No cast members were found in the film database.'
        );
      }

      const classifiedCount = films.filter(
        film => film.category !== 'unclassified'
      ).length;

      ui.start.disabled = false;
      ui.start.textContent = 'START NAMING';

      if (classifiedCount === 0) {
        setFeedback(
          'Database loaded. Add category: mainstream or independent to films.json to activate the 90/10 split.'
        );
      }

      console.info(
        `HulaWho loaded ${films.length} eligible films from 1970 onwards and ${allCast.length} unique cast members. ${classifiedCount} films have category labels.`
      );

    } catch (error) {
      ui.start.disabled = true;
      ui.start.textContent = 'DATABASE NOT FOUND';

      const note = document.querySelector('.small-note');

      if (note) {
        note.textContent =
          `${error.message} See README.md for setup.`;
      }

      console.error(error);

    } finally {
      loading = false;
    }
  }

  // BUTTON EVENTS

  ui.start.addEventListener('click', startGame);

  ui.quit.addEventListener('click', () => {
    stopClock();

    if (transitionId) {
      clearTimeout(transitionId);
    }

    showScreen('intro');
  });

  ui.again.addEventListener('click', startGame);

  ui.home.addEventListener('click', () => {
    showScreen('intro');
  });

  ui.form.addEventListener('submit', submitAnswer);

  ui.pass.addEventListener('click', passQuestion);

  ui.input.addEventListener('input', renderSuggestions);

  ui.input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && suggestionItems.length) {
      event.preventDefault();

      activeSuggestion = Math.min(
        activeSuggestion + 1,
        suggestionItems.length - 1
      );

      [...ui.suggestions.children].forEach((el, index) => {
        el.classList.toggle(
          'active',
          index === activeSuggestion
        );
      });

    } else if (
      event.key === 'ArrowUp' &&
      suggestionItems.length
    ) {
      event.preventDefault();

      activeSuggestion = Math.max(
        activeSuggestion - 1,
        0
      );

      [...ui.suggestions.children].forEach((el, index) => {
        el.classList.toggle(
          'active',
          index === activeSuggestion
        );
      });

    } else if (
      event.key === 'Enter' &&
      activeSuggestion >= 0
    ) {
      event.preventDefault();
      chooseSuggestion(activeSuggestion);

    } else if (event.key === 'Escape') {
      hideSuggestions();
    }
  });

  ui.input.addEventListener('blur', () => {
    window.setTimeout(hideSuggestions, 120);
  });

  document.addEventListener('keydown', event => {
    if (
      screens.game.classList.contains('hidden') ||
      answered
    ) {
      return;
    }

    if (event.key === 'Escape') {
      passQuestion();
    }
  });

  // LOAD DATABASE
  loadDatabase();

})();
