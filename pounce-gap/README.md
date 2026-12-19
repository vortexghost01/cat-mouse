# Pounce Gap

A small browser game: hop a mouse across lanes while a cat closes in from behind.

## Play

Open `index.html` through a local server. From this folder:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then visit `http://127.0.0.1:8000`.

- Move one tile with arrow keys, WASD, or a swipe.
- Roads have cars, streams have logs, rails have trains, grass can have trees.
- Score is how far forward the mouse gets. Best score is stored in the browser.
- Stall too long and the cat catches up.

No login and no network services.
