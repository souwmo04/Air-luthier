# Air Luthier

**[Play it live](https://souwmo04.github.io/Air-luthier/)**

Build and play string instruments in mid-air with your webcam. Pinch your thumb against any finger, drag, and let go to draw a string, or pinch with both hands and pull apart. Flick a finger through it to play. Longer strings sound lower, as on a real instrument.

![Drawing strings and sweeping across them, with sparks flying from each note](docs/images/play.gif)

Everything runs in the browser. Camera video never leaves the device.

## Features
- **Build:** create strings with one hand or two, then move or delete them by hand, or use a mouse
- **Play:** guitar, harp, bass, bells and drums, in any key and four scales
- **Record:** replay a performance, share it as a link, or export a video
- **Learn:** three songs with timing scores
- **Measure:** a vision lab that tests the tracking and trains your own gesture model

## Screenshots
**Hand tracking.** A pinch moves the end of a string, then draws a new one. This is real tracking of a recorded clip, with the camera picture hidden for privacy.

![A tracked hand pinching the end of a glowing string, then drawing a new string](docs/images/hand.gif)

**Studio.** Pick an instrument, key and scale, then draw and play. Shown here in mouse mode.

![The Studio page with five vibrating strings and the instrument controls](docs/images/studio.jpg)

**Vision lab.** Measure how well the tracking works on your own camera.

![The Vision lab page with its tracking tests](docs/images/lab.jpg)

## How it works
| Step | Method | Code |
|---|---|---|
| Find hands | MediaPipe Hand Landmarker, 21 points per hand | `src/vision/detector.ts` |
| Stay smooth | Tracking in a background thread; drawing glides between camera frames | `src/vision/liveDetector.ts` |
| Keep hands apart | Closest-pair matching, tolerant of left/right flicker | `src/vision/hands.ts` |
| Cope with dim video | Automatic brightening before detection | `src/vision/detector.ts` |
| Reject false hands | Size and duplicate checks | `src/vision/hands.ts` |
| Remove jitter | One Euro filter: smooth when still, quick when moving | `src/vision/oneEuro.ts` |
| Hide the delay | Hands are moved ahead by their own measured speed | `src/vision/hands.ts` |
| Detect a pinch | Thumb-to-finger gap; for the index finger, it is compared with palm size and with the middle finger, with two thresholds and a short confirmation time | `src/vision/hands.ts` |
| Fit the player | Ten-second calibration, checked on held-back frames | `src/vision/calibration.ts` |
| Detect a pluck | Crossing test on the path of a straight fingertip between frames | `src/engine/instrument.ts` |
| Move the string | One-dimensional wave equation | `src/render/wave.ts` |
| Make the sound | Karplus-Strong synthesis with fractional-delay tuning | `src/audio/karplus.ts` |
| Classify gestures | Neural network and Adam optimiser, no ML library | `src/vision/classifier.ts` |
| Follow a point | Pyramidal Lucas-Kanade optical flow | `src/vision/opticalFlow.ts` |

MediaPipe is the only pretrained part. The rest is implemented here.

## Vision lab
- **Tracker comparison:** optical flow against MediaPipe, by drift and time per frame
- **Robustness test:** how often a hand is found in simulated poor light and at a distance
- **Gesture training:** record samples, train in the browser, and test on people left out of training

Results depend on your camera, light and computer, so run the tests on your own setup before quoting numbers.

## Run it
Needs Node.js 22 or newer.

```
npm install
npm run dev
```

`npm test` runs the tests and `npm run build` makes the production site in `dist/`. The first camera session downloads the hand model from Google.

## Deploy
Push to `main` on GitHub, then choose **Settings → Pages → Source → GitHub Actions**. The included workflow tests, builds and publishes the site.

## Limits
- If pinches are missed or happen by accident, use **Calibrate to my hand**, or change **Pinch detection** to Easy or Strict.
- Dim rooms and hands far from the camera reduce tracking. Light on your hands helps the most.
- Tracking speed depends on the graphics card. Closing other video or 3D tabs helps.
- The delay shown is an estimate. It leaves out camera exposure and Bluetooth audio, so use wired headphones or speakers.
- Performances are saved in one browser. Use a link to move them.

## Credits
Inspired by webcam "air string" demos. Hand tracking by [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker). Methods: Casiez et al. (One Euro filter, 2012), Karplus and Strong (1983), Lucas and Kanade (1981).
