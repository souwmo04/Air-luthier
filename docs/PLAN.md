# Air Luthier: project plan

**Goal:** a website where you build string instruments in mid-air and play them with your hands, with the computer vision measured rather than assumed.

## Decisions
- **Everything runs in the browser.** Video never leaves the device, hosting is free, and there is no server delay. Performances are saved in the browser and shared as links.
- **MediaPipe finds the hands.** Smoothing, hand identity, gestures, pluck detection, the gesture classifier and the optical flow tracker are written in this project.
- **Pitch follows physics.** Halving a string raises it one octave; the result snaps to the chosen scale.
