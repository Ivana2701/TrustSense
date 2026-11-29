# Demo video: shot list (60 to 90 seconds)

One continuous screen recording of the product site. No voice needed: the site's own headings carry the story. Target length 80 s.

The site: `cd web2 && python3 -m http.server 8000`, then http://localhost:8000. Pages: `/index.html` (scroll story), `/dashboard.html`, `/mobile.html`.

## Before recording

- Chrome, window 1920×1080, zoom 100%, bookmarks bar and extensions hidden, full screen (Ctrl+Cmd+F).
- QuickTime → File → New Screen Recording (or Cmd+Shift+5), whole screen, no microphone.
- The landing page is driven by scroll. Scroll slowly and evenly with the trackpad and pause for 2 seconds on each heading. Do one dry run first.
- Park the pointer at the right edge while scrolling.
- Keep the "SIMULATED SENSOR DATA" chip in the top bar in frame. Do not caption anything as a real attack on a real plant: the sensors are simulated.
- The base map of the twin map needs a network connection; everything else runs offline.

## Shots

| # | Time | Page and what is on screen | Action | What it shows |
|---|---|---|---|---|
| 1 | 0:00–0:07 | `/index.html` hero: globe, "Trust the sensor before you trust the alarm." | Hold 3 s, then start scrolling | The product in one sentence |
| 2 | 0:07–0:13 | "Satellites do not share the park's SCADA network." | Keep scrolling | Real orbits of Sentinel, Landsat, Galileo (31 element sets) |
| 3 | 0:13–0:22 | Flight to Bulgaria, "Struma Valley PV (simulated park)", then "All of Bulgaria. Every place we analysed." | Keep scrolling | Where the demo is; real weather, simulated park |
| 4 | 0:22–0:30 | "Every flag comes with its pixels." Gabrovo twin map | Pause 2 s | Fire-risk zones where independent sources agree; Sentinel-2 layers |
| 5 | 0:30–0:42 | Act 1 "An inverter starts to overheat." → Act 2 "Its signal is swapped for a neighbour's. Everything turns green." → Act 3 "The copy is caught. The risk stays where the truth left it." | Scroll slowly; pause 2 s on each act | **The key story** |
| 6 | 0:42–0:48 | "Scored against ground truth." | Pause 2 s on the four tiles and the table; then click **Open dashboard** | 94%, 9 of 9, 100%, 0.8 |
| 7 | 0:48–0:58 | `/dashboard.html`, key `1` (Swap): INV-07, 23 Jul 12:00 UTC, INSPECT + untrusted | Hold 3 s. Press `P` (Plain dashboard): everything is OK. Hold 3 s. Press `P` again | **Never cut.** The same moment, with and without trust checks |
| 8 | 0:58–1:06 | Keys `2` (Freeze, INV-03), `3` (Jump, INV-05), `4` (Clock, TR-01) | About 2.5 s each | The other manipulations, each with its reason in the Trust Report |
| 9 | 1:06–1:12 | Key `5` (Real overload, TR-01): ACT + trusted | Hold 3 s | A real alarm is not suppressed |
| 10 | 1:12–1:20 | Scroll down the dashboard: "Satellite scene check", "Ledger and sources" | Steady scroll | Genuine against patched Landsat scene; the signed ledger |
| 11 | 1:20–1:26 | `/mobile.html` (narrow window or device toolbar) | Open "Report a signal", hold 3 s | Citizen reports, shown as awaiting validation |

If you are short on time, cut shots 2, 4, 10 and 11. Never cut 5, 7 and 9.

## Optional captions

The site already shows the text. If you add captions, use white text, lower left, at least 40 px at 1080p, and only these:

- Shot 7: "Same moment. Plain dashboard: OK. TrustSense: inspect on site."
- Shot 9: "A real overload: trusted, ACT. Real alarms are not filtered."
- Shot 6: "Sensor values are simulated. Weather and satellite scenes are real."

## Two files from one recording

1. **Full video** (60 to 90 s): upload it (unlisted YouTube or a shared drive link) and paste the link into Taikai.
2. The deck does not need a clip from this recording: slide 7 plays the two recordings that are embedded in the team's PowerPoint file.

## Automated versions (already made)

- `node submission/tools/record-site.mjs <base url>` records frame by frame from the running site: `deck/assets/globe.mp4` (slide 1 of the deck) and `build/demo/demo.mp4` (the dashboard: keys `1`, `P`, `P`, `2`, `3`, `5`).
- `node submission/tools/record-site.mjs <base url> --only draft` writes `submission/TrustSense-demo-draft.mp4` (72 s): the landing page scrolled at a constant speed, then the dashboard clip. It is a draft: the scroll does not pause on the headings, and shots 10 and 11 are missing. A hand recording that follows the table above will read better.

## Checked against the running site

The headings, keys and numbers above were read from the site on 29 Nov 2026 (`node submission/tools/site-shots.mjs` saves screenshots of every page to `submission/build/site/` and prints the headings). Not checked: how the scroll story feels when scrolled by hand, and the mobile page on a real phone.
