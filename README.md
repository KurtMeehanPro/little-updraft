# Little Updraft

A small bird. A little nerve. One more try.

[Play Little Updraft](https://kurtmeehanpro.github.io/little-updraft/). Tap, click, or press Space to flap through the garden towers.

**Normal** is the original flight. **Hard** starts at the same speed, then gets 5% faster every five towers, up to three times as fast. After 50 towers, some openings widen and close; after 100 they appear more often. They never get tighter than Normal. **Insane** is not playable yet.

## Project purpose

Little Updraft is an AI-assisted browser game prototype inspired by Flappy Bird. Its simple, real-time gameplay made it a practical way to test responsive touch, mouse, and keyboard controls on phones and desktops.

The project established a baseline for hosting, deploying, and updating a playable browser demo on GitHub Pages before adding the complexity of an interactive machine learning project. The game runs on the page with no accounts, analytics cookies, or external assets.

The game sends page-load and flight events to Cloudflare to measure play. Visits use a temporary, random ID that is not shared across page loads. Analytics failure does not stop the game.

## Run the tests

From the repository root, with Node.js 20 or newer:

```sh
node --test tests/*.cjs analytics/*.test.mjs
```

The tests use Node's built-in runner. They exercise the game engine, controls, and analytics without loading the live site or installing packages.

### Scripted Insane playtest

The regular Node suite checks that the game maintains valid state and the correct speed ramp while a scripted pilot flies. The scripted flight must clear the first five calm gates. The speed rules are verified separately in the engine tests.

On macOS with the Xcode command-line tools and Python 3, run the actual game page offline in WebKit:

```sh
./tools/insane-playtest/run.sh
./tools/insane-playtest/run.sh --repeatable
```

The default takes the game's normal random course, tower, wind and swatch draws. The optional repeatable run fixes the course, tower types and wind for debugging; cosmetic draws remain random. Both report gates, speed and whether the pilot crashed or ran out of test time. Clearing fewer than five gates fails the smoke check. Higher scores are reported, not graded. Game or browser errors still fail the check. The runner sends no analytics and is not loaded in the player-facing page.
