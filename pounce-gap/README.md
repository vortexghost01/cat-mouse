# Pounce Gap

A small 3D browser game: hop a mouse across lanes while a cat closes in from behind. It is built to play well on iPhone, iPad, and desktop.

## Play

Open `index.html` through a local server. From this folder:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then visit `http://127.0.0.1:8000`.

On iPhone or iPad, open that address in Safari, tap Share, then **Add to Home Screen** for a fullscreen app-style launch.

- Swipe to hop one tile. Tap the board to hop forward.
- On iPhone, hops and button taps play a haptic tick. Android uses vibration.
- Play uses a closer chase camera with a narrower field of view, looking forward from behind the mouse.
- The run happens inside the house, crossing rooms rather than streets.
- Sofas and tables block a lane, cushions bridge the gaps between furniture, and a toy train can cross the floor.
- Pause with the **II** button. Sound can be muted with the note button.
- Open floor can have chairs or plants. Weave through the furniture and stay on the cushions.
- Score is how far forward the mouse gets. Best score is stored in the browser.
- Stall too long and the cat catches up.

The 3D renderer uses a local copy of Three.js in `vendor/`. No login and no network services.
