(() => {
  'use strict';
  const GAME_SECONDS = 10;
  const BASE_POINTS = 100;
  const MULTIPLIER_START = 1.5;
  const MULTIPLIER_FLOOR = 1.0;
  const MULTIPLIER_STEP_SECONDS = 1;
  const BEST_KEY = 'ffs-best-score-v1';
  const FALLBACK_POSTER = 'assets/default-poster.svg';

  const $ = (id) => document.getElementById(id);
  const screens = { intro: $('introScreen'), game: $('gameScreen'), over: $('gameOverScreen') };
  const ui = {
    start: $('startButton'), quit: $('quitButton'), again: $('playAgainButton'), home: $('homeButton'), pass: $('passButton'),
    score: $('scoreValue'), rounds: $('roundValue'), strikes: $('strikeIcons'), poster: $('filmPoster'),
    type: $('filmType'), year: $('filmYear'), origin: $('filmOrigin'), title: $('filmTitle'),
    input: $('castInput'), suggestions: $('suggestions'), form: $('answerForm'), submit: $('submitButton'),
    feedback: $('feedback'), timer: $('timerValue'), timerBar: $('timerBar'), multiplier: $('multiplierValue'),
    multiplierBar: $('multiplierBar'), finalScore: $('finalScore'), finalRounds: $('finalRounds'), best: $('bestScore')
  };

  let films = [];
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

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('hidden', key !== name));
  }
  function normalize(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function shuffle(array) {
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  function pickByEra(list) {
    const roll = Math.random() * 100;
    const era = roll < 80 ? 'modern' : roll < 90 ? 'classic' : 'vintage';
    const yearOf = (film) => Number(film.year) || 0;
    let choices = list.filter(f => era === 'modern' ? yearOf(f) >= 2000 : era === 'classic' ? yearOf(f) >= 1970 && yearOf(f) < 2000 : yearOf(f) > 0 && yearOf(f) < 1970);
    if (!choices.length) choices = list;
    const selected = choices[Math.floor(Math.random() * choices.length)];
    return selected;
  }
  function updateStats() {
    ui.score.textContent = score.toLocaleString();
    ui.rounds.textContent = rounds.toLocaleString();
    [...ui.strikes.children].forEach((node, index) => node.classList.toggle('active', index < strikes));
  }
  function setFeedback(message, type = '') {
    ui.feedback.textContent = message;
    ui.feedback.className = `feedback ${type}`.trim();
  }
  function getMultiplier(elapsed) {
    const drops = Math.floor(elapsed / MULTIPLIER_STEP_SECONDS);
    return Math.max(MULTIPLIER_FLOOR, MULTIPLIER_START - drops * 0.1);
  }
  function updateClock() {
    if (answered || !currentFilm) return;
    remaining = Math.max(0, (deadline - Date.now()) / 1000);
    const elapsed = GAME_SECONDS - remaining;
    const multiplier = getMultiplier(elapsed);
    const points = Math.round(BASE_POINTS * multiplier);
    ui.timer.textContent = remaining.toFixed(1);
    ui.timerBar.style.width = `${(remaining / GAME_SECONDS) * 100}%`;
    ui.timerBar.classList.toggle('warning', remaining <= 3);
    ui.timer.classList.toggle('warning', remaining <= 3);
    ui.multiplier.textContent = `${multiplier.toFixed(1)}×`;
    const small = document.createElement('small');
    small.textContent = `${points} PTS`;
    ui.multiplier.appendChild(small);
    ui.multiplierBar.style.width = `${((multiplier - MULTIPLIER_FLOOR) / (MULTIPLIER_START - MULTIPLIER_FLOOR)) * 100}%`;
    if (remaining <= 0) resolveAnswer(false, 'TIMEOUT! The clock ran out.', null);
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
  function renderSuggestions() {
    const query = normalize(ui.input.value);
    selectedCast = null;
    ui.submit.disabled = true;
    if (query.length < 1 || !currentFilm) return hideSuggestions();
    const matches = currentFilm.cast.filter(person => normalize(person.name).includes(query)).slice(0, 8);
    suggestionItems = matches;
    activeSuggestion = -1;
    ui.suggestions.replaceChildren();
    if (!matches.length) return hideSuggestions();
    matches.forEach((person, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'suggestion'; button.role = 'option';
      button.textContent = person.name;
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => chooseSuggestion(index));
      ui.suggestions.appendChild(button);
    });
    ui.suggestions.classList.remove('hidden');
  }
  function chooseSuggestion(index) {
    const person = suggestionItems[index];
    if (!person) return;
    selectedCast = person;
    ui.input.value = person.name;
    ui.submit.disabled = false;
    hideSuggestions();
    ui.input.focus();
  }
  function pickFilm() {
    if (!pool.length) pool = shuffle(films);
    // The pool is shuffled but each next selection still follows the requested era weighting.
    const selected = pickByEra(pool);
    if (!selected) return null;
    pool = pool.filter(f => f.id !== selected.id || f.source !== selected.source);
    return selected;
  }
  function loadQuestion() {
    currentFilm = pickFilm();
    if (!currentFilm) return endGame('No more films in the database.');
    answered = false;
    selectedCast = null;
    ui.input.value = '';
    ui.input.disabled = false;
    ui.submit.disabled = true;
    ui.pass.disabled = false;
    ui.poster.src = currentFilm.poster || FALLBACK_POSTER;
    ui.poster.onerror = () => { ui.poster.onerror = null; ui.poster.src = FALLBACK_POSTER; };
    ui.type.textContent = currentFilm.type === 'tv' ? 'TV' : currentFilm.type === 'tv_movie' ? 'TV MOVIE' : 'FILM';
    ui.year.textContent = currentFilm.year || 'YEAR UNKNOWN';
    ui.origin.textContent = 'PHILIPPINES';
    ui.title.textContent = currentFilm.title;
    setFeedback('Start typing a cast member. Choose a name from the dropdown.');
    hideSuggestions();
    startClock();
    ui.input.focus({ preventScroll: true });
  }
  function startGame() {
    if (!films.length || loading) return;
    score = 0; rounds = 0; strikes = 0; pool = shuffle(films);
    updateStats(); showScreen('game'); loadQuestion();
  }
  function resolveAnswer(correct, message, person) {
    if (answered) return;
    answered = true;
    stopClock(); hideSuggestions();
    ui.input.disabled = true; ui.submit.disabled = true; ui.pass.disabled = true;
    if (correct) {
      const elapsed = GAME_SECONDS - Math.max(0, (deadline - Date.now()) / 1000);
      const multiplier = getMultiplier(elapsed);
      const earned = Math.round(BASE_POINTS * multiplier);
      score += earned; rounds += 1;
      setFeedback(`CORRECT! ${person.name} — +${earned} POINTS (${multiplier.toFixed(1)}×).`, 'good');
    } else {
      strikes += 1;
      setFeedback(message, 'bad');
    }
    updateStats();
    if (strikes >= 3) {
      window.setTimeout(endGame, 1050);
    } else {
      window.setTimeout(loadQuestion, correct ? 650 : 1250);
    }
  }
  function submitAnswer(event) {
    event.preventDefault();
    if (answered || !currentFilm) return;
    const typed = normalize(ui.input.value);
    const matched = currentFilm.cast.find(person => normalize(person.name) === typed);
    if (selectedCast && matched && selectedCast.id === matched.id) {
      resolveAnswer(true, '', matched);
    } else if (matched) {
      resolveAnswer(true, '', matched);
    } else {
      resolveAnswer(false, 'WRONG ANSWER! That name is not in this title’s cast.', null);
    }
  }
  function passQuestion() {
    if (answered) return;
    resolveAnswer(false, 'PASSED! That counts as a strike.', null);
  }
  function endGame(reason = '') {
    stopClock(); hideSuggestions();
    if (reason) setFeedback(reason);
    const best = Math.max(Number(localStorage.getItem(BEST_KEY) || 0), score);
    localStorage.setItem(BEST_KEY, String(best));
    ui.finalScore.textContent = score.toLocaleString();
    ui.finalRounds.textContent = rounds.toLocaleString();
    ui.best.textContent = best.toLocaleString();
    showScreen('over');
  }
  async function loadDatabase() {
    loading = true;
    ui.start.disabled = true;
    ui.start.textContent = 'LOADING FILM DATABASE…';
    try {
      const response = await fetch('data/films.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Could not load data/films.json (${response.status}).`);
      const data = await response.json();
      const source = Array.isArray(data) ? data : data.films;
      films = (source || []).map(film => ({
        id: String(film.id), source: film.source || 'movie', title: String(film.title || '').trim(),
        year: Number(film.year) || null, type: film.type || 'movie', poster: film.poster || null,
        cast: (film.cast || []).filter(p => p && p.name).map(p => ({ id: String(p.id || normalize(p.name)), name: String(p.name).trim() }))
      })).filter(f => f.title && f.cast.length > 0 && f.year);
      if (!films.length) throw new Error('The film database is empty. Run the database builder to generate films.json.');
      ui.start.disabled = false;
      ui.start.textContent = 'START SURVIVING';
    } catch (error) {
      ui.start.disabled = true;
      ui.start.textContent = 'DATABASE NOT FOUND';
      const note = document.querySelector('.small-note');
      note.textContent = `${error.message} See README.md for setup.`;
      console.error(error);
    } finally { loading = false; }
  }

  ui.start.addEventListener('click', startGame);
  ui.quit.addEventListener('click', () => { stopClock(); showScreen('intro'); });
  ui.again.addEventListener('click', startGame);
  ui.home.addEventListener('click', () => showScreen('intro'));
  ui.form.addEventListener('submit', submitAnswer);
  ui.pass.addEventListener('click', passQuestion);
  ui.input.addEventListener('input', renderSuggestions);
  ui.input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' && suggestionItems.length) { event.preventDefault(); activeSuggestion = Math.min(activeSuggestion + 1, suggestionItems.length - 1); [...ui.suggestions.children].forEach((el, i) => el.classList.toggle('active', i === activeSuggestion)); }
    else if (event.key === 'ArrowUp' && suggestionItems.length) { event.preventDefault(); activeSuggestion = Math.max(activeSuggestion - 1, 0); [...ui.suggestions.children].forEach((el, i) => el.classList.toggle('active', i === activeSuggestion)); }
    else if (event.key === 'Enter' && activeSuggestion >= 0) { event.preventDefault(); chooseSuggestion(activeSuggestion); }
    else if (event.key === 'Escape') hideSuggestions();
  });
  ui.input.addEventListener('blur', () => window.setTimeout(hideSuggestions, 120));
  document.addEventListener('keydown', event => {
    if (screens.game.classList.contains('hidden') || answered) return;
    if (event.key === 'Escape') passQuestion();
  });
  loadDatabase();
})();
