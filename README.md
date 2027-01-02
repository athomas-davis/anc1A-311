# Columbia Heights DC 311 Requests Dashboard

What is open, what is overdue, and how DC agencies are doing with 311 requests in ANC 1A.
Data comes straight from DC's public map service each time the page opens. There is nothing to build:
GitHub Pages serves these files as they are.

## Where things are

| File | What it holds |
| --- | --- |
| `js/config.js` | **Start here.** Commissioners by term, scoring choices, data settings |
| `js/data.js` | Loading from DC, retries, statuses, CSV |
| `js/engine.js` | Grading |
| `js/trends.js` | Trends charts |
| `js/tour.js` | The guided tour. `?tour=1` on the end of the address opens it any time |
| `js/app.js` | What is on the page and what each control does |
| `index.html`, `css/` | Page markup and styles |
| `vendor/`, `fonts/`, `img/` | Leaflet (map), Overpass typeface, logo |
| `tests/run.js` | Checks. Run `node tests/run.js` after changing data or grading code |
| `scripts/bundle.js` | Packs everything into one HTML file for sharing |
| `scripts/snapshot.js`, `.github/workflows/` | Daily saved copy (optional) |

## Yearly and term upkeep

- **New year:** nothing to do. The dashboard shows a rolling 12 months across DC's yearly 311 feeds. Feeds
  through 2027 are listed in `config.js`; later ones are found by name.
- **Older requests:** anything still open from last year stays on the map and in the overdue list.
- **New term:** the roster switches by itself at noon on January 2, 2027. Add officer roles and new members'
  phone numbers in `config.js`. The 2027–2029 names came from openanc.org; confirm them with the Board of Elections.
- **Redistricting:** change `smdLayer` in `config.js`.

## On anthonythomasdavisanc.com

`embed/commissioner-311.js` puts these grades on the 1A06 dashboard page (`/311-dashboard`) and on the 311 card on the home page.
Each of those pages loads it from its own **Page Settings > Advanced > Page Header Code Injection** in Squarespace:

```html
<script src="https://dc311.columbiaheightsdata.com/embed/commissioner-311.js"></script>
```

It also makes "last 180 days" on those pages reach back into the previous year. Nothing to do each January.

## Renamed request types

DC sometimes renames a type but keeps its service code (Rodent Inspection and Treatment became DC Health Rodent & Vector
Control on May 1, 2026). `joinRenamed` in `data.js` counts the old and new names together, so a rename does not look like
one type vanishing and another exploding. Types that were in use at the same time are left alone.

## Agencies left off the report card

`reportCardHide` in `config.js` lists them. Their requests still appear on the map, list and trends, but not in district grades.

## How grades work

The page's "How grades work" section is the full public explanation. In short, `scheme: 'services'` in `config.js`:

1. Counts requests opened since January 1. Duplicates, cancellations and transfers are left out.
2. Scores each request type on its own, then averages them, weighted by the square root of volume. Types under 20 requests are pooled.
3. Weighs six measures: on time 40%, stayed fixed 20%, overdue backlog 20%, speed 10%, resolved 5%, real closures 5%.
4. Adds or takes off 50% of the change from the same dates last year, up to 10 points.
5. Needs 50 requests in the year. District scores leave out the agencies in `reportCardHide`.

**90-day score.** `recentDays` and `recentMinRequests`. Same rules, for requests opened in the last 90 days, compared with the same
90 days a year earlier. It never changes the year's grade. Tested on four quarters of 2026: before the change step, 90-day scores
averaged within 3 points of the year's, so the shorter window does not by itself make scores look better.

Other rule sets (`current`, `outcomes`, `strict`) remain in `SCHEMES` in `engine.js` for comparison.

**What the data can't show.** DC's feed leaves closure notes and inspection fields blank. The dashboard knows when a
request was marked closed, not whether the work was done or done well.

## Daily saved copy

`.github/workflows/daily-snapshot.yml` saves a copy of the records every morning (about 5:30 a.m.) to a separate `data` branch.
The page opens from that copy, usually in a second or two, then reads DC's live records in the background and swaps them in
when the reader pauses, without moving the map or list. Older requests that were still open are looked up again too.

If the copy is missing or more than 48 hours old, the page loads straight from DC, in about 5 to 20 seconds. To stop using
it, set `snapshotUrl` to `''` in `config.js` and disable the workflow in the Actions tab.
