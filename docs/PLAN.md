# Air Luthier: project plan

**Goal:** a website where you build string instruments in mid-air and play them with your hands, with the computer vision measured rather than assumed.

## Decisions
- **Everything runs in the browser.** Video never leaves the device, hosting is free, and there is no server delay. Performances are saved in the browser and shared as links.
- **MediaPipe finds the hands.** Smoothing, hand identity, gestures, pluck detection, the gesture classifier and the optical flow tracker are written in this project.
- **Pitch follows physics.** Halving a string raises it one octave; the result snaps to the chosen scale.

## Stages
| Stage | What gets built | Done when |
|---|---|---|
| 1. Vision core | Hand identity, One Euro filter, pinch detection | Unit tests pass |
| 2. Instrument | Create, move, delete and pluck strings; Karplus-Strong sound | Playable with a mouse |
| 3. Studio | Camera, effects, instruments, scales, settings | Playable with hands |
| 4. Sessions | Recording, replay, share links, video export, timed lessons | A shared link replays |
| 5. Vision lab | Gesture training, optical flow comparison, robustness test | Each reports numbers |
| 6. Release | Tests, README, GitHub Pages workflow | Production build works |

## Main risks
| Risk | Response |
|---|---|
| Sound feels late | Show a live delay estimate; optional motion prediction |
| False plucks | Minimum speed and a short cooldown per finger and string |
| Hands swap identity | Match hands by position, not only by left/right label |
| Classifier looks better than it is | Test on people left out of training |
