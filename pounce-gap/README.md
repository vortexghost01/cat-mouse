# Pounce Gap

A small 3D browser game: hop a mouse across lanes while a cat closes in from behind. It is built to play well on iPhone, iPad, and desktop.

## Play

Open `index.html` through a local server. From this folder:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then visit `http://127.0.0.1:8000`.

On iPhone or iPad, open that address in Safari, tap Share, then **Add to Home Screen** for a fullscreen app-style launch.

- Tap to hop forward. Swipe left or right to sidestep. Swipe up to jump, swipe down to roll, and hold the board or Space to leap two tiles. A short Space tap jumps.
- On iPhone, hops and button taps play a haptic tick. Android uses vibration.
- Play uses a closer chase camera with a narrower field of view, looking forward from behind the mouse.
- The run happens inside the house, crossing rooms rather than streets.
- Sofas block a lane. A jump or roll can clear a table or chair, and cushions bridge the gaps between furniture.
- Pause with the **II** button. Sound can be muted with the note button.
- Open floor can have chairs or plants. Jump or roll to clear a chair, and stay on the cushions.
- Score is how far forward the mouse gets. Best score is stored in the browser.
- Stall too long and the cat catches up.

The 3D renderer uses a local copy of Three.js in `vendor/`. No login and no network services.
