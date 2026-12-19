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
- Play uses a closer chase camera, looking forward from behind the mouse.
- Lanes, water, rails, logs, and buildings use painted surface textures.
- Pause with the **II** button. Sound can be muted with the note button.
- Roads have cars, streams have logs, rails have trains, grass can have trees.
- Score is how far forward the mouse gets. Best score is stored in the browser.
- Stall too long and the cat catches up.

The 3D renderer uses a local copy of Three.js in `vendor/`. No login and no network services.
