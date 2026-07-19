/**
 * Number Line — shared game state model, constants, and pure helpers.
 *
 * The game window (game.js) is the authoritative owner of this state. The
 * controller sends COMMAND messages; the game window mutates state here and
 * broadcasts STATE so both windows stay in sync.
 */
const NumberLine = {
  SLOT_COUNT: 10,
  BALL_MIN: 1,
  BALL_MAX: 50,
  PLAYER_COUNT: 3,

  // A revealed ball is worth value * multiplier (the final ball on the line is
  // worth double). The multiplier is selectable from the controller; x10 default.
  DEFAULT_MULTIPLIER: 10,
  MULTIPLIER_OPTIONS: [10, 20, 30],

  DEFAULT_CURRENCY: "USD",
  CURRENCY: {
    USD: { code: "USD", symbol: "$", label: "US Dollar ($)" },
    GBP: { code: "GBP", symbol: "£", label: "British Pound (£)" },
  },

  STORAGE_KEY: "numberline-players",

  // Phases of a round.
  PHASE: {
    SETUP: "SETUP", // A line is loaded but no ball revealed yet.
    AWAITING_BUZZ: "AWAITING_BUZZ", // Base revealed, waiting for a buzz-in.
    BUZZED: "BUZZED", // A player buzzed; host must judge them.
    IN_CONTROL: "IN_CONTROL", // Player answered correctly; guessing higher/lower.
    ROUND_OVER: "ROUND_OVER", // Whole line revealed / round complete.
  },

  createPlayers() {
    return Array.from({ length: this.PLAYER_COUNT }, (_, index) => ({
      name: `Player ${index + 1}`,
      score: 0,
      lockedOutForQuestion: null,
      answeredWrongThisQuestion: false,
    }));
  },

  /** Ten unique random balls drawn from BALL_MIN..BALL_MAX. */
  generateBalls() {
    const pool = [];
    for (let value = this.BALL_MIN; value <= this.BALL_MAX; value += 1) {
      pool.push(value);
    }
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, this.SLOT_COUNT).map((value, index) => ({
      value,
      revealed: false,
      isLast: index === this.SLOT_COUNT - 1,
    }));
  },

  createInitialState() {
    return {
      balls: this.generateBalls(),
      revealedCount: 0,
      pot: 0,
      phase: this.PHASE.AWAITING_BUZZ,
      questionNumber: 1,
      buzzedPlayer: null,
      inControlPlayer: null,
      // Set true whenever a player takes control via a correct buzz-in. Their
      // first reveal is a "reward" reveal that adds the number to the pot.
      rewardPending: false,
      // Higher/lower guess flow: a guess is declared, the ball is revealed
      // (no scoring), then the host resolves it (score or split).
      pendingGuess: null, // "higher" | "lower" | null
      guessIndex: null, // index of the ball being guessed
      pendingReveal: false, // true once the guessed ball is revealed, awaiting resolve
      // Transient marker for the resolve flash on a ball: { index, result, nonce }.
      flash: null,
      // Player index whose podium shows a red "wrong" border (buzz miss or bad guess).
      wrongPlayer: null,
      // Selectable scoring multiplier (value * multiplier is added to the pot).
      multiplier: this.DEFAULT_MULTIPLIER,
      // Pot currency display: "USD" ($) or "GBP" (£).
      currency: this.DEFAULT_CURRENCY,
      // Secret danger square indexes (0–9). Never sent to the controller until exposed.
      dangerIndexes: [],
      // Slots where a Danger Check hit and showed the ! on that spot only.
      dangerHitIndexes: [],
      // True once Reveal Danger shows every danger square on a completed line.
      dangerExposed: false,
      // True after a safe Danger Check on the current wrong reveal (unlocks Resolve).
      dangerCheckDone: false,
      players: this.createPlayers(),
      message: "New number line! Players may buzz in (1 / 2 / 3).",
    };
  },

  ballPoints(ball, multiplier = this.DEFAULT_MULTIPLIER) {
    if (!ball) return 0;
    const m = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : this.DEFAULT_MULTIPLIER;
    // The final ball on the line is worth double.
    return ball.value * m * (ball.isLast ? 2 : 1);
  },

  currencySymbol(currency = this.DEFAULT_CURRENCY) {
    return this.CURRENCY[currency]?.symbol || this.CURRENCY[this.DEFAULT_CURRENCY].symbol;
  },

  formatMoney(amount, currency = this.DEFAULT_CURRENCY) {
    const value = Number.isFinite(amount) ? Math.round(amount) : 0;
    return `${this.currencySymbol(currency)}${value}`;
  },

  baseIndex(state) {
    return state.revealedCount > 0 ? state.revealedCount - 1 : null;
  },

  nextIndex(state) {
    return state.revealedCount < this.SLOT_COUNT ? state.revealedCount : null;
  },

  isLineComplete(state) {
    return state.revealedCount >= this.SLOT_COUNT;
  },

  /** True when a higher/lower guess has been revealed and was incorrect. */
  isPendingGuessWrong(state) {
    if (!state.pendingReveal || !state.pendingGuess) return false;
    const index = state.guessIndex;
    if (index == null || index < 1) return false;
    const previous = state.balls[index - 1];
    const ball = state.balls[index];
    if (!previous || !ball) return false;
    const isHigher = ball.value > previous.value;
    const correct =
      (state.pendingGuess === "higher" && isHigher) ||
      (state.pendingGuess === "lower" && !isHigher);
    return !correct;
  },

  canBuzz(state, playerIndex) {
    if (state.phase !== this.PHASE.AWAITING_BUZZ) return false;
    const player = state.players[playerIndex];
    if (!player) return false;
    if (player.answeredWrongThisQuestion) return false;
    if (player.lockedOutForQuestion === state.questionNumber) return false;
    return true;
  },

  isLockedOut(state, playerIndex) {
    const player = state.players[playerIndex];
    return !!player && player.lockedOutForQuestion === state.questionNumber;
  },

  serializePlayer(player, index) {
    const fallback = this.createPlayers()[index];
    return {
      name:
        typeof player?.name === "string" && player.name.trim()
          ? player.name.trim()
          : fallback.name,
      score: Number.isFinite(player?.score) ? Math.round(player.score) : 0,
      lockedOutForQuestion:
        player?.lockedOutForQuestion == null ? null : Number(player.lockedOutForQuestion),
      answeredWrongThisQuestion: !!player?.answeredWrongThisQuestion,
    };
  },

  serialize(state) {
    return {
      balls: state.balls.map((ball) => ({
        value: ball.value,
        revealed: !!ball.revealed,
        isLast: !!ball.isLast,
      })),
      revealedCount: state.revealedCount,
      pot: state.pot,
      phase: state.phase,
      questionNumber: state.questionNumber,
      buzzedPlayer: state.buzzedPlayer,
      inControlPlayer: state.inControlPlayer,
      rewardPending: !!state.rewardPending,
      pendingGuess: state.pendingGuess ?? null,
      guessIndex: state.guessIndex ?? null,
      pendingReveal: !!state.pendingReveal,
      flash: state.flash ?? null,
      wrongPlayer: state.wrongPlayer ?? null,
      multiplier: this.MULTIPLIER_OPTIONS.includes(state.multiplier)
        ? state.multiplier
        : this.DEFAULT_MULTIPLIER,
      currency: this.CURRENCY[state.currency] ? state.currency : this.DEFAULT_CURRENCY,
      // Never reveal which slots are dangerous — only whether any are set / exposed.
      dangerAssigned: Array.isArray(state.dangerIndexes) && state.dangerIndexes.length > 0,
      dangerCount: Array.isArray(state.dangerIndexes) ? state.dangerIndexes.length : 0,
      dangerExposed: !!state.dangerExposed,
      dangerCheckDone: !!state.dangerCheckDone,
      players: state.players.map((player, index) => this.serializePlayer(player, index)),
      message: state.message,
    };
  },

  saveStoredPlayers(players) {
    try {
      const names = players.map((player) => player.name);
      const scores = players.map((player) => player.score);
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify({ names, scores }));
    } catch {
      /* ignore storage failures */
    }
  },

  loadStoredPlayers() {
    const players = this.createPlayers();
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (!raw) return players;
      const parsed = JSON.parse(raw);
      players.forEach((player, index) => {
        if (Array.isArray(parsed.names) && typeof parsed.names[index] === "string") {
          const name = parsed.names[index].trim();
          if (name) player.name = name;
        }
        if (Array.isArray(parsed.scores) && Number.isFinite(parsed.scores[index])) {
          player.score = Math.round(parsed.scores[index]);
        }
      });
    } catch {
      /* ignore parse failures */
    }
    return players;
  },
};
