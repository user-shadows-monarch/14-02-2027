# Berlin ✈ Gabès — a birthday & Valentine's journey

A phone-first web page: a glowing heart, a wax-sealed letter, then a real map
where a plane flies from Berlin to Gabès, stopping at your memories (photo,
chat, video, voice note). It ends with a birthday cake, a final message and a
promise at sunset. Valentine piano plays during the flight and crossfades into
a birthday music box at the end.

No build step, no frameworks. Just static files.

## 1. Personalize (10–20 minutes)

Open `js/config.js`. Everything personal is there:

- her name (`herName`) and yours (`from`)
- the letter, every memory (title, date, quote), the chat messages, the final
  message and the promise
- file names for photos, voice notes and videos

The chat messages in the file are **samples**. Replace them with your real ones
(or drop chat screenshots in `assets/chats/` and set `chatImage`).

## 2. Add your media (all optional)

Anything missing is hidden (photos show a soft sunset placeholder).

| Put this in…            | File names                                   |
|-------------------------|----------------------------------------------|
| `assets/photos/`        | `00.jpg` … `05.jpg` (one per stop, ≤ 300 KB) |
| `assets/audio/`         | `00.mp3` … `05.mp3` voice notes, `final.mp3` |
| `assets/video/`         | any `.mp4`, then set `video:` in config      |
| `assets/chats/`         | screenshots, then set `chatImage:` in config |
| `assets/music/`         | `valentine.mp3`, `birthday.mp3` (optional)   |

Without the two music files the page plays its own built-in piano and music
box. If you add your own songs, make sure you have the right to use them.
Keep photos small and videos under ~25 MB so it loads fast on a phone.

### Pilot avatar, bouquet and side chat

- **Your face:** put a photo of your face at `assets/pilot/face.jpg` (square-ish, under 200 KB).
  It appears in a captain's-cap avatar beside the plane during every flight leg and
  holds a bouquet of red roses when the plane lands in Gabès. Without a photo a
  silhouette is shown. Settings are in `js/config.js` under `pilot`.
- **Endless side chat:** from take-off until landing, the chat messages of your
  memories drift up the left side of the screen as plain text (hers in white, yours
  in pink) with their dates. Add extra lines under `floatChat.extra`, or turn it
  off with `enabled: false`.

### Blowing out the candles

On the birthday page she blows into her phone's microphone and the candles go out one by one
(the music quiets so it doesn't leak into the mic). The browser asks for microphone permission
first. Nothing is recorded or uploaded, it only measures the sound live and releases the mic when
the candles are out. It needs the https GitHub Pages link (or localhost). If the microphone is
denied or unavailable, tapping the candles works instead. In `js/config.js` under `birthday` you can
set `mic: false` (tap only) or change `blowSeconds` (how long she must blow).

### 3D flight

The flight is 3D: a tilted camera follows behind a 3D plane that takes off, cruises and lands, with a
raised glowing flight path, 3D pins and soft clouds over the real map. It uses only your browser's
built-in graphics (no extra library). If you prefer the flat top-down map, set `view3d: false` in
`js/config.js` (or add `?2d` to the address to compare). If anything goes wrong the page uses the flat map.

**Plane view:** once the flight has started, an eye button (top-left) switches between the chase camera
and the view from inside the plane (horizon, cockpit frame, the flight path running ahead). It switches
back to the chase view automatically for the landing with the bouquet.

### The walkable 3D world (after the promise)

After the promise page, a button "Step into our world" opens a 3D street you can walk through: tall bare trees,
white houses with picket fences, parked cars, lamps, a hedge, a dirt path and a scaffolded block in the park,
with long shadows. Your avatar walks with a joystick (phone) or WASD / arrow keys (computer); drag to look around,
mouse wheel to zoom, Shift to run. Six glowing hearts hide along the street: walking into one opens the matching
memory (title, date, quote, photo). Find all six for a final message.

- Your face on the avatar: it uses `assets/pilot/face.jpg` (same photo as the pilot).
- In `js/config.js` > `world`: `time` ("day", "sunset" or "night"), the title, texts and avatar colours.
  Try it quickly by adding `?wtime=sunset` or `?wtime=night` to the address.
- It uses plain WebGL (no libraries). If a device cannot run it, the button simply does not appear.
- It is a stylized recreation made from reference photos, not the photos themselves.
  The street name and house number are not shown anywhere on the page.

### The character (a girl with a full skeleton)

The avatar is a rigged female character loaded from `assets/avatar/girl.glb`: a full human skeleton (spine, neck, head, eyes,
clavicles, arms, hands with all 30 finger joints, legs, toes), smooth skinning, a painted face (eyes, brows, lips), long hair that
sways with physics, a sweater, jeans, sneakers and a scarf, with idle / walk / run animations that blend by speed.

- Recolour it without touching the file: `world.avatar.tints` in `js/config.js`, for example
  `{ hair: [0.1, 0.07, 0.05], top: [0.9, 0.3, 0.45], pants: [0.2, 0.25, 0.36], scarf: [0.9, 0.28, 0.46] }`.
- Rebuild or tweak the character: `node tools/make-avatar.js` (needs only Node.js), then reload.
- Use a different, more photorealistic avatar: make one from a selfie on readyplayer.me (download as .glb), put it in
  `assets/avatar/` and set `world.avatar.file` to its path. Any standard skinned .glb with a humanoid skeleton works.
  If the file has no animations, the legs and arms are swung procedurally.
- If the file cannot be loaded, the simple built-in avatar is used instead.

## 3. Preview on your computer

Browsers block some features on `file://`, so use a tiny local server:

    python3 -m http.server 8000

then open http://localhost:8000 . Add `?dev` to the address
(http://localhost:8000/?dev) and the browser console will list any media
file the page could not find.

## 4. Put it online with GitHub Pages

1. Create a new repository on GitHub (choose a name that is hard to guess).
2. Upload **everything in this folder** (including the hidden `.nojekyll` file).
3. Go to **Settings → Pages**. Under *Build and deployment* choose
   *Deploy from a branch*, branch `main`, folder `/ (root)`, then Save.
4. After a minute your page is live at
   `https://YOUR-USERNAME.github.io/YOUR-REPO/`. Send her that link.

Privacy: a GitHub Pages site is public to anyone who has the link, and on a
free account the repository is public too, so your photos and messages are
viewable by anyone who finds it. The page tells search engines not to index
it, but keep the repo name unguessable and only include media you are happy to
share.

## Notes

- Tap-to-begin is required: phones only allow sound after a tap.
- Internet is needed for the map tiles and the Google fonts.
- Map data © OpenStreetMap contributors, style © CARTO (credit is shown on the
  page). Fine for a personal gift; check their terms for anything commercial.
- Change the cities in `route` (config) to reuse this for another trip.
