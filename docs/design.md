# HollerKey design

The site has one look (D-10): a **dark precision radio**, drawn in CSS and SVG. A matte charcoal chassis, slate panels and keys, an ink-black well for readouts, monospaced telemetry, and lamps in three colours that each mean one thing. The aim is the easiest radio to work with one thumb on a phone or from a keyboard at a desk. It is dark only for 1.0 (`Q-10`; a daylight theme is `P8.8`). The [design reference page](../web/src/routes/style/+page.svelte) (`/style` on any build, unlinked and `noindex`) shows every token and piece of the kit as the site draws it.

Nothing is an image file but the sprites and the icons, which are SVG and PNG drawn by code (`pnpm art`). The art is original and licensed with the rest of the project under [GPL-3.0-or-later](../LICENSE).

## The rules

- **Tokens, not values.** Every colour, text size and animation is a theme token in [`theme.css`](../web/src/styles/theme.css); markup names them by role (`bg-panel`, `text-amber`), never by value.
- **One meaning per lamp colour.** Amber is standby and the accent (focus, a chosen option, the host). Signal green is receiving: someone else is talking, a link is good, a safety code is verified. Transmit crimson is sending: this device's microphone is live, and it is also the colour of danger (a stranger holding encryption, burning an identity). Never use green or crimson for decoration. `theme.spec.ts` keeps the three hues at least 25° apart.
- **Nothing moves under a finger.** The push-to-talk key, the mute and deafen keys and every control near them keep their place and size in every state. States change colour, a ring or a glow, never a box's size or position; the kit's PTT rules are checked for that. An endless animation changes only colour, opacity or a shadow (`blink`, `glow`, `speak`), never a transform, which would also break Playwright's clicks. `prefers-reduced-motion` stops every animation.
- **Readable first.** Every pair of text and background meets WCAG 2.2 AA, controls and focus 3:1, measured by `theme.spec.ts` from the values in `theme.css` (below). Dim text with a palette colour (`text-haze`), never `opacity`. Keys are at least 48px tall (36px for `.small`), the PTT key 176px across (128px `.compact`).
- **No inline style or script.** The Content-Security-Policy forbids both, and `pnpm build` fails on either (`check-inline-code.js`). Levels light segments by class (`.ui-meter > i.on`), swatches are classes, and animations are CSS keyframes, never Svelte transitions.
- **The system's fonts.** `--font-sans` for words and `--font-mono` for channels, codes, timers and telemetry. No font file and no third-party origin.

## Styling: Tailwind on the kit's own theme

The pages are styled with Tailwind CSS 4 utilities on a theme that replaces Tailwind's entirely (`--*: initial`), so the utilities offer only what the kit has:

| Token | Utilities | Values |
| --- | --- | --- |
| `--color-<name>` | `bg-panel`, `text-amber`, `border-raised` | The palette's colours, by name. No other colour has a class. |
| `--spacing` | `p-3`, `gap-4`, `w-60` | One step, 4px: `p-3` is 12px. A length off the grid is written out (`gap-[3px]`), which marks it. |
| `--text-<size>` | `text-xs` to `text-xxl` | 12, 14, 16, 20, 32 and 48px. |
| `--font-sans`, `--font-mono` | `font-sans` (the default), `font-mono` | The system's own fonts. |
| `--breakpoint-sm`, `-md`, `-lg` | `sm:`, `md:`, `lg:` | `40rem` (640px), `48rem` (768px), `64rem` (1024px) — explicitly redeclared after `--*: initial` (`P5B.1`, guarded by `theme.spec.ts`). |
| `--animate-<name>` | `animate-blink`, `animate-glow`, `animate-speak`, `animate-fade`, `animate-rise` | Eased, never stepped. Only `fade` and `rise` (one-shot) move anything. |

[`app.css`](../web/src/app.css) imports Tailwind and the theme, puts the kit (`kit.css`, `sprites.css`) in the `components` layer so a utility always overrides a kit class, and keeps the page's own element styles in `base`. Both `src/routes` and `src/lib/**/*.svelte` are scanned for classes; a few ordinary words (`table`, `filter`, `transform` and others) are ruled out, because Tailwind reads every word of a source as a candidate. `hover:` applies on every device, as the kit's keys do. Corners (`--radius-s` 6px, `--radius-m` 12px, `--radius-l` 20px), shadows (`--elevation-1` to `-3`), easings and the faint `--edge` are plain custom properties on `:root`, not theme tokens, so they add no utilities.

## Tokens

| Role | Tokens |
| --- | --- |
| Surfaces, darkest first | well `#07080b` (readouts, fields, the member strip), chassis `#0e1014` (the page), panel `#171a21`, raised `#232832` (raised plates and keys), bezel `#687286` (a control's rim) |
| Text | white `#ffffff`, paper `#eceff4`, paper-dim `#c9cfda`, mist `#aeb6c5` (secondary), haze `#9ea7b8` (tertiary, disabled) |
| Amber: standby, accent | amber-deep `#3d2709`, amber-dark `#b8741f`, amber `#f0a43c`, amber-light `#ffc978` |
| Signal: receiving | signal-deep `#0e2a1a`, signal-dark `#1f7a48`, signal `#5fd38d` |
| Transmit: sending, danger | transmit-deep `#3a0e0b`, transmit-dark `#c8352a`, transmit `#ff6b5e` |
| Quiet roles | blue-light `#8fbcff` (listen-only), violet-light `#b9a8ff` (a raised hand) |

**Contrast** (WCAG 2.2, measured by [`theme.spec.ts`](../web/src/styles/theme.spec.ts) over the pairs in [`contrast.ts`](../web/src/styles/contrast.ts)). Text on the surfaces it sits on, 4.5:1 needed:

| Text | well `#07080b` | chassis `#0e1014` | panel `#171a21` | raised `#232832` |
| --- | ---: | ---: | ---: | ---: |
| paper `#eceff4` | 17.4 | 16.5 | 15.1 | 12.8 |
| paper-dim `#c9cfda` | 12.8 | 12.2 | 11.1 | 9.4 |
| mist `#aeb6c5` | 9.8 | 9.3 | 8.5 | 7.2 |
| haze `#9ea7b8` | 8.3 | 7.9 | 7.2 | 6.1 |
| amber `#f0a43c` | 9.6 | 9.1 | 8.4 | 7.1 |
| amber-light `#ffc978` | 13.2 | 12.6 | 11.5 | 9.8 |
| signal `#5fd38d` | 10.7 | 10.1 | 9.3 | 7.9 |
| transmit `#ff6b5e` | 7.2 | 6.8 | 6.2 | 5.3 |
| blue-light `#8fbcff` | 10.3 | 9.8 | 9.0 | 7.6 |
| violet-light `#b9a8ff` | 9.6 | 9.2 | 8.4 | 7.1 |

Text on a colour of its own (4.5:1): paper on a raised key 12.8, well on an amber key 9.6, on amber-light 13.2 and on signal 10.7, white on a transmit key 5.3 and on a signal key 5.3, well on paper 17.4, and each tag's text on its ground: amber-light on amber-deep 9.3, signal on signal-deep 8.2, transmit on transmit-deep 6.0.

Controls, lamps and focus (3:1): the bezel on well 4.1, chassis 3.9, panel 3.6 and raised 3.1; the amber focus ring and thumb on chassis 9.1; the transmit and signal key faces on chassis 3.6 and on a panel 3.3.

## The kit

[`kit.css`](../web/src/styles/kit.css) holds the shared classes, drawn without an image file:

| Class | Use and drawing |
| --- | --- |
| `.ui-panel`, `.ui-raised`, `.ui-well` | Frames: a panel with a faint edge and a soft shadow, a raised plate, a sunken well. Each keeps a transparent 16px border under its surface, with the edge drawn as a ring outside it. |
| `.ui-amber`, `.ui-alert` | A frame that wants attention (an invite, the safety code) with an amber ring; a warning (a stranger holds encryption, a burn) in transmit-deep with a crimson ring. |
| `.ui-btn` with `.amber`, `.signal`, `.transmit`, `.small`, `.choice` | A key: a raised face with a bezel rim, the label semibold and centred. Pressing darkens the face and sinks it with an inner shadow; the label never moves. Amber starts things (a new channel), signal admits, transmit burns or ends. `.choice` lights amber when chosen (`aria-pressed`, or a checked input before it). Disabled is a panel face with a haze label. A link drawn as a key has no underline. |
| `.ui-ptt` with `data-state="tx" / "rx" / "busy"`, `.compact` | The push-to-talk key: a round slate face in a bezel ring and a panel collar, 176px (128px compact). Held (`:active` or `tx`) it lights transmit crimson and glows; `rx` rings it green while someone else talks; `busy` rings it amber and dims its label while the floor is taken. Only colour and shadow change. `touch-action: none` and no callout, so a long press is a press. |
| `.ui-lamp` with `.standby`, `.rx`, `.tx`, `.busy`, `.lit` | A 12px LED, dark when off; lit it takes its colour and a glow, and `.lit` makes the glow breathe in place. |
| `.ui-meter` | Twelve segments in a well, lit by class (`i.on`): green to the eighth, amber to the tenth, crimson above. |
| `.ui-lcd` (`.amber`) | A monospaced readout in a well: a channel, a spoken code, a floor timer. |
| `.ui-tag` with `.tx`, `.rx`, `.amber`, `.listen`, `.hand` | A small uppercase status badge: muted, transmitting, receiving, host, listening, hand up. |
| `.ui-speaking` | A member's ring while they talk: green, breathing in place. |
| `.ui-field`, `select.ui-field`, `input.ui-range` | A well with a bezel rim; a select's caret is a chevron of two gradients; a slider is a slim groove and a round amber thumb. |
| `.ui-kbd` | A keyboard key in a hint (`Space`, `V`, `M`). |
| `.sprite` with `.glyph` (`.small`) or `.mark` | Sprites as background images ([`sprites.css`](../web/src/styles/sprites.css)): glyphs at 24px (16px small), the mark at 32px. Use `<span class="sprite glyph glyph-mic" aria-hidden="true">` beside a text label. |

## The room screen (P3.2, P5B.2)

`/r/[code]` is one screen that fits `100svh` on a phone with nothing to scroll, in five rows of fixed size: the header (the channel's name in an amber readout, a lock when a Room Secret is in use, `Invite` emphasized in amber when alone, optional `Dial` and `Host`, and `Leave`), the status panel (TX, RX, Standby and Busy lamps, the unified tappable **Encrypted · Signal** LCD pill opening `SafetySheet`, and one line: who is on the air, or a problem in words), the center stage (**Walkie-Talkie**: the round PTT talk key in its floor-timer ring with level meter and seconds left; **Group Call / Meeting**: the live responsive **Speaker Stage** sorting active speakers → raised hands → host → join order), the calm fixed-coordinate 4-control thumb dock (Mode-specific: Walkie-Talkie has Hold/Tap, Deafen, Listen only, and Audio/Disconnect; Call & Meeting have Mute, Deafen, Hand/Listen, and Audio/Disconnect — `"Disconnect voice"` leaves voice while keeping the room), and the member strip (each member's ring lights while they are heard, with You, Host, TX and Listen only badges). Nothing in any row changes size when people join, talk or leave, so primary controls never move under a finger: `voice.e2e.ts` measures it before and after. The grid's one column is `minmax(0, 1fr)`, so a long strip of members scrolls inside itself instead of widening the page. The status panel is a container (`@container`), and the signal's reading sizes itself by the panel's own width so that it never wraps; `voice.e2e.ts` walks the panel through ten widths.

The key is held to talk; slid up 56px it latches, and a tap lets it go. In Tap mode a tap starts and a tap stops. Space and V hold it from a keyboard, except while typing. Before joining, the center hero key is the sole Join voice action (with a 1-line E2EE caption, `Listen only`, and a collapsible `Have a passphrase?` toggle below); in a Call or a Meeting the dock's Mute key controls the microphone. The floor timer is an SVG circle whose `stroke-dashoffset` attribute shows what is left of the turn, amber, crimson in the last ten seconds: an attribute, not a style, so the CSP holds. The unified Safety Code & Telemetry sheet opens over the controls, never moving them.

**The room's sheets (P3.4).** Invite, Dial, Settings and the host's controls open as one panel under the header (`fixed`, at most the screen's height less 5rem, scrolling inside itself), so the rows under them never move; Escape closes every sheet (and gives the keyboard back, P3.5). *Invite* draws the link as a QR code on the device, with a box that leaves the `#k=` Room Secret out of the text and the code alike, Copy and (where the browser has Web Share) Share, Save to dial, a spoken channel code, the host's New link (the dial follows the room to it, `relinkPreset`), and *Make a link*: how long it works (15 minutes, an hour, a day or as long as the room) and whom it lets in (one person, 5 to 100, or anyone). *Dial* appears when another channel is saved and tunes to it, leaving this room as a radio does. *Settings* is voice's settings (`VoiceSettingsFields.svelte`), each applied at once to the voice the page is in; `/settings` shows the same fields with a microphone check (the meter, and the microphone heard back through the chosen speakers), the keys, and Burn Identity behind a confirmation. *The safety code* (`SafetySheet.svelte`) adds how the room is locked (by kind, never the secret) and, folded, who holds the keys: each leaf of the group by the callsign of the member it names, strangers first in crimson. A stranger opens it by itself with a crimson warning, and it is open until closed; it covers the top of the key on a small phone, so Close and Escape clear the key at once.

**Large rooms (P3.3b).** The member strip keeps its height whoever comes: past six people, whoever is on the air moves to its front, and *Everyone* (in the strip's heading) opens a grid of every member, two columns on a phone and three on a wider screen, four with a smaller type past twelve people. It puts those on the air first, then raised hands in their order, then everyone as they came in; a name opens that person's sheet. Each member in the strip and the grid has a lamp (`QualityLamp.svelte`) for how well their audio reaches this page: green good, amber fair, crimson poor, dark until their audio has arrived (a quiet member of a Walkie-Talkie channel sends nothing to measure). The page's own lamp is its connection's. The grid also holds the *Spatial* toggle while in voice. The status panel's signal reading opens *Telemetry*: the frame cipher (SFrame `AES_128_GCM_SHA256_128`) and the group's suite (MLS `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`), the epoch and the page's leaf, whether a Room Secret is bound in as a PSK, the Opus bitrate asked for, and the round trip, jitter, loss and transport (UDP or TCP) as last measured, every two seconds. Quality is `qualityOf`: good under 250 ms, 2% loss and 30 ms jitter, fair under 500 ms, 8% and 60 ms, else poor.

**The keyboard and screen readers (P3.5).** Space or V held talks, M mutes in a Call or a Meeting, D deafens, H raises and lowers the hand, I opens Invite; none acts while typing in a field (`shortcuts.ts` lists them for `/settings`). A sheet opened from a control takes the keyboard (its panel is `tabindex="-1"` and gets the focus, so a screen reader reads its name), and Escape or its Close gives the keyboard back to the control that opened it; the safety code opening by itself for a stranger takes nothing, so a held key is never let go by a moved focus. The room's events reach a screen reader in a visually hidden `role="log"` named *Room events* (`spoken.ts`): who joined and left, who is on the air and when the channel is clear, hands, the host, the lock and the mode, each once, from two room states in turn; where the floor names nobody (a Call, a Meeting, Open PTT) who began speaking, each person at most once in 15 seconds; and the safety events (a stranger in the keys, all clear again, the code changed). Voice's own sentences (in voice, muted, deafened) keep their polite live region. `a11y.e2e.ts` holds the keys, the focus and the log to the page, and axe to every page and sheet.

**Public pages and the installed app (P3.5).** `/how-it-works`, `/security`, `/self-host`, `/privacy`, `/terms` and `/support` render on the server (`ssr = true`) in one frame (`PublicPage.svelte`: the mark and *Open the console* above, the text in one panel, every public page linked at the foot), and read whole with no script. Their titles, descriptions, canonical addresses and social card come from `src/lib/site/pages.ts`, which the sitemap and the console's server-written head (`serverHead`) read too; the facts the privacy page, terms and support state come from `policies.ts`, which `policies.spec.ts` holds to the code. `manifest.webmanifest` makes the site installable with the icons `pnpm art` draws; the service worker (`src/service-worker/`) keeps only the offline notice (`/offline`, no script, `noindex`) with its stylesheets and art, and shows it when a page load cannot reach the server. It caches no page, room or API answer.

## Radio earcons

The sounds a walkie-talkie makes are synthesized on the device (`P2.3`, [`earcons.ts`](../web/src/lib/voice/earcons.ts)) and never loaded as files or sent over the network. Each cue is a recipe of short tones (a waveform or white noise from a fixed seed, a frequency or a sweep, a level, an attack, a release and an exponential decay), rendered to 48 kHz mono samples by plain arithmetic so a ported Swift renderer can match it sample for sample. No cue is louder than 0.8, every one starts and ends at silence, and none lasts half a second.

| Cue | When | Sound |
| --- | --- | --- |
| `key` | The microphone keys up (the floor was granted) | A 6 ms click of noise, then a chirp sweeping 2.4 to 1.6 kHz |
| `roger` | The key comes up after a transmission | The Roger Beep: 1,250 Hz for 70 ms, 1,750 Hz for 90 ms, a soft squelch tail |
| `busy` | A claim on a busy channel, or the floor taken back | Two 480 Hz triangle beeps, 90 ms each, 70 ms apart |
| `join` / `leave` | Someone comes or goes | 660 then 880 Hz, or 880 then 660 Hz |
| `hand` | A raised hand (`P2.4`) | A C6–E6 chime |
| `knock` | Someone waits in the lobby (`P2.4`) | Two low knocks sweeping 190 to 150 Hz |

`Earcons` plays them through the page's own `AudioContext` (a room's playback context, so cues reach the chosen speakers), from buffers made the first time each cue sounds. The person turns them off or sets their volume in their voice settings (`earcons`, `earconVolume`, 60% by default). `earcons.spec.ts` checks each recipe's length, peak, edges and tones; `voice/check/earcons.check.ts` plays every cue through Web Audio in Chromium, Firefox and WebKit and finds the same samples, with no request made.

## How the art is made

The sprites and icons are drawn by code in [`web/scripts/art/`](../web/scripts/art/), from the palette in `theme.css` ([`palette.js`](../web/scripts/art/palette.js)), and `pnpm art` writes them: the sprites into [`web/src/lib/art/ui/`](../web/src/lib/art/ui/), the icons into `web/static/` and `web/static/icons/`. Vite gives each sprite a content-hashed URL. From `web/`:

```sh
pnpm art                                  # write the art
pnpm art --preview /tmp/hollerkey-art     # also write art.html: every sprite at 1x and 2x on each surface, and the icons
```

Open the preview at each device-pixel ratio before accepting a change, and keep it outside the repository. Never edit a generated file by hand. [`art.spec.ts`](../web/src/lib/art/art.spec.ts) fails if a file drifts from its generator or the sprite directory holds another, if a file is not well-formed SVG of drawing alone (no script, style, text or external reference), if a colour is off the palette, if a sprite class has no sprite (or a sprite no class) or a sprite is not the kit's size, if an icon drifts or is not the mark on the chassis, if the maskable icon's mark leaves its middle 60%, or if `app.html` names other icons or another theme colour.

**The glyphs** ([`ui.js`](../web/scripts/art/ui.js)). Each is 24 × 24 paper strokes, 1.75 wide with round ends, on a transparent ground: the three modes (`radio`, `call`, `meeting`) and Drop a Line (`line`); `mic`, `mic-off`, `listen` (headphones), `deafen` (headphones crossed out), `speaker`; `hand`; `link`, `qr`, `lock`; `shield` (the safety code), `signal`, `settings`, `burn`. A glyph that says "off" is crossed by a crimson slash over a chassis gap, so it reads on any surface. No letter in any of them is text.

**The mark and the icons** ([`icons.js`](../web/scripts/art/icons.js)). The mark is an amber handheld radio: an antenna, a side key, a body with a dark display window, a green receive lamp in it and a three-line grille. It is drawn from a list of rectangles, circles and round-ended lines, which the SVGs and a small rasteriser of its own share, so `pnpm art` writes the same PNG pixels on any machine (8 × 8 samples a pixel). The icons are the mark centred on a chassis square: `favicon.svg` (32, corners rounded), `favicon.png` (48, for browsers without SVG icons), `apple-touch-icon.png` (180, square: the phone rounds it), and for the installable web app (`P3.5`) `icons/icon-192.png`, `icons/icon-512.png` and `icons/icon-maskable-512.png`, whose mark stays inside the middle 60% that every launcher's mask leaves whole. `theme-color` is the chassis, `#0e1014`.

**The iPhone and iPad app** ([`swift.js`](../web/scripts/art/swift.js)). From `P4.1`, `pnpm art` also writes the app's tokens (`Tokens.swift`, from `theme.css` and `contrast.ts`), its art (`ArtLibrary.swift`) and its asset catalog from the same sources, so the two never drift. Until then it writes nothing.

## Comparing screenshots

`pnpm visual` captures fixed scenes of the production build (today `/` and `/style`) at 375 × 812, 768 × 1024 and 1440 × 900 at one, two and three device pixels per CSS pixel, and at 1024 × 768 at one, in Chromium, Firefox and WebKit, into `VISUAL_OUT` (`artifacts/visual/current` by default). Motion is reduced so every lamp stands still, and a scene is saved only once two captures in a row agree. `pnpm visual:compare` checks two sets pixel for pixel ([CONTRIBUTING.md](../CONTRIBUTING.md#comparing-screenshots)). Run it for any change to styles or markup.
