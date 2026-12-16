# Brand: Marioneta by Atlas Noid

Marioneta is made by **Atlas Noid** (Instagram [@atlasnoid](https://www.instagram.com/atlasnoid/)), so the app wears the channel's identity. Nothing here is new: it is taken from the files the channel already uses, so the app, the videos and the shop look like one thing.

| What | Value | Where it comes from |
|---|---|---|
| Mark | two offset rings and a lilac dot, on a graphite tile ([`docs/brand/atlas-icon.svg`](brand/atlas-icon.svg), unchanged copy) | `atlasnoid-site/src/assets/img/icone.svg` (the site's favicon / icon) |
| Wordmark | **A.T.L.A.S.**, Unbounded 600, letter-spacing .35 em, lilac | the Jarvis header (`atlas-jarvis/app/estilo.css`) and the robot's chest |
| Accent | lilac `#C7ABFF` (dark theme), `#7b5ce0` fills / `#5b3fc4` text (light theme) | `conteudo-atlas/ESTILO-EXPLICADOR.md` §2.1: "lilac = the Atlas brand" |
| Graphite | `#161616` page, `#232323` panels, `#2b2b2a` keys, hairlines `#383836` | `VOZ.md` (`#161616`/`#1b1b1b`) and the Jarvis / site CSS |
| Text | `#f2f2f0`, greys `#b5b5b1` and `#9a9a96` | same |
| Red | `#ff4d3f`, only for "Release all" (the brand's "loss / stop" colour) | `ESTILO-EXPLICADOR.md` |
| Amber | `#ffb81f`, only for "waiting / rest" states | same ("amber = money / risk") |
| Type | **Unbounded** (titles, big numbers), **Geist** (text), **Geist Mono** (small labels such as `by atlas noid`) | the site and the Jarvis; all three SIL OFL, subsetted to Latin and embedded (62 KB) |
| Shapes | thin rings, hairlines, pill buttons, flat surfaces | `LINGUAGEM-VISUAL.md`: the lilac ring is the channel's "match cut" |

Rules that came with the brand and that the app follows: dark is the main theme (the light one is the "institutional" variant, one tap away in *Configure → Look*); no blue and no orange (the channel's palette has neither; the robot's blue LED eyes are the robot's, not the UI's); the old black-helmet-with-cyan-eyes icon is **forbidden**; nothing called "PROTOTYPE 1". If you read "cyan + graphite" somewhere: that was the *previous* look of this app (teal) and of the retired helmet icon, not the brand.

**Tone.** Interface copy stays short and neutral (PT-PT / EN, "tu", no jargon, big letters, lots of space). The Atlas voice (first person, dry, the data comes before the joke, always "I'm an AI") lives in the READMEs, videos and posts, not in button labels.

**Name.** *Marioneta* stays provisional. The header already says `Marioneta` + `by atlas noid`, and the browser tab says `<robot name> · Marioneta`; if the name changes, it is one string in `ui/index.html`, `ui/app.js` and `README.md`.
