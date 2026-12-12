# Changelog — Altheastix eBay Order Manager

## v5.35
- The holiday note now also lives in the script as a fallback. "Always run the latest
  version" runs the newest script but keeps Tampermonkey's cached copy of the config, which
  has no `seasonal` list, so v5.34 alone could have sent messages without the note. Same
  text, same window (until Dec 25 00:00 Pacific). A `seasonal` list in the config, even an
  empty one, still takes precedence.

## v5.34
- Holiday delivery note (Javier, Dec 12 2026): every shipping thank-you message now adds
  "Heads-up for the holidays: USPS is at peak volume, so we can't guarantee delivery before
  Christmas." right after the delivery line, Canada included.
- It switches itself off: the note lives in `deliveryNotes.seasonal` in the config with a
  `from`/`until` window (until Dec 25 00:00 Pacific), and the script only appends it inside
  that window. No edit is needed on Dec 25. Future seasonal notes reuse the same list.

## v5.33
- Shipping thank-you messages now match singular/plural to what the buyer actually ordered.
  One sticker reads "your sticker is…", "receive it", "this design"; several read "your
  stickers are…", "receive them", "these designs". Eight templates used to hard-code the
  plural ("are scheduled", "Hope these designs…", "receive them") even for a single sticker.
- Packs count as several stickers: a 2-pack bought once is "stickers", not "sticker".
  Read from the title and the chosen variation ("2-pack", "9 sticker pack", "pack of 3",
  "2x", "x2", bare "pack"); "Pack or Single" listings follow the variation. "hike trail pack"
  (one sticker) is excepted.
- New template tokens: `{IS_ARE}`, `{VERB_S}`, `{DESIGN_WORD}`, `{DEMONSTRATIVE_CAP}`.
  A message that would still contain a raw `{TOKEN}` falls back to a plain one-line thank-you
  instead of being sent.
- An unrecognised single item is called "item" (was "goodies").

## v5.32
- New wording for the **Preorder Sticker** message: says it may ship a bit earlier than the
  date, depending on the supplier, and offers a no-questions-asked refund to buyers who can't
  wait. Fields unchanged (sticker name, shipping date).

## v5.31
- Clicking the username opens all of that buyer's orders in Seller Hub (Orders, search
  `buyerusername:`, all statuses) instead of their public eBay profile.

## v5.30
- The username no longer looks like part of the order id: a 👤 icon in front, normal weight,
  no underline (it underlines on hover), slightly smaller, a softer colour, and fainter pipes.

## v5.29
- The username now sits after the order id you actually see. v5.28 put it next to eBay's own
  order id, which the script keeps hidden.

## v5.28
- **The buyer's eBay username now shows after the order id**, as `| username |`, linked to
  their eBay profile. It comes back with the USPS address answer (the Mini reads it from the
  same eBay order), so it adds no request and no wait. It is kept in the page only: the Mini
  never writes it to its cache or its log.

## v5.27
- **The page is ready about 1.5s sooner.** After eBay's page is ready, the script used to wait a
  fixed 1.8s for eBay to finish combining orders before reading the cards. It now goes as soon
  as the cards have settled (same cards and items for 0.4s, no combine left to do), still
  capped at 1.8s. The console says how long it waited.
- **USPS address badges arrive in ~1.5s instead of ~13s.** All the cards' checks go to the
  Mini in one request (`/pp/address-batch`), which runs them 12 at a time and reuses an eBay
  address read from the last 15 minutes. If the batch request fails, each order falls back to
  the old single request. Trade-off: a buyer's address change can take up to 15 minutes to
  show. Fix and Edit still check the card's own lines straight away.

## v5.26
- **SKUs and profit no longer queue behind the address checks.** The USPS address checks go out
  one at a time (~0.7s each) and were meant to wait up to 8s for the first SKU and profit answers.
  That 8s was timed from script start, so on a page that took ~8s to build, all 17 checks went
  first and SKUs and profit waited ~13s behind them. The 8s now starts when the SKU box is built,
  and the checks wait for both answers. A 30s backstop still releases them if the box never builds.
  The same requests go out as before; only their order changes.

## v5.25
- **The SKU box shows a spinner while it loads, never a partial list.** Orders with no SKU on eBay
  get their SKU from the Mini a moment after the page loads. Until now the box was drawn first,
  showing only the orders that already had a SKU (the demo read "(1)" for about half a second
  before "(42)"). The box now reads "Loading SKUs for N items…" until the lookup answers, and
  the count appears only with the full list. If the lookup fails, it shows what is known rather
  than spinning forever.
- The empty box shell shown for about 2 seconds while the page settles now reads
  "Loading orders…", instead of "Est. profit: $0.00".

## v5.24
- **Hovering a single-SKU order's pill does nothing.** Only pills of an order with 2 or more SKUs
  fade the other orders' pills, because a single-SKU order has nothing to pick out. That includes
  a single SKU with quantity above 1 ("E59C x2"). v5.13–v5.23 faded the box for single-SKU pills
  too, which was not what Javier asked for.

## v5.23
- **The SKU-box hover fade no longer drops out.** The panel is rebuilt on every repaint, and a
  rebuild under a still mouse fires no new hover event, so the fade could vanish, or never
  start, until the mouse moved onto another pill. Single-order pills were hit hardest because
  there is no other pill of the same order to move onto. The fade is now also applied on mouse
  move and re-applied right after each repaint.

## v5.22
- **Every order colour now passes 7:1 contrast with its text** (WCAG AAA). Each generated colour is
  checked against the dark pill text and lightened until it passes; before this the darkest blue
  managed only 4.6:1. The yellow tracking `*` on an order-coloured pill is now dark too, because
  yellow on pastel could not be read. The amber text on single-order multi-quantity pills ("x2")
  was raised from about 5:1 to 7.3:1 in dark mode and 7.5:1 in light mode.

## v5.21
- **Readable text on every order colour.** Pills of a multi-SKU order with quantity above 1 (e.g.
  "F49 x2") kept the amber multi-quantity text, which was hard to read on some of the new colours.
  They now always use dark text.

## v5.20
- **No two multi-SKU orders share a pill colour.** The fixed 40-colour list had near-twins (four
  pinks, several blues) and handed them out in order, so different orders often looked alike.
  Colours are now spread evenly round the colour wheel for however many multi-SKU orders are on
  the page, with each order next in line landing on a far-away hue. Past 12 orders a second,
  deeper shade doubles the slots. `USER_CONFIG.orderColors` is gone.
- **Spinner on the card while it ships.** On the Mini API path (and the demo), the card dims with
  a spinner that names the step: "Marking as shipped…", "Adding the dated note…", "Sending the
  thank-you…". The button shows a small spinner too. It clears when the card is ✓ Shipped, or
  hands over to the existing pending overlay if the order falls back to tabs.

## v5.19
- **Demo mode: Mark as Shipped works as if it were real.** With `pp-demo` in the URL, "Mark as
  Shipped & Msg", the per-card button and the batch ship run their normal flow: "Shipping via
  API…", the note ✅, the thank-you pill, ✓ Shipped, the SKU box and profit total updating, and
  the batch progress dock. Each step answers after a pause like the Mini's (about 2–3s a card).
- **Still nothing is sent.** No request goes to eBay or the Mini and no tab opens. Demo shipments
  are kept out of History and are not shared with other bulk tabs. Reload the page to start over.

## v5.18
- **Fix also writes the unit in one style.** "12 Main St apt 3b" becomes "12 Main St" / "Apt. 3B".
  Abbreviations get a capital and a dot (Apt., Ste., Bldg., Fl., Rm.), whole words a capital (Unit,
  Suite, Apartment), and the unit number is upper-cased (3b → 3B, #4c → #4C). Only when Fix has
  something else to do: an address that needs no fix is never re-cased, so the ⚠ badge does not
  appear on correct addresses. "Use USPS" gets the same style, since it goes through Fix too.

## v5.17
- **Compact rows show the title first**, then SKU · Qty · price · size, the same order as a
  single-item card.

## v5.16
- **Multi-SKU cards no longer have a green background.** They look like every other card. Their
  SKU pills in the SKU box keep their green tint.

## v5.15
- **The hovered order's pills also glow blue**, as when hovering a card. Pills of a single-SKU
  order are plain grey, so fading the others alone left them hard to spot.

## v5.14
- Demo: a single order left over at the end of the 4/3/2 cycle joins the last group, so no
  single-SKU order appears after the first three.

## v5.13
- **Hovering a SKU in the SKU box fades the other orders.** Every pill that belongs to a different
  order drops to low opacity, so the SKUs of the order under the mouse stand out together. Moving
  off the pills restores them.

## v5.12
- **Demo order: three single-SKU orders, then multi-SKU ones.** The demo page opens with three
  one-sticker orders, and every order after them is a 4-, 3- or 2-SKU order (in that cycle).

## v5.11
- **The `revise` pill shows on every compact row.** A long title used to push it past the cut-off
  point, so it was hidden on some rows. Only the title is shortened now.
- **Qty alignment fixed for the last few pixels.** Rows with a filled-in SKU (`*`) sat 8px to the
  right of rows without one. Cells now line up by their left edge as well as their width.

## v5.10
- **Qty lines up in compact rows.** The SKU and Qty columns of a 3+ item card are as wide as
  the widest entry in that card, so Qty, price and size start at the same place on every row.
  Before, the SKU column was a fixed 120px minimum and a long SKU like `F58 whiskey *` pushed
  its Qty to the right.

## v5.09
- **Compact rows (3+ items) use two lines** to match the 63px thumbnail: SKU, Qty, price and size
  on the first, the listing title at full width on the second. The title was squeezed into what
  was left of one line and cut off after a few words.

## v5.08
- The orange `DEMO` pill is gone, so demo screenshots look like the real page. Demo mode is
  still on whenever the URL has `pp-demo`, and ship, message and note still send nothing.

## v5.07
- **Demo cards show real profit for the whole group.** A grouped card now carries the order ids of
  every order merged into it, so its profit is the real sum of those orders (eBay payout, fees, ad
  fees and sticker cost) minus one envelope's postage, the same math as one of eBay's combined
  cards. Before, it showed the first order's payout against all the stickers' cost, e.g. −$2.30.

## v5.06
- Fix: v5.05 demo grouping never ran (it was outside the scope that holds the page selectors).

## v5.05
- **Demo mode groups orders into multi-SKU cards.** Add `&pp-demo=1` to a `/ship/bulk` URL of old,
  already-shipped orders and single-item cards are merged into 2-, 3- and 4-SKU cards (pattern
  4,1,1,2,1,3,1,1), so the demo page shows multi-SKU orders, compact rows and the in-card SKU sort.
  Visual only: the merged cards are removed from that tab and their items copied into the first card.
- **Demo mode sends nothing.** Ship, thank-you message, note and every automation tab are off in
  that tab, because a grouped card no longer matches a real order. An orange `DEMO` pill at the
  bottom left says so. Remove `pp-demo` from the URL and reload to leave it.

## v5.04
- **The batch dialog's time estimate follows the route the orders will take.** It assumed 30s an
  order, measured on the eBay tab method. Through the Mini API, consecutive batch shipments land 6–7s
  apart (20 of 22, Nov 9–12 2026), ship, note and thank-you included. With the API on and the Mini
  answering, the dialog now reads **Rough time via Mini API (~8s each)**, e.g. `~1 min` for 8
  orders instead of `~4 min`. With the API off or the Mini down, it keeps the 30s tab estimate.
- With the API on, the "message tabs will take focus" warning is replaced by a note that no tabs
  open, and that an order the API cannot finish falls back to tabs at ~30s each. The tab warning
  now points to **Settings**, not "Configuration".

## v5.03
- **Bigger thumbnails in compact rows.** Orders with 3+ items show each sticker at 63px
  instead of 42px (+50%), so the design is readable at a glance while picking.

## v5.02
- **Profit and filled-in SKUs come first.** The USPS address checks go out one at a time (~0.7s
  each), so on a 42-order page they held the profit and SKU answers back about 30 seconds. They now
  wait for the first profit answer, for at most 8 seconds.

## v5.01
- **Missing SKUs are filled in.** eBay shows the SKU an item had when it was ordered, so older
  orders show none and the pick list stayed nearly empty. The Mini now looks up each card's item
  number: today's listing first, then order history for listings that have ended. The SKU appears
  on the card marked `*` (hover to see why), and in the pick list, highlights and sort order like
  any other.
- **Variation listings** are filled only when the card shows which variation sold (e.g. "3
  inches"). A wrong SKU on a pick list is worse than a missing one.
- Needs the Mini login.

## v5.00
- **Items inside an order are sorted by SKU:** box letter, then number, starting with A (A21, A22,
  A24, A49, A49 DeadLove, B18, D06, ...). An item with no SKU goes last.
- The sort is visual only. The page elements are not moved, so eBay's own code and the script's
  printing, SKU list and messages are unaffected.

## v4.99
- Shorter Settings summary, which was cut off in the narrow panel. It always shows the ship date,
  and mentions any other setting only when it is not the usual one (e.g. `ships Today · Mini off`).
  A normal day reads just `ships Tomorrow`.

## v4.98
- **Settings starts collapsed** on every page load. While collapsed, its header shows a summary,
  e.g. `thank-you ✓ · Mini ✓ · auto-update ✓ · ships Tomorrow`. Once opened, it stays open for the
  rest of the visit.
- **Smaller eBay header.** It used to take 98px before the first order, mostly the 50px logo box.
  The logo is now a third smaller and the margins are tighter, so the orders start about 50px
  higher.
- The left column now lines up with the top of the orders column wherever the header ends,
  instead of a fixed 110px.

## v4.97
- **Buy shipping label →** sits to the right of **Print Envelope**, on the same line, saving a line
  on every card. A "Sent to printer" note, when there is one, follows after it.

## v4.96
- The SKU panel's title bar has rounded corners again. Since v4.82 the panel no longer trimmed its
  contents, so the lighter title bar showed square corners over the panel's rounded ones. The panels
  now trim to their rounded corners, still without a scrollbar or anything cut off.

## v4.95
- Fix for v4.94: the gap before the pipe was still 16px. eBay's span around the order links adds
  its own 8px margin, which is now removed, so it is 8px on each side.

## v4.94
- The `│` in the order header is evenly spaced: 8px on each side. As plain text, the space after it
  collapsed against the Total pill (12px left, 4px right).

## v4.93
- "│ Free Shipping" is gone from the order header. Shipping now shows only when it matters:
  - **Shipping: $X** in red when the buyer paid for it;
  - **🇨🇦 Canada** for a Canadian order with free shipping, or **Shipping: $X 🇨🇦** when paid.

## v4.92
- Compact rows show the price alone, `$4.99` instead of `Sold for: $4.99`, which leaves more room
  for the title. Cards with 1 or 2 items are unchanged.

## v4.91
- Fix for v4.90: on a compact card the buyer box stuck out 24px past the card's right edge.
  eBay's details wrapper grew to fit the longest one-line title. It now stays inside the card,
  lined up with the other cards.

## v4.90
- **Compact rows for orders with 3 or more items.** Each item becomes one line:
  - a small thumbnail, still click-to-zoom;
  - the SKU in bold, then the quantity (a quantity above 1 stays highlighted);
  - the other details small, and the title cut to one line.
- An 11-item order card went from 1,793px to about 750px, so it now fits on one screen with its
  Ship button. Orders with 1 or 2 items look the same as before.
- Rollback point if needed: v4.89, commit 191db06.

## v4.89
- **Checks for a new version only when you come back to the tab.** The 5-minute timer is gone: a
  new version only ever comes from a coding session, never while picking and packing, so checking
  on focus is enough.

## v4.88
- No functional change: a version bump to test reload-on-focus.

## v4.87
- **Reload on focus, no buttons.** With *Always run the latest version* on, coming back to the bulk
  shipping tab checks for a new version at once. The Mini answers in about 0.3s. If there is one,
  the page reloads by itself.
- **Also checks every 5 minutes.** If a new version is found while the tab is in the background,
  it reloads then. If you are using the tab, it reloads the next time you come back to it.
- **Never in the middle of work that would break:** a running shipping batch, an order waiting for
  eBay, an address being edited, or an open dialog. It reloads as soon as that finishes.
- Replaces v4.85's 5-second polling and 2-minute idle rule.

## v4.86
- No functional change: a version bump to test that an open bulk page reloads by itself when idle.

## v4.85
- **Auto-reload.** With *Always run the latest version* on, the bulk shipping page asks the Mini
  every **5 seconds** whether there is a new version. The Mini asks GitHub's git server, at most
  once every 4 seconds however many tabs ask, so GitHub's 60-an-hour API limit is never hit. A new
  version is fetched once, and the page reloads by itself, **but only when nothing would be lost**.
  It waits while:
  - a shipping batch is running, or an order is waiting for eBay;
  - an address is being edited, or a dialog is open;
  - orders are ticked;
  - you clicked, typed or scrolled in the last 2 minutes (a background tab counts as idle).
- While waiting, the line under the switch says what it is waiting for, with a **reload now** link.
- Without a Mini login it falls back to checking GitHub every 5 minutes.
- Only the bulk shipping page reloads itself; tabs the script opens never do.

## v4.84
- **Custom Envelope** (left) and **History** (right) now share one line under the buttons in the
  SKU panel, saving a line.

## v4.83
- **The left boxes float again, and still show in full.**
  - If they fit, they stay pinned as before.
  - If they are taller than the window, they scroll up with the page until the bottom of Settings
    reaches the bottom of the window, then float there. Scrolling back up brings the top back.
  - They stop above the eBay footer instead of covering it.
  - Replaces v4.82, where tall boxes scrolled away with the page.

## v4.82
- **Both left boxes are always shown in full.** Nothing inside them is cut off or scrolled.
  - If they fit in the window, they stay pinned as before.
  - If not, they scroll with the page, and the eBay footer is pushed down so it starts below the
    bottom of Settings.
  - This replaces v4.78, which shrank the boxes to fit and scrolled their contents.
- "Defaults for all orders" is now called **Settings**.

## v4.81
- No functional change: a version bump to test that **update now** finds a newer version and
  reloads the page by itself.

## v4.80
- **update now** link under *Always run the latest version*. One click checks GitHub at once,
  skipping the 5-minute wait. If a newer version is there it says "v4.xx found, reloading…" and
  reloads the page by itself; otherwise "up to date". Switching the setting on does the same.

## v4.79
- The profit total moved to the top of the SKU panel. It now reads **Est. profit: $X**,
  right-aligned on the "checked just now" line, in green at that line's size. The box at the
  bottom of the panel is gone. Hover it for the details (orders counted, what eBay pays, still
  loading, left out). While loading it shows a spinner; when the Mini is down it turns amber with
  a **retry** link.

## v4.78
- **The Defaults panel no longer falls off the bottom of the screen** when the SKU list is long.
  The left column is now laid out as a whole. If both panels fit, nothing changes. If not, the
  Defaults panel keeps its full height up to about 45% of the column (scrolling beyond that), and
  the SKU list scrolls inside its own box. Expanding or collapsing Defaults re-lays it out.

## v4.77
- **Always run the latest version** switch in the Defaults panel. When on, every page runs the
  newest version from GitHub, so a new version arrives on the next reload without pasting.
  - It runs from a copy kept in Tampermonkey storage, so pages never wait on the network. That copy
    is refreshed in the background at most every 5 minutes, within GitHub's 60 lookups an hour,
    even when a shipping batch opens many tabs.
  - It only runs a copy **newer** than the installed one, so a pasted version still wins.
  - A copy that fails to start is marked bad and skipped; the installed copy runs instead.
  - Under the switch: which version is running, and whether a newer one is ready.
- The dev channel (one test tab) shares the same fetch code.

## v4.76
- The Defaults panel no longer covers the bottom of the SKU panel. The profit row fills in after
  the Defaults panel has been placed, so the SKU panel grew underneath it and hid History. The
  Defaults panel now moves whenever the SKU panel changes height. Found in the first live test
  through the dev channel.

## v4.75
- **Dev channel, for testing a push without reinstalling.** A tab that holds
  `sessionStorage['pp-dev-channel']` runs the newest commit on `main` instead of the installed
  copy: the commit is looked up through the GitHub API (raw links are cached for minutes) and
  fetched at that exact commit. A purple badge, bottom left, names the commit and version. Only
  that tab is affected; every other tab, and every tab the script opens, runs the installed copy.
  If the fetch or the new copy fails, the flag is dropped and the tab reloads on the installed copy.
  - On: `sessionStorage.setItem('pp-dev-channel','1'); location.reload()`
  - Off: `sessionStorage.removeItem('pp-dev-channel'); location.reload()`
- New `@connect` entries for `api.github.com` and `raw.githubusercontent.com`. Tampermonkey may
  ask once to allow them.

## v4.74
- **The loading dots no longer shake the line.** They used to grow in width four times a second,
  so a line near the edge kept wrapping and unwrapping. They now keep a fixed width and are revealed
  in place. `· Profit ~$x` and `Total: $x` never break across two lines.
- Sizing is better on the Mini side: purchase rows that name a SKU or design without a size are
  now sized from the listing (D02 -> 3in), so the per-size costs rest on more orders.

## v4.73
- **Sticker cost by size.** Profit now costs each sticker by its size (3in, 4in, 5in, 6in and up)
  from what that size cost on the shelf over the last 12 months of print orders, Sticker Mule promo
  stickers included. The Mini works out each line's size (a variation's own size wins over the
  title). The tooltip lists it per size, e.g. `− $1.36 for 2 × 4in at $0.68`. A line with no
  readable size uses the shop's average.

## v4.72
- **Profit only.** Cards read `Total: $10.98 · Profit ~$5.76`; the separate "Earn" figure is gone.
  Hovering the profit shows the whole arithmetic: subtotal, discount, eBay fees, ad fee, what eBay
  pays, sticker cost, postage, envelope and printing. A loss shows in red.
- The SKU panel shows **Est. profit (N orders)** only.
- **Loading shows a spinner with animated dots**, on each card ("Profit…") and in the panel, plus
  "Loading N more…" while some orders are still coming in. They redraw only when something
  changes, so the animation does not restart on every repaint.

## v4.71
- **Profit now includes $0.15 per envelope** for the envelope and printing, on top of postage
  ($0.10 standard, $0.25 large, $0.78 tracked). The Mini sends these figures with the earnings
  (one copy, `data/shipping-costs.json`); the script's own copy only covers a cold start.
- **When the Mini does not answer**, the page says so instead of waiting:
  - cards show `Earn —`, and the SKU panel shows **⚠ Mini not responding** with **Retry now**;
  - the Defaults panel reads *Mini not responding, using tabs · retry*;
  - ship, thank-you and order notes go **straight to the tab fallback** while it is down, instead
    of waiting out a timeout on every order. Nothing is sent to the Mini, so nothing can be sent twice;
  - the script checks again by itself (30 s, then doubling to every 5 min) and fills in the
    missing figures as soon as it answers.
- Earnings requests time out after 20 s instead of 60 s.

## v4.70
- **The per-card figures now show.** v4.69 painted only the total: a declaration lower in the
  script reset the repaint hook after the page had set it.
- The figures sit **right after the Total**: `Total: $10.98 · Earn $6.96 · Profit ~$5.91`.
- **Estimated profit** = earnings − stickers shipped × the shop's average sticker cost (measured on
  the Mini from the last 12 months of print orders) − postage for the envelope: **$0.10** standard,
  **$0.25** large/manila, **$0.78** tracked label (orders over the tracking threshold). A combined
  card is one envelope. Hover for the breakdown. Postage figures can be overridden with
  `USER_CONFIG.postageEstimate`.
- The **Earnings to ship / Est. profit** totals moved from eBay's batch bar into the SKU panel,
  above History. The bar is untouched again.

## v4.69
- **Earn $X.XX** after each card's Total: what the order pays after the discount, eBay's
  transaction fees and the General ad fee, read from the Mini (`POST /pp/earnings`). Hover it for
  the arithmetic. A combined card adds up its orders. Example: Total $10.98 earns $6.96.
- **Earnings to ship** pill at the right of the batch bar: the sum for every order not yet
  shipped, updated as orders are marked shipped.
- Not included, and the tooltips say so: Priority (cost-per-click) ad spend, which eBay does not
  charge per order, and postage. Needs the Mini login; with the API off nothing is shown.

## v4.68
- **Use USPS** button next to Edit/Copy when USPS offers an address that differs from the card.
  It replaces the card's address with USPS's version, puts the unit on its own line, and
  re-checks it. **Undo USPS** restores the buyer's version and the original answer.
- The Mini no longer offers a "USPS version" that is the same as the card's address (ZIP+4 and
  capitals aside), which made a warning look like it was asking for no change.
- A unit USPS has no record of, in a building it does know, is no longer a ⚠ when Google says to
  accept the address. Small buildings often have no unit list at USPS and still get mail.

## v4.67
- **Fix and Edit → Save now re-check the corrected address against USPS.** The tooltip shows
  "USPS: re-checking the corrected address…" and then the new answer, and a ⚠ that only came
  from the old address clears. Only the street through City/State/ZIP is sent, never the
  buyer's name. **Undo fix** restores the original answer.
- Saving an edited address re-derives the ✔ / ⚠ badge from the edited lines instead of keeping
  the old one, and the edited text is escaped before it is shown.

## v4.66
- Wisconsin and northern Illinois **grid addresses** (`W140S7748 Main St`, `N52 W16632 Oak Ln`)
  are no longer flagged as "doesn't start with a house/building number".
- Older orders, where eBay has stopped sharing the street line, now say *USPS check skipped:
  eBay no longer shares this order's street line* instead of "Google answered 400", and no
  longer spend a check.

## v4.65
- A failed USPS check is no longer re-requested every time eBay re-renders the card, which spent
  one of the Mini's 150 daily checks each time. A page reload asks again. The tooltip now shows
  Google's own reason after "Google answered 400".

## v4.64
- **Each US address is now checked against USPS's delivery list**, through Google's Address
  Validation API on the Mini (needs the Mini login, like Ship via API). The ✔ / ⚠ tooltip gains a
  line: *USPS: deliverable*, *needs an apartment/unit number*, *apartment/unit not found*, *not
  deliverable*, *ZIP should be …* or *marked vacant*. On a warning it also shows USPS's own
  version of the address. A USPS warning turns ✔ into ⚠ and puts the order in the banner. Nothing
  is changed automatically. Each order is checked once (cached on the Mini), and the Mini stops at
  150 checks a day / 4,000 a month, inside Google's 5,000 free. Canada and other countries are
  skipped.

## v4.63
- **Address check now catches the three things Javier fixes by hand**, and offers a one-click
  **Fix** next to Edit / Copy:
  - a unit glued to its number: `Apt98` → `Apt 98`;
  - the unit on the street line: `12 Main St Apt 98` → `12 Main St` / `Apt 98` on its own line;
  - the same unit or line typed twice (`Apt 98` twice, `#98` plus `Apt 98`, a bare `98`, or a
    street line repeated) → kept once.
  The ⚠ tooltip lists each proposed change as "Fixable: …". Nothing changes until you press Fix,
  and **Undo fix** restores the original. Everything else stays as the buyer typed it: case,
  dots and `#`. Only US and Canadian addresses are checked, and only the lines between the name
  and the City/State/ZIP line. The fix changes the card and the printed envelope, not the
  address on eBay.
- Saving a hand-edited address now keeps the buyer's name where the thank-you reads it. Before
  this, an edited card's message opened with "Hello there".
- Fixed a crash in the address banner when a flagged card had no buyer name.

## v4.62
- **The dated order note now goes through the eBay API too**, so a shipment opens no tabs at all
  when the Mini is reachable. Each order on a combined card gets its own note (the tab path only
  ever noted the first). Any order the API cannot note falls back to the background tab; a note
  replaces the previous one, so the fallback never leaves two. The +note link shows **note ✅**
  either way, with "via API" in its tooltip when the API wrote it.

## v4.61
- **Every shipped order gets its dated note again**, whichever route shipped it. v4.57 skipped the
  same-day "Shipped on" note after an API shipment, on the grounds that eBay records the ship
  date itself; Javier wants the note kept. "Shipped on" (today) and "Will be shipped on"
  (tomorrow) both go through a background tab, as before v4.57. Orders are still marked shipped
  at the moment of the click; only the note and the buyer message say which day it leaves.

## v4.60
- **A sent thank-you now shows on the card**: a green "✉ Thanked 3:03 PM · API" line under
  ✓ Shipped, with a **view** link to the order. Until now a sent message left no trace at all,
  so it looked the same as one that was never tried, and the only way to check was eBay's
  Messages window. It appears for both routes (API or message tab, the tooltip says which), and
  it is rebuilt when eBay re-renders the card.
- Behind it, the Mini now confirms a send it is unsure of by reading the account's **Sent**
  folder. The first live test showed the Message API's conversation list never lists a
  thank-you the seller started, so checking there would have read every unclear send as unsent.

## v4.59
- **A "log out" link beside the Mini API switch** whenever this browser is logged in, so the
  login flow can be tested again. It ends the session on the Mini as well, not just in the
  browser, and clears the local token even if the Mini cannot be reached. After logging out the
  switch reads off, the status line offers "log in" again, and shipping uses the tabs.

## v4.58
- **The Mini login no longer shows the password as you type it.** v4.57 asked through
  `window.prompt`, which cannot mask input. It is now a small dialog with a real password field
  (dots), Enter to submit and Esc to cancel. A wrong password shows inline and the dialog stays
  open, instead of a separate alert. The password goes straight to the Mini and is never stored
  in the script; only the session token the Mini returns is kept.

## v4.57
- **Mark as shipped and the thank-you message now go through the eBay API first.** The script
  asks a small service on the shop's always-on Mac Mini to do both. The Mini holds the eBay
  credentials; the script holds only a login token for the Mini, kept in Tampermonkey storage,
  which page scripts cannot read. With the API path a shipment no longer opens a tab, and the
  thank-you no longer takes the browser's focus.
- **The tab automation is unchanged and is now the fallback.** The two fall back differently,
  because the fallback repeats the action:
  - **Ship** falls back to the tab whenever the API does not give a clear yes. Marking an order
    shipped twice is harmless, since the tab reads eBay's progress stepper first.
  - **Message** falls back only when nothing was sent: the Mini is unreachable, not logged in,
    or eBay refused the request. If the Mini sent it but cannot confirm eBay delivered it, the
    card shows a non-retryable "check the buyer conversation" pill and **no tab opens**, because
    a second thank-you to the same buyer is worse than a missing one. The Mini also refuses a
    second API thank-you for an order it has already thanked.
  - With **auto-send off**, the message still goes through the tab, which leaves a draft to
    review. The API can only send.
- **The same-day "Shipped on" order note is skipped when the API shipped the order**, since eBay
  records the ship date itself. "Will be shipped on" notes for tomorrow's orders still go.
  *(Reverted in v4.61.)*
- New **Ship & message via Mini API** switch in *Defaults for all orders*, with a one-time
  **log in** link (the Mini's report password). It reads as off until this browser has logged
  in. `USER_CONFIG.miniApi.enabled: false` turns the API path off entirely.
- Needs the browser to be on the owner's Tailscale network; `@connect 100.85.107.8` is new.
  Off the tailnet, every request fails at the door and the tabs take over.

## v4.56
- **The print note updates the moment you print.** It used to be drawn only when
  eBay re-rendered the card, so after printing the card said nothing until the
  next repaint. `renderPrintHistoryNote()` is now the single place the note is
  built, called on every card render and straight after a print job is recorded.
  A note that appears without a repaint fades in once, so the card visibly
  answers the click. The animation is disabled under `prefers-reduced-motion`.
- **Reworded "already printed" to "Sent to printer".** The browser never reports
  whether the print dialog was confirmed or cancelled, so the timestamp only
  marks when the job was handed off. The tooltip now says so.
- **The note shares a row with the Print Envelope button.** As a direct child
  of `.tcell__item`, a flex column, the pill was stretched to the full card
  width. It is now a small dot-and-text note beside the button, inside a new
  `.env-print-row`, which `cleanupCardInjections()` also strips on re-render.
- v4.55 was never published to this repo. These notes describe the full change from v4.54.

## v4.54
- **History now shows one row per envelope, not per order.** A combined card is
  a single print job, so listing its orders as separate rows misrepresented how
  many envelopes went out. Rows are grouped by envelope, with every order id in
  the group stacked in the first cell.
- **The Shipped cell keeps one entry per order**, stacked to line up with the
  order ids beside it, because a combined envelope carries several orders and
  each one is confirmed by eBay separately. An order still waiting shows an
  amber "not yet" on its own line, so a half-confirmed envelope is visible at a
  glance instead of collapsing into a single misleading status.
- The summary line now leads with envelopes and then orders, matching what the
  table shows. The CSV export stays one row per order, since that is the
  auditable unit and each order carries its own shipped timestamp.

## v4.53
- **Buyer names no longer carry the address badge with them.** The validation
  badge is a `<span>` placed INSIDE `.print__address__fullname`, and its tooltip
  text is a child node that CSS hides but `textContent` still reads, so every
  buyer name read that way came out as "Jane Doe✔Address looks correct".
  The address-warning banner already worked around this in its own code; three
  other readers did not, including the envelope history, where it was visible in
  the Buyer column.
  - New `readBuyerFullName()` helper reads only the element's own text nodes, so
    the badge and its tooltip are skipped whatever they contain. It is now the
    single way a buyer name is read, and the banner's private copy of the logic
    is gone.
  - Also fixes the same pollution in `{BUYER_NAME}`, which is interpolated into
    buyer messages. `{BUYER_FIRST}` was unaffected, since it takes the first
    whitespace-separated token, which is why this went unnoticed.
  - History rows saved before this fix are cleaned once on load, so the Buyer
    column shows plain names for orders already recorded.

## v4.52
- The envelope-history entry point is now a plain **History** link in the bottom
  right corner of the SKU panel, right-aligned and muted, instead of a centred
  "🧾 Envelope history" line under Custom Envelope. It is a place you go
  occasionally, not an action competing with Print and Ship, so it should read
  as a corner link and nothing more.

## v4.51
- **Envelope history — a durable record of what was printed and what shipped.**
  Until now nothing survived a reload: once the tab closed there was no way to
  answer "did this one already go out?" or "did I print this envelope
  yesterday?". Every envelope sent to the printer and every shipment eBay
  confirms is now written to GM storage.
  - **One row per order id, not per card.** eBay confirms shipment per order
    id, so a per-card row would have to guess which half of a combined card a
    confirmation belonged to. Each row carries `group` — the first order id on
    the card it was printed with — so envelope counts don't double-count a
    combined card: count distinct groups for envelopes, rows for orders.
  - **Reprint warning on the card.** A card whose envelope was printed before
    shows an amber "already printed 2× · 3d ago" pill next to Print Envelope,
    with the exact timestamps and shipped status in its tooltip. It warns, it
    does not block — a jam or a smudge is a legitimate reason to reprint.
  - **History modal** from the SKU panel (🧾 Envelope history): filter by date
    range, free text (order id, buyer, SKU) or "printed but not shipped", with
    a running count of orders, envelopes, shipped and still-open, and an
    **Export CSV** button that exports exactly what the filter shows.
  - `altheastixEnvelopeHistory()` prints the same data in the console;
    `altheastixEnvelopeHistory(true)` copies the CSV to the clipboard.
  - Printing is recorded when the job goes to the printer, not when it
    completes — the browser never reports whether the print dialog was
    confirmed or cancelled, so a cancelled print counts as a print. That is the
    safe direction for a warning. Shipping is recorded only on eBay's
    confirmation, never on a request.
  - Timestamps are stored as epoch ms and formatted at render time, the store
    is pruned to the 1500 most recently touched rows, and a failed write is
    logged but never interrupts a print or a shipment.

## v4.50
- **Profiling removed now that it has done its job.** The per-click timers, the
  click log, the batch/settle debug lines and the watchdog timing added in v4.49
  are gone; the batch-select log line is back to the plain
  "N order(s) checked via <route>". The route picking and the single-repaint
  guard stay — those are the fix, not the measurement.
- Measured cost model, recorded here so it doesn't have to be rediscovered: on
  18 orders one React commit costs 60-95ms **regardless of how many cards it
  touches** (one card 61ms, all eighteen 66-94ms), while the script's own panel
  repaint is 4-7ms. Cost is per commit, not per card — which is why counting
  clicks is the right model and why the direct route (17 commits, ~1.0s) lost to
  via-all (2 commits, ~140ms).

## v4.49
- **Profiling only — no behaviour change.** v4.48's measurement says the batch
  now costs 195ms total, of which the repaint is 7ms and the two clicks are
  188ms, so the remaining cost is entirely eBay's React commits. This release
  times each individual click (the toggle-all and each per-card click,
  separately) and reports how long the page takes to settle after the
  synchronous batch finishes, so we can tell whether one commit over 18 cards
  is inherently ~180ms — in which case eBay's own *Select all* costs the same
  and there is nothing left to win — or whether a single per-card click is the
  expensive one.
- The re-render watchdog now logs how long its pass took and how many cards it
  re-processed, to rule it in or out as the source of any lag felt *after* the
  selection lands.

## v4.48
- **The real cost of a batch filter was eBay's React commits, not this script's
  repaint — so the filter now takes the cheap route.** v4.47 collapsed N panel
  repaints into one and changed nothing perceptible, because each real
  `.click()` on an order checkbox costs eBay a full React commit and 15 clicks
  cost 15 of them. `applyBatchSelectFilter` now prices two routes to the same
  end state and takes the cheaper one: *direct* (click only the cards that
  differ) or *via-all* (let eBay's own toggle-all select the page in a single
  commit, then click off the few cards that shouldn't be selected). For
  "standard envelope" over 16 orders that is ~2 commits instead of ~16 — the
  same one-commit trick that makes *Select all* feel instant. Both routes end
  with the same comparison pass, so if toggle-all doesn't land as expected the
  batch still converges on the correct selection at the old cost rather than
  silently selecting the wrong orders. `clearAllOrderSelection` uses the same
  trick (two commits, not one per ticked card).
- The batch debug line now splits its timing into the click phase and the
  repaint phase and reports per-click cost, so which half is expensive is
  measured rather than assumed.
- The boot log now prints the running `@version`. Tampermonkey only checks for
  updates on its own schedule, and a stale copy looks exactly like a fix that
  didn't work.

## v4.47
- **"Select standard envelope" no longer lags about half a second before the
  orders tick.** Applying a filter clicks each matching checkbox for real, so
  eBay's selection state stays honest — but every one of those clicks fired the
  per-order `change` listener, which rebuilds the whole SKU panel (re-parsing
  every card) and re-derives both filter boxes. A 15-order filter therefore ran
  that work 15 times over. The batch now suppresses the per-click repaints and
  rebuilds the panel and the filter boxes exactly once, when the whole batch is
  done. That is why eBay's own *Select all* feels instant: it sets `.checked`
  programmatically and fires no change events at all. Selection behaviour is
  unchanged — same orders checked, same master-checkbox sync, one repaint
  instead of N.

## v4.46
- **The v4.45 tracking asterisk is now actually visible on every pill.** The
  spec'd `#ffd54f` is the right colour against the default pill, but it is the
  *exact* fill of a light-mode manila pill (`#FFD54F`), where the glyph measured
  1.0:1 against its own background — present in the DOM, invisible on screen.
  The mark now carries `text-shadow: 0 0 1.5px rgba(0,0,0,.9)`: the fill stays
  exactly `#ffd54f`, and a 1.5px dark halo separates it from whatever is behind
  it. Chosen over three heavier outline variants by rendering all four at 4×
  against manila, order-tint, plain, LG, multi-qty and dark backgrounds — this
  one is the only one that reads on manila without muddying the glyph on the
  dark-mode default pill.
- **The project site was carrying the same defect, plus two older ones.**
  `docs/index.html` now (a) renders the yellow `Total:` pill on the card — its
  `hot` flag had been computed since the demo was written and then spent on a
  no-op ternary, so the highlighted total the docs describe was never actually
  shown; (b) marks the SKU pills of its one over-threshold order; (c) stops
  claiming the threshold "appears in three places" now that there are four; and
  (d) documents the marker in the SKU legend, the colour caption, the full
  reference grid and the build-order list. Its single tracked order is a
  multi-item one, so its pills take a salmon order tint where the bare mark
  measured 1.26:1 — the same halo fixes it.
- No behaviour change beyond the marker's rendering: the trigger is still
  `orderEl.dataset.shipsWithLabel`, set from the one price test.

## v4.45
- **SKU pills now flag the orders that ship with tracking.** Any pill whose
  order sits above `trackingOrderAmountThreshold` — the same test that paints
  the card's `Total:` pill yellow — gets a bold `*` in `#ffd54f` at the end of
  the pill, so the tracked-label orders are visible from the panel without
  cross-referencing the cards.
- The flag rides on `orderEl.dataset.shipsWithLabel`, which `processOrderCard`
  already sets, carried through `createSKUPackingList` into each SKU object
  (same route as `isCanadian`). No new price parsing, and the two signals can't
  drift apart.
- Appended with `insertAdjacentHTML('beforeend', …)` *after* the shipped `✔️`
  prefix, so it stays at the end of the pill in every state. Its own colour rule
  carries `!important` so it survives the pill-level overrides (`sku-multi-qty`'s
  `!important` colour, the inline dark-mode colour on multi-item pills).
- Verified in Chromium across light and dark mode over eight pill states
  (plain, lg, manila, multi-qty, multi-item, shipped, Canadian, and a
  below-threshold control): the mark is present exactly when it should be, is
  always the last child, and computes to `rgb(255, 213, 79)` at weight 900.
- **Known collision:** on a *manila* pill in light mode the pill background is
  itself `#FFD54F`, so the asterisk is invisible there. Everywhere else it
  reads clearly.

## v4.44
- **No more blank second page when printing an envelope.** Since v4.39 the
  envelope box was sized to the *full* declared page — `width: 8.93in;
  height: 3.878in` against `@page { size: 8.93in 3.878in }`. That only fits if
  the printer can image the whole sheet edge to edge. The Epson ET-2750 cannot:
  with the dialog's **Margins: Minimum** it reserves hardware margins (a big one
  at the bottom), so the printable box is roughly 7% shorter than the sheet, the
  3.878in-tall envelope overflowed it, and Chrome fragmented the overflow onto a
  second, empty page. Scaling to 93% made it fit — exactly the ratio you'd
  expect — which is what pinned the diagnosis.
- The envelope box no longer tries to span the sheet. It is now only as tall as
  the ink it carries (`inkHeightIn`: 3.1in for #10, 4.2in for large) and
  `width: 100%` with `max-width` at the format width, so it shrinks into
  whatever printable area the driver offers instead of spilling out of it. On a
  single-format job it also carries `max-height: 100%`, so even a printer with
  brutal margins can't push it onto a second page.
- The address is now placed by an absolute offset from the top of the envelope
  (`addressTopIn`: 1.37in for #10, 2.07in for large) instead of by percentage
  spacer rows in a 100%-height table, which is what tied its position to the box
  height in the first place. Measured against the old markup in Chromium: the
  address block lands at 1.37in vs. the old 1.366in — the same spot on the
  envelope, now independent of the paper.
- Verified with Playwright + Chromium against a simulated hardware-margin sheet:
  the old markup produces 2 pages, the new one 1. A two-envelope job still
  paginates 2, and a mixed #10/large job still comes out 3 pages at
  8.93×3.88 / 7×5 / 8.93×3.88 via the named-page path.

## v4.43
- **Auto-send works again — the Send button was never being found.** eBay's
  composer Send control now labels itself three times over:
  `<button id="imageupload__send--button" data-testid="message-send-button"
  title="Send message" aria-label="Send message" type="button">Send message</button>`.
  `findComposerSendButton` glued `value + textContent + aria-label` into a single
  string, so this button read as `"Send message Send message"` and failed the
  `/^send( message)?$/` test; the only fallback looked for `type="submit"`, which
  this button is not. The locator returned **null**, so `sendComposedMessage`
  spun its full 25s without ever finding a control, clicked nothing, logged no
  "Clicking Send" line, and ended in *"Could not confirm the send after 0
  click(s)"* — draft sitting in the box the whole time. Exactly the reported
  symptom, and a pure locator bug: nothing to do with trusted events, realms or
  Tampermonkey (v4.41's realm work is still correct and still in place).
- The locator now tries eBay's stable identifiers first
  (`#imageupload__send--button`, `[data-testid="message-send-button"]`,
  `.imageupload__sendbutton`) and, failing that, matches each label source
  **separately** — value, textContent, aria-label, title — so a control that
  repeats its own label still matches. `title` is newly consulted; "Send coupon",
  "Copy", "Attach photo" and friends stay excluded. Verified against six DOM
  fixtures in jsdom: today's live markup, the older icon-only button, a plain
  text button, a no-id duplicate-label button, a submit input, and a decoys-only
  document that must return null — 6/6, with no regression on the shapes v4.42
  already handled.
- **The silent failure is no longer silent.** When no control matches, the send
  loop now logs the miss once and `console.table`s every button in the composer
  (tag, type, id, text, aria-label, disabled). v4.42 failed this case with no
  output at all, which is why the regression was invisible from the console.
- **New no-op check: `altheastixSendLocatorTest()`.** Builds today's eBay markup
  in a detached document and runs the real locator against it. Touches no eBay
  page and sends nothing — safe to paste anywhere.

## v4.42
- **Bulk shipping now actually applies its notes.** The batch path always called
  the same `runShipForCard` as the per-card button, and the pre-flight dialog
  even counted the notes — but `NOTE_ADD_KEY` held a **single**
  `{ orderId, note }` object. Each order overwrote the slot and opened a
  *background* note tab, which Firefox throttles; order N's write landed while
  order N-1's tab was still reading, so N-1 threw "Note data mismatch or
  missing" — and that error path deliberately leaves the tab open. Any tab that
  *did* succeed then set the whole key to `null`, taking every still-pending
  sibling's note down with it. Migrated to a map keyed by order id, with
  `queueOrderNote` / `peekOrderNote` / `consumeOrderNote` mirroring the buyer
  message helpers (the same fix that shape needed in an earlier release, never
  applied here). Simulated at batch timing: 12 orders with throttled note tabs
  applied **1/12** notes before, **12/12** after. Well-separated single-card
  shipping scored 12/12 either way — which is exactly why this only ever showed
  up in bulk.
- **Every shipped order now gets a dated note, not only deferred ones.** A card
  set to Today previously got no note at all, leaving no record on eBay of when
  it actually went out. Today ships now write `Shipped on <date>`; Tomorrow ships
  keep `Will be shipped on <date>`. Both go through the existing
  `shipNoteSent` guard, so retrying a failed shipment still never double-adds.
- **Failures are reported against the right order.** The note error path read
  the order id back out of shared storage; mid-batch that was often a *different*
  order, so one failure could mark an innocent card's note as failed. It now
  reports against the order in the tab's own URL.
- Note-dialog text is inserted through `setAndTriggerInputValue` rather than a
  raw `.value =` plus hand-rolled events, so there is one way of typing into a
  field across the whole script (see v4.41).
- Batch pre-flight dialog now itemises `"Will be shipped on"` and `"Shipped on"`
  notes separately, so the counts match what the run will actually do.

## v4.41
- **Composer input is now generated by the composer's own document.**
  `insertComposerText` first tries `doc.execCommand('insertText')` *inside the
  iframe's document*, which makes the browser emit a real, **trusted**
  `InputEvent` — the synthetic native-setter path is kept as the fallback and
  still runs whenever execCommand declines. Verified in Chromium against a
  mock composer that mimics eBay's (debounced enable, Send disabled until
  input): v4.40 produced only `isTrusted: false` events, v4.41 produces
  `isTrusted: true`. Against a composer that **ignores untrusted events**, v4.40
  leaves the Send button disabled forever — text sitting in the box, nothing
  sent, which is exactly the reported symptom — while v4.41 enables it.
- **Cross-realm event construction fixed throughout the composer path.** The
  message composer is the only thing this script drives that lives in another
  document (`.ordui-m2m-panel__iframe`), and a userscript adds a second boundary
  on top of that — Tampermonkey's sandbox, which on Firefox means Xray wrappers.
  `setAndTriggerInputValue` was building `new Event(...)` from the *script's*
  global and taking the value setter off the Xray-visible prototype; both now
  come from the **target** window. Same-document callers (tracking, notes,
  labels) are unaffected — for them the target window is this window.
- **Send is now activated with a native `click()`.** New `activateForeignControl()`
  fires realm-correct `mousedown`/`mouseup` and then calls `el.click()`, which
  the engine dispatches *inside* the target realm rather than handing it a
  foreign event object. Only `click()` activates, so it cannot double-send. The
  old sandbox-built `MouseEvent('click')` remains as the fallback.
- `altheastixMsgProbe()` uses the same activation path, and
  `insertComposerText` now logs which route it took — **`native execCommand
  insert` vs `synthetic fallback`** — which is the single most useful line in
  the console when a send fails.
- Known limit, stated plainly: **no JavaScript can produce a trusted *click*.**
  `el.click()` is still `isTrusted: false`. If eBay is filtering clicks rather
  than input, this fix will get the Send button lit but the message still won't
  go — the probe distinguishes the two cases.

## v4.40
- **New diagnostic `altheastixMsgProbe()`** for the "draft pastes but never
  sends" failure. Run it in the console on any `/mesh/ord/details` tab: it walks
  the exact path the auto-message automation takes — open panel, find composer,
  find textarea, find Send, insert a draft, watch the Send button's `disabled`
  flag — reports the first stage that fails, then clears the box. It never
  clicks Send.
- `altheastixMsgProbe({ testClick: true })` additionally fires the real
  synthetic click with `fetch` / `XHR` / `sendBeacon` / form-submit stubbed out
  inside the composer, so it can tell whether eBay's handler responds to an
  untrusted MouseEvent at all without a message going out. Opt-in, because
  intercepting someone else's network calls is best-effort — run it on an order
  you would not mind messaging.
- **Documented what changed on eBay's side.** The panel iframe still points at
  `/contact/sendmsg`, but that now 302s to `/cnt/ViewMessage`. On that page the
  Send control is `<button id="imageupload__send--button"
  aria-label="Send message" type="button">` — an **icon button with no text**,
  matchable only through its `aria-label`, and `disabled` until eBay's own
  asynchronous input handler runs. Verified by hand against a live composer:
  `insertComposerText`'s synthetic events *do* clear that flag, so the paste
  path and the button locator are both still sound — which narrows the fault to
  the click itself or the post-click evidence check. `findComposerSendButton`
  and `findComposerTextarea` are unchanged; nothing was altered on a guess.

## v4.39
- **Large-envelope print format.** Orders tagged **LG** (SKU containing `lg` —
  the blue-highlighted cards) now print on a **7 × 5 in** landscape page
  instead of the #10 geometry. Everything else is unchanged. Both formats live
  in one `ENVELOPE_FORMATS` constant near the top of the script, with their own
  type scale: the large envelope is only 78% as wide, so the delivery address
  drops from 24px to 21px and the indent from 20% to 12% to keep long street
  lines off a second row. Manila orders explicitly stay on #10.
- **Mixed batches still print as one job.** "Print N Envelopes" over a
  selection containing both sizes emits CSS *named pages*
  (`@page envlarge { size: 7in 5in }` + `page: envlarge` on the envelope),
  supported in Firefox since 110. A single-size run — which is every per-card
  Print Envelope click and most batches — keeps the plain unnamed `@page` path
  it always used. A mixed job also emits the unnamed `@page` at #10 size, so a
  browser that ignores named pages falls back to the old behaviour rather than
  to some unrelated default paper.
- **Fixed: the `@page size` declaration was invalid and had been doing
  nothing.** It read `size: 8.93in x 3.878in`; the CSS grammar is two lengths
  separated by a space, and the stray `x` made the browser drop the whole
  declaration. Envelopes were coming out on whatever paper the print dialog
  had selected, not on a script-specified size. Now written as
  `size: 8.93in 3.878in`, which means the page size in the print dialog is
  genuinely driven by these numbers for the first time — **worth one test
  print before a real batch.**
- **Custom Envelope modal has a size picker.** A `#10 / Large` segmented
  control above the buttons, defaulting to #10.
- **New console diagnostic:** `altheastixEnvelopeReport()` tables every order
  card on the page with the format it would print on, the LG/manila classes it
  matched, and its SKUs — no print dialog opened. Each real print run also logs
  its per-envelope breakdown and the exact page CSS it used.

## v4.38
- Ship-date row in the defaults panel is now a single line: the Today/Tomorrow
  pill sits beside the "ship date (all orders)" label instead of wrapping onto
  a line below it. The `ⓘ` marker stays right-aligned with the two rows above,
  so the panel keeps one clean help column.

## v4.37
- **Panel defaults now persist and stop overwriting per-order choices.**
  `PrintSKUTable()` rebuilds the defaults panel from scratch, and it runs on
  every order-checkbox change and every ship confirmation — but it rebuilt the
  thank-you switch as a hardcoded `checked = true` and the ship-date control
  as hardcoded "Tomorrow", then blanket-applied both to every card. Ticking a
  single checkbox silently reverted the global ship date to Tomorrow, turned
  thank-you messages back on, and undid any per-order override. Both are now
  stored in GM storage (`ebay_thank_you_global`, `ebay_ship_when_tomorrow`)
  and re-read on each rebuild.
- **Repaints no longer touch cards the user has already set.** The trailing
  `setTimeout` seeds only cards without a `data-cfg-seeded` flag, so new cards
  from the combine-orders observer still get the defaults while hand-set cards
  survive. An explicit click on a global control still applies to every card —
  that is the one place overwriting is intended.
- **Auto-send no longer force-enables itself on load.** The line in
  `initializePageLayout` commented "Reset auto-send toggle to OFF at start for
  safety" actually set it to `true` on every page load, so the toggle never
  persisted and messages could auto-send after a reload you thought you had
  turned off. Removed; the stored value is now authoritative.
- Defaults panel renamed "Configuration" → "Defaults for all orders", the
  permanent 50%-width help-text column replaced with `title=` tooltips and a
  `ⓘ` marker (roughly halves the panel height), and the dark-mode switch moved
  out of the SKU title bar into the panel header, where it stays reachable
  while the panel is collapsed.
- Adds `altheastixConfigReport()` (stored defaults + per-card state, flagging
  which cards differ) and `altheastixConfigDryRun()` (reports which cards the
  next repaint would seed, changing nothing) alongside the existing
  SHIPDBG helpers.

## v4.36
- Removes the `📦 label` pill from every order card, along with its styles, its
  click handler and its class names. The shipping-info row is just order IDs,
  total and shipping again.
- The `shipsWithLabel` tag behind it **stays** — it is derived from the order
  total against `trackingOrderAmountThreshold` and still drives both the
  `+tracking` link and the *Select standard envelope* filter. Removing it would
  have taken those with it.
- The one behaviour genuinely lost: an order can no longer be reclassified
  label ⇄ envelope by hand. The split is now purely the price threshold, so an
  order that needs the other treatment has to be handled outside the filter.
- Also corrects a stale README section that still described the pill and the
  "Select non-label" control retired back in v4.30.

## v4.35
- A batch that finishes with orders shipped but buyers un-messaged now takes one
  more automated swing before handing over. Previously every message failure
  landed as a pill the seller had to notice and clear by hand, one card at a
  time, after the batch they had already walked away from.
- The sweep runs at the very end of the batch, reopening the message tab for
  each card still showing a retryable failure. Anything that fails again keeps
  its pill and stays the seller's to finish — two automated failures is evidence
  that something needs eyes, not that a third try would land.
- **Exactly one attempt per card, per batch.** The marker is written BEFORE the
  tab opens, so a throw, a reload or an eBay re-render can never turn this into
  a loop that keeps mailing the same buyer. The marker is cleared at the start of
  each new batch, so a later batch gets its own single attempt.
- The action (`auto_message` vs `manual_message`) is re-validated at the moment
  of use, not just when candidates are collected. An unknown action is skipped
  rather than falling through to `auto_message`, which would peek the thank-you
  draft and — with auto-send on — mail the buyer something the seller never
  chose.
- Retries open in the **background**, unlike the manual Retry button. That one
  is a deliberate click and deserves focus; this is cleanup running after the
  seller has probably looked away, and a foreground tab per failure would drag
  them back once per card.
- `shipQueue.running` deliberately stays true through the sweep, so the pills'
  Retry buttons stay disabled and the seller cannot race the sweep on the same
  card. The sweep is skipped entirely when the batch was stopped by hand.
- The closing dock line now reports what the sweep did — `· 2/3 messages
  recovered, 1 still needs you`. A silent recovery is indistinguishable from
  never having tried, and a silent failure reads as success.
- New diagnostics: `altheastixShipSweepPreview()` shows exactly which cards the
  sweep would pick up (and which failed cards it would skip, and why) without
  opening anything, and `altheastixShipSimulate('msgfail', 'order-item-3')`
  raises a real retryable failure pill to feed it.

## v4.34
- Makes the v4.33 filter checkboxes actually visible. v4.33 hand-built a
  `<span class="checkbox">` around a bare `<input>`, on the assumption that
  wearing eBay's class was enough. It isn't: eBay hides the raw input and draws
  the visible control from sibling icon markup, so a lookalike wrapper rendered
  nothing at all — the labels appeared, the boxes did not.
- The wrapper is now **cloned** from eBay's own "Select all" checkbox, with the
  master's `id`, `data-testid` and `aria-label` stripped off the copy. Cloning
  inherits whatever their structure really is, including the parts of it I
  haven't seen — which is the point, since guessing at it is what failed.
- eBay's icon markup has no indeterminate glyph, so the "some but not all of
  this filter is selected" state is drawn from a `data-batch-state` hook on the
  wrapper: a dimmed box with a dash across it.

## v4.33
- Each batch filter now has its own checkbox, so the bar says whether the list
  is currently filtered instead of leaving you to infer it. `Select all` was the
  only thing in the row with any state; the custom filters were bare text that
  looked identical before and after a click.
- The state is **derived, never remembered**. A filter's box is ticked only
  while the selection is exactly what that filter would produce, shows
  indeterminate while the selection is a subset of it, and clears the moment the
  selection reaches outside it. Untick one order by hand and the box drops
  immediately — it answers "is this list filtered right now?", not "did I click
  this a while ago?", and the second question is the one that lies.
- Clicking a ticked filter now clears the selection, which is what a ticked
  checkbox should do when clicked.
- The controls are built as checkbox + label sibling pairs wearing eBay's own
  `.checkbox` and `.field__label` classes, appended as direct children of
  `.batch-select` — the same shape as their "Select all". Alignment is now
  inherited rather than reconstructed, which retires the pixel drift that took
  three attempts to chase in v4.30–v4.32 (and `syncBatchBtnTypography` with it).
- The filter checkbox can never be ticked independently of the orders it
  describes: `pointer-events: none` sends every click to the wrapper, and the
  checked state is recomputed from the real selection on every render and on
  every manual checkbox change.

## v4.321
- Fixes "Select all" staying ticked after a batch filter narrowed the
  selection underneath it. eBay's master checkbox is driven purely by its own
  click handler — it does not derive from how many orders are actually
  selected — so nothing was ever going to move it but us.
- Applying a filter now resets the master through a real `click()` first, so
  eBay's internal "all selected" flag and the box agree before the per-order
  pass runs. At the end the master is re-synced: ticked if the filter happened
  to cover every order on the page, indeterminate if it covered some.
- The end-of-run sync deliberately **assigns** `checked = false` rather than
  clicking when it needs to turn the box off. Clicking there would run eBay's
  toggle-all and wipe the very selection the filter had just made; a stale
  internal flag is much the cheaper bug. Turning the box *on* still goes
  through a real click, since toggle-all over an already-full list changes
  nothing.

## v4.32
- Actually fixes the batch-control alignment, this time from measurements
  rather than inference. v4.31 (and the version before it) tried to *centre*
  the controls — `align-self: center`, `vertical-align: middle` — while eBay's
  "Select all" label is **baseline**-aligned at a different type scale:
  12.8px/16px against these controls' 13px/15.6px. Centring two boxes of
  different type scales cannot align their baselines; it splits the difference,
  which was the ~1px drift that survived both attempts. Baseline alignment at
  the label's own metrics measures to 0.00px on both baseline and centre.
- Adds `syncBatchBtnTypography()`, which re-reads font-size and line-height off
  the live sibling label on every render, so the alignment holds if eBay
  changes its type scale rather than silently drifting again.

## v4.31
- Fixes the batch-selection controls sitting higher than "Select all" and
  "Sort by". `.batch-select` is a flex row, and the controls carried no
  `align-self`, so they took the default `stretch` — full-height boxes with
  their text pinned to the top rather than centred like everything else in the
  bar. They are `align-self: center` + `inline-flex` now, which also stops the
  🇨🇦 flag emoji from dragging its line box around, with `vertical-align:
  middle` as a fallback should eBay ever render this bar as inline flow.

## v4.30
- Removes **Select non-label**. Three filters plus eBay's own controls
  overflowed the batch bar and pushed the sort selector to the edge, and the
  one to cut was obvious: on a typical batch it reported the same count as
  *Select standard envelope*, so it was spending a third of the bar to say the
  same thing twice. The batch bar is now
  `Select all · Select standard envelope (N) · Select 🇨🇦 Canada (N)`.
- The 📦 label pill and the `shipsWithLabel` tag behind it are untouched —
  *Select standard envelope* still reads them, and toggling a pill still moves
  the counts.
- `refreshSelectNonLabelControl` is now `refreshBatchSelectControls` and the
  control class is `batch-select-btn`; the retired `selectNonLabelOrders()`
  helper is gone. The refresher also prunes any control whose filter no longer
  exists, so a span left behind by an earlier version can't survive an eBay
  re-render of the bar.

## v4.29
- Turns the single "Select non-label" control into a row of batch-selection
  filters beside eBay's native "Select all":
  - **Select non-label (N)** — every envelope order, manila and LG included
    (unchanged behaviour, new name for the same thing).
  - **Select standard envelope (N)** — plain-envelope orders only: no 📦 label,
    no manila, no LG. The batch you can pack in one pass without switching
    envelope stock.
  - **Select 🇨🇦 Canada (N)** — everything shipping to Canada, off the same
    `isCanadian` flag that drives the flag emoji and the stamp reminder.
- A filter matching nothing renders **disabled but visible**, with its count and
  a tooltip explaining why it is empty. Controls that vanish make the bar jump
  around and leave you guessing whether the feature broke or the orders ran out.
- **Already-shipped orders are now excluded from the counts and the selection.**
  This also changes "Select non-label", which previously counted and checked
  shipped cards — meaning it could quietly re-add envelopes you packed an hour
  ago to the print selection. Any shipped card that was already checked is
  unchecked when a filter runs. Counts refresh on every ship, not just on
  re-render.
- Each filter replaces the selection rather than adding to it, so the SKU panel
  and "Print N Selected Envelopes" always describe exactly one filter's worth
  of work.
- The controls are `span role="button"` rather than `<a href="#">`, for the
  reason v4.28 documents: an anchor pointing at the current page is a
  permanently visited link, and `:visited` then owns its colour.

## v4.28
- Fixes the new-order pill rendering in magenta instead of the colour this file
  asked for. The pill was an `<a href="<the current page>">` — which makes it a
  permanently **visited** link, and `:visited` then owns its colour regardless
  of what any class rule says, with the child spans inheriting it. It is a
  `div` with `role="button"` now (Enter and Space activate it), which is more
  honest anyway: it was never navigation, it's a reload button.
- Repalettes the pill from amber to blue. Amber was a poor choice on a panel
  where yellow already means "LG SKU" and orange means "manila" — a
  notification has no business borrowing a colour that carries packing meaning.
  Blue is unused semantically here and reads as information rather than alarm.
- Every watch rule is now anchored on the SKU panel's id, so eBay's own
  stylesheet can't outrank it on specificity again.

## v4.27
- Gives the order watch a face. v4.26 was completely invisible until it had
  news, which made its silence ambiguous: "no new orders" and "this died an
  hour ago" looked exactly the same from the outside. A thin line now sits
  under the pill slot in the SKU panel — `· checked 2m ago · check now` — and
  turns amber when the watcher is failing, backed off, or has gone more than
  two intervals without a successful check.
- Deliberately not a countdown. A per-second timer would turn an ambient
  watcher into something you watch, and the exact timing doesn't matter — the
  line refreshes on each poll and on a lazy 30s timer instead.
- `check now` is a manual, forced check: it ignores the batch-ship and
  hidden-tab suspend rules, because you asked for it explicitly. It is
  debounced to 20 seconds — this origin runs bot detection, and an impatient
  double-click shouldn't become a burst of identical requests.
- The status line settles through a `finally`, so it tells the truth however a
  poll ends, including the throwing ways. New simulator kinds
  `altheastixWatchSimulate('stale')` / `('fresh')` paint and clear the amber
  state without breaking anything.

## v4.26
- Adds a background order watch, so a pick-and-pack tab left open no longer
  goes quietly stale. The page renders one snapshot of the work list and never
  updates itself; sales that land mid-session were invisible until a manual
  reload. Every 5 minutes the script now reads eBay's own
  `/ship/single/api/fulfilment/v2/orders/available` — the ~2KB JSON list of
  order ids the bulk UI itself is driven by — and compares it against a
  snapshot taken at page load. New ids raise a "🔔 N new orders since load"
  pill under the SKU panel title, plus a "— 🔔N new" suffix on the tab title.
  Clicking the pill reloads.
- Deliberate limits, all of them to avoid crying wolf or making a mess:
  additions only (an id leaving the list means shipped or cancelled, never a
  reason to nag); it never auto-reloads, since automation tabs may be in
  flight and an address may be half-edited; clicking Refresh during a running
  batch is refused rather than stranding the queue; and any response that is
  not a well-formed non-empty list — a sign-in redirect, an interstitial, a
  shape change — is treated as inconclusive and backed off from (up to 15 min)
  rather than badged. Polling pauses during a batch ship, while an automation
  tab is pending, and while the tab is hidden, with an immediate re-check when
  you come back to a tab that has gone stale.
- The request deliberately goes out via a page-context `fetch` rather than
  `GM_xmlhttpRequest`: eBay runs bot detection on this origin, and issuing it
  from the extension context would drop the `sec-fetch-*` headers the app's
  own identical call carries.
- New `USER_CONFIG` keys `enableOrderWatch` (default `true`) and
  `orderWatchIntervalMinutes` (default `5`), and new console diagnostics
  `altheastixWatchReport()` / `altheastixWatchSimulate()`.

## v4.25
- Fixes the stepper read shipped one version earlier, which could not actually
  recognise an unshipped order. eBay **renames** the middle step rather than
  just restyling it — an order that has not shipped reads "Ship by \<due date>",
  and only once it ships does that step become "Shipped \<ship date>". v4.24
  matched the literal word "Shipped", so on a paid-but-unshipped order it found
  no matching step at all and reported "no status stepper on this page". Safe —
  it still never claimed success — but the stated reason was wrong, and would
  have sent anyone reading it hunting for a parsing fault that wasn't there.
  The match now anchors on the "ship" prefix and lets the step icon decide the
  state, so "Ship by", "Shipped" and any future "Shipping" all resolve.
- A failed card now quotes eBay's own words: *eBay still shows this order as NOT
  shipped (eBay shows "Ship by Aug 26")* rather than a generic failure string.
- When neither icon signal (`<title>` / `<use href>`) can be read, the result is
  `unknown` rather than being guessed in either direction.
- Re-tested against **both** real page states, plus a relabelled step, missing
  icon signals, a stepper with no ship step, and a login page — 10 cases.
  The v4.24 suite passed only because one of its fixtures was invented: it kept
  the "Shipped" label and flipped the icon, a combination eBay never renders.
  A hand-made fixture confirmed the assumption it was built from; the real
  markup did not.

## v4.24
- The last path that could mark an unshipped order as shipped is closed. When
  the "Mark as shipped" button did not appear within 12s, the automation assumed
  the order had already shipped and wrote a **success** — which is true most of
  the time, and is also exactly what a slow page, a markup change or a quietly
  logged-out session look like. It now reads eBay's own progress stepper
  instead of reasoning from an absence:
  - stepper says **Shipped** → confirmed, and eBay's own ship date is recorded
    alongside it;
  - stepper says **not shipped**, or no stepper on the page at all → reported as
    a real failure, red banner on the card, and the tab is deliberately left
    open, because this is the one case where a human needs to look at the page.
- The status read (`readOrderShippedStatus`) takes two independent signals — the
  step icon's `<title>` ("complete" / "upcoming") and its `<use href>`
  (`#icon-stepper-confirmation-24` / `#icon-stepper-upcoming-24`) — and accepts
  either, so a reworded or localised title alone cannot break it. Unit-tested
  against real order markup across seven cases including both signals changing
  independently, a missing stepper, and a stepper with no Shipped step.

## v4.23
- A buyer message that never went out is now visible on the order card. v4.21
  gave shipping three honest states but left messaging with the same bug it
  removed: the message tab bannered its own failure, the card went green
  ✓ Shipped, and nothing recorded that the buyer got nothing. Found in a real
  10-order batch where one order's composer never opened. There is now an
  `ebay_message_result` channel, and a failed message puts an amber
  "✉ Message not sent" pill on the card with **Retry** and **Open**.
- Queued messages survive a failed attempt. `takeBuyerMessage()` read AND
  deleted the draft as its first action — before the composer was even opened —
  so a failure discarded the message and a reload found nothing queued. Split
  into `peekBuyerMessage()` / `consumeBuyerMessage()`, with the delete moved to
  the moment the text actually lands in the box. Everything before that point is
  now retryable; everything after it would double-paste, so it isn't.
- A message tab whose composer never opens reloads itself once and tries again
  (`tm_msg_retry`), which is the only thing that reliably fixes an order page
  that rendered without wiring up its Message buyer button — clicking harder
  does not, and the existing code already re-clicked every 1.5s for 20s. Skipped
  for manual messages, where the seller is present and a surprise reload is
  worse than being told.
- Retry knows which draft it is retrying. Auto and manual messages live in
  different storage keys, so the result payload carries its action; an unknown
  action renders as non-retryable rather than defaulting to the auto path. Only
  offering Retry where it can actually work, and never offering it where the
  draft was already consumed.
- Batch time estimate corrected from 20s to 30s per order. Measured across two
  real batches (12 orders): eBay confirms in 23–31s, and the inter-order pause
  and tab teardown bring wall-clock to ~29s each. The old figure under-promised
  a 10-order run by about 40%. The 70s confirmation deadline is unchanged — at
  2.3× the slowest observed confirmation it is correctly calibrated.

## v4.22
- A card could end up permanently unshippable with nothing on screen to say so.
  Both a confirmation and `cleanupCardInjections` legitimately remove the Mark
  as Shipped button — the first replaces it with the ✓ Shipped span, the second
  strips it during an eBay re-render — and nothing ever put it back. New
  `ensureShipButton()` rebuilds it from the card's own `data-order-id`, and the
  three recovery paths now use it: the failed banner's Retry, the batch queue
  when a card loses its button between selection and its turn, and the dry-run
  simulator's `reset`. Caught by the v4.21 dry run: after
  `simulate('confirm')` then `simulate('reset')`, the card read `state=idle`
  but `shippable=0`.
- The failed banner's Retry is no longer ever a silent no-op. If the button
  genuinely cannot be rebuilt (no anchor in the card), Retry renders disabled
  with an explanation instead of looking clickable and doing nothing — the
  Open link stays as the working escape hatch.

## v4.21
- Mark as Shipped can now fail visibly. It was the only automation with no
  failure channel at all: the watchdog bannered its own background tab and
  wrote nothing back, so a card whose ship tab died sat forever showing a green
  ✔ over the words "Marked as Shipped" while the favicon counter dropped as if
  the order had gone out. There are now three card states — pending (amber
  spinner, "confirming…"), confirmed (green ✓ Shipped), and failed (red banner
  with Retry / Open / Dismiss) — and two independent ways to reach the third: a
  new `ebay_order_ship_failed` key written by the tab's watchdog, and a deadline
  timer on the pick-and-pack page that cannot be defeated by a tab that is gone.
  A confirmation arriving late always beats a failure, so a merely-slow eBay
  still resolves to shipped.
- `isOrderCardDone()` counts only confirmed shipments. It used to also count the
  pending overlay, which meant a silent failure made the tab look *more*
  finished than it was.
- New **Ship N Selected Orders** batch, driven by the same checkboxes that
  already drive Print N Selected. It runs strictly one order at a time, waiting
  for a real outcome rather than a fixed sleep — the thank-you message tab is
  deliberately opened in the foreground so paste/auto-send has focus, and
  several at once would fight over the browser. Serialising also sidesteps the
  single-slot `ebay_order_shipped_confirmed`, which two simultaneous ship tabs
  could clobber. A pre-flight dialog states the order count, the message count
  and the rough duration before anything starts; a progress dock shows
  shipped/failed/skipped with Stop and Retry-failed. The button only appears
  when something is checked — there is deliberately no "Ship All".
- Retry is safe to press. The note and the thank-you message are one-shot side
  effects guarded by `shipNoteSent` / `shipMsgSent` flags, so retrying a failed
  *shipment* can never send the buyer a second thank-you.
- The per-card ship logic moved into `runShipForCard()` and both the button and
  the batch call it, so the two paths cannot drift.
- Console diagnostics: `altheastixShipReport()` dumps queue state, every card's
  ship state and a 300-entry event log (`altheastixShipReport(true)` also copies
  it to the clipboard), and `altheastixShipSimulate('fail'|'confirm'|'pending'|
  'reset', 'order-item-N')` drives the card state machine directly so the three
  states can be exercised without touching a real order.
- Known gap, unchanged: on `/mesh/ord/details`, a `MARK_SHIPPED` link that never
  appears within 12s is still treated as "already shipped" and reported as a
  success. Distinguishing a slow page from a genuinely shipped order needs a
  positive signal from eBay's DOM that hasn't been identified yet.

## 2026-08-22 — companion userscripts

Two standalone scripts added to the repo, documented in
`docs/companion-userscripts.md`. Neither touches `userscript.js`.

### `offer-msg-picker.user.js` (eBay Send Offer modal)
- The 10 marketing templates now carry a `{PCT}` placeholder instead of a
  hard-coded "10%", filled from the discount actually set in the offer form.
  Detection tries, in order: a percent-ish form field (normalising `0.15` to
  `15`, skipping dollar values), visible text like "15% off" / "Save 20%", a
  looser discount field, then the spread between the prices shown. An editable
  % box overrides it, and the status line says whether the number is auto or
  manual — so a message can never promise a discount the offer does not send.
- Fixed losing focus after every character typed in the offer message box. The
  picker was prepended *inside* eBay's React-managed message container, which
  re-renders on every keystroke (the character counter) and re-created the
  textarea each time. It now mounts as a sibling of that container, and writes
  templates through the native `value` setter descriptor before dispatching
  `input`, so React's value tracker actually sees the change.

### `print-address-gmail.user.js` (Gmail order emails)
- Rewritten. The original required `document.querySelector('address')`, and
  Gmail's sanitiser does not preserve `<address>` in the rendered message, so
  the button never appeared and everything downstream was dead code. The
  address is now found by anchoring on the element whose own text is the label
  ("Shipping address", "Ship to", …) and reading outward from it — same cell,
  neighbouring cell, same column one row down, then wider ancestors. Reading
  the message as one flat list of lines is not enough: `innerText` separates
  same-row table cells with tabs, and Etsy puts "Payment method" and "Shipping
  address" in one row.
- Panel is rebuilt per open message instead of once per Gmail session (the old
  `getElementById` guard meant the first email's address was reused forever),
  and is never rebuilt while you are typing in its edit fields.
- Only one panel per message: Gmail nests `div.ii.gt` around `div.a3s` and
  matching both classes injected the controls twice.
- Printing now happens in the Gmail tab itself — a hidden envelope node plus a
  `media="print"` stylesheet that hides everything else, `window.print()`, and
  cleanup on `afterprint`. Output is a single 684 × 297 pt page. Three earlier
  approaches failed on Firefox and are recorded in the docs: printing a hidden
  iframe hangs the preview on "Preparing Preview" forever; `window.open('') +
  document.write` opens a blank window because the write loses the race against
  the initial about:blank load; and `print()` being async means anything torn
  down on a timer cancels the job.
- No `innerHTML` anywhere — Gmail enforces Trusted Types
  (`require-trusted-types-for 'script'`), which made the print handler throw
  "Sink type mismatch violation blocked by CSP" and do nothing. Nodes are built
  with `createElement`/`textContent`, and the print stylesheet falls back to a
  constructible `CSSStyleSheet` if a nonce-based `style-src` refuses a `<style>`
  element.

## v4.20
- Rewrote the two "late order" buyer messages (Late + Gift, Late no gift) for
  clarity. Both now share one skeleton and differ by a single clause, so they
  can't drift apart: the gift sentence appears only in the Late + Gift draft.
  "We'll ship ASAP and personally let you know the moment it goes out" is now in
  both, the refund offer reads as a real choice rather than an afterthought, and
  the P.S. explains why eBay's own shipment notice will arrive early (the order
  is marked shipped) instead of just telling the buyer to ignore messages.
- The Preorder Sticker draft is unchanged.

## v4.19
- The "Empty Message" option no longer claims it inserted a draft. It queues an
  empty string deliberately — the point is just to open the Contact-buyer pane
  and type by hand — so the automation now opens the pane, focuses the box and
  says nothing, instead of painting a green "Draft inserted — review it, then
  click Send." banner over an empty composer. Failure banners still fire for an
  empty message (the pane genuinely not opening is still worth knowing about),
  minus the "draft below" fallback box, which had nothing to show.

## v4.18
- Fixed the canned "coming late" messages never pasting or sending: the order
  tab opened, the Contact-buyer pane never appeared, and nothing was reported
  on the page. Cause was a temporal-dead-zone crash, not eBay. `msgSleep` and
  `MSG_LOG` were `const` arrow functions declared near the bottom of the file,
  while the `tm_action` dispatcher sits above them. The `manual_message` branch
  awaits nothing before calling `runBuyerMessageAutomation()`, so it ran during
  top-level execution, before those two `const`s had initialized;
  `runBuyerMessageAutomation()` calls `MSG_LOG()` on its first line and threw
  "can't access lexical declaration 'MSG_LOG' before initialization". The
  `auto_message` branch masked the bug entirely — it does
  `await GM_getValue(AUTO_SEND_MESSAGES_KEY)` first, and that one microtask
  yield is enough for the rest of the file to finish evaluating, which is why
  auto thank-you messages kept working while the canned ones died. Both helpers
  are now hoisted function declarations.
- The `tm_action` dispatcher no longer swallows exceptions. A crash used to
  become an unhandled promise rejection visible only in the console, leaving a
  tab that looked idle; it now paints the same red banner a failed send does.

## v4.17
- Automation tabs (mark-as-shipped, note, tracking, message) now reliably close
  when their job is done and hand focus back to the pick-and-pack tab. Every
  `GM_openInTab` call goes through a new `openAutomationTab()` helper that sets
  Tampermonkey's `setParent: true`, which re-selects the opener tab on close;
  without it Firefox falls through to whichever tab happens to sit next to the
  one that closed — usually another automation tab.
- Fixed the shipment-confirmation tab hanging open forever. The "click the
  Confirm button" fallback on `/om/shipment/update` was calling
  `waitForElement(selector, predicate, timeout)`, but the function only ever
  took `(selector, timeout)`. The predicate landed in the timeout slot,
  `Number(fn)` is `NaN`, `setTimeout` treats that as `0`, and the call resolved
  `null` on the very next tick — so that fallback had never once run. If eBay
  answered with a confirmation page instead of a raw `"ack":"SUCCESS"` JSON
  body, nothing was clicked and the tab sat there looking finished.
- `waitForElement` now genuinely supports the `(selector, predicate, timeout)`
  form, and with a predicate it scans every match rather than testing only the
  first one `querySelector` happens to return.
- Added a per-tab watchdog (`USER_CONFIG.automationTabTimeoutSeconds`, default
  45s). If a flow hasn't finished in time the tab flags itself with a red
  banner instead of sitting there silently — a zombie tab that looks done is
  worse than a visible failure.
- A `ship` tab that finds no Mark-as-shipped action (the order was already
  shipped) now records the confirmation and closes, instead of waiting out the
  full timeout first.

## v4.16
- Fixed the thank-you/canned message automation intermittently leaving the
  draft in the box without ever sending it. Four timing bugs stacked up: the
  "Message buyer" button was clicked once, before eBay had hydrated it; the
  composer textarea was grabbed mid-parse, before the /contact/sendmsg iframe
  had bound its submit handler; the Send button was taken the first time it
  merely looked un-disabled (a server-rendered button carries no `disabled`
  attribute until JS adds one) and clicked exactly once with the polling
  interval cleared immediately after, so no retry was possible; and nothing
  verified the result before `window.close()` fired 1.2s later, which made a
  failure look identical to a success. The panel click, the composer wait and
  the Send click now all retry, and the tab only closes on positive evidence
  that the message went out.
- Auto-send now reports what happened. A green banner confirms the send, a red
  one says it failed and leaves the tab open with the draft intact rather than
  closing silently. If the panel never opens at all, the banner carries a copy
  of the message text so it isn't lost.
- Queued message payloads are now keyed by order id instead of living in a
  single shared slot. Two message tabs opened close together used to clobber
  each other's payload, and the loser bailed on an order-id mismatch without
  sending anything.
- Tightened the Send-button lookup: it no longer matches any button whose text
  merely contains "send" (which also matches "Send coupon" and "Send a copy to
  my email"), and the textarea lookup no longer matches a non-textarea element
  that happens to carry `id="textarea"`.
- Dropped the old simulated space-then-backspace keystroke hack, which wrote to
  `textarea.value` directly and could desync React's value tracker — leaving the
  composer convinced the box was empty. Value changes now go through the native
  setter only.

## v4.15
- The canned-message modal's live preview (Late + Gift, Late no gift, Preorder)
  is now directly editable: click into the preview to hand-edit any part of the
  final message text. Once edited, the field inputs stop overwriting the text,
  an "edited by hand" indicator appears next to the preview label, and a reset
  link restores the template-synced preview.

## v4.14
- Fixed combined-order cards losing all injected controls (shipping-info line,
  Mark as Shipped, Message, Edit/Copy address, Print Envelope, address badge)
  and reverting to eBay's raw layout. Cause: after the auto-combine, eBay
  asynchronously recalculates shipping for combined orders and re-renders those
  cards' inner cells AFTER the initial processing pass, wiping everything the
  script injected. Added a debounced re-render watchdog (MutationObserver on
  the orders container) that re-processes any card missing its shipping-info
  block, then rebuilds the SKU panel, address banner, and Select non-label
  control. processOrderCard now strips its own stale injections first so
  re-processing never duplicates +note/+tracking/revise links or badges.

## v4.13
- Renamed the userscript (`@name`) to "Altheastix eBay pick-and-pack workflow
  optimizer" (was "eBay Address Clipboard Copier and Printer (Radical UI
  Decoupled)") so the Tampermonkey entry reflects what the script actually does.

## v4.12
- The per-order "Ships / Today-Tomorrow / date" row no longer wraps the resolved
  date onto a second line inside the (now narrower) address box. The row is now
  single-line (no flex-wrap) with tighter spacing — smaller gaps, reduced
  segmented-button padding, and a slightly smaller font — so "Ships [Today]
  [Tomorrow] Fri, Jul 31" fits on one line.

## v4.11
- Removed the "Expected by <date>" segment from the order card's shipping-info
  header line to reduce header clutter and free up horizontal space.

## v4.10
- Fixes the row select checkbox alignment regression from v4.09. Moving the
  shipping-info line into a full-width header above the grid row had orphaned the
  per-row checkbox (which used to sit at the top of the item column and align to
  that line). Reverted the header to its original in-column position — the
  checkbox lines up again and its native select behavior is untouched. The info
  line still stays on one line because the address box is now 235px (down from
  250px), giving the info column enough room without the DOM move.

## v4.09
- Follow-up to v4.08. The shipping-info line still wrapped to two lines on
  narrower windows because it lived inside the item column and only got that
  column's width. It's now rendered as a full-width header above the whole grid
  row (item + address columns), so it spans the entire card and stays on one
  line regardless of the address box. Also narrowed the address box from 300px
  to 250px, which was too wide after v4.08.

## v4.08
- Fixes horizontal overflow in the order cards. The buyer column used a rigid
  `width: 30%` that swelled on wide screens and pinched on narrow ones; combined
  with `flex-shrink: 0` and a non-wrapping ship-date row, the "Ships … Fri, Jul
  31" line spilled out of its rounded box, and the shipping-info line was
  squeezed enough to wrap the label pill. The buyer column is now a predictable
  fixed 300px (`box-sizing: border-box`), the ship-date row wraps as a safety
  net, and the shipping-info line uses `overflow-wrap: anywhere` so it never
  overflows.

## v4.07
- Hides eBay's "Please open the Customs Form and confirm its content" customs-
  form-acknowledgement notice, which isn't relevant to the pick-and-pack
  workflow and only added clutter.

## v4.06
- The order total is now highlighted with an amber "highlighter" pill when the
  order is over the `trackingOrderAmountThreshold` ($25), so higher-value orders
  stand out at a glance. Fixes the previous highlight, which used white text on a
  faint green background and was effectively invisible in light mode.

## v4.05
- The "Select non-label" control now shows a live count of envelope orders, e.g.
  "Select non-label (3)", and hides itself entirely when there are no label
  orders (selecting non-label would be identical to "Select all"). The count
  refreshes whenever a 📦 label pill is toggled.

## v4.04
- Split envelope printing from label orders. Each order card now carries a
  `📦 label` pill in its shipping-info row — active (blue) on orders over the
  `trackingOrderAmountThreshold` ($25), muted on the rest. Clicking the pill
  toggles the classification either way (promote a plain sub-$25 order, or demote
  a >$25 one you're mailing in an envelope). A new **"Select non-label"** control
  next to eBay's native "Select all" checks only the envelope orders (those whose
  pill is off), which shrinks the SKUs-to-Pack panel to that subset and flips the
  print button to "Print N Selected Envelopes" — so the label orders (printed
  individually via eBay) stay out of the bulk envelope run.

## v4.03
- Lowered `trackingOrderAmountThreshold` from $30 to $25. Orders must now exceed
  $25 to get a `+tracking` pill and the highlighted total, and the buyer
  thank-you message's "ship without tracking" note (which reads the threshold
  dynamically) now says "orders at or under $25."

## v4.02
- Auto-set "Show postage cost on label" → No: whenever eBay's "Edit labels" modal
  opens (from an order card's proof-of-delivery "Edit" link), the script forces
  the `.bulk-edit_postage_cost_on_label` dropdown to "No" so the postage amount is
  never printed on the label. A MutationObserver catches the modal each time it
  opens; a per-node flag lets a later manual change stick.

## v4.01
- Surface buyer-left notes. eBay tucks these inside `.grouping_summary`, which
  the script hides wholesale, so they were invisible. Now each order card renders
  the note as a soft 💬 callout directly under the shipping info line (dark/light
  aware, buyer text inserted as plain text — no markup injection).

## v4.00
- Domestic (US) order cards now show an explicit "United States" country line.
  eBay omits the country for US addresses (only international destinations get a
  `.print__address__country` span), so absence of that span is used as the
  US signal — the line is appended only when eBay didn't already render one, so
  Canadian and other international addresses are untouched. Copy and Print
  Envelope pick it up automatically since both read the address block's text.

## v3.99
- Suppress the `.service-actions__pay` block so it no longer shows on the
  pick-and-pack page.

## v3.98
- Buy-label automation: after all inputs are filled, it now blurs the focused
  field and fires a synthetic click on a neutral part of the page. This commits
  the dimension values and triggers eBay's recalculation, flipping the "Buy
  shipping label" button from disabled to active without any manual click.

## v3.97
- Buy-label automation: dimensions changed to **9 × 4.1 × 0.1 in** (was
  9.5 × 4.125 × 0.1).

## v3.96
- Buy-label automation: dimensions are now entered as **9.5 × 4.125 × 0.1 in**
  (was 4.125 × 9.5 × 0.1). Once the value actually reached eBay's validation, eBay
  clamped a 4.125 length up to its minimum (showed "7"), because the longest side
  must go in the length box and 9.5 exceeds the eBay Standard Envelope width max
  (6.125). Same physical envelope, but this order is the one eBay accepts, so the
  fields now stick.

## v3.95
- Buy-label automation: the length dimension (only field that failed) ignores
  plain React value-injection and reverts to "1". Switched dimension entry to
  `execCommand('insertText')`, which fires the native beforeinput/input events the
  field actually listens to — the same path manual typing uses (works in Firefox).
  Added a redundant final verify-and-re-type pass over all three dimensions after
  the service is selected, so any field the post-selection rate refetch reverts
  gets corrected as the last action before the seller clicks Buy.

## v3.94
- Buy-label automation: fixed the length field reverting to "1" and the slow,
  laggy service selection. Root cause was set ORDER, not timing — eBay only
  re-validates length when length itself changes, and the previous code set width
  (9.5) before length (4.125), so length was always compared against a larger
  width and got reverted. Now sets LENGTH FIRST (while width is still default),
  then width and height, and never re-touches length. Dropped the multi-second
  stability-enforcement loop for a fast few-tries set, so the form fills and the
  eBay Standard Envelope service is selected quickly.

## v3.93
- Buy-label automation: the length dimension still reverted to eBay's "1" default
  because eBay's debounced rate-refetch re-renders the form and echoes the field
  back faster than a one-shot (or briefly-retried) set could survive. Replaced the
  convergence loop with a stability-based `enforceInputValue` that keeps re-setting
  a field until its value persists across several consecutive polls. Length is now
  set last and re-asserted once more after the service is chosen (that selection
  fires a final refetch). Width/height are enforced the same way.

## v3.92
- Buy-label automation: fixed the first dimension (length) sometimes losing its
  "4" and ending up wrong. Each dimension keystroke makes eBay refetch rates and
  re-render, wiping values set on now-stale nodes. The three dimension fields are
  now set in a convergence loop that re-queries fresh nodes and re-sets any field
  not holding its target (4.125 × 9.5 × 0.1 in) until all three stick.

## v3.91
- Added a **"Buy shipping label"** link under each order card's Print Envelope
  button. It opens eBay's single-label page
  (`/ship/single/<orderId>?tm_action=buy_label`) in a focused tab.
- New automation on the `/ship/single/*` page (triggered by
  `tm_action=buy_label`): selects **Custom size**, sets weight to **1 oz**,
  dimensions to **4.125 × 9.5 × 0.1 in**, and picks the **eBay Standard
  Envelope** service — leaving the seller to just click "Buy shipping label".
  Re-selects the service after eBay refetches rates so the choice sticks.

## v3.90
- Suppress the new eBay bulk-shipping label cells that appeared after enabling
  buy-shipping-directly: `.tcell__delivery-service-type`,
  `.tcell__proof-of-delivery`, and `.tcell__price-status` are now hidden so they
  don't clutter the order cards. Groundwork for building features on top of them.

## v3.89
- Raised `trackingOrderAmountThreshold` from $20 to $30. Orders must now exceed
  $30 to get a `+tracking` pill, and the buyer thank-you message's tracking note
  (which interpolates the threshold) now reads "orders at or under $30 ship
  without tracking." Also updated the hardcoded fallback in the tracking-note
  logic from 20 to 30 to stay consistent with `USER_CONFIG`.

## v3.88
- Favicon counter no longer changes when order cards are selected/deselected:
  it previously counted the SKU panel's pills, which shrink to the selected
  subset when checkboxes are checked. The counter now reads all order cards
  directly, so it always reflects the total unshipped count regardless of
  selection.

## v3.87
- Favicon counter box background is now 30% transparent (70% opacity white),
  letting the eBay logo show through behind the number.

## v3.86
- Favicon counter box enlarged from 50% to 65% of the icon's width (with the
  number scaled up to match) for better legibility at tab size.

## v3.85
- Favicon counter redesigned: the real eBay favicon is now the base image
  (fetched once via GM_xmlhttpRequest to avoid canvas tainting; new
  @grant/@connect headers), with a white rounded box — half the icon's width,
  bottom-right — showing the unshipped count in black. Falls back to the dark
  "A" square if the fetch fails. All-shipped state keeps the green check over
  the eBay icon.

## v3.84
- Favicon counter now decrements as soon as an order is marked shipped: the
  count previously only recognized the final background-tab confirmation
  (`orderShipped` class), ignoring cards in the immediate "Marked as Shipped"
  overlay state — so the number never moved while confirmations were pending.
  Cards now count as done with either the overlay or the confirmed class, and
  Undo restores the count instantly.
- Favicon counter color changed from eBay blue to purple (#7c4dff).

## v3.83
- Favicon counter now reliably updates when orders are marked shipped — and
  when they're unmarked: a 3-second sync recounts pending SKU pills and redraws
  the icon whenever the count changes (either direction) or eBay re-injects its
  own favicon. Redraws are skipped when nothing changed, so the sync is
  effectively free.

## v3.82
- Favicon counter color changed from red to eBay blue (#3665f3) — matches the
  script's accent color and distinguishes the tab from Gmail's red badge.

## v3.81
- Favicon counter goes full-bleed: with pending SKUs the entire icon is now a
  red square with a giant white digit (no more corner balloon — it was too
  small to read at tab size). When everything is shipped, the icon reverts to
  the dark "A" with a green check.

## v3.80
- Favicon badge redesigned for legibility (Gmail-style): rendered at 128px for
  high-DPI displays, balloon enlarged to roughly two-thirds of the icon with a
  white outline and a much bigger digit, "A" mark shrunk to the top-left.

## v3.79
- The browser tab now shows the pending pick-and-pack count: the favicon gets a
  red badge with the number of unshipped SKUs (green check when everything is
  shipped) and the tab title is prefixed with "(N)". Both update live as orders
  are marked shipped or the SKU panel refreshes.

## v3.78
- The v2 tracking flow (`/ship/tr/update`) now auto-presses **Save** after
  filling the tracking number(s) and carrier, instead of only focusing the
  button — removing the manual confirmation click. If eBay interrupts Save with
  a benign warning dialog (unsupported carrier or USPS insurance/signature), the
  script auto-clicks Continue; if it flags the number as an invalid USPS
  tracking number, the tab is left open for manual review rather than submitting
  a bad number.
- Added an **"Auto-press Save on eBay"** checkbox to the tracking tooltip
  (checked by default). Unchecking it falls back to the old fill-only behavior
  so the flow can be tested without auto-submitting.

## v3.77
- Renamed the ship-date row label from "Will ship" to "Ships" (adopted from a
  manual edit made in the live Tampermonkey copy, with its unclosed `<span>`
  typo corrected to a proper closing tag).

## v3.76
- Enabled tabular (monospaced) numerals across the UI via
  `font-variant-numeric: tabular-nums` on the body, so digits in prices,
  order IDs, SKUs, the SKU count, and dates line up vertically in lists for
  a cleaner, more workflow-oriented look. Typeface is unchanged (still the
  native system stack).

## v3.75
- Replaced the "Tell customer it ships:" caption above each order's ship-date
  control with an inline "Will ship" label to the left of the Today/Tomorrow
  toggle, saving a line of vertical space per card.

## v3.74
- Added a weekday prefix back to the per-card ship-date preview, e.g.
  "Fri, Jun 27".

## v3.73
- Shortened the per-card ship-date preview to just "Mmm dd" (e.g. "Jun 27")
  and moved it inline to the right of the Today/Tomorrow toggle, so it no
  longer wraps onto an extra line.

## v3.72
- The "Mark as Shipped" button now reads "Mark as Shipped & Msg" when that
  order's "Send thank you msg" is on, making it clear a message goes out with
  the shipment. It falls back to "Mark as Shipped" when the message is off,
  and stays in sync when the toggle is flipped (per card or globally).
- Increased the vertical spacing between the Configuration toggles, which
  were too crammed.

## v3.71
- Made "Send thank you msg" the master switch for messaging. Renamed the
  "thank you msg" toggle to "Send thank you msg" and moved it to the top of
  the Configuration panel and above the ship-date control on each order card.
- When "Send thank you msg" is off, the auto-send and ship-date controls are
  now greyed out (and non-interactive) — in the Configuration box and on each
  card — since no message will be sent.
- Shrank the Today/Tomorrow segmented buttons (11px / medium weight) so they
  sit more harmoniously next to the text labels.
- Removed the inaccurate "· no note" annotation from the "Ships today"
  preview; it now just shows the ship date.

## v3.70
- Fixed the layout of the global "ship date (all orders)" segmented control,
  which was being clipped ("Tomorrow" cut off) because the pill was squeezed
  beside its label in a narrow column. The label now sits above the pill
  (matching the per-order cards), and the Today/Tomorrow buttons no longer
  shrink or wrap.

## v3.69
- Replaced the ambiguous "ship tomorrow" on/off toggle with an explicit
  "Today | Tomorrow" segmented control, in both the Configuration panel
  (all orders) and each order card. Both positions are now labeled, so it is
  clear that "Today" tells the buyer the order ships same-day (and adds no
  reminder note) while "Tomorrow" promises next-day shipping and adds the
  internal "Will be shipped on <date>" note. Each card also shows a live
  ship-date preview so you can see exactly what the buyer will be told.

## v3.68
- Renamed the SKU panel title from "SKUs to Pack (X)" to "SKUs to Pick
  and Pack (X)".

## v3.67
- Reverted the v3.66 elevation reskin. The SKU panel and order cards are
  back to their v3.65 styling, and the `enableElevationSkin` flag plus its
  CSS have been removed. The skin didn't render in practice, so it's
  backed out for now; can revisit with a different approach later.

## v3.66
- Optional UI reskin to visually separate the two workflows: the SKU
  panel now reads as a recessed "pick" tray (darker surface + inset
  shadow) and order cards read as raised "ship" cards (drop shadow +
  top-edge highlight). Same colors, same layout — purely surface
  styling. No features, buttons, or behavior changed.
- Gated behind `enableElevationSkin` in `USER_CONFIG` (on by default).
  Set it to `false` to instantly restore the exact v3.65 appearance —
  no other changes are needed to roll back the look.

## v3.65
- Removed the "Filter by SKU, buyer, or item…" search bar from the SKU
  panel. It was no longer needed, so the input and its filtering logic
  are gone.

## v3.64
- Sticker-delay canned messages ("Late + Gift" and "Late, no gift") now
  end with a P.S. telling the buyer they can ignore eBay's automated
  shipment notices while they wait — we'll reach out personally once the
  order is on its way.
- Removed the mica.png decorative image and its `showMicaImage` option.
  The image was a private asset and has been deleted from the repo, so
  the dead code that pointed at its raw GitHub URL is gone too.

## v3.63
- Envelope printing: the Altheastix return-address block (upper-left) now
  has top/left padding so its first line is no longer clipped by the
  envelope's tight margins. Applies to both the bulk Print Envelope flow
  and the Custom Envelope modal.

## v3.62
- Canned message live preview now colors the buyer's custom field
  values with an accent so they stand out from the fixed template
  text, making edits easy to spot at a glance.
- Fields not yet filled now render as a small pill placeholder
  (e.g. "sticker name") in the preview instead of leaving a blank gap.
- Modal input boxes are color-matched to the same preview accent.

## v3.61
- Canned message modal ("Late + Gift", "Late, no gift", "Preorder
  Sticker") now shows a live preview pane that re-renders the fully
  interpolated message on every keystroke, so the blurb can be checked
  before jumping to the messages page.
- Buyer first names that arrive ALL CAPS (e.g. "GEORGE") are now
  title-cased ("George") in canned messages via a new humanizeName()
  helper, so the greeting reads as if hand-written. Names that already
  contain a lowercase letter are left untouched.
- Updated USER_CONFIG.defaultTrackingNumber to the current USPS
  tracking number.

## v3.60
- Tightened address banner label: "⚠ Address issue on 1 order:" /
  "⚠ Address issues on N orders:" — drops the hedging "potentially wrong"
  and replaces the trailing dash with a colon.

## v3.59
- Configuration panel is now collapsible. The header row is clickable and
  shows a ▸/▾ chevron. Collapsed state is persisted in localStorage
  (key `configPanelCollapsed`) and defaults to collapsed on first load.
  Toggling calls `updateSkuPanelPosition()` so panel geometry stays correct.

## v3.58
- Moved the scroll-to-top button from the top-right corner to the
  bottom-right of the orders column. Its `left` is now computed in
  `updateSkuPanelPosition` from the orders container's right edge
  (same geometry as the SKU panel), so it tracks the column on resize.

## v3.57
- Address warning banner: added an × dismiss button (right-aligned, same
  amber palette) that hides the banner for the session. Dismissal is
  tracked with a closure flag so `refreshAddressBanner()` does not
  re-show it on subsequent calls.
- Added a floating scroll-to-top button (↑) anchored to the top-right
  corner of the viewport. It fades in after scrolling 200 px down and
  fades out when back at the top, using an opacity transition wired into
  the existing `updateSkuPanelOnScroll` handler.

## v3.56
- Added a thin address-warning banner that appears directly below the
  `.orders-filters` header whenever one or more orders have a flagged
  address (i.e. already carry the ⚠ badge from the existing
  `validateAddress()` check). The banner shows a count summary and one
  jump-link per affected order (buyer name as label) that smooth-scrolls
  directly to that card. Banner is hidden entirely when no issues exist.

## v3.55
- Separated the Configuration panel from the SKUs to Pack panel. It is now
  a fully independent floating box (`#altheastix-config-container`) appended
  to `document.body`, positioned below the SKU panel with a 12px gap. Its
  left edge and scroll-driven vertical position are kept in sync via
  `updateSkuPanelPosition` and `updateSkuPanelOnScroll`, and it carries the
  same `transition: top 0.3s ease-in-out` so it glides with the SKU panel
  when the page header scrolls out of view.

## v3.54
- Removed six stray `// autopush test ...` comments at the end of
  `userscript.js` left over from earlier launchd debugging. No behavior change.

## v3.53
- Fixed address Edit button pulling the validation badge character (⚠ / ✔) into
  the recipient name. The badge is now detached before reading the address
  lines into the edit inputs, then re-attached to the name line on Save.
  Cancel restores the original HTML (badge included). Editing the address no
  longer mutates or strips the status icon.

## v3.51
- Moved changelog out of `userscript.js` into this file (`src/CHANGELOG.md`).
  No functional changes.

## v3.50
- Reorganized project folder: source files moved to `src/`, autopush tooling
  to `autopush/`, and reference HTML to `reference/`. No functional changes.

## v3.49
- Test commit to verify Cowork auto-push is working end-to-end.

## v3.48
- Moved external config from GitHub Gist to the repo as `altheastix-ebay-config.js`.
  Updated `@require` URL to point to GitHub raw URL instead of Gist.
- Fixed hardcoded $15 fallback in tracking note logic — now correctly uses $20
  (consistent with `trackingOrderAmountThreshold` in `USER_CONFIG`).

## v3.47
- `showMicaImage` flag is now `false` by default in `USER_CONFIG`.

## v3.46
- Second test commit to verify launchd autopush is working end-to-end.

## v3.45
- Test commit to verify GitHub auto-sync is working.

## v3.44
- Raised `trackingOrderAmountThreshold` from $15 to $20. The buyer message
  "orders at or under $X ship without tracking" and all related UI/logic
  now use the new value.

## v3.43
- PO Box addresses are now accepted as valid in address validation. Rule 3
  (street line must start with a digit) is skipped when the line matches
  a PO Box pattern (e.g. "PO Box 1931", "P.O. Box 42").

## v3.42
- Fixed envelope line breaks broken by v3.41. Cloning a detached node breaks
  `innerText` (no CSS = no `<br>` → newline conversion). Now temporarily hides
  the badges on the live element, reads `innerText` normally, then restores them.

## v3.40
- Extended address validation to Canadian orders. `validateAddress()` now detects
  "Canada" in the address lines and applies CA-specific rules: postal code format
  (A1A 1A1), and province/territory code validation against all 13 CA codes
  (AB, BC, MB, NB, NL, NS, NT, NU, ON, PE, QC, SK, YT).
- Removed the `isCanadian` exclusion guard in `processOrderCard` — Canadian orders
  now go through the same badge injection path as US orders.

## v3.39
- Added address validation rule: any line after the buyer name that consists
  entirely of digits is flagged as a likely duplicate street number (e.g. eBay
  splitting "416577" onto its own line before "416577 flying bridge").

## v3.38
- Fixed address badge placement for real: eBay injects a `<br>` inside the
  `.print__address__fullname` span, so `appendChild` was landing after the line
  break. Badge is now inserted before that `<br>` so it sits inline with the name.

## v3.37
- Fixed address badge placement: `.print__address__fullname` is a sibling of `.en-US`,
  not a descendant, so `addrEl.querySelector()` always returned null. Scoped the
  lookup to `orderItem.querySelector()` — consistent with every other use in the
  script — so the badge now correctly appends inside the name element.

## v3.36
- Moved address validation badges inline, immediately to the right of the recipient
  name, instead of appearing as a separate line below the address block.
- Badges are now just the symbol (✔ or ⚠) with no label text; the tooltip carries
  the message. OK tooltip updated to "Address looks correct".

## v3.35
- Added ✔ badge for orders that pass all address validation rules.
  Hovering shows "Address looks correct". Styled in green, consistent with the
  ⚠ warning badge layout.

## v3.34
- Added address integrity validation for domestic (US) orders. After each order
  card is processed, the shipping address is linted against a set of structural
  rules: minimum line count, buyer name presence, street starting with a house
  number, presence of a valid "City ST XXXXX" line (comma-less, matching eBay's
  format), and recognized US state/territory abbreviation.
  International addresses (Canada, UK, etc.) are skipped.
- When one or more issues are found, a ⚠ "Address issue" badge is injected
  between the address text and the Edit/Copy buttons. Hovering the badge shows
  a tooltip listing every issue found, styled to match dark/light mode.
- Validation lives in a standalone `validateAddress(lines)` pure function placed
  near `parseAddressBlock` for discoverability.

## v3.33
- Toned down multi-qty pill color: replaced bright orange with a muted warm amber.
  Removed bold font-weight, reduced border from 2px to 1px, softened background
  and text/border colors. Still warm enough to signal "pack multiple units" without
  competing visually with Manila/LG pills.

## v3.32
- Multi-quantity pills (e.g. "B01 x2") now render with an amber/orange color
  scheme: warm dark background + orange border + orange text in dark mode;
  warm cream background + amber border + dark amber text in light mode.
  This uses the same orange accent already applied to "Qty: 2" badges on order
  cards, so the visual language is consistent. The style stacks cleanly with
  multi-item-order colored pills (which use inline `backgroundColor`).
- Manila pills take priority over multi-qty styling: a SKU that is both Manila
  and qty>1 shows Manila styling only (different envelope = more important).

## v3.31
- Fixed disappearing pills for single-SKU multi-quantity orders (e.g. B01 x2).
  `isMultiItemOrder` was incorrectly set to `true` when `totalQty > 1`, causing
  colored-pill styling in dark mode (black text on dark bg = invisible).
  `isMultiItemOrder` now only triggers when an order has multiple DISTINCT SKUs,
  which is its original intent.

## v3.30
- Fixed quantity parsing: eBay uses "Qty: 2" (not "Quantity: 2") in the item
  details list. All three places that parse quantity now accept both "Quantity:"
  and "Qty:" (case-insensitive), so "B01 x 2" pills now render correctly.
  The v3.29 SKU+Design consolidation within an order is also retained.

## v3.29
- Fixed SKU pills for multi-quantity items: when the same SKU appears multiple
  times within one order (e.g. eBay renders qty 2 as two separate line items),
  the pills now consolidate by SKU+Design per order and show "B01 x 2" instead
  of two separate "B01" pills. Cross-order duplicates remain as separate pills.

## v3.28
- Fixed light-mode quantity badge contrast: #FFA500 (ratio 1.97) → #B45309 (ratio 5.02).
  Dark mode keeps #FFA500 (ratio 7.27, unchanged).

## v3.27
- Added "Custom Envelope" feature: a modal (accessible via link in the SKU panel)
  that auto-parses a pasted address block into editable fields and prints a single
  ad-hoc #10 envelope. Useful for re-sending orders not in the active ship queue.
- Added subtle horizontal dividers between letter groups in the SKU pills list.
- Expanded multi-item order pill color palette from 11 to 40 distinct colors,
  interleaved across hues to minimize repetition at high order volumes.
- Canadian envelopes now include a faint 🇨🇦 + "Int'l Stamp" reminder in the
  top-right corner, sized to be fully covered by an international stamp.
- Added `showMicaImage` flag to `USER_CONFIG` to toggle the Mica image on/off.

## v3.26
- Added live SKU/buyer/item filter input to the SKU panel that filters both
  the SKU list and order cards in real-time. Filter text persists across re-renders.
- Consolidated "Print All Envelopes" into a single print window with proper
  page breaks (one envelope per page). Removed N separate print dialogs.
- Fixed item image sizing: increased container to 130px with CSS `!important` overrides.
- Fixed price extraction to match both "Item price:" and "Sold for:" labels.
- Fixed print envelope layout for Envelope #10 format (9.5in × 4.125in) with
  6% content scaling to prevent blank pages.
