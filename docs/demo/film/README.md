# The introduction film

`docs/demo/intro.gif`, which the README shows, and `docs/demo/intro.mp4`, which has sound, show actor's own page, not a drawing of it. A factory of stand-ins (the one the tests use, with no Docker, agent or GitHub behind it) is given the film's story, and the page's markup and stylesheet are taken at each moment the film shows: the request as it is typed, the task at each stage, the review, the pull request, the board, Self Improvement, the settings. The film lays a camera, a pointer, captions, sound effects and music over those moments. Nothing in it is anyone's real work.

| File | What it does |
| --- | --- |
| `shoot.ts` | Starts the factory, plays the story in it through the page's own buttons, and saves the page's markup at each moment, and its stylesheet. |
| `build.mjs` | Puts the film's page together from those and `film.html`, with the stylesheet fitted to a stage of 1600 by 900 inside another page. |
| `film.html` | The film itself: the scenes and their times (`scenes`), each scene's camera, pointer and sound, and the making of the effects and the music. |
| `film.mjs` | Asks the built page for one frame after another, and for its sound. |
| `encode.swift` | Frames and sound to an H.264 MP4. |
| `gif.mjs` | Frames to a GIF: one palette for the whole film, and of each frame only what changed since the one before. |

To make the film again (on a Mac, with Chrome and the Xcode command line tools; nothing else is installed):

```sh
npm run build                                # the page the film is taken from
cd docs/demo/film
node shoot.ts /tmp/intro-snaps               # about two minutes
node build.mjs /tmp/intro-snaps /tmp/intro.html
node film.mjs /tmp/intro.html /tmp/intro-frames
swift encode.swift /tmp/intro-frames ../intro.mp4 30 1800000 /tmp/intro-frames/sound.wav

# The GIF: ten frames a second at 1600 by 900, without the camera's slow drift, shrunk to 800 by 450
node film.mjs /tmp/intro.html /tmp/intro-gif --fps 10 --scale 1 --steady
node gif.mjs /tmp/intro-gif ../intro.gif 10 2
```

`/tmp/intro.html` is the film as a page: open it in a browser and it plays, with a slider and a switch for the sound. `film.mjs` starts the Chrome on the machine without a window and asks the page for each frame by its time, so the film is the same every time, however fast the machine is; `--stills 2.6,14.2` takes single frames at those seconds instead, to check a change.

To change what the film shows, change the story in `shoot.ts` and shoot again. To change how it shows it, change `film.html`: a scene names the moments it uses (`shots`), where the camera is (`cam`: a time and a view, such as `on(APPROVE, { max: 1.9 })` for a view that holds a part of the page), where the pointer goes and clicks, and what is heard. The page's parts are found by what the page itself calls them (a role, a label, their text), so a scene keeps working when the page's looks change, and says which part it missed when the page's words do.

The mark and the name at the film's start and end are the home page's own, and move by the page's own animation. The sound is made in `film.html` from sine waves and noise; no recording is used. The music is a few bars written out there (`music`): `groove` is the film's, and `node film.mjs … --music chip` (or `calm`, or `none`) takes another, as the page's own switch does. `--sound-only` writes the sound again without the frames, for a film whose pictures have not changed.
