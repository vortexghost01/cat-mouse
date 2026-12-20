# Pounce Gap

A small 3D browser game: a mouse runs through a house while a cat chases from behind. The path turns through hallways, kitchens, living rooms, bedrooms, bathrooms, and dining rooms. It is built to play well on iPhone, iPad, and desktop.

## Play

Open `index.html` through a local server. From this folder:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then visit `http://127.0.0.1:8000`.

On iPhone or iPad, open that address in Safari, tap Share, then **Add to Home Screen** for a fullscreen app-style launch.

- The mouse runs forward on its own along three lanes.
- Swipe left or right to change lanes. Swipe up or tap to jump. Swipe down to roll.
- The path turns left or right. When the turn prompt appears, swipe that way. Missing the turn, or swiping the wrong way, ends the run.
- Each turn leads into another room of the house, with its own floor, walls, and furniture.
- Jump over chairs, book stacks, and gaps in the floor. Roll under tables. Sofas and cabinets block a lane, so change lanes to pass them.
- A missed obstacle is a stumble. A second stumble, a fall, a missed turn, or letting the cat close the gap ends the run.
- On iPhone, moves and button taps play a haptic tick. Android uses vibration.
- Play uses a chase camera behind the mouse. The camera swings with each turn.
- Pause with the **II** button. Sound can be muted with the note button.
- Score is how far the mouse runs. Best score is stored in the browser.

The 3D renderer uses a local copy of Three.js in `vendor/`. No login and no network services.
