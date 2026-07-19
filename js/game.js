const bus = GameBus.connect(() => window.opener);

const podiumRow = document.getElementById("podium-row");
const numberlineEl = document.getElementById("numberline");
const potValueEl = document.getElementById("pot-value");
const potDisplayEl = document.getElementById("pot-display");
const podiumTemplate = document.getElementById("podium-template");
const ballTemplate = document.getElementById("ball-template");

const PHASE = NumberLine.PHASE;
// Matches the CSS ball flip transition (transform 0.6s) plus a small buffer.
const BALL_FLIP_MS = 650;

let state = NumberLine.createInitialState();
// Preserve player names/scores across reloads.
state.players = NumberLine.loadStoredPlayers();
if (!NumberLine.MULTIPLIER_OPTIONS.includes(state.multiplier)) {
  state.multiplier = NumberLine.DEFAULT_MULTIPLIER;
}

const podiumElements = [];
const ballElements = [];
let lineRegenTimer = null;
let flashTimer = null;
let flashNonce = 0;
let lastFlashNonce = 0;

/* ------------------------------------------------------------------ */
/* Game logic (authoritative)                                          */
/* ------------------------------------------------------------------ */

function clearGuess() {
  state.pendingGuess = null;
  state.guessIndex = null;
  state.pendingReveal = false;
  state.dangerCheckDone = false;
}

function startNewQuestion({ clearLockouts = false } = {}) {
  state.questionNumber += 1;
  state.buzzedPlayer = null;
  state.inControlPlayer = null;
  state.rewardPending = false;
  state.wrongPlayer = null;
  clearGuess();
  state.players.forEach((player) => {
    player.answeredWrongThisQuestion = false;
    if (clearLockouts) player.lockedOutForQuestion = null;
  });
  state.phase = NumberLine.isLineComplete(state) ? PHASE.ROUND_OVER : PHASE.AWAITING_BUZZ;
}

// Reset the round, flip any revealed balls face-down, and only generate the new
// numbers once that flip has finished (so numbers never visibly swap face-up).
function beginLine({ clearScores }) {
  window.clearTimeout(lineRegenTimer);
  window.clearTimeout(flashTimer);
  flashTimer = null;

  const anyRevealed = state.balls.some((ball) => ball.revealed);
  // Keep the current ball values during the flip-down; hide them all.
  state.balls = state.balls.map((ball) => ({ ...ball, revealed: false }));
  state.revealedCount = 0;
  state.pot = 0;
  state.phase = PHASE.AWAITING_BUZZ;
  state.questionNumber = 1;
  state.buzzedPlayer = null;
  state.inControlPlayer = null;
  state.rewardPending = false;
  state.flash = null;
  state.wrongPlayer = null;
  state.dangerIndexes = [];
  state.dangerHitIndexes = [];
  state.dangerExposed = false;
  clearGuess();
  state.players.forEach((player) => {
    player.lockedOutForQuestion = null;
    player.answeredWrongThisQuestion = false;
    if (clearScores) player.score = 0;
  });
  state.message = clearScores
    ? "Game reset. Scores, lockouts, and buzzers cleared — players may buzz in (1 / 2 / 3)."
    : "New number line! Players may buzz in (1 / 2 / 3).";

  syncState();

  const delay = anyRevealed ? BALL_FLIP_MS : 0;
  lineRegenTimer = window.setTimeout(() => {
    lineRegenTimer = null;
    state.balls = NumberLine.generateBalls();
    syncState();
  }, delay);
}

function newLine() {
  beginLine({ clearScores: false });
}

function revealNumber() {
  if (state.pendingReveal) return;
  const index = NumberLine.nextIndex(state);
  if (index === null) return;

  // Reward reveal: the first reveal after a correct buzz-in. The revealed number
  // is added to the pot and becomes the baseline for the run's first guess. This
  // happens on every run (including after banking or splitting the pot).
  if (state.phase === PHASE.IN_CONTROL && state.rewardPending) {
    const ball = state.balls[index];
    ball.revealed = true;
    state.revealedCount += 1;
    state.rewardPending = false;

    const points = NumberLine.ballPoints(ball, state.multiplier);
    state.pot += points;
    const name = state.players[state.inControlPlayer]?.name || "Player";
    const doubleNote = ball.isLast ? " (double points!)" : "";
    if (NumberLine.isLineComplete(state)) {
      state.message = `${ball.value} revealed — ${points}${doubleNote} added to the pot. End of the line — ${name}, bank your pot!`;
    } else {
      state.message = `${ball.value} revealed — ${points}${doubleNote} added to the pot. ${name}, guess higher or lower (or bank).`;
    }
    return;
  }

  // A guess reveal requires an in-control player with a declared guess. It does
  // NOT score here — it is scored (added or split) by resolve(). The green/red
  // flash waits until the flip animation finishes.
  if (state.phase !== PHASE.IN_CONTROL || !state.pendingGuess) return;

  state.balls[index].revealed = true;
  state.revealedCount += 1;
  state.guessIndex = index;
  state.pendingReveal = true;
  state.dangerCheckDone = false;

  const wrong = NumberLine.isPendingGuessWrong(state);
  if (wrong && state.dangerIndexes.length > 0) {
    state.message = `Revealed ${state.balls[index].value}. Wrong guess — Danger Check, then Resolve.`;
  } else {
    state.message = `Revealed ${state.balls[index].value}. Resolve to score.`;
  }
  scheduleGuessFlash(index);
}

// After the ball has fully flipped, flash green (correct) or red (wrong).
function scheduleGuessFlash(index) {
  window.clearTimeout(flashTimer);
  const baseValue = state.balls[index - 1]?.value;
  const ball = state.balls[index];
  const guess = state.pendingGuess;
  if (baseValue == null || !ball || !guess) return;

  const isHigher = ball.value > baseValue;
  const correct =
    (guess === "higher" && isHigher) || (guess === "lower" && !isHigher);

  flashTimer = window.setTimeout(() => {
    flashTimer = null;
    state.flash = {
      index,
      result: correct ? "correct" : "wrong",
      nonce: (flashNonce += 1),
    };
    syncState();
  }, BALL_FLIP_MS);
}

function buzzIn(playerIndex) {
  if (!NumberLine.canBuzz(state, playerIndex)) return;
  state.buzzedPlayer = playerIndex;
  state.wrongPlayer = null;
  state.phase = PHASE.BUZZED;
  state.message = `${state.players[playerIndex].name} buzzed in — judge their answer.`;
}

function judge(correct) {
  if (state.phase !== PHASE.BUZZED || state.buzzedPlayer === null) return;
  const playerIndex = state.buzzedPlayer;
  const player = state.players[playerIndex];

  if (correct) {
    state.inControlPlayer = playerIndex;
    state.buzzedPlayer = null;
    state.wrongPlayer = null;
    state.phase = PHASE.IN_CONTROL;
    if (state.revealedCount === 0) {
      // First number of the line: reveal it (adds to the pot) to set the baseline.
      state.rewardPending = true;
      state.message = `${player.name} is in control. Reveal the first number to add it to the pot.`;
    } else {
      // Going forward, control means calling higher or lower for the next number.
      state.rewardPending = false;
      const baseValue = state.balls[NumberLine.baseIndex(state)].value;
      state.message = `${player.name} is in control. Higher or lower than ${baseValue}?`;
    }
  } else {
    // Only one player may be locked out at a time — clear any prior lockouts.
    state.players.forEach((other) => {
      other.lockedOutForQuestion = null;
      other.answeredWrongThisQuestion = false;
    });
    player.answeredWrongThisQuestion = true;
    player.lockedOutForQuestion = state.questionNumber + 1;
    state.buzzedPlayer = null;
    state.wrongPlayer = playerIndex;
    state.phase = PHASE.AWAITING_BUZZ;
    state.message = `${player.name} is wrong — locked out of the next question. Others may buzz.`;
  }
}

// Transfer control to another contestant at a decision point. This preserves the
// current pot and number-line position, including a pending first reward reveal.
function makeActive(playerIndex) {
  if (state.phase !== PHASE.IN_CONTROL) return;
  if (state.pendingGuess || state.pendingReveal) return;
  if (NumberLine.nextIndex(state) === null) return;
  if (playerIndex === state.inControlPlayer) return;

  const player = state.players[playerIndex];
  if (!player) return;

  state.inControlPlayer = playerIndex;
  state.buzzedPlayer = null;
  state.wrongPlayer = null;
  player.lockedOutForQuestion = null;
  player.answeredWrongThisQuestion = false;

  if (state.rewardPending) {
    state.message = `${player.name} has been made active. Reveal the first number to add it to the pot.`;
  } else {
    const baseValue = state.balls[NumberLine.baseIndex(state)]?.value;
    state.message = `${player.name} has been made active. Higher or lower than ${baseValue}?`;
  }
}

function splitPot(excludePlayerIndex) {
  const share = Math.floor(state.pot / 2);
  if (share > 0) {
    state.players.forEach((player, index) => {
      if (index !== excludePlayerIndex) {
        player.score += share;
      }
    });
  }
  state.pot = 0;
}

// Declare (or clear) the higher/lower guess. Shows the triangle indicator.
function setGuess(direction) {
  if (state.phase !== PHASE.IN_CONTROL) return;
  if (state.pendingReveal || state.rewardPending) return;
  if (NumberLine.baseIndex(state) === null) return;
  const index = NumberLine.nextIndex(state);
  if (index === null) return;

  if (direction !== "higher" && direction !== "lower") {
    state.pendingGuess = null;
    state.guessIndex = null;
    state.message = "Guess cleared. Bank the pot or guess again.";
    return;
  }

  state.pendingGuess = direction;
  state.guessIndex = index;
  const name = state.players[state.inControlPlayer]?.name || "Player";
  state.message = `${name} guesses ${direction.toUpperCase()}. Reveal the number.`;
}

// Score the revealed guess: add to the pot if correct, split it if wrong.
function resolve() {
  if (state.phase !== PHASE.IN_CONTROL || !state.pendingReveal) return;
  const index = state.guessIndex;
  if (index === null || index < 1) return;

  // Wrong guesses with a danger square must Danger Check before Resolve.
  if (
    NumberLine.isPendingGuessWrong(state) &&
    state.dangerIndexes.length > 0 &&
    !state.dangerCheckDone
  ) {
    state.message = "Danger Check first, then Resolve.";
    return;
  }

  const baseValue = state.balls[index - 1].value;
  const ball = state.balls[index];
  const isHigher = ball.value > baseValue;
  const correct =
    (state.pendingGuess === "higher" && isHigher) ||
    (state.pendingGuess === "lower" && !isHigher);
  const points = NumberLine.ballPoints(ball, state.multiplier);
  const controllerName = state.players[state.inControlPlayer]?.name || "Player";
  const doubleNote = ball.isLast ? " (double points!)" : "";

  if (correct) {
    state.pot += points;
    state.pendingGuess = null;
    state.guessIndex = null;
    state.pendingReveal = false;
    state.dangerCheckDone = false;
    if (NumberLine.isLineComplete(state)) {
      state.message = `Correct! ${ball.value} added ${points}${doubleNote}. End of the line — ${controllerName}, bank your pot!`;
    } else {
      state.message = `Correct! ${ball.value} added ${points}${doubleNote} to the pot. Guess again or bank.`;
    }
  } else {
    const excluded = state.inControlPlayer;
    const potBefore = state.pot;
    splitPot(excluded);
    const share = Math.floor(potBefore / 2);
    // Wrong guess ends the run — open all buzzers and clear podium outlines.
    startNewQuestion({ clearLockouts: true });
    if (potBefore > 0) {
      state.message = `Wrong! It was ${ball.value}. The pot of ${potBefore} is split — ${share} to each of the other two players.`;
    } else {
      state.message = `Wrong! It was ${ball.value}. No pot to split. New question.`;
    }
    if (state.phase === PHASE.ROUND_OVER) {
      state.message += " The line is complete — generate a new one.";
    }
  }
}

function bank() {
  if (state.phase !== PHASE.IN_CONTROL) return;
  if (state.pendingReveal) return;
  const player = state.players[state.inControlPlayer];
  const banked = state.pot;
  player.score += banked;
  state.pot = 0;
  const name = player.name;
  // Banking ends the run — open all buzzers for the next question.
  startNewQuestion({ clearLockouts: true });
  if (state.phase === PHASE.ROUND_OVER) {
    state.message = `${name} banked ${banked}. The line is complete — generate a new one.`;
  } else {
    state.message = `${name} banked ${banked}! Buzzers reset — new question.`;
  }
}

// Secretly assign 1–3 of the ten slots as danger squares. Chosen indexes are
// never sent to the controller.
function assignDangerSquares(count) {
  const requested = Math.round(Number(count));
  const n = Math.min(3, Math.max(1, Number.isFinite(requested) ? requested : 1));
  const pool = Array.from({ length: NumberLine.SLOT_COUNT }, (_, index) => index);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  state.dangerIndexes = pool.slice(0, n);
  state.dangerHitIndexes = [];
  state.dangerExposed = false;
  state.message = `${n} danger square${n === 1 ? "" : "s"} assigned.`;
}

// Reveal every danger mark once the full line is shown.
function showDangerSquares() {
  if (!NumberLine.isLineComplete(state)) return;
  if (!state.dangerIndexes.length) return;
  state.dangerExposed = true;
  state.message = "Danger squares revealed.";
}

// Danger Check is only for a wrong guess after reveal, before Resolve.
// Danger → bankrupt and mark that spot only. Safe → green flash.
function dangerCheck() {
  if (state.phase !== PHASE.IN_CONTROL || state.inControlPlayer === null) return;
  if (!state.dangerIndexes.length) return;
  if (!state.pendingReveal || !NumberLine.isPendingGuessWrong(state)) return;
  if (state.dangerCheckDone) return;

  const index = state.guessIndex;
  if (index === null) return;

  const player = state.players[state.inControlPlayer];
  const name = player?.name || "Player";

  if (state.dangerIndexes.includes(index)) {
    const lostScore = player.score;
    const lostPot = state.pot;
    player.score = 0;
    state.pot = 0;
    if (!state.dangerHitIndexes.includes(index)) {
      state.dangerHitIndexes.push(index);
    }
    startNewQuestion({ clearLockouts: true });
    let detail = `${name} hits a DANGER square and goes bankrupt`;
    if (lostScore > 0 || lostPot > 0) {
      detail += ` (lost ${lostScore} score`;
      if (lostPot > 0) detail += ` and ${lostPot} pot`;
      detail += ")";
    }
    state.message = `${detail}! All buzzers open.`;
    if (state.phase === PHASE.ROUND_OVER) {
      state.message += " The line is complete — generate a new one.";
    }
  } else {
    state.dangerCheckDone = true;
    state.flash = { index, result: "correct", nonce: (flashNonce += 1) };
    state.message = "Danger check clear — that space is safe. Resolve to split the pot.";
  }
}

function resetBuzzers() {
  state.buzzedPlayer = null;
  state.inControlPlayer = null;
  state.rewardPending = false;
  state.wrongPlayer = null;
  clearGuess();
  state.players.forEach((player) => {
    player.lockedOutForQuestion = null;
    player.answeredWrongThisQuestion = false;
  });
  state.questionNumber += 1;
  state.phase = NumberLine.isLineComplete(state) ? PHASE.ROUND_OVER : PHASE.AWAITING_BUZZ;
  state.message = "Buzzers and lockouts reset — new question.";
}

// Pass on the current buzz without locking anyone out — move to the next question.
function passQuestion() {
  if (state.phase !== PHASE.BUZZED || state.buzzedPlayer === null) return;
  startNewQuestion();
  state.message = "Passed — next question. Players may buzz in.";
}

function clearLockouts() {
  state.players.forEach((player) => {
    player.lockedOutForQuestion = null;
    player.answeredWrongThisQuestion = false;
  });
  state.wrongPlayer = null;
  state.message = "Lockouts cleared.";
}

function setPlayerName(playerIndex, name) {
  const player = state.players[playerIndex];
  if (!player) return;
  const trimmed = typeof name === "string" ? name.trim() : "";
  player.name = trimmed || `Player ${playerIndex + 1}`;
}

function setPlayerScore(playerIndex, score) {
  const player = state.players[playerIndex];
  if (!player) return;
  const value = Number(score);
  player.score = Number.isFinite(value) ? Math.round(value) : 0;
}

function clearAllScores() {
  state.players.forEach((player) => {
    player.score = 0;
  });
  state.message = "All scores cleared.";
}

function setMultiplier(value) {
  const multiplier = Number(value);
  if (!NumberLine.MULTIPLIER_OPTIONS.includes(multiplier)) return;
  state.multiplier = multiplier;
  state.message = `Pot multiplier set to x${multiplier}.`;
}

function setCurrency(currency) {
  if (!NumberLine.CURRENCY[currency]) return;
  state.currency = currency;
  const label = NumberLine.CURRENCY[currency].label;
  state.message = `Currency set to ${label}.`;
}

// Full reset: fresh number line, scores cleared, lockouts cleared. Names kept.
function resetGame() {
  beginLine({ clearScores: true });
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function buildPodiums() {
  podiumRow.innerHTML = "";
  podiumElements.length = 0;

  state.players.forEach((_, index) => {
    const node = podiumTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.playerIndex = String(index);
    podiumRow.appendChild(node);
    podiumElements.push(node);
  });
}

function renderPodiums() {
  if (podiumElements.length !== state.players.length) buildPodiums();

  state.players.forEach((player, index) => {
    const node = podiumElements[index];
    if (!node) return;

    const isControl = state.inControlPlayer === index;
    const isBuzzed = state.buzzedPlayer === index;
    const isLocked = NumberLine.isLockedOut(state, index);
    const isWrong = state.wrongPlayer === index || (isLocked && !isControl && !isBuzzed);

    node.classList.toggle("is-active", isControl);
    node.classList.toggle("is-buzzed", isBuzzed && !isControl);
    node.classList.toggle("is-wrong", isWrong && !isControl && !isBuzzed);
    node.classList.toggle("is-locked", isLocked && !isControl && !isBuzzed);

    node.querySelector(".player-podium-name").textContent = player.name;
    node.querySelector(".player-podium-score").textContent = NumberLine.formatMoney(
      player.score,
      state.currency
    );
  });
}

function buildNumberline() {
  numberlineEl.innerHTML = "";
  ballElements.length = 0;

  state.balls.forEach((ball, index) => {
    const node = ballTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.index = String(index);
    node.classList.toggle("is-double", ball.isLast);
    numberlineEl.appendChild(node);
    ballElements.push(node);
  });
}

function renderNumberline() {
  if (ballElements.length !== state.balls.length) buildNumberline();

  const baseIndex = NumberLine.baseIndex(state);
  // The guessed circle: while a guess is pending it sits on the next ball;
  // once revealed the guess stays pinned to that (now revealed) ball.
  const guessIndex = state.pendingGuess ? state.guessIndex : null;

  state.balls.forEach((ball, index) => {
    const node = ballElements[index];
    if (!node) return;
    node.classList.toggle("is-revealed", ball.revealed);
    node.classList.toggle("is-base", index === baseIndex);
    // The value lives on the back face; toggling `is-revealed` flips it in.
    node.querySelector(".nl-ball-value").textContent = String(ball.value);

    const upEl = node.querySelector(".nl-guess-up");
    const downEl = node.querySelector(".nl-guess-down");
    const showHigher = index === guessIndex && state.pendingGuess === "higher";
    const showLower = index === guessIndex && state.pendingGuess === "lower";
    if (upEl) upEl.hidden = !showHigher;
    if (downEl) downEl.hidden = !showLower;

    const isDanger = state.dangerIndexes.includes(index);
    const showDanger =
      isDanger &&
      (state.dangerExposed || (state.dangerHitIndexes || []).includes(index));
    node.classList.toggle("is-danger", showDanger);
  });

  triggerFlash();
}

// Flash the resolved ball green (correct) or red (wrong), then fade back. Only
// fires once per resolve, tracked by an incrementing nonce.
function triggerFlash() {
  const flash = state.flash;
  if (!flash || flash.nonce === lastFlashNonce) return;
  lastFlashNonce = flash.nonce;

  const node = ballElements[flash.index];
  if (!node) return;

  const cls = flash.result === "wrong" ? "flash-wrong" : "flash-correct";
  node.classList.remove("flash-correct", "flash-wrong");
  // Force reflow so the animation restarts even on the same element.
  void node.offsetWidth;
  node.classList.add(cls);
  window.setTimeout(() => node.classList.remove(cls), 1000);
}

function renderPot() {
  potValueEl.textContent = NumberLine.formatMoney(state.pot, state.currency);
  potDisplayEl.classList.toggle("is-empty", state.pot <= 0);
}

function render() {
  renderPodiums();
  renderNumberline();
  renderPot();
}

/* ------------------------------------------------------------------ */
/* Sync + commands                                                     */
/* ------------------------------------------------------------------ */

function syncState() {
  render();
  NumberLine.saveStoredPlayers(state.players);
  bus.send({ type: "STATE", ...NumberLine.serialize(state) });
}

function handleCommand(message) {
  switch (message.action) {
    case "NEW_LINE":
      newLine();
      break;
    case "REVEAL_NUMBER":
      revealNumber();
      break;
    case "BUZZ_IN":
      if (typeof message.player === "number") buzzIn(message.player);
      break;
    case "JUDGE":
      judge(!!message.correct);
      break;
    case "MAKE_ACTIVE":
      if (typeof message.player === "number") makeActive(message.player);
      break;
    case "PASS":
      passQuestion();
      break;
    case "SET_GUESS":
      setGuess(message.direction);
      break;
    case "RESOLVE":
      resolve();
      break;
    case "BANK":
      bank();
      break;
    case "ASSIGN_DANGER":
      assignDangerSquares(message.count);
      break;
    case "SHOW_DANGER":
      showDangerSquares();
      break;
    case "DANGER_CHECK":
      dangerCheck();
      break;
    case "RESET_BUZZERS":
      resetBuzzers();
      break;
    case "CLEAR_LOCKOUTS":
      clearLockouts();
      break;
    case "SET_PLAYER_NAME":
      if (typeof message.player === "number") setPlayerName(message.player, message.name);
      break;
    case "SET_PLAYER_SCORE":
      if (typeof message.player === "number") setPlayerScore(message.player, message.score);
      break;
    case "CLEAR_SCORES":
      clearAllScores();
      break;
    case "SET_MULTIPLIER":
      setMultiplier(message.multiplier);
      break;
    case "SET_CURRENCY":
      setCurrency(message.currency);
      break;
    case "RESET_GAME":
      resetGame();
      break;
    default:
      return;
  }
  syncState();
}

bus.onMessage((message) => {
  if (message.type === "PING") {
    syncState();
  } else if (message.type === "COMMAND") {
    handleCommand(message);
  }
});

/* ------------------------------------------------------------------ */
/* Viewport scaling                                                    */
/* ------------------------------------------------------------------ */

const GAME_DESIGN_WIDTH = 1920;
const GAME_DESIGN_HEIGHT = 1080;

function fitGameViewport() {
  const scaler = document.getElementById("game-viewport-scaler");
  const viewport = document.getElementById("game-viewport");
  if (!scaler || !viewport) return;

  const scale = Math.min(
    window.innerWidth / GAME_DESIGN_WIDTH,
    window.innerHeight / GAME_DESIGN_HEIGHT
  );

  scaler.style.width = `${GAME_DESIGN_WIDTH * scale}px`;
  scaler.style.height = `${GAME_DESIGN_HEIGHT * scale}px`;
  viewport.style.transform = `scale(${scale})`;
}

window.addEventListener("resize", fitGameViewport);
fitGameViewport();

buildPodiums();
buildNumberline();
render();
syncState();
bus.send({ type: "GAME_READY" });
