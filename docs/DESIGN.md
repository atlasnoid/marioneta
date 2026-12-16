# Design notes

**Audience** makers, students and teachers with a hobby robot on the table and a phone in the hand. **Use** short sessions: move something, find a safe range, save a pose, hand the robot to someone else. **Look** the Atlas Noid identity ([BRAND.md](BRAND.md)): graphite, one lilac for "active / allowed", red only for "Release all"; Unbounded for titles and big numbers, Geist for text, Geist Mono for small labels. **Tone** a calm workshop instrument.

- One thing per screen on a phone (one servo at a time, one big dial), everything visible at once on a desktop; a phone held sideways gets two columns on Move.
- Large touch targets (≥ 48 px), 18 px text, generous space; flat surfaces and hairlines, no cards.
- The dial shows the *allowed* range as a band and the forbidden zones hatched; calibration is a sentence plus an explicit confirmation, never a dialog.
- "Release all" is on screen in every view (bottom bar on phones, header on desktop).
- Progressive disclosure: calibration, mapping and pin picking are one tap away, never in the way.
- The tilt screen is a spirit level: concentric rings (the brand's ring), a dashed ring for the dead zone, a bubble that is lilac when live, grey at rest, amber while it waits for the neutral. One sentence under it says what the arm is doing and why.
- Offline-first: no CDN, no external font (the three fonts are embedded, SIL OFL); dark by default, light in Configure; PT/EN follow the browser.
- Contrast: every text/background pair on the main screens, in both themes, is checked against WCAG AA by `tests/tilt_test.py` (4.5:1, 3:1 for large text). Motion only for state changes and respects `prefers-reduced-motion`.
