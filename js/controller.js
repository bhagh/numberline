let gameWindow = null;
const bus = GameBus.connect(() => gameWindow);

const statusBar = document.getElementById("status-bar");
const statusText = document.getElementById("status-text");
const openGameBtn = document.getElementById("open-game-btn");
const optionsBtn = document.getElementById("options-btn");
const optionsPanel = document.getElementById("options-panel");
const currencyBtns = Array.from(document.querySelectorAll(".currency-btn"));
const controllerHint = document.getElementById("controller-hint");

const roundPhaseEl = document.getElementById("round-phase");
const roundMessageEl = document.getElementById("round-message");
const roundPotEl = document.getElementById("round-pot");

const newLineBtn = document.getElementById("new-line-btn");
const resetBuzzersBtn = document.getElementById("reset-buzzers-btn");
const clearLockoutsBtn = document.getElementById("clear-lockouts-btn");

const nlPreview = document.getElementById("nl-preview");
const multiplierRow = document.getElementById("multiplier-row");
const buzzRow = document.getElementById("buzz-row");
const judgeCorrectBtn = document.getElementById("judge-correct-btn");
const judgeWrongBtn = document.getElementById("judge-wrong-btn");
const passBtn = document.getElementById("pass-btn");
const guessHigherBtn = document.getElementById("guess-higher-btn");
const guessLowerBtn = document.getElementById("guess-lower-btn");
const revealNumberBtn = document.getElementById("reveal-number-btn");
const resolveBtn = document.getElementById("resolve-btn");
const bankBtn = document.getElementById("bank-btn");
const dangerCheckBtn = document.getElementById("danger-check-btn");
const assignDangerBtns = Array.from(document.querySelectorAll(".assign-danger-btn"));
const showDangerBtn = document.getElementById("show-danger-btn");
const dangerStatusEl = document.getElementById("danger-status");

const playerControlsGrid = document.getElementById("player-controls-grid");
const clearScoresBtn = document.getElementById("clear-scores-btn");
const resetGameBtn = document.getElementById("reset-game-btn");

const buzzButtonTemplate = document.getElementById("buzz-button-template");
const playerControlTemplate = document.getElementById("player-control-template");
const nlPreviewTemplate = document.getElementById("nl-preview-template");

const PHASE = NumberLine.PHASE;
const PHASE_LABELS = {
  SETUP: "Awaiting Buzz",
  AWAITING_BUZZ: "Awaiting Buzz",
  BUZZED: "Buzzed In",
  IN_CONTROL: "In Control",
  ROUND_OVER: "Round Over",
};

const GAME_WINDOW_NAME = "numberline-game";
const GAME_URL = "game.html";
const GAME_WINDOW_WIDTH = 1280;
const GAME_WINDOW_HEIGHT = 720;

let connected = false;
// Local mirror of the authoritative state from the game window.
let remoteState = NumberLine.serialize(NumberLine.createInitialState());
const buzzButtons = [];
const playerControls = [];
const previewSlots = [];
const multiplierButtons = [];
// Track which name/score inputs are being edited so remote refreshes don't clobber them.
const editingInputs = new Set();

function sendCommand(action, data = {}) {
  bus.send({ type: "COMMAND", action, ...data });
}

function pingGame() {
  bus.send({ type: "PING" });
}

/* ------------------------------------------------------------------ */
/* Build static controls                                               */
/* ------------------------------------------------------------------ */

function buildBuzzButtons() {
  buzzRow.innerHTML = "";
  buzzButtons.length = 0;

  for (let index = 0; index < NumberLine.PLAYER_COUNT; index += 1) {
    const node = buzzButtonTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.playerIndex = String(index);
    node.querySelector(".buzz-btn-key").textContent = String(index + 1);
    node.addEventListener("click", () => sendCommand("BUZZ_IN", { player: index }));
    buzzRow.appendChild(node);
    buzzButtons.push(node);
  }
}

function buildPlayerControls() {
  playerControlsGrid.innerHTML = "";
  playerControls.length = 0;

  for (let index = 0; index < NumberLine.PLAYER_COUNT; index += 1) {
    const node = playerControlTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.playerIndex = String(index);
    node.querySelector(".player-control-key").textContent = String(index + 1);
    node.querySelector(".player-control-title").textContent = `Player ${index + 1}`;

    const nameInput = node.querySelector(".player-name-input");
    const scoreInput = node.querySelector(".player-score-input");
    const scoreCurrencyEl = node.querySelector(".player-score-currency");
    const makeActiveBtn = node.querySelector(".make-active-btn");

    nameInput.addEventListener("focus", () => editingInputs.add(`name-${index}`));
    nameInput.addEventListener("blur", () => editingInputs.delete(`name-${index}`));
    nameInput.addEventListener("input", () => {
      sendCommand("SET_PLAYER_NAME", { player: index, name: nameInput.value });
    });

    scoreInput.addEventListener("focus", () => editingInputs.add(`score-${index}`));
    scoreInput.addEventListener("blur", () => editingInputs.delete(`score-${index}`));
    scoreInput.addEventListener("change", () => {
      sendCommand("SET_PLAYER_SCORE", { player: index, score: Number(scoreInput.value) });
    });

    node.querySelectorAll(".score-adjust").forEach((button) => {
      button.addEventListener("click", () => {
        const delta = Number(button.dataset.delta) || 0;
        const current = remoteState.players[index]?.score ?? 0;
        sendCommand("SET_PLAYER_SCORE", { player: index, score: current + delta });
      });
    });

    makeActiveBtn.addEventListener("click", () => {
      sendCommand("MAKE_ACTIVE", { player: index });
    });

    playerControlsGrid.appendChild(node);
    playerControls.push({ node, nameInput, scoreInput, scoreCurrencyEl, makeActiveBtn });
  }
}

function buildMultiplierButtons() {
  multiplierRow.innerHTML = "";
  multiplierButtons.length = 0;

  NumberLine.MULTIPLIER_OPTIONS.forEach((multiplier) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "btn btn-secondary multiplier-btn";
    node.dataset.multiplier = String(multiplier);
    node.textContent = `x${multiplier}`;
    node.addEventListener("click", () => sendCommand("SET_MULTIPLIER", { multiplier }));
    multiplierRow.appendChild(node);
    multiplierButtons.push(node);
  });
}

function buildPreview() {
  nlPreview.innerHTML = "";
  previewSlots.length = 0;

  for (let index = 0; index < NumberLine.SLOT_COUNT; index += 1) {
    const node = nlPreviewTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.index = String(index);
    node.querySelector(".nl-preview-pos").textContent = String(index + 1);
    nlPreview.appendChild(node);
    previewSlots.push(node);
  }
}

/* ------------------------------------------------------------------ */
/* Render from remote state                                            */
/* ------------------------------------------------------------------ */

function render() {
  const state = remoteState;
  const baseIndex = state.revealedCount > 0 ? state.revealedCount - 1 : null;
  const nextIndex = state.revealedCount < NumberLine.SLOT_COUNT ? state.revealedCount : null;
  const inControl = state.phase === PHASE.IN_CONTROL;
  const hasNext = nextIndex !== null;
  const hasBaseline = baseIndex !== null;
  const guessIndex = state.pendingGuess ? state.guessIndex : null;

  roundPhaseEl.textContent = PHASE_LABELS[state.phase] || state.phase;
  roundMessageEl.textContent = state.message || "";
  roundPotEl.textContent = NumberLine.formatMoney(state.pot, state.currency);

  currencyBtns.forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.currency === state.currency);
  });

  // Round action buttons.
  resetBuzzersBtn.disabled = false;

  // Multiplier buttons.
  multiplierButtons.forEach((node) => {
    node.classList.toggle("is-active", Number(node.dataset.multiplier) === state.multiplier);
  });

  // Preview slots.
  previewSlots.forEach((node, index) => {
    const ball = state.balls[index];
    const valueEl = node.querySelector(".nl-preview-value");
    const doubleEl = node.querySelector(".nl-preview-double");
    const upEl = node.querySelector(".nl-preview-up");
    const downEl = node.querySelector(".nl-preview-down");
    node.classList.toggle("is-revealed", !!ball?.revealed);
    node.classList.toggle("is-base", index === baseIndex);
    doubleEl.hidden = !ball?.isLast;
    valueEl.textContent = ball?.revealed ? String(ball.value) : "?";
    if (upEl) upEl.hidden = !(index === guessIndex && state.pendingGuess === "higher");
    if (downEl) downEl.hidden = !(index === guessIndex && state.pendingGuess === "lower");
  });

  // Buzz buttons.
  buzzButtons.forEach((node, index) => {
    const isBuzzed = state.buzzedPlayer === index;
    const isControl = state.inControlPlayer === index;
    const isLocked =
      state.players[index]?.lockedOutForQuestion === state.questionNumber;
    node.querySelector(".buzz-btn-name").textContent =
      state.players[index]?.name || `Player ${index + 1}`;
    node.classList.toggle("is-buzzed", isBuzzed);
    node.classList.toggle("is-control", isControl);
    node.classList.toggle("is-locked", isLocked && !isControl);

    const canBuzz =
      state.phase === PHASE.AWAITING_BUZZ &&
      !state.players[index]?.answeredWrongThisQuestion &&
      !isLocked;
    node.disabled = !canBuzz;
  });

  // Judge / Pass buttons (Pass skips the buzz and moves to the next question).
  const judging = state.phase === PHASE.BUZZED && state.buzzedPlayer !== null;
  judgeCorrectBtn.disabled = !judging;
  judgeWrongBtn.disabled = !judging;
  passBtn.disabled = !judging;

  // Guess buttons: available when in control, after the reward reveal, before a
  // guess reveal.
  const canGuess =
    inControl && !state.rewardPending && hasBaseline && hasNext && !state.pendingReveal;
  guessHigherBtn.disabled = !canGuess;
  guessLowerBtn.disabled = !canGuess;
  guessHigherBtn.classList.toggle("is-active", state.pendingGuess === "higher");
  guessLowerBtn.classList.toggle("is-active", state.pendingGuess === "lower");

  // Reveal Number: the reward reveal after a correct buzz-in (adds to the pot,
  // every run), or the guessed ball during a higher/lower bet (scored later).
  const canRevealReward = inControl && state.rewardPending && hasNext && !state.pendingReveal;
  const canRevealGuess =
    inControl && !state.rewardPending && hasNext && !!state.pendingGuess && !state.pendingReveal;
  revealNumberBtn.disabled = !(canRevealReward || canRevealGuess);

  // Resolve: score the revealed guess. Wrong + danger requires Danger Check first.
  const pendingWrong = NumberLine.isPendingGuessWrong(state);
  const needsDangerFirst =
    pendingWrong && state.dangerAssigned && !state.dangerCheckDone;
  resolveBtn.disabled = !(inControl && state.pendingReveal && !needsDangerFirst);

  // Bank: only at a decision point (reward taken, no pending guess/reveal) with
  // pot on the line.
  bankBtn.disabled = !(
    inControl &&
    !state.rewardPending &&
    !state.pendingReveal &&
    !state.pendingGuess &&
    state.pot > 0
  );

  // Danger Check: only after a wrong guess is revealed, before Resolve.
  dangerCheckBtn.disabled = !(
    inControl &&
    state.dangerAssigned &&
    state.pendingReveal &&
    pendingWrong &&
    !state.dangerCheckDone
  );

  dangerStatusEl.classList.toggle("is-set", !!state.dangerAssigned && !state.dangerExposed);
  dangerStatusEl.classList.toggle("is-exposed", !!state.dangerExposed);
  if (state.dangerExposed) {
    const n = state.dangerCount || 0;
    dangerStatusEl.textContent =
      n === 1 ? "Danger square exposed" : `${n} danger squares exposed`;
  } else if (state.dangerAssigned) {
    const n = state.dangerCount || 0;
    dangerStatusEl.textContent =
      n === 1 ? "1 danger square set (hidden)" : `${n} danger squares set (hidden)`;
  } else {
    dangerStatusEl.textContent = "No danger squares set";
  }

  assignDangerBtns.forEach((btn) => {
    btn.classList.toggle(
      "is-active",
      state.dangerAssigned && Number(btn.dataset.count) === state.dangerCount
    );
  });

  // Reveal Danger: only visible once every slot is revealed and dangers are still hidden.
  const lineComplete = state.revealedCount >= NumberLine.SLOT_COUNT;
  const canRevealDanger = state.dangerAssigned && lineComplete && !state.dangerExposed;
  showDangerBtn.hidden = !canRevealDanger;
  showDangerBtn.disabled = !canRevealDanger;

  // Player controls.
  playerControls.forEach(({ node, nameInput, scoreInput, scoreCurrencyEl, makeActiveBtn }, index) => {
    const player = state.players[index];
    if (!player) return;
    const isControl = state.inControlPlayer === index;
    const isBuzzed = state.buzzedPlayer === index;
    const isLocked = player.lockedOutForQuestion === state.questionNumber;
    node.classList.toggle("is-control", isControl);
    node.classList.toggle("is-buzzed", isBuzzed);
    node.classList.toggle("is-locked", isLocked && !isControl && !isBuzzed);
    makeActiveBtn.disabled = !(
      inControl &&
      hasNext &&
      !state.pendingGuess &&
      !state.pendingReveal &&
      !isControl
    );
    makeActiveBtn.textContent = isControl ? "Active" : "Make Active";

    if (scoreCurrencyEl) {
      scoreCurrencyEl.textContent = NumberLine.currencySymbol(state.currency);
    }

    if (!editingInputs.has(`name-${index}`) && document.activeElement !== nameInput) {
      nameInput.value = player.name;
    }
    if (!editingInputs.has(`score-${index}`) && document.activeElement !== scoreInput) {
      scoreInput.value = String(player.score);
    }
  });
}

function applyState(state) {
  const wasConnected = connected;
  connected = true;
  statusBar.classList.add("connected");
  statusText.textContent = "Game window connected";
  if (!wasConnected) {
    controllerHint.textContent = "Connected. Players may buzz in (1 / 2 / 3) to begin.";
  }

  remoteState = {
    balls: Array.isArray(state.balls) ? state.balls : remoteState.balls,
    revealedCount: state.revealedCount ?? 0,
    pot: state.pot ?? 0,
    phase: state.phase || PHASE.AWAITING_BUZZ,
    questionNumber: state.questionNumber ?? 1,
    buzzedPlayer: state.buzzedPlayer ?? null,
    inControlPlayer: state.inControlPlayer ?? null,
    rewardPending: !!state.rewardPending,
    pendingGuess: state.pendingGuess ?? null,
    guessIndex: state.guessIndex ?? null,
    pendingReveal: !!state.pendingReveal,
    multiplier: NumberLine.MULTIPLIER_OPTIONS.includes(state.multiplier)
      ? state.multiplier
      : NumberLine.DEFAULT_MULTIPLIER,
    currency: NumberLine.CURRENCY[state.currency] ? state.currency : NumberLine.DEFAULT_CURRENCY,
    dangerAssigned: !!state.dangerAssigned,
    dangerCount: Number.isFinite(state.dangerCount) ? state.dangerCount : 0,
    dangerExposed: !!state.dangerExposed,
    dangerCheckDone: !!state.dangerCheckDone,
    players: Array.isArray(state.players) ? state.players : remoteState.players,
    message: state.message || "",
  };

  render();
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

function setOptionsOpen(open) {
  optionsPanel.hidden = !open;
  optionsBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

optionsBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  setOptionsOpen(optionsPanel.hidden);
});

currencyBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    sendCommand("SET_CURRENCY", { currency: btn.dataset.currency });
  });
});

document.addEventListener("click", (event) => {
  if (optionsPanel.hidden) return;
  if (optionsPanel.contains(event.target) || optionsBtn.contains(event.target)) return;
  setOptionsOpen(false);
});

newLineBtn.addEventListener("click", () => sendCommand("NEW_LINE"));
resetBuzzersBtn.addEventListener("click", () => sendCommand("RESET_BUZZERS"));
clearLockoutsBtn.addEventListener("click", () => sendCommand("CLEAR_LOCKOUTS"));

judgeCorrectBtn.addEventListener("click", () => sendCommand("JUDGE", { correct: true }));
judgeWrongBtn.addEventListener("click", () => sendCommand("JUDGE", { correct: false }));
passBtn.addEventListener("click", () => sendCommand("PASS"));

// Guess buttons toggle: click the active direction again to clear it.
guessHigherBtn.addEventListener("click", () => {
  const direction = remoteState.pendingGuess === "higher" ? null : "higher";
  sendCommand("SET_GUESS", { direction });
});
guessLowerBtn.addEventListener("click", () => {
  const direction = remoteState.pendingGuess === "lower" ? null : "lower";
  sendCommand("SET_GUESS", { direction });
});

revealNumberBtn.addEventListener("click", () => sendCommand("REVEAL_NUMBER"));
resolveBtn.addEventListener("click", () => sendCommand("RESOLVE"));
bankBtn.addEventListener("click", () => sendCommand("BANK"));
dangerCheckBtn.addEventListener("click", () => sendCommand("DANGER_CHECK"));
assignDangerBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    sendCommand("ASSIGN_DANGER", { count: Number(btn.dataset.count) });
  });
});
showDangerBtn.addEventListener("click", () => sendCommand("SHOW_DANGER"));
clearScoresBtn.addEventListener("click", () => sendCommand("CLEAR_SCORES"));
resetGameBtn.addEventListener("click", () => {
  if (window.confirm("Reset the game? This clears all scores and starts a fresh number line.")) {
    sendCommand("RESET_GAME");
  }
});

function isTextEntry(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

document.addEventListener("keydown", (event) => {
  if (isTextEntry(event.target)) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === "1" || event.key === "2" || event.key === "3") {
    const index = Number(event.key) - 1;
    event.preventDefault();
    sendCommand("BUZZ_IN", { player: index });
  }
});

function openGameWindow() {
  if (gameWindow && !gameWindow.closed) {
    gameWindow.focus();
    pingGame();
    return;
  }

  const left = Math.max(0, Math.round((window.screen.width - GAME_WINDOW_WIDTH) / 2));
  const top = Math.max(0, Math.round((window.screen.height - GAME_WINDOW_HEIGHT) / 2));

  gameWindow = window.open(
    GAME_URL,
    GAME_WINDOW_NAME,
    `width=${GAME_WINDOW_WIDTH},height=${GAME_WINDOW_HEIGHT},left=${left},top=${top}`
  );

  controllerHint.textContent = "Game window opened. Connecting…";
  setTimeout(pingGame, 400);
  setTimeout(pingGame, 1200);
}

openGameBtn.addEventListener("click", openGameWindow);

bus.onMessage((message) => {
  if (message.type === "STATE") {
    applyState(message);
  } else if (message.type === "GAME_READY") {
    pingGame();
  }
});

setInterval(() => {
  if (connected) return;
  pingGame();
}, 1500);

buildBuzzButtons();
buildPlayerControls();
buildMultiplierButtons();
buildPreview();
render();
pingGame();
