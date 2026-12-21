# The introduction film

`docs/demo/intro.mp4` is drawn, not recorded: `intro.html` is one page of HTML and JavaScript that shows any moment of the film when asked for it. Its screens are illustrations with made-up tasks.

To look at it, open `intro.html` in a browser: it plays, and has a slider. To change the film, change the page: the scenes and their times are the `scenes` list, and each scene's motion is its function in `update`.

To make the MP4 again (on a Mac, with Chrome and the Xcode command line tools; nothing else is installed):

```sh
cd docs/demo/film
node film.mjs intro.html /tmp/intro-frames --fps 30 --scale 1.5   # every frame as a PNG, 1920×1080
swift encode.swift /tmp/intro-frames ../intro.mp4 30 1500000      # H.264, about 1 Mbit/s
```

`film.mjs` starts the Chrome on the machine without a window and asks the page for one frame after another, so the film is the same every time, however fast the machine is. `--stills 2.6,14.2` takes single frames at those seconds instead, to check a change.
