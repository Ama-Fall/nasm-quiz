# NASM CPT Quiz

A personal study quiz website: original practice questions, tappable
terminology, XP, levels, answer and daily streaks, a missed-question
list, a cosmetics shop with a character to dress, and a backup code. Plain HTML, CSS, and JavaScript with no
dependencies, no external fonts, and no build step.

The chapters included are read from `data.js` at runtime, so the home
screen, chapter buttons, and results breakdown grow on their own when a
new chapter is added. See [ADDING-CHAPTERS.md](ADDING-CHAPTERS.md) before
touching the data.

## Files

- `index.html` - page shell, header, tabs, terminology panel, footer
- `styles.css` - mobile first styles, bottom sheet on phones, side panel on desktop
- `app.js` - quiz logic and UI. The pure logic also loads in Node for tests
- `data.js` - `window.QUIZ_DATA`: chapters, questions, glossary
- `sw.js` - service worker. Network first for HTML, JS, CSS, and data, cache offline
- `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`,
  `icon-maskable-512.png`, `apple-touch-icon.png` - home screen install

## How it plays

- Two question sets, picked on the home screen before starting:
  **Original** holds only the questions tagged `set: "original"` in
  `data.js` (15 per chapter, 45 total across Chapters 1 to 3), and
  **Expanded** holds those plus every question tagged
  `set: "expanded-addition"` (30 per chapter, 90 total). The cards show
  counts computed from the data itself, per chapter and total, so they
  grow on their own when a chapter is added, and they give an honest
  range if chapters ever hold different numbers. A question with no
  `set` field counts as original.
- Every mode draws only from the picked set, and the chapter buttons
  recount when you switch. Retry missed offers only the missed questions
  in the picked set and says so. Missed questions from the other set stay
  on the missed list, named on the home screen, and come back when that
  set is picked. Switching sets changes nothing else: XP, level, streaks,
  history, and the missed list all carry over, and the pick is remembered
  between visits.
- Modes: All chapters, Quick 10, one button per chapter in the data, and
  Retry missed when the missed list has anything in the picked set.
- Question order and choice order shuffle every run. Question IDs never
  change, so saved progress stays exact.
- Correct answers earn 10 XP and wrong ones 2 XP, with a streak bonus of
  +3 at a streak of 3 or more, +5 at 5 or more, and +10 at 10 or more.
  Going from level n to n+1 takes 100 + (n-1) x 50 lifetime XP.
- Highlighted terms in questions, choices, and explanations open a
  definition panel on the same screen. Tapping a term inside a choice
  never picks that choice.
- Results show the score, the set the run used, XP earned, a chapter by
  chapter breakdown, and a review of everything missed. Play again and
  the results retry stay in that run's set, and recent runs on the
  Progress tab name their set. Runs finished before the sets existed
  show without one instead of guessing.
- The shop holds 45 cosmetic items at fixed prices: training tops,
  bottoms, shoes, hats and caps, glasses, bags, backgrounds, answer
  effects, and dark themes, with free defaults in every slot. Coins come
  only from exchanging spendable XP at 5 XP = 1 coin. Level always runs
  on lifetime XP, so exchanging and spending never lower it. No real
  money and nothing random. The athlete is an inline SVG with adult
  proportions, drawn from each item's own style and colours, and shows
  on the home screen, in the shop, and on the Progress tab.
- The look is its own night-training identity: a midnight indigo base with
  deep blue and violet undertones, lifted by bright cyan, violet, coral,
  and mint accents that each have a job (cyan for Original and main
  actions, violet for Expanded and XP, coral for streaks and retries, a
  rotating set for chapters). System fonts and plain CSS only, with an
  inline SVG brand mark, so nothing external can break it offline.
  Correct and wrong answers keep their marks and text labels as well as
  green and red, text colours are checked for at least 4.5:1 contrast on
  the surfaces they sit on, and motion is dropped for anyone who asks
  their device for reduced motion.

## Saved progress

Progress is stored in the browser under the localStorage key
`nasm-quiz-save-v1`: lifetime XP, current and best answer streaks, daily
streak and last play date, totals, the picked question set
(`questionSet`, `"original"` or `"expanded"`), missed question IDs, and
recent runs, each new run carrying the set it used, plus spendable XP,
coins, owned items, and what is equipped. A save from before the sets
existed loads unchanged on the Original set. A save or backup from
before the shop keeps every number, with spendable XP starting equal to
the lifetime XP already earned, 0 coins, and the free defaults. It never leaves the
device. Clearing Safari website data erases it, so keep the backup code
from the Progress tab somewhere safe. That code also moves progress to
another device, question set included, and an older code without a set
still restores onto Original.

## Running it

Serve the folder over http(s), for example `python3 -m http.server`, or
publish it as a static site. All paths are relative, so a GitHub Pages
subpath works. Opening `index.html` directly from disk also works, just
without the service worker.

Personal study tool with original practice questions. Not affiliated with
or endorsed by NASM.
