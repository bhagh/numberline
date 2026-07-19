# Number Line

A browser-based game-show controller and display for **three players**. Run the
**controller** on one screen to drive the game, and open the **game window** on a
second screen (or projector) for the audience-facing display. The two windows
communicate locally via window `postMessage` — no server required.

## Getting started

This is a static site with no build step and **no server required** — just open
the files directly from disk:

1. Double-click `index.html` (or `controller.html`) to launch the controller in
   your browser (`file://` works fine).
2. Click **Open Game Window** to launch the audience display on the same machine.
3. Reveal the first number, then run the round from the controller.

The controller and game window talk to each other with `postMessage` over the
window handle the controller opens, so everything works locally without hosting.
If you prefer, you can still serve the folder over any static web server.

## How to play

- The board is a **Number Line** with 10 slots. Each round loads 10 unique random
  balls drawn from **1–50** (no duplicates). Numbers are revealed **left to right**.
- Players **buzz in** with keys <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> (or the
  on-screen buttons) right away — no need to reveal the first number first.
  - Judge the buzzed player **Correct** or **Wrong**.
  - A **wrong** buzz locks that player out of the **next question**.
- The player who buzzed correctly is **in control**:
  1. **Reveal Number** — flips open the next ball (the first reveal just sets the
     opening baseline). Revealing **never** adds or removes points.
  2. **Guess Higher / Lower** — declares whether the next number is higher or
     lower than the last shown. A **green ▲** appears above the circle for higher,
     a **red ▼** below for lower.
  3. **Reveal Number** the guessed ball, then **Resolve**:
     - **Correct** → the revealed value **× 10** is added to the **pot**.
     - **Wrong** → nothing is added and the current pot is **split between the
       other two players**, and a new question begins.
  - The player can **Stop & Bank** the pot at any decision point; buzzers reset
    and a new question begins.
- The **last** number on the line is worth **double** — value **× 20**.
- When a round is complete, use **New Number Line** to generate a fresh board.

## Project structure

```
controller.html     # Controller UI
game.html           # Audience-facing display
index.html          # Entry point (redirects to the controller)
css/                # Styles (theme, controller, game)
js/                 # Shared bus + game state + controller/game logic
```

## How it works

`js/shared.js` sets up a window-to-window `postMessage` bus. The **game window**
owns the authoritative game state (`js/game-state.js` + `js/game.js`): the
controller sends `COMMAND` messages (reveal, buzz, judge, guess, bank, etc.) and
the game window applies them and sends `STATE` back so both windows stay in sync.
