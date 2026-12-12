// ==UserScript==
// @name         Altheastix eBay pick-and-pack workflow optimizer
// @namespace    http://tampermonkey.net/
// @version      20261212-v5.35-holiday-note-fallback
// @description  A nicer redesign of the eBay bulk shipping page with a polished, modern address box. Logic is now decoupled from configuration (templates/quotes) via external Gist.
// @author       Javier, with modifications from Grok, Gemini, Claude, and GitHub Copilot <3
// @match        https://gslblui.ebay.com/gslblui/bulk
// @match        https://www.ebay.com/ship/bulk*
// @match        https://www.ebay.com/mesh/ord/details*
// @match        https://www.ebay.com/om/shipment/update*
// @match        https://www.ebay.com/ship/trk/*
// @match        https://www.ebay.com/ship/tr/update*
// @match        https://www.ebay.com/ship/single/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=ebay.com
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @grant        GM_addStyle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        GM_xmlhttpRequest
// @connect      ebay.com
// @connect      www.ebay.com
// @connect      100.85.107.8
// @connect      api.github.com
// @connect      raw.githubusercontent.com
// @grant        window.close
// @require      https://raw.githubusercontent.com/ellokojavi/ebaypickandpack/main/altheastix-ebay-config.js
// @updateURL    https://raw.githubusercontent.com/ellokojavi/ebaypickandpack/main/userscript.js
// @downloadURL  https://raw.githubusercontent.com/ellokojavi/ebaypickandpack/main/userscript.js
// ==/UserScript==

// Changelog: see src/CHANGELOG.md in the repository.

(function() {
    'use strict';

    // DEMO MODE (v5.05, Javier: "group some skus in one order to make the visual appeal of a
    // multi-sku order"). Add &pp-demo=1 to a /ship/bulk URL of old, already-shipped orders and
    // single-item cards are merged into 2-, 3- and 4-SKU cards, VISUALLY ONLY: the donor cards are
    // removed from this tab and their items copied into the first card of the group. Nothing is
    // sent to eBay. Because a grouped card no longer matches a real order, demo mode also turns OFF
    // every automation tab in this tab, and (v5.19) ship, note and thank-you are SIMULATED: they
    // succeed on screen exactly as through the Mini API, but nothing leaves the browser.
    const PP_DEMO = /\/ship\/bulk/.test(location.pathname) && new URLSearchParams(location.search).has('pp-demo');

    // Pill colours for multi-SKU orders: one per order, spread evenly round the
    // hue wheel for however many orders are on the page, so no two orders look
    // alike. Past 12 orders a second, deeper band doubles the slots rather than
    // squeezing hues together. Pastel enough for dark text.
    function distinctOrderColors(n) {
        if (n <= 0) return [];
        const bands = n > 12 ? 2 : 1;
        const perBand = Math.ceil(n / bands);
        const out = [];
        for (let i = 0; i < n; i++) {
            const band = i % bands;
            const slot = Math.floor(i / bands);
            // Step through hues by roughly half the wheel each time, so orders
            // listed next to each other land on opposite colours.
            let step = Math.max(1, Math.floor(perBand / 2));
            const gcd = (a, b) => (b ? gcd(b, a % b) : a);
            while (perBand > 1 && gcd(step, perBand) !== 1) step--;
            let k = (slot * step) % perBand;
            const hue = Math.round((k * 360 / perBand + 8 + band * (180 / perBand)) % 360);
            const sat = band === 0 ? 85 : 65;
            let light = band === 0 ? 80 : 66;
            // Pill text is always #111. Lighten until the pair reaches a
            // contrast of 7:1 (WCAG AAA), so no hue — blue is the darkest —
            // can come out hard to read (v5.22).
            while (light < 94 && contrastWithDarkText(hue, sat, light) < 7) light += 2;
            out.push(`hsl(${hue}, ${sat}%, ${light}%)`);
        }
        return out;
    }
    // WCAG contrast ratio between hsl(h, s%, l%) and the pill text colour #111.
    function contrastWithDarkText(h, s, l) {
        s /= 100; l /= 100;
        const a = s * Math.min(l, 1 - l);
        const f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
        const lin = v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        const text = lum(17 / 255, 17 / 255, 17 / 255);
        return (lum(f(0), f(8), f(4)) + 0.05) / (text + 0.05);
    }

    // ===================================================================
    // LATEST VERSION WITHOUT REINSTALLING (v4.75 dev channel, v4.77 auto-update)
    //
    // Two ways to run a newer commit of this file than the one installed:
    //
    // 1. "Always run the latest version" (Defaults panel, GM key pp_auto_latest).
    //    Every tab runs the newest version from a cache in Tampermonkey storage,
    //    synchronously, so the page never waits on the network. The cache is
    //    refreshed in the background at most every 5 minutes (the GitHub API
    //    allows 60 lookups an hour, and a shipping batch opens many tabs), so a
    //    push arrives on the next reload after the check. It only runs a cached
    //    copy NEWER than the installed one, so pasting a newer version still wins.
    //    A cached copy that throws on start is marked bad and skipped.
    //
    // 2. Dev channel (sessionStorage 'pp-dev-channel', one tab only): fetches the
    //    newest commit before running, for testing a push right away, and shows a
    //    purple badge. On any failure it drops the flag and reloads.
    //    On:  sessionStorage.setItem('pp-dev-channel','1'); location.reload()
    //
    // The commit is looked up through the GitHub API because raw links to main
    // are cached for minutes; the file is then fetched at that exact commit.
    // ===================================================================
    const PP_AUTO_KEY = 'pp_auto_latest', PP_CACHE_KEY = 'pp_latest_cache', PP_BAD_KEY = 'pp_latest_bad_sha';
    const PP_INSTALLED_VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '';
    function ppVersionNum(v) { const m = String(v || '').match(/v(\d+)\.(\d+)/); return m ? (+m[1]) * 1000 + (+m[2]) : 0; }
    function ppGet(url, headers) {
        return new Promise((ok, bad) => GM_xmlhttpRequest({
            method: 'GET', url: url, headers: headers || {}, timeout: 20000, anonymous: true,
            onload: r => r.status === 200 ? ok(r.responseText) : bad(new Error(url.split('/').slice(2, 3) + ' answered ' + r.status)),
            onerror: () => bad(new Error('GitHub unreachable')), ontimeout: () => bad(new Error('GitHub timed out'))
        }));
    }
    // Looks up the newest commit and, if it changed, fetches that copy into the cache.
    async function ppRefreshLatest(knownSha) {
        const sha = /^[0-9a-f]{40}$/.test(knownSha || '') ? knownSha
            : (await ppGet('https://api.github.com/repos/ellokojavi/ebaypickandpack/commits/main',
                { Accept: 'application/vnd.github.sha' })).trim();
        if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('unexpected commit id');
        let c = null;
        try { c = GM_getValue(PP_CACHE_KEY, null); } catch (e) {}
        if (c && c.sha === sha && c.code) {
            c.checkedAt = Date.now();
        } else {
            const code = await ppGet(`https://raw.githubusercontent.com/ellokojavi/ebaypickandpack/${sha}/userscript.js`);
            if (!/==UserScript==/.test(code)) throw new Error('fetched file is not the userscript');
            c = { sha: sha, version: (code.match(/@version\s+(\S+)/) || [])[1] || '?', code: code, checkedAt: Date.now() };
        }
        try { GM_setValue(PP_CACHE_KEY, c); } catch (e) {}
        return c;
    }
    if (typeof PP_DEV_COPY === 'undefined') {
        let ppDevFlag = null, ppAuto = false;
        try { ppDevFlag = sessionStorage.getItem('pp-dev-channel'); } catch (e) {}
        try { ppAuto = !!GM_getValue(PP_AUTO_KEY, false); } catch (e) {}
        if (ppDevFlag) {
            const PP_DEV_COPY = true; // the copy run below sees this through eval's scope, and runs normally
            const devFail = (why) => {
                console.error('[DEV channel] ' + why + ' -- falling back to the installed copy');
                try { sessionStorage.removeItem('pp-dev-channel'); sessionStorage.setItem('pp-dev-last-error', why); } catch (e) {}
                location.reload();
            };
            (async () => {
                let c;
                try { c = await ppRefreshLatest(); } catch (e) { return devFail('fetch failed: ' + e.message); }
                const PP_RUNNING = { source: 'dev', sha: c.sha, version: c.version };
                try { sessionStorage.setItem('pp-dev-loaded', JSON.stringify({ sha: c.sha, version: c.version, at: Date.now() })); } catch (e) {}
                console.log('[DEV channel] running ' + c.version + ' at ' + c.sha.slice(0, 7));
                const badge = () => {
                    if (!document.body || document.getElementById('pp-dev-badge')) return;
                    const el = document.createElement('div');
                    el.id = 'pp-dev-badge';
                    el.textContent = `DEV ${c.sha.slice(0, 7)} · ${c.version}`;
                    el.title = 'This tab runs the newest commit, not the installed script. Turn off: sessionStorage.removeItem("pp-dev-channel") and reload.';
                    el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;padding:3px 8px;border-radius:6px;font:11px/1.4 ui-monospace,monospace;background:#6a1b9a;color:#fff;opacity:.85;';
                    document.body.appendChild(el);
                };
                if (document.body) badge(); else document.addEventListener('DOMContentLoaded', badge);
                try { eval(c.code); } catch (e) { devFail('the new copy threw: ' + (e && e.message)); }
            })();
            return;
        }
        if (ppAuto) {
            let c = null, bad = null;
            try { c = GM_getValue(PP_CACHE_KEY, null); bad = GM_getValue(PP_BAD_KEY, null); } catch (e) {}
            if (!c || Date.now() - (c.checkedAt || 0) > 5 * 60000) {
                ppRefreshLatest().then(n => { if (!c || n.sha !== c.sha) console.log('[Auto-update] ' + n.version + ' ready, runs on the next reload'); })
                    .catch(e => console.warn('[Auto-update] check failed: ' + e.message + '. Running what is here.'));
            }
            if (c && c.code && c.sha !== bad && ppVersionNum(c.version) > ppVersionNum(PP_INSTALLED_VERSION)) {
                const PP_DEV_COPY = true;
                const PP_RUNNING = { source: 'latest', sha: c.sha, version: c.version };
                let started = false;
                try { eval(c.code); started = true; } catch (e) {
                    // A syntax error stops before any of it runs; mark it and run the installed copy instead.
                    console.error('[Auto-update] ' + c.version + ' failed to start (' + (e && e.message) + '); using the installed copy');
                    try { GM_setValue(PP_BAD_KEY, c.sha); } catch (err) {}
                }
                if (started) return;
            }
        }
    }
    // Which copy is running, for the Defaults panel. The eval'd copy inherits PP_RUNNING.
    const PP_RUNNING_NOW = (typeof PP_RUNNING !== 'undefined') ? PP_RUNNING
        : { source: 'installed', sha: '', version: PP_INSTALLED_VERSION };

    // Earnings state (v4.69/v4.70). Declared first on purpose: main() sets the
    // repaint hook early, and in v4.69 a declaration further down reset it to
    // null, so the per-card figures never painted.
    const ppEarningsCache = new Map();
    const ppEarningsQueue = new Set();
    let ppEarningsTimer = null, ppEarningsError = '', ppEarningsOnUpdate = null, ppEconomics = null;
    // The USPS address checks wait for the first profit/SKU answer (v5.02). They go out one at a
    // time at ~0.7s each, so on a 42-order page they used to hold profit and SKUs back ~30s.
    // Capped at 8s so a slow Mini never stalls the address checks for good.
    // v5.26: the 8s now starts when the SKU box is first built, not when the script starts, and
    // the gate waits for BOTH the profit and the SKU answers. Timed from script start, a page that
    // took ~8s to build let the 17 address checks go first, and SKUs and profit then queued ~13s
    // behind them (seen Nov 14 2026 in the Mini's request log). A 30s backstop from script start
    // still releases the checks if the box is never built.
    let ppFirstFlushDone = null;
    const ppFirstFlush = new Promise(r => { ppFirstFlushDone = r; setTimeout(r, 30000); });
    const ppFirstFlushParts = { earnings: false, skus: false };
    let ppFirstFlushCapArmed = false;
    function ppFirstFlushPart(name) {
        ppFirstFlushParts[name] = true;
        if (ppFirstFlushParts.earnings && ppFirstFlushParts.skus && ppFirstFlushDone) ppFirstFlushDone();
    }
    function ppArmFirstFlushCap() {
        if (ppFirstFlushCapArmed) return;
        ppFirstFlushCapArmed = true;
        setTimeout(() => { if (ppFirstFlushDone) ppFirstFlushDone(); }, 8000);
    }
    // Is the Mini answering? (v4.71) Set by every ppRequest: any HTTP answer
    // means up, a connection error or timeout means down. While down, ship,
    // message and note go straight to the tab fallback instead of waiting on
    // a timeout per order, and a probe re-checks with backoff (30s -> 5 min).
    // hooks: named repaint callbacks, replaced (not stacked) on each rebuild.
    const ppMini = { down: false, since: 0, why: '', probeTimer: null, probeDelay: 30000, nextProbeAt: 0, hooks: {} };

    // ===================================================================
    // GLOBAL CONSTANTS & STORAGE KEYS
    // ===================================================================
    const CONFIRMED_SHIP_KEY = 'ebay_order_shipped_confirmed';
    // Counterpart to CONFIRMED_SHIP_KEY. Ship used to be the only automation
    // with no failure channel at all: the watchdog bannered its own tab and
    // wrote nothing, so a card whose ship tab died sat forever showing a green
    // check. Notes have had `status: 'error'` for ages; ship now matches.
    const SHIP_FAILED_KEY = 'ebay_order_ship_failed';
    // How a buyer message actually ended up: sent, left as a draft, or failed.
    const MESSAGE_RESULT_KEY = 'ebay_message_result';
    // A message tab that cannot open eBay's composer reloads itself this many
    // times before giving up. Kept at 1: the tab is opened in the FOREGROUND so
    // paste/auto-send has focus, and during a batch a tab that retries for too
    // long outlives its own order and starts fighting the next one for focus.
    const MESSAGE_PANEL_MAX_RETRIES = 1;
    // Captured at load, NOT read later: the reload URL is deliberately rebuilt
    // from held values because eBay's SPA may rewrite location.search, and the
    // counter that bounds the reload loop must not be read from that same
    // untrusted source — if it vanished mid-page the guard would fail open and
    // the tab would reload forever.
    const MSG_RETRY_AT_LOAD = Math.max(0,
        parseInt(new URLSearchParams(window.location.search).get('tm_msg_retry') || '0', 10) || 0);
    const TRACKING_ADD_KEY = 'ebay_tracking_to_add';
    const TRACKING_ADD_KEY_V2 = 'ebay_tracking_to_add_v2';
    const NOTE_ADD_KEY = 'ebay_note_to_add';
    const CONFIRMED_NOTE_KEY = 'ebay_note_confirmed';
    const AUTO_SEND_MESSAGES_KEY = 'ebay_auto_send_messages';
    const MESSAGE_SEND_KEY = 'ebay_message_to_send';
    const MANUAL_MESSAGE_SEND_KEY = 'ebay_manual_message_to_send';
    // Panel defaults. These used to be rebuilt as hardcoded literals on every
    // repaint of the SKU panel, which silently reverted them (and every
    // per-card override) whenever a checkbox was ticked or an order shipped.
    const THANK_YOU_GLOBAL_KEY = 'ebay_thank_you_global';
    const SHIP_WHEN_TOMORROW_KEY = 'ebay_ship_when_tomorrow';
    // Durable print/ship record. One row per ORDER ID (see the envelope-history
    // section for why), stored as a JSON map so a whole batch cannot overwrite
    // itself the way a single-slot payload would.
    const ENVELOPE_HISTORY_KEY = 'ebay_envelope_history';

    // ===================================================================
    // USER CONFIGURATION (Local Preferences)
    // ===================================================================
    const USER_CONFIG = {
        returnAddress: "Altheastix ⚡<br>3015 E Howell St.<br>Seattle, WA 98122<br>USA",
        trackingOrderAmountThreshold: 25,
        useAlternativeTracking: true,
        scriptLoadDelay: 15 * 1000,
        defaultTrackingNumber: "9114 9023 0722 4938 6961 ",
        enableDarkModeByDefault: true,
        enableQuotesInMessages: true,
        // How long an automation tab (mark-as-shipped, note, tracking,
        // message) may run before it gives up and flags itself instead of
        // sitting there looking finished.
        automationTabTimeoutSeconds: 45,
        // --- Order watch ---
        // Polls eBay's own "orders awaiting shipment" list in the background
        // and offers a refresh when a sale lands after this page was loaded.
        // Set enableOrderWatch to false to switch the whole thing off.
        enableOrderWatch: true,
        orderWatchIntervalMinutes: 5,
        // --- Mini API (v4.57) ---
        // Mark as shipped and the thank-you message go through the eBay API
        // via the always-on Mac Mini first, and fall back to the tab
        // automation when the Mini cannot do it. The Mini is reachable only
        // on the owner's Tailscale network and needs a login (Defaults panel).
        // Set enabled to false to always use the tabs.
        miniApi: { enabled: true, base: 'http://100.85.107.8:8787' },
        headerLinks: [
            { text: 'Seller Hub', href: 'https://www.ebay.com/sh/ovw' },
            { text: 'All Orders', href: 'https://www.ebay.com/sh/ord/?filter=status%3AALL_ORDERS' },
            { text: 'Listings', href: 'https://www.ebay.com/sh/lst/active' },
            { text: 'Give Feedback', href: 'https://www.ebay.com/sh/ord?filter=status:SHIPPED_WAITING_TO_GIVE_FEEDBACK' },
            { text: 'Help', href: 'https://www.ebay.com/ship/bulk/help?consumer=BULKID' }
        ]
    };

    // --- Envelope print formats ---
    // Every printing path (an order card's Print Envelope button, the bulk
    // "Print N Envelopes" run, and the ad-hoc Custom Envelope modal) takes its
    // page geometry from one of these. Orders tagged LG — SKU containing "lg",
    // the ones already drawn with the blue highlight — print on the large
    // format; everything else stays on #10.
    //
    // NOTE on `size`: the correct CSS is two lengths separated by a SPACE.
    // Up to v4.38 this was written `size: 8.93in x 3.878in`, which is invalid
    // and was silently dropped by the browser, so envelopes came out on
    // whatever paper the print dialog happened to have selected. The syntax
    // below is valid, which means the print dialog will now actually be driven
    // by these numbers.
    //
    // NOTE on `inkHeightIn` (v4.44): `heightIn`/`widthIn` describe the SHEET and
    // are only ever used for `@page size`. The envelope box itself is sized to
    // `inkHeightIn`, which is deliberately shorter, because a printer's
    // printable area is smaller than the sheet — the ET-2750 on "Minimum"
    // margins loses about 7% of a #10's height. A box sized to the full sheet
    // overflows that area and Chrome fragments the overflow onto a blank second
    // page, which is exactly the bug v4.44 fixes. Never set the envelope box
    // back to `heightIn`.
    const ENVELOPE_FORMATS = {
        standard: {
            key: 'standard',
            label: '#10 envelope',
            sizeLabel: '8.93 \u00d7 3.878 in',
            pageName: 'envstandard',
            widthIn: 8.93,
            heightIn: 3.878,
            // How tall the printed block actually is. Deliberately shorter than
            // heightIn — see the note above.
            inkHeightIn: 3.1,
            // Distance from the top edge of the envelope to the top of the
            // delivery address. Measured off the pre-v4.44 table markup in
            // Chromium so the address lands where it always has.
            addressTopIn: 1.37,
            // Type scale is per-format: the large envelope is only 78% as wide,
            // so the delivery address comes down a step or long street lines
            // wrap in the middle.
            returnFontPx: 14,
            addressFontPx: 24,
            addressIndent: '20%',
            stampTopPx: 40
        },
        large: {
            key: 'large',
            label: 'Large envelope',
            sizeLabel: '7 \u00d7 5 in',
            pageName: 'envlarge',
            widthIn: 7,
            heightIn: 5,
            inkHeightIn: 4.2,
            addressTopIn: 2.07,
            returnFontPx: 13,
            addressFontPx: 21,
            addressIndent: '18%',
            stampTopPx: 30
        }
    };

    // One envelope's markup, sized for `format`. `stampReminderHTML` is the
    // faint \ud83c\udde8\ud83c\udde6 int'l-stamp box (empty for domestic orders).
    //
    // The address is absolutely positioned at `addressTopIn` from the top edge
    // rather than pushed down by percentage spacer rows in a 100%-height table
    // (the pre-v4.44 shape), so where it lands no longer depends on how tall the
    // box is — which is what let the box shrink to `inkHeightIn`.
    function buildEnvelopeHTML(addressHTML, format, stampReminderHTML) {
        const f = format || ENVELOPE_FORMATS.standard;
        const stamp = stampReminderHTML || '';
        return `<div class="envelope envelope--${f.key}">${stamp}` +
            `<div class="envelope__return" style="font-size: ${f.returnFontPx}px;">${USER_CONFIG.returnAddress}</div>` +
            `<div class="envelope__address" style="top: ${f.addressTopIn}in; padding-left: ${f.addressIndent}; font-size: ${f.addressFontPx}px;">${addressHTML}</div>` +
            `</div>`;
    }

    // The <style> for a print job containing `formats` (an array of format
    // objects, possibly with repeats).
    //
    // A job that is all one size gets a plain unnamed `@page` — the simple,
    // long-standing path — plus `max-height: 100%`, which clamps the envelope to
    // the real printable box no matter how greedy the driver's margins are.
    // Only a genuinely mixed job reaches for CSS named pages
    // (`@page envlarge { ... }` + `page: envlarge`), which Firefox has supported
    // since 110. The unnamed rule is still emitted in that case as the fallback,
    // so on a browser that ignores named pages a mixed job comes out entirely at
    // #10 rather than at some unrelated default paper size. `max-height` is NOT
    // applied to a mixed job: percentages there resolve against the first page,
    // which would crop the large envelopes.
    function envelopePrintCSS(formats) {
        const used = [];
        (formats || []).forEach(f => { if (f && !used.some(u => u.key === f.key)) used.push(f); });
        if (used.length === 0) used.push(ENVELOPE_FORMATS.standard);

        const boxRules = used.map(f =>
            `.envelope--${f.key} { max-width: ${f.widthIn}in; height: ${f.inkHeightIn}in; }`
        ).join(' ');
        const common = `html, body { margin: 0; padding: 0; height: 100%; } ` +
            `.envelope { position: relative; width: 100%; padding: 10px; font-family: Arial; box-sizing: border-box; overflow: hidden; } ` +
            `.envelope__return { padding: 14px 0 0 18px; } ` +
            `.envelope__address { position: absolute; left: 10px; right: 10px; text-align: left; line-height: 1.3; } ` +
            `${boxRules} .envelope + .envelope { break-before: page; page-break-before: always; }`;

        if (used.length === 1) {
            const f = used[0];
            return `@page { size: ${f.widthIn}in ${f.heightIn}in; margin: 0; } ${common} .envelope { max-height: 100%; }`;
        }
        const named = used.map(f =>
            `@page ${f.pageName} { size: ${f.widthIn}in ${f.heightIn}in; margin: 0; } ` +
            `.envelope--${f.key} { page: ${f.pageName}; }`
        ).join(' ');
        const fallback = ENVELOPE_FORMATS.standard;
        return `@page { size: ${fallback.widthIn}in ${fallback.heightIn}in; margin: 0; } ${named} ${common}`;
    }

    // ===================================================================
    // LOGIC FOR THE PICK & PACK PAGE (BULK SHIPPING)
    // ===================================================================
    if (window.location.href.startsWith('https://gslblui.ebay.com') || window.location.href.startsWith('https://www.ebay.com/ship/bulk')) {
        console.log('[Tampermonkey][BOOT] Script detected bulk shipping page. Initializing startup overlay…');

        GM_addStyle('.orders-list__item { opacity: 0; transition: opacity 0.2s ease; }');

        const delay = USER_CONFIG.scriptLoadDelay;

        // Ensure external config loaded, fallback to empty objects if Gist fails
        const EXT_CONFIG = window.AltheastixConfig || {};

        const CONFIG = {
            timing: {
                sequentialTabDelay: 1000,
                pollingInterval: 2000
            },
            selectors: {
                ordersContainer: '.card.select-service', orderItem: '.orders-list__item', buttonList: '.button-list', header: '.site-header', headerTop: '.site-header__top', headerBottom: '.site-header__bottom', headerBottomH1: '.site-header__bottom h1', headerLogo: '.site-header__top .ebay-logo', bulkLabelsAppCard: '#bulk-labels-app .card.select-service', combineOrdersButton: '.service-actions__combine-all', tcellItem: '.tcell__item', tcellTransaction: '.tcell__transaction', buyerCell: '.tcell__buyer', itemImage: '.item__image img', itemDescription: '.item__description', itemDetailsContainer: '[class*="item__details"]', checkbox: '.checkbox__control', addressActions: '.piped-links.address__actions', orderIdContainer: '.unique_order_id_container', buyerPaidService: '.buyer-paid-service', reviseLink: 'a[href*="revise"]', uniqueOrderIdLink: '.unique-order-id a', pageFooter: 'footer', removableNotices: '.section-notice--attention, .section-notice__main, .page-announcement, .section-notice, .section-notice--information', groupingSummary: '.grouping_summary', serviceActions: '.service-actions', ordersFilters: '.orders-filters', batchSelect: '.batch-select', selectAllCheckbox: '#select-all, [data-testid="bulk-order-filters-toggle-all"]', sortOrderSelector: '.sort-order-selector', listboxButtonForm: '.listbox-button .btn.btn--form', listboxIcon: '.listbox-button .btn.btn--form .icon', listboxDropdown: '.listbox-button .listbox-button__listbox', listboxOption: '.listbox-button .listbox-button__option', listboxSelectedIcon: '.listbox-button__option[aria-selected="true"] .icon--tick-small', skuPanelTitle: '#SKUListContainer h2.sku-title', skuPanelToggles: '.sku-toggles', gridGroup: '.grid__group'
            },
            ids: {
                copyAddressButton: 'copyAddressButton', editAddressButton: 'editAddressButton', createTemplateButton: 'createTemplateButton', printEnvelopeHTML: 'HTMLEnvelopeToPrint', printAllEnvelopesButton: 'printAllEnvelopesButton', skuPanelContainer: 'SKUListContainer', skuList: 'SKUsToPackContainer', skuContentWrapper: 'sku-content-wrapper'
            },
            classNames: {
                addressContainer: 'en-US', editAddressBtn: 'edit-address-btn', cancelAddressBtn: 'cancel-address-btn', copyAddressBtn: 'copy-address-btn', addressEditInput: 'address-edit-input', cancelWrapper: 'cancel-wrapper', addressFullname: 'print__address__fullname', itemContainer: 'item', shippingInfoBlock: 'shipping-info-block', buyerNoteCallout: 'buyer-note-callout', quantityMulti: 'quantity-multi', markAsShippedBtn: 'mark-as-shipped-btn', isEditingAddress: 'is-editing-address', highlightManila: 'order-highlight-manila', highlightLg: 'order-highlight-lg', highlightMultiItem: 'order-highlight-multi-item', borderLg: 'order-border-lg', borderManila: 'order-border-manila', highlightYellow: 'highlight-yellow', skuItem: 'sku-item', skuTrackingMark: 'sku-tracking-mark', skuGroupSeparator: 'sku-group-separator', skuLg: 'sku-lg', skuManila: 'sku-manila', skuMultiQty: 'sku-multi-qty', multiItemSkuOrder: 'order-multi-item', darkModeSwitch: 'dark-mode-switch', darkModeSlider: 'slider', zoomOverlay: 'zoomed-image-overlay', zoomContainer: 'zoomed-image-container', zoomImage: 'zoomed-image', zoomCloseButton: 'close-zoom-button',
                printEnvelopeBtn: 'print-envelope-btn', envPrintRow: 'env-print-row', envReprintPill: 'env-reprint-pill', envPrintNoteFresh: 'env-print-note-fresh', markAsShippedWaiting: 'waiting-confirmation', orderShipped: 'shipped-state', shippedLabel: 'shipped-label', orderPendingShipment: 'order-pending-shipment', pendingOverlay: 'pending-overlay', pendingOverlayContent: 'pending-overlay-content', processingIcon: 'processing-icon', skuShipped: 'sku-shipped', addTrackingLink: 'add-tracking-link', trackingLinkSubmitted: 'tracking-link-submitted', reviseLink: 'revise-link', addNoteLink: 'add-note-link', noteLinkSubmitted: 'note-link-submitted',
                orderShipFailed: 'ship-failed-state', shipFailedBanner: 'ship-failed-banner', shipQueuedBadge: 'ship-queued-badge', shipSelectedBtn: 'ship-selected-btn',
                msgFailedPill: 'msg-failed-pill',
                msgSentPill: 'msg-sent-pill',
                orderWatchPill: 'order-watch-pill', orderWatchPillAction: 'order-watch-pill-action',
                orderWatchStatus: 'order-watch-status', orderWatchStatusLabel: 'order-watch-status-label', orderWatchStatusAction: 'order-watch-status-action', orderWatchStatusWarn: 'order-watch-status-warn',
                messageContainer: 'message-container', cannedMessageSelect: 'canned-message-select', sendCannedMessageBtn: 'send-canned-message-btn', buyLabelLink: 'buy-label-link',
                batchSelectBtn: 'batch-select-btn', selectBatchBtnDisabled: 'select-batch-btn-disabled',
                addrWarningBadge: 'addr-warning-badge', addrWarningTooltip: 'addr-warning-tooltip',
                addrOkBadge: 'addr-ok-badge', addrOkTooltip: 'addr-ok-tooltip', fixAddressBtn: 'fix-address-btn', useUspsBtn: 'use-usps-btn'
            },
            localStorageKeys: {
                darkMode: 'darkModeEnabled'
            },
            urls: {
                revisePrefix: "https://www.ebay.com/sl/list?mode=ReviseItem&itemId="
            },
            data: {
            },
            styles: {},

            // --- EXTERNAL CONFIGURATION LOADED FROM GIST ---
            // Fallback provided in case of load failure
            messageTemplates: EXT_CONFIG.messageTemplates || { thankYouDrafts: ["Error loading templates from Gist."] },
            manualMessageDrafts: {
                'canned1': "Hi {BUYER_FIRST}. Thanks for your order. Wanted to let you know that due to sudden high demand we ran out of these {STICKER_NAME} stickers, so your order won't ship until roughly {ARRIVAL_DATE}.\n\nIf you can wait, thanks a lot for it — we'll toss in a {SURPRISE_STICKER} sticker as a gift for the hassle, and we'll ship ASAP and personally let you know the moment it goes out. If you're not cool with waiting, we can issue a refund, no questions asked. Either way, just let us know.\n\nThanks a lot for your patience and apologies! These stickers have been a whole hit.\n\nA.\n\nP.S. eBay may auto-send you a shipping notice before the sticker actually leaves — feel free to ignore it. Ours is the one that counts.",
                'canned3': "Hi {BUYER_FIRST}. Thanks for your order. Wanted to let you know that due to sudden high demand we ran out of these {STICKER_NAME} stickers, so your order won't ship until roughly {ARRIVAL_DATE}.\n\nIf you can wait, thanks a lot for it — we'll ship ASAP and personally let you know the moment it goes out. If you're not cool with waiting, we can issue a refund, no questions asked. Either way, just let us know.\n\nThanks a lot for your patience and apologies! These stickers have been a whole hit.\n\nA.\n\nP.S. eBay may auto-send you a shipping notice before the sticker actually leaves — feel free to ignore it. Ours is the one that counts.",
                'canned4': "Hi {BUYER_FIRST}. Thanks for your interest in the {STICKER_NAME} sticker order. Just a note that this item is a pre-order and will ship by {SHIPPING_DATE} (although it may come a bit earlier, depending on our supplier). Please disregard any automated eBay message stating that your item has shipped. We will personally contact you as soon as it's on its way.\n\nIf you think you cannot wait, we can issue a refund. No questions asked.\n\nThanks a lot for your patience! You will 100% love your sticker,\n\nA."
            },
            deliveryNotes: EXT_CONFIG.deliveryNotes || {
                canada: 'Orders to Canada may take several weeks to arrive, so please be patient.',
                usualPlural: 'They usually arrive within 5–7 business days',
                usualSingular: 'It usually arrives within 5–7 business days',
                patienceVariants: ['thanks for your patience.']
            },
            quotes: EXT_CONFIG.quotes || {},
            quoteKeywords: EXT_CONFIG.quoteKeywords || {}
        };

        // If config didn't load, alert the user in console
        if (!window.AltheastixConfig) {
            console.error('[Tampermonkey] CRITICAL: External config file failed to load. Templates and quotes will be missing.');
        }

        let scriptHasRun = false;
        let fallbackTimer = null;
        let observer = null;
        let countdownInterval = null;
        let radicalStyleElement = null;

        // --- Startup Overlay & Timer ---
        const blurOverlay = document.createElement('div');
        blurOverlay.id = 'tampermonkey-blur-overlay';
        blurOverlay.style.cssText = `position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background-color: rgba(0, 0, 0, 0.5); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); z-index: 9998; opacity: 1; transition: opacity 0.5s ease-in-out;`;
        document.body.appendChild(blurOverlay);
        const timerElement = document.createElement('div');
        timerElement.id = 'tampermonkey-countdown-timer';
        timerElement.style.cssText = `position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); padding: 20px 25px; background-color: #272C34; color: white; border-radius: 10px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 24px; font-weight: bold; z-index: 9999; box-shadow: 0 5px 15px rgba(0,0,0,0.3); display: flex; flex-direction: column; align-items: center; gap: 15px; opacity: 1; transition: opacity 0.5s ease-in-out;`;
        const timerTextSpan = document.createElement('span');
        timerElement.appendChild(timerTextSpan);
        const forceRunButton = document.createElement('a');
        forceRunButton.textContent = 'Run Now';
        forceRunButton.style.cssText = `color: #9BF6FF; text-decoration: underline; cursor: pointer; font-weight: normal; font-size: 18px;`;
        forceRunButton.addEventListener('click', () => {
            console.log('[Tampermonkey][BOOT] Manual Run Now clicked by user. Forcing execution.');
            executeMainScript();
        });
        timerElement.appendChild(forceRunButton);
        document.body.appendChild(timerElement);
        const endTime = Date.now() + delay;
        function updateTimerDisplay() {
            if (scriptHasRun) { clearInterval(countdownInterval); return; }
            const remainingTime = endTime - Date.now();
            if (remainingTime <= 0) executeMainScript();
            else timerTextSpan.textContent = `Script loads in ${(remainingTime / 1000).toFixed(2)}s`;
        }
        countdownInterval = setInterval(updateTimerDisplay, 10);

        // --- Radical Styles ---
        function getRadicalStyles(isDarkMode) {
            return `
                :root {
                    --color-neutral-800: #8c8c8c !important;
                }
                body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-variant-numeric: tabular-nums; background-color: ${isDarkMode ? '#1a1a1a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                ${CONFIG.selectors.groupingSummary}, .tag--combined { display: none !important; }
                .service-actions__wrapper.sticky.sticky-full-width { display: none !important; }
                .tcell__delivery-service-type, .tcell__proof-of-delivery, .tcell__price-status { display: none !important; }
                .service-actions__pay { display: none !important; }
                [data-testid="customs-form-acknowledgement"] { display: none !important; }
                #${CONFIG.ids.skuPanelContainer} { position: fixed; top: 110px; width: 360px; max-height: calc(100vh - 130px); overflow-y: auto; z-index: 1000; background: ${isDarkMode ? '#2a2a2a' : '#fdfdfd'}; padding: 0; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); border: 1px solid ${isDarkMode ? '#444' : '#ddd'}; transition: top 0.3s ease-in-out; }
                #altheastix-config-container { position: fixed; width: 360px; z-index: 1000; background: ${isDarkMode ? '#2a2a2a' : '#fdfdfd'}; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); border: 1px solid ${isDarkMode ? '#444' : '#ddd'}; transition: top 0.3s ease-in-out; }
                ${CONFIG.selectors.skuPanelTitle} { position: sticky; top: 0; background: ${isDarkMode ? '#333' : '#f5f5f5'}; z-index: 1; margin: 0; padding: 12px 15px; font-size: 16px; border-bottom: 1px solid ${isDarkMode ? '#444' : '#ddd'}; display: flex; justify-content: space-between; align-items: center; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                ${CONFIG.selectors.skuPanelToggles} { display: flex; gap: 10px; align-items: center; }
                /* Every rule below is anchored on the panel id on purpose.
                   eBay's own stylesheet reaches into this panel, and the pill
                   used to be an <a href="<this page>"> — a permanently
                   "visited" link, which :visited repainted magenta no matter
                   what colour this file asked for. It is a div now, and these
                   selectors outrank anything eBay sets on bare elements. */
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchPill} { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 8px 12px 2px; padding: 9px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; line-height: 1.3; text-decoration: none; cursor: pointer; background: ${isDarkMode ? '#1d3550' : '#f0f6ff'}; color: ${isDarkMode ? '#dbeaff' : '#16457f'}; border: 1px solid ${isDarkMode ? '#35618f' : '#bcd7f7'}; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchPill}:hover { background: ${isDarkMode ? '#244267' : '#e2eeff'}; border-color: ${isDarkMode ? '#4478ac' : '#9dc3ef'}; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchPill} span { color: inherit; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchPillAction} { text-decoration: underline; font-weight: 700; white-space: nowrap; color: ${isDarkMode ? '#a9cdff' : '#1462be'} !important; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchStatus} { display: flex; align-items: center; gap: 5px; margin: 4px 14px 9px; font-size: 11px; line-height: 1.4; color: ${isDarkMode ? '#7a7a7a' : '#a0a0a0'}; user-select: none; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchStatus} span { color: inherit; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchStatus}.${CONFIG.classNames.orderWatchStatusWarn} { color: ${isDarkMode ? '#d99e3c' : '#9a6a08'}; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchStatusAction} { cursor: pointer; text-decoration: underline; }
                #${CONFIG.ids.skuPanelContainer} .${CONFIG.classNames.orderWatchStatusAction}:hover { color: ${isDarkMode ? '#e8e8e8' : '#333'} !important; }
                .${CONFIG.classNames.darkModeSwitch} { position: relative; display: inline-block; width: 40px; height: 20px; }
                .${CONFIG.classNames.darkModeSwitch} input { opacity: 0; width: 0; height: 0; }
                .${CONFIG.classNames.darkModeSlider} { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: ${isDarkMode ? '#555' : '#ccc'}; transition: .4s; border-radius: 20px; }
                .${CONFIG.classNames.darkModeSlider}:before { position: absolute; content: ""; height: 16px; width: 16px; left: 2px; bottom: 2px; background-color: white; transition: .4s; border-radius: 50%; }
                input:checked + .${CONFIG.classNames.darkModeSlider} { background-color: #3665f3; }
                input:checked + .${CONFIG.classNames.darkModeSlider}:before { transform: translateX(20px); }
                #${CONFIG.ids.skuContentWrapper} { padding: 10px 15px; }
                #${CONFIG.ids.skuList} { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
                .${CONFIG.classNames.skuItem} { padding: 4px 8px; border-radius: 4px; font-size: 14px; background-color: ${isDarkMode ? '#3a3a3a' : '#f0f0f0'}; border: 1px solid ${isDarkMode ? '#555' : '#ddd'}; line-height: 1.4; white-space: nowrap; text-decoration: none; color: ${isDarkMode ? '#e0e0e0' : 'inherit'}; cursor: pointer; transition: all 0.2s ease-in-out; }
                /* v5.13: hovering a pill fades every pill from other orders */
                #${CONFIG.ids.skuList}.pp-order-focus .${CONFIG.classNames.skuItem}:not(.pp-focus-match) { opacity: 0.18; }
                #${CONFIG.ids.skuList}.pp-order-focus .${CONFIG.classNames.skuItem}.pp-focus-match { opacity: 1; border-color: ${isDarkMode ? '#9BF6FF' : '#0070d2'} !important; box-shadow: 0 0 8px ${isDarkMode ? '#9BF6FF' : '#0070d2'}; } /* v5.15: a single-order pill is plain grey, so it needs the glow to stand out */
                .sku-highlight-hover { transform: scale(1.05); border-color: ${isDarkMode ? '#9BF6FF' : '#0070d2'}; box-shadow: 0 0 8px ${isDarkMode ? '#9BF6FF' : '#0070d2'}; }
                .${CONFIG.classNames.skuShipped}, .sku-shipped { opacity: 0.5 !important; }
                .${CONFIG.classNames.skuGroupSeparator} { flex-basis: 100%; height: 0; margin-top: 8px; border-top: 1px solid ${isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}; margin-bottom: 2px; }
                ${CONFIG.selectors.serviceActions} { margin-left: 400px; }
                ${CONFIG.selectors.bulkLabelsAppCard} { margin-left: 400px; border: 0px solid #777; }
                ${CONFIG.selectors.ordersFilters} { margin-left: 0; margin-bottom: 12px; width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 10px 0; background: ${isDarkMode ? '#2a2a2a' : '#fff'}; border: 1px solid #555; border-radius: 12px; }
                #altheastix-address-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin-bottom: 10px; padding: 6px 14px; border-radius: 8px; font-size: 12px; line-height: 1.5; background: ${isDarkMode ? 'rgba(255,179,71,0.1)' : '#fef3c7'}; border: 1px solid ${isDarkMode ? '#c97d20' : '#f59e0b'}; color: ${isDarkMode ? '#FFD580' : '#78350f'}; }
                #altheastix-scroll-top-btn { position: fixed; bottom: 20px; width: 34px; height: 34px; border-radius: 50%; border: 1px solid ${isDarkMode ? '#555' : '#ccc'}; background: ${isDarkMode ? '#333' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#444'}; font-size: 16px; line-height: 1; cursor: pointer; z-index: 1001; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.2); opacity: 0; pointer-events: none; transition: opacity 0.2s ease, background 0.15s ease; }
                #altheastix-scroll-top-btn.visible { opacity: 1; pointer-events: auto; }
                #altheastix-scroll-top-btn:hover { background: ${isDarkMode ? '#444' : '#f0f0f0'}; }
                ${CONFIG.selectors.batchSelect} { padding-left: 12px !important; flex-shrink: 0; }
                ${CONFIG.selectors.buttonList} ul { display: flex; gap: 10px; list-style: none; padding: 0; margin: 0; align-items: center; }
                ${CONFIG.selectors.buttonList} li { margin: 0; }
                ${CONFIG.selectors.sortOrderSelector} { flex-shrink: 0; }
                ${CONFIG.selectors.sortOrderSelector} .listbox-button .btn--form { margin-right: 12px; }
                .listbox-button .btn--form {
                    background-color: ${isDarkMode ? '#333' : '#fff'} !important;
                    color: ${isDarkMode ? '#f0f0f0' : '#000'} !important;
                    border: 1px solid ${isDarkMode ? '#555' : '#ccc'};
                    border-radius: 6px;
                    transition: background-color 0.2s, border-color 0.2s;
                }
                .listbox-button .btn--form:hover {
                    background-color: ${isDarkMode ? '#444' : '#f0f0f0'} !important;
                    border-color: ${isDarkMode ? '#777' : '#aaa'};
                }
                .listbox-button .icon {
                    fill: ${isDarkMode ? '#f0f0f0' : '#000'};
                }
                .listbox-button__listbox {
                    background-color: ${isDarkMode ? '#2c2c2c' : '#fff'};
                    border: 1px solid ${isDarkMode ? '#555' : '#ccc'};
                    border-radius: 6px;
                    box-shadow: 0 4px 8px rgba(0,0,0,0.2);
                }
                div.listbox-button__option[role="option"] {
                    background-color: ${isDarkMode ? '#2c2c2c' : '#fff'} !important;
                    color: ${isDarkMode ? '#f0f0f0' : '#333'} !important;
                    padding: 8px 12px;
                    transition: background-color 0.2s;
                    border-bottom: 1px solid ${isDarkMode ? '#444' : '#eee'};
                }
                .listbox-button__option:last-child {
                    border-bottom: none;
                }
                div.listbox-button__option[role="option"]:hover {
                    background-color: ${isDarkMode ? '#3665f3' : '#e5f0ff'} !important;
                    color: ${isDarkMode ? '#fff' : '#000'} !important;
                }
                .listbox-button__option[aria-selected="true"] {
                    background-color: ${isDarkMode ? '#1e2a4c' : '#f0f5ff'} !important;
                    font-weight: bold;
                    color: ${isDarkMode ? '#99ccff' : '#003087'} !important;
                }
                .listbox-button__option[aria-selected="true"] .icon--tick-small {
                    fill: ${isDarkMode ? '#99ccff' : '#003087'};
                }
                .listbox-button__option .icon--tick-small {
                    fill: transparent;
                }
                ${CONFIG.selectors.orderItem} { position: relative; background: ${isDarkMode ? '#2a2a2a' : '#fff'}; border-radius: 12px; border: 1px solid ${isDarkMode ? '#555' : '#ddd'}; box-shadow: 0 2px 8px rgba(0,0,0,0.08); margin-bottom: 12px; padding: 12px; transition: all 0.3s ease; }
                ${CONFIG.selectors.orderItem}.order-combined { }
                ${CONFIG.selectors.gridGroup} { display: flex; align-items: flex-start; }
                ${CONFIG.selectors.tcellItem} { display: flex; flex-direction: column; flex-grow: 1; min-width: 0; }
                .${CONFIG.classNames.addressFullname} { font-weight: bold; }
                ${CONFIG.selectors.buyerCell} { width: 235px !important; flex: 0 0 235px; box-sizing: border-box; min-width: 0; border: 1px solid ${isDarkMode ? '#555' : '#e0e0e0'}; border-radius: 8px; padding: .5rem !important; background-color: ${isDarkMode ? '#333' : '#fff'}; box-shadow: 0 2px 4px rgba(0,0,0,0.05); font-size: 11pt; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                .${CONFIG.classNames.shippingInfoBlock} { margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid ${isDarkMode ? '#444' : '#eee'}; }
                .${CONFIG.classNames.shippingInfoBlock} p { margin: 0; font-size: 13px; color: ${isDarkMode ? '#b0b0b0' : '#555'}; white-space: normal; word-break: break-word; overflow-wrap: anywhere; text-decoration: none; }
                .${CONFIG.classNames.shippingInfoBlock} p a:not(.${CONFIG.classNames.addTrackingLink}):not(.${CONFIG.classNames.addNoteLink}) { text-decoration: underline; }
                .${CONFIG.classNames.shippingInfoBlock} span { vertical-align: top; }
                /* A SKU filled in from the listing (v5.01): the order itself carries none. */
                li.pp-sku-filled::after { content: ' *'; font-weight: 400; opacity: 0.55; }
                span.pp-sep { display: inline-block; margin: 0 8px; color: ${isDarkMode ? '#777' : '#aaa'}; }
                /* eBay's span around the order links carries its own 8px right margin, which made the
                   gap before the pipe 16px against 8px after it (seen live, v4.94). */
                .${CONFIG.classNames.shippingInfoBlock} p > .combined-ids > span:last-child { margin-right: 0 !important; }
                .pp-buyer { color: ${isDarkMode ? '#5f6368' : '#bbb'}; margin: 0 6px; white-space: nowrap; font-weight: 400 !important; }
                .pp-buyer a { color: ${isDarkMode ? '#a8b4c4' : '#4a5a6e'} !important; font-weight: 400 !important; font-size: 0.9em; text-decoration: none !important; margin: 0 4px; }
                .pp-buyer a:hover { text-decoration: underline !important; }
                .pp-buyer-icon { margin-right: 3px; font-size: 0.95em; }
                .pp-earn { font-weight: 700; color: ${isDarkMode ? '#7ee2a8' : '#137333'}; cursor: help; }
                .pp-earn.pp-earn-wait { font-weight: 400; color: ${isDarkMode ? '#888' : '#999'}; }
                .pp-earn.pp-earn-loss { color: ${isDarkMode ? '#ff8a80' : '#c5221f'}; }
                span.pp-spin { display: inline-block; width: 9px; height: 9px; margin: 0 5px 0 3px; box-sizing: border-box; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; vertical-align: -1px; animation: pp-rot 0.8s linear infinite; }
                span.pp-dots::after { content: '...'; display: inline-block; width: 1.2em; text-align: left; vertical-align: bottom; clip-path: inset(0 100% 0 0); animation: pp-dots 1.2s steps(4, end) infinite; }
                span.pp-earn-wrap { white-space: nowrap; }
                strong.pp-total { white-space: nowrap; }
                @keyframes pp-rot { to { transform: rotate(360deg); } }
                @keyframes pp-dots { to { clip-path: inset(0 0 0 0); } }
                #SKUListContainer #pp-earn-total { margin-left: auto; white-space: nowrap; font-size: 11px; font-weight: 600; cursor: help; color: ${isDarkMode ? '#7ee2a8' : '#137333'}; }
                #SKUListContainer #pp-earn-total:empty { display: none; }
                #SKUListContainer #pp-earn-total.pp-earn-warn { color: ${isDarkMode ? '#d99e3c' : '#9a6a08'}; }
                #SKUListContainer #pp-earn-total a { color: inherit; text-decoration: underline; cursor: pointer; }
                .${CONFIG.classNames.shippingInfoBlock} ${CONFIG.selectors.uniqueOrderIdLink} { font-weight: bold; color: ${isDarkMode ? '#99ccff' : '#003087'}; }
                .${CONFIG.classNames.buyerNoteCallout} { display: flex; align-items: flex-start; gap: 8px; margin: -2px 0 10px; padding: 8px 12px; border-radius: 8px; border-left: 3px solid ${isDarkMode ? '#c97d20' : '#f59e0b'}; background: ${isDarkMode ? 'rgba(255,179,71,0.08)' : '#fffbeb'}; font-size: 13px; line-height: 1.45; color: ${isDarkMode ? '#FFD580' : '#78350f'}; }
                .${CONFIG.classNames.buyerNoteCallout} .buyer-note-icon { flex: 0 0 auto; font-size: 14px; line-height: 1.4; }
                .${CONFIG.classNames.buyerNoteCallout} .buyer-note-text { font-style: italic; word-break: break-word; }
                .${CONFIG.classNames.buyerNoteCallout} .buyer-note-label { font-style: normal; font-weight: 600; opacity: 0.8; margin-right: 4px; }
                .header__links a { color: ${isDarkMode ? '#b0b0b0' : '#555'}; }
                .${CONFIG.classNames.highlightManila} ${CONFIG.selectors.uniqueOrderIdLink}, .${CONFIG.classNames.highlightLg} ${CONFIG.selectors.uniqueOrderIdLink}, .${CONFIG.classNames.highlightMultiItem} ${CONFIG.selectors.uniqueOrderIdLink} { color: ${isDarkMode ? '#e0e0e0' : '#000'}; font-weight: bold; }
                .${CONFIG.classNames.itemContainer} { display: flex; align-items: center; gap: 16px; flex-grow: 1; min-width: 0; }
                .item__image { width: 130px; height: 130px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
                .item__image > div { width: 100% !important; height: 100% !important; }
                ${CONFIG.selectors.itemImage} { width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important; object-fit: contain; border-radius: 6px; cursor: zoom-in; }
                ${CONFIG.selectors.itemDescription} { flex-grow: 1; margin: 0; padding-right: 10px; min-width: 200px; max-width: 400px; word-break: break-word; font-size: larger; color: ${isDarkMode ? '#e0e0e0' : '#1a1a1a'}; }
                ${CONFIG.selectors.itemDescription} a { color: ${isDarkMode ? '#78BFFF' : '#003087'}; }
                ${CONFIG.selectors.itemDescription} a:hover { color: ${isDarkMode ? '#ADD8E6' : '#002166'}; }
                ${CONFIG.selectors.itemDetailsContainer} { flex-shrink: 0; min-width: 180px; display: flex; flex-direction: column; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                ${CONFIG.selectors.itemDetailsContainer} li { line-height: 1.3; }
                ${CONFIG.selectors.itemDetailsContainer} li:first-child { font-size: 1.5em !important; font-weight: bold; color: ${isDarkMode ? '#ffffff' : '#111'}; }
                ${CONFIG.selectors.itemDetailsContainer} li:nth-child(2) { font-size: 1em !important; font-weight: normal; color: ${isDarkMode ? '#e0e0e0' : 'black'}; }
                .${CONFIG.classNames.quantityMulti} { font-size: 1.5em !important; font-weight: bold; color: ${isDarkMode ? '#FFA500' : '#B45309'} !important; }
                /* Compact rows for orders with 3+ items (v4.90, Javier). One line per item: small
                   thumbnail (still click-to-zoom), SKU, quantity, the rest small, title cut to one
                   line. An 11-item card went from 1,793px to about 750px. eBay's inner wrappers
                   have scrambled class names, so they are targeted by position, not by name. */
                /* Without these, eBay's details wrapper (flex 1 1 100%) grew to the longest one-line
                   title and pushed the buyer box 24px past the card's right edge (seen live, v4.90). */
                ${CONFIG.selectors.orderItem}.pp-compact .orders-list__item__details { flex: 1 1 0 !important; min-width: 0 !important; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.tcellItem} { overflow: hidden; }
                ${CONFIG.selectors.orderItem}.pp-compact .item { padding: 3px 0 !important; margin: 0 !important; border-bottom: 1px solid rgba(128,128,128,.18); }
                ${CONFIG.selectors.orderItem}.pp-compact .item.pp-last-item { border-bottom: 0; }
                ${CONFIG.selectors.orderItem}.pp-compact .item > div, ${CONFIG.selectors.orderItem}.pp-compact .item > div > div { padding: 0 !important; margin: 0 !important; display: flex; align-items: center; gap: 12px; width: 100%; }
                ${CONFIG.selectors.orderItem}.pp-compact .item__image { width: 63px !important; height: 63px !important; } /* 42px until v5.03 (Javier: too small to read while picking) */
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDescription} { display: flex !important; flex-direction: column !important; align-items: stretch; justify-content: center; gap: 4px; /* two lines since v5.09; title first since v5.17, as on single-item cards */ max-width: none !important; min-width: 0 !important; font-size: 13px !important; padding: 0 !important; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDescription} h2 { order: 1; flex: 0 0 auto; width: 100%; min-width: 0; margin: 0 !important; white-space: nowrap; display: flex !important; align-items: center; gap: 6px; font-size: 12px !important; font-weight: normal; }
                /* v5.11: only the title is cut short, so the revise pill stays visible on every row */
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDescription} h2 > a:not(.${CONFIG.classNames.reviseLink}) { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDescription} h2 > .${CONFIG.classNames.reviseLink} { flex: 0 0 auto; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} { order: 2; flex-direction: row !important; align-items: baseline; gap: 10px; min-width: 0 !important; flex-shrink: 0; margin: 0; padding: 0; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} li { white-space: nowrap; font-size: 12px !important; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} li:empty { display: none; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} li[data-pp-price] { font-size: 0 !important; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} li[data-pp-price]::after { content: attr(data-pp-price); font-size: 12px; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} li:first-child { font-size: 17px !important; min-width: 120px; }
                ${CONFIG.selectors.orderItem}.pp-compact ${CONFIG.selectors.itemDetailsContainer} li.${CONFIG.classNames.quantityMulti} { font-size: 15px !important; }
                .${CONFIG.classNames.reviseLink} {
                    display: inline-block;
                    margin-left: 3px;
                    padding: 1px 4px;
                    border-radius: 10px;
                    font-size: 10px;
                    font-weight: bold;
                    text-decoration: none;
                    background-color: ${isDarkMode ? '#2C3B5E' : '#E6F0FF'};
                    color: ${isDarkMode ? '#99ccff' : '#3665f3'} !important;
                    border: 1px solid ${isDarkMode ? '#4D6A9F' : '#B3D1FF'};
                    transition: all 0.2s ease;
                    vertical-align: middle;
                }
                .${CONFIG.classNames.reviseLink}:hover {
                    text-decoration: none !important;
                    background-color: ${isDarkMode ? '#4D6A9F' : '#D1E4FF'};
                }
                ${CONFIG.selectors.tcellItem} > span { display: flex; flex-direction: column; gap: 12px; }
                ${CONFIG.selectors.addressActions} { margin-top: 8px; }
                ${CONFIG.selectors.addressActions} button, ${CONFIG.selectors.addressActions} .fake-link { color: ${isDarkMode ? '#66b3ff' : '#3665f3'}; font-size: 14px; text-decoration: none; }
                ${CONFIG.selectors.addressActions} button:hover, ${CONFIG.selectors.addressActions} .fake-link:hover { text-decoration: underline; }
                button.fake-link {
                    color: ${isDarkMode ? '#66b3ff' : '#3665f3'} !important;
                    text-decoration: none;
                    background: none;
                    border: none;
                    padding: 0;
                    font: inherit;
                    cursor: pointer;
                    text-align: left;
                }
                .${CONFIG.classNames.addressEditInput} { display: block; width: 95%; padding: 4px 6px; margin-bottom: 4px; border-radius: 4px; border: 1px solid ${isDarkMode ? '#777' : '#ccc'}; background-color: ${isDarkMode ? '#2a2a2a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                .${CONFIG.classNames.addrWarningBadge} { position: relative; display: inline; margin-left: 5px; font-size: 12px; color: ${isDarkMode ? '#FFB347' : '#B45309'}; cursor: help; user-select: none; }
                .${CONFIG.classNames.addrWarningTooltip} { display: none; position: absolute; left: 0; top: 1.5em; min-width: 220px; max-width: 320px; background: ${isDarkMode ? '#2a2a2a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#333'}; border: 1px solid ${isDarkMode ? '#FFB347' : '#B45309'}; border-radius: 5px; padding: 6px 10px; font-size: 11px; line-height: 1.5; white-space: normal; z-index: 999; box-shadow: 0 2px 8px rgba(0,0,0,0.25); pointer-events: none; }
                .${CONFIG.classNames.addrWarningBadge}:hover .${CONFIG.classNames.addrWarningTooltip} { display: block; }
                .${CONFIG.classNames.addrOkBadge} { position: relative; display: inline; margin-left: 5px; font-size: 12px; color: ${isDarkMode ? '#6fcf6f' : '#2a7a2a'}; cursor: help; user-select: none; }
                .${CONFIG.classNames.addrOkTooltip} { display: none; position: absolute; left: 0; top: 1.5em; min-width: 160px; background: ${isDarkMode ? '#2a2a2a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#333'}; border: 1px solid ${isDarkMode ? '#6fcf6f' : '#2a7a2a'}; border-radius: 5px; padding: 6px 10px; font-size: 11px; line-height: 1.5; white-space: normal; z-index: 999; box-shadow: 0 2px 8px rgba(0,0,0,0.25); pointer-events: none; }
                .${CONFIG.classNames.addrOkBadge}:hover .${CONFIG.classNames.addrOkTooltip} { display: block; }
                ${CONFIG.selectors.pageFooter} { background-color: ${isDarkMode ? '#2a2a2a' : '#f5f5f5'}; color: ${isDarkMode ? '#e0e0e0' : '#555'}; margin-top: 0 !important; }
                ${CONFIG.selectors.pageFooter} a { color: ${isDarkMode ? '#66b3ff' : '#3665f3'} !important; text-decoration: none; }
                ${CONFIG.selectors.pageFooter} a:hover { text-decoration: underline; }
                .footer-label { background-color: ${isDarkMode ? '#2a2a2a' : '#fff'} !important; color: ${isDarkMode ? '#e0e0e0' : '#555'} !important; }
                .${CONFIG.classNames.highlightManila} { background-color: ${isDarkMode ? '#4a3f2a' : '#FFF8E1'}; }
                .${CONFIG.classNames.highlightLg} { background-color: ${isDarkMode ? '#2a3f4a' : '#E1F5FE'}; }
                /* v5.16 (Javier): no green background on multi-SKU cards. The class stays for the filters and the SKU sort. */
                .${CONFIG.classNames.borderLg} { border: 2px solid #ffffb1 !important; }
                .${CONFIG.classNames.borderManila} { border: 3px solid orange !important; }
                .${CONFIG.classNames.highlightManila} .unique-order-id a, .${CONFIG.classNames.highlightLg} .unique-order-id a, .${CONFIG.classNames.highlightMultiItem} .unique-order-id a, .${CONFIG.classNames.highlightMultiItem} .unique-order-ids a { color: ${isDarkMode ? '#78BFFF' : '#000'}; }
                .${CONFIG.classNames.highlightManila} .unique-order-id a:hover, .${CONFIG.classNames.highlightLg} .unique-order-id a:hover, .${CONFIG.classNames.highlightMultiItem} .unique-order-id a:hover { color: ${isDarkMode ? '#99ccff' : '#333'}; }
                .${CONFIG.classNames.highlightMultiItem} .unique-order-ids { margin-right: 0; }
                .${CONFIG.classNames.skuItem}.${CONFIG.classNames.multiItemSkuOrder} { background-color: ${isDarkMode ? '#2a4a3f' : '#E8F5E9'}; font-weight: bold; }
                .${CONFIG.classNames.skuItem}.${CONFIG.classNames.skuLg} { background-color: ${isDarkMode ? '#2a3f4a' : '#B3E5FC'}; font-weight: bold; border: 2px solid #ffffb1 !important; }
                .${CONFIG.classNames.skuItem}.${CONFIG.classNames.skuManila} { background-color: ${isDarkMode ? '#4a3f2a' : '#FFD54F'}; font-weight: bold; border: 3px solid orange !important; }
                .${CONFIG.classNames.skuItem}.${CONFIG.classNames.skuMultiQty} { background-color: ${isDarkMode ? '#2e2a1e' : '#FAF3E0'}; color: ${isDarkMode ? '#e8b04a' : '#6b4700'} !important; border: 1px solid ${isDarkMode ? '#7a5c28' : '#c8a060'} !important; }
                /* Ships-with-tracking marker. Same #ffd54f as the yellow
                   "Total:" pill on the order card, so the two read as one
                   signal. Own colour rule so it survives the pill-level
                   colour overrides (multi-qty's !important, the inline
                   dark-mode colour on multi-item pills). */
                /* The halo is load-bearing, not decoration: a light-mode manila
                   pill's fill IS #FFD54F, so the bare glyph measures 1.0:1
                   against its own background and vanishes. Fill stays exactly
                   #ffd54f; the 1.5px dark halo does the separating. */
                .${CONFIG.classNames.skuItem} .${CONFIG.classNames.skuTrackingMark} { color: #ffd54f !important; font-weight: 900; margin-left: 2px; text-shadow: 0 0 1.5px rgba(0, 0, 0, 0.9); }
                /* Yellow * is unreadable on a pastel order colour: dark there (v5.22). */
                .${CONFIG.classNames.skuItem}.sku-order-colored .${CONFIG.classNames.skuTrackingMark} { color: #111 !important; text-shadow: none; }
                .${CONFIG.classNames.highlightYellow} { color: #111; background-color: #ffffb1; padding: 1px 2px; border-radius: 2px; }
                .${CONFIG.classNames.zoomOverlay} { position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.7); z-index: 10000; display: flex; justify-content: center; align-items: center; }
                .${CONFIG.classNames.zoomContainer} { max-width: 80%; max-height: 80%; position: relative; }
                .${CONFIG.classNames.zoomImage} { max-width: 100%; max-height: 100%; object-fit: contain; }
                .${CONFIG.classNames.zoomCloseButton} { position: absolute; top: -20px; right: -20px; background: ${isDarkMode ? '#3a3a3a' : 'white'}; border: none; border-radius: 50%; width: 30px; height: 30px; cursor: pointer; font-size: 16px; display: flex; align-items: center; justify-content: center; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                #${CONFIG.ids.printAllEnvelopesButton} { background: ${isDarkMode ? '#3a3a3a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#272C34'}; border: 2px solid ${isDarkMode ? '#555' : '#DAE3F3'}; }
                #${CONFIG.ids.printAllEnvelopesButton}:hover { box-shadow: 0 2px 2px rgba(255,255,255,0.12); }
                ${CONFIG.selectors.headerBottom} { display: flex; align-items: center; gap: 20px; padding-top: 0px; }
                ${CONFIG.selectors.header} { margin-bottom: 0; }
                /* Smaller eBay header (v4.98, Javier): it took 98px before the first order, mostly a
                   50px logo box. The logo is a CSS background, so it is resized, not replaced. The
                   orders now start ~50px higher. */
                ${CONFIG.selectors.header} { margin-top: 2px !important; padding-bottom: 0 !important; }
                ${CONFIG.selectors.headerBottom} .ebay-logo { margin: 4px 8px 4px 0 !important; height: 30px !important; width: 68px !important; background-size: auto 27px !important; background-position: left center !important; }
                ${CONFIG.selectors.headerBottom} .header__links { margin-top: 0 !important; }
                ${CONFIG.selectors.ordersContainer} { margin-bottom: 0 !important; }
                .${CONFIG.classNames.markAsShippedBtn} { display: block; width: 100%; margin-top: 10px; padding: 8px 12px; font-size: 14px; font-weight: bold; color: #fff !important; background-color: ${isDarkMode ? '#3665f3' : '#0070d2'}; border: none; border-radius: 6px; cursor: pointer; text-align: center; text-decoration: none !important; transition: background-color 0.2s ease; }
                .${CONFIG.classNames.markAsShippedBtn}:hover { background-color: ${isDarkMode ? '#5a82f5' : '#005fb8'}; text-decoration: none !important; }
                .${CONFIG.classNames.markAsShippedBtn}.${CONFIG.classNames.markAsShippedWaiting} { background-color: ${isDarkMode ? '#555' : '#ccc'}; color: ${isDarkMode ? '#aaa' : '#666'} !important; cursor: not-allowed; }
                .${CONFIG.classNames.shippedLabel} { display: block; width: 100%; margin-top: 10px; padding: 8px 12px; font-size: 14px; font-weight: bold; text-align: center; color: ${isDarkMode ? '#e0e0e0' : '#fff'}; background-color: ${isDarkMode ? '#2e7d32' : '#28a745'}; border-radius: 6px; }
                .${CONFIG.classNames.printEnvelopeBtn} {
                    display: block; width: 25%; box-sizing: border-box; text-align: center;
                    margin-top: 8px; outline: none; cursor: pointer; font-size: 14px;
                    padding: 4px 12px; line-height: 1.2; font-weight: 700; border-radius: 6px;
                    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                    transition: all 150ms ease-in-out;
                    background-color: ${isDarkMode ? '#3a3a3a' : '#fff'};
                    color: ${isDarkMode ? '#e0e0e0' : '#272C34'};
                    border: 2px solid ${isDarkMode ? '#555' : '#DAE3F3'};
                }
                .${CONFIG.classNames.printEnvelopeBtn}:hover {
                    background-color: ${isDarkMode ? '#4a4a4a' : '#f5f5f5'};
                    border-color: ${isDarkMode ? '#777' : '#c0c8d4'};
                    box-shadow: 0 2px 2px ${isDarkMode ? 'rgba(0,0,0,0.2)' : 'rgba(39, 44, 52, 0.12)'};
                }
                /* Print button and its "sent to printer" note share one row.
                   The note used to be a direct child of .tcell__item, a flex
                   column, where align-items: stretch blew it out to the full
                   card width. */
                .${CONFIG.classNames.envPrintRow} {
                    display: flex; align-items: center; gap: 12px; margin-top: 8px; min-width: 0;
                }
                .${CONFIG.classNames.envPrintRow} > .${CONFIG.classNames.printEnvelopeBtn} {
                    margin-top: 0; flex-shrink: 0;
                }
                .${CONFIG.classNames.envReprintPill} {
                    display: inline-flex; align-items: center; gap: 6px; min-width: 0;
                    font-size: 12px; font-weight: 600; line-height: 1.2;
                    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                    color: ${isDarkMode ? '#d9b36a' : '#8a6500'};
                    cursor: help;
                }
                .${CONFIG.classNames.envReprintPill}::before {
                    content: ''; flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%;
                    background: ${isDarkMode ? '#d9b36a' : '#c99a1e'};
                }
                /* Only when the note changes without a page repaint, so the
                   card visibly answers the click that just printed. */
                .${CONFIG.classNames.envReprintPill}.${CONFIG.classNames.envPrintNoteFresh} {
                    animation: altheastix-print-note-in 900ms ease-out 1;
                }
                @keyframes altheastix-print-note-in {
                    0%   { opacity: 0; transform: translateX(-4px); }
                    35%  { opacity: 1; transform: translateX(0); }
                    100% { opacity: 1; transform: translateX(0); }
                }
                @media (prefers-reduced-motion: reduce) {
                    .${CONFIG.classNames.envReprintPill}.${CONFIG.classNames.envPrintNoteFresh} { animation: none; }
                }
                /* On the Print Envelope line, to its right (v4.97, Javier: saves a line). */
                .${CONFIG.classNames.buyLabelLink} {
                    display: inline-block; margin-top: 0; flex-shrink: 0; white-space: nowrap; font-size: 13px; font-weight: 600;
                    color: ${isDarkMode ? '#5a82f5' : '#0070d2'}; text-decoration: none; cursor: pointer;
                }
                .${CONFIG.classNames.buyLabelLink}:hover { text-decoration: underline; }
                ${CONFIG.selectors.orderItem}.${CONFIG.classNames.orderShipped} { opacity: 0.8 !important; border-left: 5px solid ${isDarkMode ? '#4caf50' : '#2e7d32'}; }
                .${CONFIG.classNames.pendingOverlay} { position: absolute; top: 0; left: 0; width: 100%; height: 100%; background-color: ${isDarkMode ? 'rgba(40, 40, 40, 0.7)' : 'rgba(255, 255, 255, 0.7)'}; z-index: 10; border-radius: 12px; backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px); display: flex; align-items: center; justify-content: center; }
                .${CONFIG.classNames.pendingOverlayContent} { display: flex; flex-direction: column; align-items: center; gap: 10px; color: ${isDarkMode ? '#e0e0e0' : '#000'}; font-size: 16px; font-weight: bold; }
                .${CONFIG.classNames.processingIcon} { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; background-color: #28a745; color: white; font-size: 24px; font-weight: bold; border-radius: 50%; }
                .${CONFIG.classNames.messageContainer} { margin-top: 8px; display: flex; gap: 5px; align-items: center; }
                .${CONFIG.classNames.cannedMessageSelect} {
                    flex-grow: 1; font-size: 13px; padding: 5px; border-radius: 6px;
                    border: 1px solid ${isDarkMode ? '#555' : '#ccc'};
                    background-color: ${isDarkMode ? '#3a3a3a' : '#fff'};
                    color: ${isDarkMode ? '#e0e0e0' : '#000'};
                }
                .${CONFIG.classNames.sendCannedMessageBtn} {
                    padding: 5px 12px; font-size: 13px; font-weight: bold;
                    color: #fff !important; background-color: ${isDarkMode ? '#3665f3' : '#0070d2'};
                    border: none; border-radius: 6px; cursor: pointer; text-decoration: none !important;
                }
                .${CONFIG.classNames.sendCannedMessageBtn}:hover {
                    background-color: ${isDarkMode ? '#5a82f5' : '#005fb8'};
                }
                /* These controls are checkbox + label sibling pairs sitting as
                   direct children of .batch-select, wearing eBay's own .checkbox
                   and .field__label classes. Alignment is therefore inherited
                   rather than reconstructed — the fix that finally held after
                   three attempts at matching their baseline from the outside. */
                ${CONFIG.selectors.batchSelect} > .checkbox[data-batch-part="box"] { margin-left: 16px; cursor: pointer; }
                ${CONFIG.selectors.batchSelect} > .checkbox[data-batch-part="box"] input { pointer-events: none; }
                /* "Some but not all of this filter is selected". eBay's icon
                   markup has no indeterminate glyph, so the state is drawn as a
                   dimmed box with a dash over it. */
                ${CONFIG.selectors.batchSelect} > .checkbox[data-batch-part="box"][data-batch-state="partial"] { position: relative; opacity: 0.85; }
                ${CONFIG.selectors.batchSelect} > .checkbox[data-batch-part="box"][data-batch-state="partial"]::after {
                    content: ''; position: absolute; left: 50%; top: 50%; width: 8px; height: 2px;
                    transform: translate(-50%, -50%); border-radius: 1px; pointer-events: none;
                    background: ${isDarkMode ? '#78BFFF' : '#3665f3'};
                }
                ${CONFIG.selectors.batchSelect} > .${CONFIG.classNames.batchSelectBtn} {
                    margin-left: 6px; font-weight: 600; cursor: pointer; text-decoration: none;
                    white-space: nowrap; user-select: none; color: ${isDarkMode ? '#78BFFF' : '#3665f3'};
                }
                ${CONFIG.selectors.batchSelect} > .${CONFIG.classNames.batchSelectBtn}:hover { text-decoration: underline; }
                /* Disabled, not hidden — the bar keeps its shape and the count
                   tells you the filter is empty rather than broken. */
                ${CONFIG.selectors.batchSelect} > .checkbox[data-batch-part="box"].${CONFIG.classNames.selectBatchBtnDisabled} { cursor: default; opacity: 0.55; }
                ${CONFIG.selectors.batchSelect} > .${CONFIG.classNames.batchSelectBtn}.${CONFIG.classNames.selectBatchBtnDisabled} {
                    color: ${isDarkMode ? '#5f5f5f' : '#b0b0b0'}; cursor: default;
                }
                ${CONFIG.selectors.batchSelect} > .${CONFIG.classNames.batchSelectBtn}.${CONFIG.classNames.selectBatchBtnDisabled}:hover { text-decoration: none; }
                .${CONFIG.classNames.addTrackingLink} {
                    display: inline-block; margin-left: 5px; padding: 2px 8px; border-radius: 12px;
                    font-size: 11px; font-weight: bold; text-decoration: none;
                    background-color: ${isDarkMode ? '#5a4b2c' : '#FFEFCF'}; color: ${isDarkMode ? '#FFD54F' : '#8C5A02'};
                    border: 1px solid ${isDarkMode ? '#7a6b4c' : '#E1C591'}; transition: all 0.2s ease;
                }
                .${CONFIG.classNames.addTrackingLink}:hover {
                    background-color: ${isDarkMode ? '#7a6b4c' : '#FDECB7'}; color: ${isDarkMode ? '#FFF' : '#8C5A02'};
                }
                .${CONFIG.classNames.addTrackingLink}.${CONFIG.classNames.trackingLinkSubmitted} {
                    pointer-events: none; opacity: 0.7; background-color: ${isDarkMode ? '#4a5943' : '#dff0d8'};
                    color: ${isDarkMode ? '#a5d6a7' : '#3c763d'}; border-color: ${isDarkMode ? '#5a7051' : '#d6e9c6'};
                }
                .${CONFIG.classNames.addNoteLink} {
                    display: inline-block; margin-left: 5px; padding: 2px 8px; border-radius: 12px;
                    font-size: 11px; font-weight: bold; text-decoration: none;
                    background-color: ${isDarkMode ? '#2C3B5E' : '#E6F0FF'}; color: ${isDarkMode ? '#99ccff' : '#3665f3'};
                    border: 1px solid ${isDarkMode ? '#4D6A9F' : '#B3D1FF'}; transition: all 0.2s ease;
                }
                .${CONFIG.classNames.addNoteLink}:hover {
                    background-color: ${isDarkMode ? '#4D6A9F' : '#D1E4FF'}; color: ${isDarkMode ? '#FFF' : '#3665f3'};
                }
                .${CONFIG.classNames.addNoteLink}.${CONFIG.classNames.noteLinkSubmitted} {
                    pointer-events: none; opacity: 0.7; background-color: ${isDarkMode ? '#4a5943' : '#dff0d8'};
                    color: ${isDarkMode ? '#a5d6a7' : '#3c763d'}; border-color: ${isDarkMode ? '#5a7051' : '#d6e9c6'};
                }
                .tracking-tooltip {
                    position: absolute; z-index: 10001; background-color: ${isDarkMode ? '#3a3a3a' : '#fff'};
                    border: 1px solid ${isDarkMode ? '#555' : '#ccc'}; border-radius: 8px;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.15); padding: 12px;
                    display: flex; flex-direction: column; gap: 8px; width: 360px;
                }
                .tracking-tooltip-input {
                    padding: 6px 8px; border-radius: 4px; border: 1px solid ${isDarkMode ? '#777' : '#ccc'};
                    background-color: ${isDarkMode ? '#2a2a2a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#000'};
                    font-size: 16px; font-family: 'Courier New', Courier, monospace; letter-spacing: 2px;
                }
                .note-tooltip-input {
                    padding: 8px 10px; border-radius: 4px; border: 1px solid ${isDarkMode ? '#777' : '#ccc'};
                    background-color: ${isDarkMode ? '#2a2a2a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#000'};
                    font-size: 14px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                    line-height: 1.4;
                }
                .note-canned-response {
                    margin-bottom: 5px;
                    width: 100%;
                    padding: 4px;
                    background-color: ${isDarkMode ? '#333' : '#fff'};
                    color: ${isDarkMode ? '#f0f0f0' : '#000'};
                    border: 1px solid ${isDarkMode ? '#555' : '#ccc'};
                    border-radius: 4px;
                }
                .tracking-tooltip-submit {
                    align-self: flex-end; padding: 5px 10px; font-size: 13px; font-weight: bold;
                    color: #fff; background-color: ${isDarkMode ? '#3665f3' : '#0070d2'};
                    border: none; border-radius: 4px; cursor: pointer;
                }
                .tracking-tooltip-submit:hover {
                    background-color: ${isDarkMode ? '#5a82f5' : '#005fb8'};
                }
                .ship-tomorrow-label, .thank-you-label {
                    color: ${isDarkMode ? '#ccc' : '#333'};
                }
                .ship-when-caption { font-size: 11px; color: ${isDarkMode ? '#aaa' : '#666'}; margin-bottom: 4px; }
                .ship-when-label { font-size: 10px; color: ${isDarkMode ? '#aaa' : '#666'}; white-space: nowrap; flex: 0 0 auto; }
                .ship-when-row { display: flex; align-items: center; flex-wrap: nowrap; gap: 5px; min-width: 0; }
                .ship-when-seg { display: inline-flex; flex: 0 0 auto; max-width: 100%; border: 1px solid ${isDarkMode ? '#555' : '#ccc'}; border-radius: 999px; overflow: hidden; }
                .ship-when-btn { padding: 3px 8px; font-size: 10px; font-weight: 500; line-height: 1.2; white-space: nowrap; flex: 0 0 auto; background-color: ${isDarkMode ? '#2a2a2a' : '#fff'}; color: ${isDarkMode ? '#bbb' : '#555'}; border: none; cursor: pointer; transition: background-color 0.15s ease, color 0.15s ease; }
                .ship-when-btn + .ship-when-btn { border-left: 1px solid ${isDarkMode ? '#555' : '#ccc'}; }
                .ship-when-btn.ship-when-active { background-color: ${isDarkMode ? '#3665f3' : '#0070d2'}; color: #fff; }
                .ship-when-btn:hover:not(.ship-when-active) { background-color: ${isDarkMode ? '#3a3a3a' : '#f0f0f0'}; }
                .ship-when-preview { font-size: 10px; color: ${isDarkMode ? '#aaa' : '#666'}; white-space: nowrap; flex: 0 0 auto; }
                .is-msg-disabled { opacity: 0.45; pointer-events: none; }
                .imageupload__option { margin-top: 10px !important; }
                .canned-modal-overlay {
                    position: fixed; top: 0; left: 0; width: 100%; height: 100%;
                    background: rgba(0, 0, 0, 0.6);
                    z-index: 10001;
                    display: flex; justify-content: center; align-items: center;
                }
                .canned-modal-content {
                    background: ${isDarkMode ? '#2a2a2a' : '#fff'};
                    padding: 20px;
                    border-radius: 8px;
                    width: 400px;
                    display: flex; flex-direction: column; gap: 15px;
                    border: 1px solid ${isDarkMode ? '#555' : '#ccc'};
                }
                .canned-modal-content h3 { margin: 0 0 10px; font-size: 18px; color: ${isDarkMode ? '#e0e0e0' : '#000'}; }
                .canned-modal-input {
                    width: 100%; padding: 8px; border-radius: 4px;
                    border: 1px solid ${isDarkMode ? '#3f7a55' : '#9bcdb0'};
                    background-color: ${isDarkMode ? '#3a3a3a' : '#fff'};
                    color: ${isDarkMode ? '#5fd98a' : '#0c7a3e'};
                    font-weight: 600;
                    box-sizing: border-box;
                }
                .canned-modal-input::placeholder {
                    color: ${isDarkMode ? '#8a8a8a' : '#999'};
                    font-weight: 400;
                }
                .canned-modal-buttons {
                    display: flex; justify-content: flex-end; gap: 10px; margin-top: 10px;
                }
                .canned-modal-button {
                    padding: 8px 15px; border: none; border-radius: 6px; cursor: pointer; font-weight: bold;
                }
                .canned-modal-button.primary {
                    background-color: ${isDarkMode ? '#3665f3' : '#0070d2'};
                    color: #fff;
                }
                .canned-modal-button.secondary {
                    background-color: ${isDarkMode ? '#555' : '#ccc'};
                    color: ${isDarkMode ? '#e0e0e0' : '#000'};
                }
                .canned-modal-preview-label {
                    font-size: 11px; font-weight: bold; text-transform: uppercase;
                    letter-spacing: 0.6px; margin-bottom: -8px;
                    color: ${isDarkMode ? '#9aa0a6' : '#666'};
                }
                .canned-modal-preview {
                    white-space: pre-wrap; word-break: break-word;
                    background-color: ${isDarkMode ? '#1f1f1f' : '#f6f7f8'};
                    border: 1px dashed ${isDarkMode ? '#666' : '#bbb'};
                    border-radius: 6px;
                    padding: 10px 12px;
                    font-size: 13px; line-height: 1.45;
                    min-height: 40px; max-height: 240px; overflow-y: auto;
                    color: ${isDarkMode ? '#d0d0d0' : '#222'};
                }
                .canned-modal-token {
                    color: ${isDarkMode ? '#5fd98a' : '#0c7a3e'};
                    font-weight: 600;
                }
                .canned-modal-pill {
                    display: inline-block;
                    padding: 1px 8px; margin: 0 1px;
                    border-radius: 9px;
                    font-size: 11px; font-weight: 600; line-height: 1.5;
                    color: ${isDarkMode ? '#5fd98a' : '#0c7a3e'};
                    background-color: ${isDarkMode ? 'rgba(95,217,138,0.14)' : 'rgba(12,122,62,0.10)'};
                    border: 1px dashed ${isDarkMode ? '#3f7a55' : '#9bcdb0'};
                }
                .canned-modal-preview[contenteditable] { cursor: text; }
                .canned-modal-preview:focus {
                    outline: none;
                    border-style: solid;
                    border-color: ${isDarkMode ? '#3665f3' : '#0070d2'};
                }
                .canned-modal-preview-status {
                    text-transform: none; letter-spacing: normal; font-weight: 400;
                    color: ${isDarkMode ? '#e8b74a' : '#a15c00'};
                }
                .canned-modal-preview-status a {
                    color: inherit; text-decoration: underline; cursor: pointer;
                }

                /* --- Ship states: requested / confirmed / failed ---
                   The pending overlay used to draw a green ✔ and the words
                   "Marked as Shipped" the instant you clicked, which is
                   indistinguishable from a real confirmation. It is now an
                   amber spinner that says what it is actually doing. */
                @keyframes altheastix-spin { to { transform: rotate(360deg); } }
                /* v5.25: SKU box loading row */
                .pp-panel-loading { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 22px 14px; font-size: 13px; font-weight: 600; color: ${isDarkMode ? '#b8c4d4' : '#4b5563'}; }
                /* v5.20: card busy while the Mini API (or the demo) ships it */
                ${CONFIG.selectors.orderItem}.pp-card-busy { position: relative; }
                .pp-busy-overlay {
                    position: absolute; inset: 0; z-index: 9; border-radius: 12px;
                    display: flex; align-items: center; justify-content: center;
                    background: ${isDarkMode ? 'rgba(30,30,30,0.55)' : 'rgba(255,255,255,0.6)'};
                    backdrop-filter: blur(1.5px); -webkit-backdrop-filter: blur(1.5px);
                    cursor: progress;
                }
                .pp-busy-pill {
                    display: inline-flex; align-items: center; gap: 10px;
                    padding: 9px 16px; border-radius: 999px; font-size: 14px; font-weight: 600;
                    background: ${isDarkMode ? '#1f2937' : '#ffffff'};
                    color: ${isDarkMode ? '#e5e7eb' : '#1f2937'};
                    border: 1px solid ${isDarkMode ? '#3b82f6' : '#93c5fd'};
                    box-shadow: 0 4px 14px rgba(0,0,0,${isDarkMode ? '0.45' : '0.12'});
                }
                .pp-busy-spinner, .pp-btn-busy::before {
                    width: 16px; height: 16px; border-radius: 50%; box-sizing: border-box; flex: 0 0 auto;
                    border: 2.5px solid ${isDarkMode ? 'rgba(96,165,250,0.25)' : 'rgba(37,99,235,0.2)'};
                    border-top-color: ${isDarkMode ? '#60a5fa' : '#2563eb'};
                    animation: altheastix-spin 800ms linear infinite;
                }
                .pp-btn-busy::before {
                    content: ''; display: inline-block; width: 12px; height: 12px; margin-right: 7px;
                    vertical-align: -1px; border-color: rgba(255,255,255,0.35); border-top-color: #fff;
                }
                @media (prefers-reduced-motion: reduce) {
                    .pp-busy-spinner, .pp-btn-busy::before { animation-duration: 2.4s; }
                }
                .${CONFIG.classNames.processingIcon} {
                    background-color: ${isDarkMode ? '#b45309' : '#d97706'};
                    border: 3px solid rgba(255,255,255,0.3);
                    border-top-color: #fff;
                    font-size: 0 !important;
                    animation: altheastix-spin 900ms linear infinite;
                }
                @media (prefers-reduced-motion: reduce) {
                    .${CONFIG.classNames.processingIcon} { animation: none; }
                }
                .${CONFIG.classNames.pendingOverlay} .pending-sub {
                    font-size: 11px; font-weight: 400; opacity: 0.75;
                    font-variant-numeric: tabular-nums;
                }
                ${CONFIG.selectors.orderItem}.${CONFIG.classNames.orderShipFailed} {
                    border-left: 5px solid ${isDarkMode ? '#f87171' : '#dc2626'};
                }
                .${CONFIG.classNames.shipFailedBanner} {
                    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
                    width: 100%; margin-top: 10px; padding: 9px 12px; border-radius: 6px;
                    font-size: 13px; line-height: 1.4;
                    background: ${isDarkMode ? 'rgba(248,113,113,0.12)' : '#fef2f2'};
                    border: 1px solid ${isDarkMode ? '#7f3a3a' : '#fecaca'};
                    color: ${isDarkMode ? '#fca5a5' : '#991b1b'};
                }
                .${CONFIG.classNames.shipFailedBanner} .ship-failed-text { flex: 1 1 160px; min-width: 0; }
                .${CONFIG.classNames.shipFailedBanner} .ship-failed-why {
                    display: block; font-size: 11px; opacity: 0.8; font-weight: 400;
                }
                .${CONFIG.classNames.shipFailedBanner} button,
                .${CONFIG.classNames.shipFailedBanner} a {
                    font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 5px;
                    cursor: pointer; text-decoration: none; white-space: nowrap; border: 1px solid transparent;
                }
                .${CONFIG.classNames.shipFailedBanner} .ship-retry-btn {
                    background: ${isDarkMode ? '#b91c1c' : '#dc2626'}; color: #fff;
                }
                .${CONFIG.classNames.shipFailedBanner} .ship-retry-btn:hover {
                    background: ${isDarkMode ? '#dc2626' : '#b91c1c'};
                }
                .${CONFIG.classNames.shipFailedBanner} .ship-open-link {
                    background: transparent; color: inherit;
                    border-color: ${isDarkMode ? '#7f3a3a' : '#fecaca'};
                }
                .${CONFIG.classNames.shipFailedBanner} .ship-dismiss-btn {
                    background: transparent; color: inherit; opacity: 0.7; border: none;
                }
                .${CONFIG.classNames.shipFailedBanner} .ship-dismiss-btn:hover { opacity: 1; }
                .${CONFIG.classNames.shipQueuedBadge} {
                    display: block; width: 100%; margin-top: 10px; padding: 8px 12px;
                    font-size: 13px; font-weight: 700; text-align: center; border-radius: 6px;
                    background: ${isDarkMode ? '#3a3a3a' : '#f1f5f9'};
                    color: ${isDarkMode ? '#aaa' : '#64748b'};
                    border: 1px dashed ${isDarkMode ? '#555' : '#cbd5e1'};
                }

                /* --- Batch ship: panel button + progress dock --- */
                .${CONFIG.classNames.shipSelectedBtn} {
                    display: block; width: 100%; margin-top: 8px; padding: 8px 12px;
                    font-size: 14px; font-weight: 700; text-align: center; cursor: pointer;
                    border-radius: 4px; transition: all 150ms ease-in-out;
                    color: #fff; border: 2px solid transparent;
                    background: ${isDarkMode ? '#3665f3' : '#0070d2'};
                }
                .${CONFIG.classNames.shipSelectedBtn}:hover {
                    background: ${isDarkMode ? '#5a82f5' : '#005fb8'};
                }
                .${CONFIG.classNames.shipSelectedBtn}[disabled] {
                    background: ${isDarkMode ? '#555' : '#ccc'};
                    color: ${isDarkMode ? '#999' : '#666'}; cursor: not-allowed;
                }
                #altheastix-ship-dock {
                    position: fixed; bottom: 20px; width: 360px; z-index: 1002;
                    background: ${isDarkMode ? '#2a2a2a' : '#fdfdfd'};
                    border: 1px solid ${isDarkMode ? '#444' : '#ddd'};
                    border-radius: 12px; padding: 12px 15px;
                    box-shadow: 0 4px 16px rgba(0,0,0,0.22);
                    font-size: 13px; color: ${isDarkMode ? '#e0e0e0' : '#222'};
                    display: none;
                }
                #altheastix-ship-dock.visible { display: block; }
                #altheastix-ship-dock .dock-title {
                    font-weight: 700; font-size: 13px; display: flex;
                    align-items: center; justify-content: space-between; gap: 8px;
                }
                #altheastix-ship-dock .dock-counts {
                    margin-top: 6px; font-size: 12px; font-variant-numeric: tabular-nums;
                    color: ${isDarkMode ? '#aaa' : '#666'};
                }
                #altheastix-ship-dock .dock-counts .ok   { color: ${isDarkMode ? '#7fc79e' : '#2e7d32'}; font-weight: 700; }
                #altheastix-ship-dock .dock-counts .bad  { color: ${isDarkMode ? '#fca5a5' : '#dc2626'}; font-weight: 700; }
                #altheastix-ship-dock .dock-bar {
                    margin-top: 8px; height: 6px; border-radius: 3px; overflow: hidden;
                    background: ${isDarkMode ? '#3a3a3a' : '#e8eaed'};
                }
                #altheastix-ship-dock .dock-bar-fill {
                    height: 100%; width: 0%; border-radius: 3px;
                    background: ${isDarkMode ? '#3665f3' : '#0070d2'};
                    transition: width 250ms ease;
                }
                #altheastix-ship-dock .dock-actions {
                    margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap;
                }
                #altheastix-ship-dock .dock-actions button {
                    font-size: 12px; font-weight: 700; padding: 5px 11px; border-radius: 5px;
                    cursor: pointer; border: 1px solid ${isDarkMode ? '#555' : '#ccc'};
                    background: ${isDarkMode ? '#3a3a3a' : '#fff'};
                    color: ${isDarkMode ? '#e0e0e0' : '#272C34'};
                }
                #altheastix-ship-dock .dock-actions button:hover {
                    background: ${isDarkMode ? '#4a4a4a' : '#f0f0f0'};
                }
                #altheastix-ship-dock .dock-actions .dock-stop {
                    border-color: ${isDarkMode ? '#7f3a3a' : '#fecaca'};
                    color: ${isDarkMode ? '#fca5a5' : '#991b1b'};
                }

                /* --- Message outcome ---
                   An order can ship perfectly and still leave the buyer with
                   nothing, if eBay's composer never opened. The card says so
                   rather than showing an unqualified green tick. */
                /* v4.60: the positive counterpart. A sent thank-you used to
                   leave no trace on the card at all. */
                .${CONFIG.classNames.msgSentPill} {
                    display: inline-flex; align-items: center; gap: 6px;
                    margin-top: 6px; font-size: 12px; font-weight: 600;
                    color: ${isDarkMode ? '#7ee2a8' : '#15803d'};
                }
                .${CONFIG.classNames.msgSentPill} a {
                    font-weight: 400; color: inherit; opacity: 0.75; text-decoration: underline;
                }
                .${CONFIG.classNames.msgFailedPill} {
                    display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
                    width: 100%; margin-top: 8px; padding: 7px 10px; border-radius: 6px;
                    font-size: 12px; line-height: 1.4;
                    background: ${isDarkMode ? 'rgba(255,179,71,0.12)' : '#fffbeb'};
                    border: 1px solid ${isDarkMode ? '#c97d20' : '#fcd34d'};
                    color: ${isDarkMode ? '#FFD580' : '#78350f'};
                }
                .${CONFIG.classNames.msgFailedPill} .msg-failed-text { flex: 1 1 130px; min-width: 0; font-weight: 600; }
                .${CONFIG.classNames.msgFailedPill} .msg-failed-why {
                    display: block; font-size: 11px; font-weight: 400; opacity: 0.85;
                }
                .${CONFIG.classNames.msgFailedPill} button {
                    font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 5px;
                    cursor: pointer; white-space: nowrap; border: 1px solid transparent;
                    background: ${isDarkMode ? '#b45309' : '#d97706'}; color: #fff;
                }
                .${CONFIG.classNames.msgFailedPill} button:not(.msg-dismiss-btn):not([disabled]):hover {
                    background: ${isDarkMode ? '#d97706' : '#b45309'};
                }
                .${CONFIG.classNames.msgFailedPill} button[disabled] {
                    opacity: 0.55; cursor: not-allowed;
                }
                .${CONFIG.classNames.msgFailedPill} .msg-open-link {
                    font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 5px;
                    text-decoration: none; white-space: nowrap; color: inherit;
                    border: 1px solid ${isDarkMode ? '#c97d20' : '#fcd34d'};
                }
                .${CONFIG.classNames.msgFailedPill} .msg-dismiss-btn {
                    background: transparent; color: inherit; border: none; opacity: 0.7; font-weight: 400;
                }
                .${CONFIG.classNames.msgFailedPill} .msg-dismiss-btn:hover { opacity: 1; }

                /* --- Batch pre-flight confirm --- */
                .ship-confirm-list {
                    margin: 0; padding: 10px 12px; border-radius: 6px; font-size: 13px;
                    line-height: 1.6; list-style: none;
                    background: ${isDarkMode ? '#1f1f1f' : '#f6f7f8'};
                    border: 1px solid ${isDarkMode ? '#444' : '#e0e0e0'};
                }
                .ship-confirm-list li { display: flex; justify-content: space-between; gap: 12px; }
                .ship-confirm-list li b { font-variant-numeric: tabular-nums; }
                .ship-confirm-warn {
                    margin: 0; font-size: 12px; line-height: 1.5;
                    color: ${isDarkMode ? '#FFD580' : '#78350f'};
                    background: ${isDarkMode ? 'rgba(255,179,71,0.1)' : '#fef3c7'};
                    border: 1px solid ${isDarkMode ? '#c97d20' : '#f59e0b'};
                    border-radius: 6px; padding: 8px 10px;
                }
            `;
        }

        // The left column: the SKU panel, then Settings under it. Both always FLOAT (fixed) and are
        // always shown in full, never cut or scrolled inside (Javier, Nov 11 2026).
        //  - Fits in the window: pinned at 110px, or 20px once the header has scrolled away.
        //  - Taller than the window: it scrolls up with the page until the bottom of Settings
        //    reaches the bottom of the window, then floats there; scrolling back up brings the top
        //    back. Its position is a pure function of scrollY, so it never drifts.
        //  - Either way it stops above the eBay footer instead of covering it, and the footer is
        //    pushed down when the page is too short to show the whole column above it.
        const LEFT_GAP = 12, LEFT_BOTTOM = 12, LEFT_PINNED_TOP = 20;
        // Where the column starts on the page: level with the orders column. It was a fixed 110px,
        // which stopped matching once the header got smaller (v4.98).
        function leftColumnTop() {
            const orders = document.querySelector(CONFIG.selectors.bulkLabelsAppCard);
            return orders ? Math.round(orders.getBoundingClientRect().top + window.scrollY) : 110;
        }
        function layoutLeftColumn() {
            const skuPanel = document.getElementById(CONFIG.ids.skuPanelContainer);
            const configPanel = document.getElementById('altheastix-config-container');
            if (!skuPanel) return;
            skuPanel.style.maxHeight = 'none';
            // 'clip', not 'visible': it trims the title bar to the panel's rounded corners (which
            // 'visible' stopped doing in v4.82, leaving square corners), without the scrollbar or
            // cut-off content of the old 'auto'. The panel grows to its content, so nothing is cut.
            skuPanel.style.overflow = 'clip';
            skuPanel.style.position = '';
            // The stylesheet animates `top` over 0.3s; driven by scroll, that lags behind the page.
            skuPanel.style.transition = 'none';
            if (configPanel) {
                configPanel.style.maxHeight = 'none'; configPanel.style.overflow = 'clip'; configPanel.style.position = '';
                configPanel.style.transition = 'none';
            }
            const skuH = skuPanel.scrollHeight;
            const cfgH = configPanel ? configPanel.scrollHeight : 0;
            const columnH = skuH + (configPanel ? LEFT_GAP + cfgH : 0);
            const footer = document.querySelector(CONFIG.selectors.pageFooter);
            let footerTopVp = Infinity;
            if (footer) {
                // Room for the whole column above the footer, measured without our own margin.
                const ours = parseFloat(footer.style.getPropertyValue('margin-top')) || 0;
                const naturalTopDoc = footer.getBoundingClientRect().top + window.scrollY - ours;
                const need = Math.ceil(leftColumnTop() + columnH + 24 - naturalTopDoc);
                if (need > 0) {
                    if (Math.abs(need - ours) > 1) footer.style.setProperty('margin-top', `${need}px`, 'important');
                } else if (ours) footer.style.removeProperty('margin-top');
                footerTopVp = footer.getBoundingClientRect().top;
            }
            let top = Math.max(leftColumnTop() - window.scrollY,
                Math.min(LEFT_PINNED_TOP, window.innerHeight - columnH - LEFT_BOTTOM));
            top = Math.min(top, footerTopVp - columnH - 24);
            skuPanel.style.top = `${Math.round(top)}px`;
            if (configPanel) configPanel.style.top = `${Math.round(top + skuH + LEFT_GAP)}px`;
            if (configPanel && !configPanel.ppResizeWatched && typeof ResizeObserver !== 'undefined') {
                // Expanding or collapsing Settings changes its height: lay out again.
                configPanel.ppResizeWatched = true;
                new ResizeObserver(() => { try { layoutLeftColumn(); } catch (e) {} }).observe(configPanel.firstElementChild || configPanel);
            }
        }

        function updateSkuPanelPosition() {
            const skuPanel = document.getElementById(CONFIG.ids.skuPanelContainer);
            const configPanel = document.getElementById('altheastix-config-container');
            const ordersContainer = document.querySelector(CONFIG.selectors.bulkLabelsAppCard);
            if (!skuPanel || !ordersContainer) return;
            const skuPanelWidth = skuPanel.offsetWidth;
            const ordersContainerLeft = ordersContainer.getBoundingClientRect().left;
            const gap = 20;
            const newLeft = ordersContainerLeft - skuPanelWidth - gap;
            const leftPos = Math.max(20, newLeft);
            skuPanel.style.left = `${leftPos}px`;
            if (configPanel) configPanel.style.left = `${leftPos}px`;
            layoutLeftColumn();
            const scrollTopBtn = document.getElementById('altheastix-scroll-top-btn');
            if (scrollTopBtn) {
                scrollTopBtn.style.left = `${ordersContainer.getBoundingClientRect().right + 8}px`;
            }
            const shipDockEl = document.getElementById('altheastix-ship-dock');
            if (shipDockEl) shipDockEl.style.left = `${leftPos}px`;
        }

        function injectRadicalStyles() {
            const isDarkMode = localStorage.getItem(CONFIG.localStorageKeys.darkMode) !== 'false';
            if (radicalStyleElement) radicalStyleElement.remove();
            radicalStyleElement = GM_addStyle(getRadicalStyles(isDarkMode));
        }

        function updateSkuPanelOnScroll() {
            const skuPanel = document.getElementById(CONFIG.ids.skuPanelContainer);
            const configPanel = document.getElementById('altheastix-config-container');
            const header = document.querySelector(CONFIG.selectors.header);
            if (!skuPanel || !header) return;

            layoutLeftColumn();

            const scrollTopBtn = document.getElementById('altheastix-scroll-top-btn');
            if (scrollTopBtn) {
                scrollTopBtn.classList.toggle('visible', window.scrollY > 200);
            }
        }

        // Removed pickRandomOrder utility and shortcut listener

        function createImageZoomHandler(image) {
            const overlay = document.createElement('div');
            overlay.className = CONFIG.classNames.zoomOverlay;
            const container = document.createElement('div');
            container.className = CONFIG.classNames.zoomContainer;
            const zoomedImage = document.createElement('img');
            zoomedImage.className = CONFIG.classNames.zoomImage;
            zoomedImage.src = image.src;
            zoomedImage.style.width = `${image.naturalWidth * 3}px`;
            zoomedImage.style.height = `${image.naturalHeight * 3}px`;
            const closeButton = document.createElement('button');
            closeButton.className = CONFIG.classNames.zoomCloseButton;
            closeButton.textContent = '×';
            closeButton.onclick = () => overlay.remove();
            overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
            container.append(zoomedImage, closeButton);
            overlay.appendChild(container);
            document.body.appendChild(overlay);
        }

        function updateNoteLink(orderId, status) {
            const noteLink = document.querySelector(`.${CONFIG.classNames.addNoteLink}[data-order-id="${orderId}"]`);
            if (noteLink) {
                if (status === 'success') {
                    noteLink.textContent = 'note ✅';
                } else {
                    noteLink.textContent = 'note ❌';
                    noteLink.style.backgroundColor = '#ffcccc'; // Error indication
                    noteLink.style.color = '#000';
                }
            }
        }

        // ===================================================================
        // SCRIPT MAIN LOGIC
        // ===================================================================

        // --- Page Initialization ---
        // Sets up the initial page layout, injects styles, and cleans up the original eBay UI.
        function initializePageLayout() {
            console.debug('[Tampermonkey][INIT] initializePageLayout() start');
            const skuPanelContainer = document.createElement('div');
            skuPanelContainer.id = CONFIG.ids.skuPanelContainer;
            // v5.25: a spinner until the first real paint replaces the panel's contents.
            skuPanelContainer.innerHTML = '<h2 class="sku-title"><span>SKUs to Pick and Pack</span></h2><div class="pp-panel-loading"><span class="pp-busy-spinner"></span><span>Loading orders…</span></div>';
            document.body.appendChild(skuPanelContainer);
            const configPanelContainer = document.createElement('div');
            configPanelContainer.id = 'altheastix-config-container';
            document.body.appendChild(configPanelContainer);
            const scrollTopBtn = document.createElement('button');
            scrollTopBtn.id = 'altheastix-scroll-top-btn';
            scrollTopBtn.title = 'Back to top';
            scrollTopBtn.textContent = '↑';
            scrollTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
            document.body.appendChild(scrollTopBtn);
            // Batch-ship progress dock. Lives on <body> rather than inside the
            // SKU panel because PrintSKUTable rebuilds that panel wholesale on
            // every refresh, which would wipe a running queue's UI.
            const shipDockEl = document.createElement('div');
            shipDockEl.id = 'altheastix-ship-dock';
            document.body.appendChild(shipDockEl);
            injectRadicalStyles();
            const ebayLogo = document.querySelector(CONFIG.selectors.headerLogo);
            const topHeader = document.querySelector(CONFIG.selectors.headerTop);
            const bottomHeader = document.querySelector(CONFIG.selectors.headerBottom);
            if (ebayLogo && topHeader && bottomHeader) {
                bottomHeader.prepend(ebayLogo);
                topHeader.remove();
            }
            document.querySelector(CONFIG.selectors.headerBottomH1)?.remove();
            // Set custom page/browser title
            const customTitleText = 'Altheastix: Pick-and-Pack';
            try { document.title = customTitleText; } catch(e) {}
            document.querySelectorAll(CONFIG.selectors.removableNotices).forEach(e => e.remove());
            // Helper to remove unwanted buttons (Remove / Combine) from eBay's header button list
            const pruneButtonList = () => {
                document.querySelectorAll('ul.button-list').forEach(ul => {
                    ul.querySelectorAll('li > button, li > a > button').forEach(btn => {
                        const label = (btn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
                        if (label.startsWith('remove') || label === 'combine') {
                            btn.closest('li')?.remove();
                        }
                    });
                });
            };
            // Initial prune and continue pruning on DOM updates
            pruneButtonList();
            const ensureOrdersCombined = async (timeoutMs = 8000) => {
                const start = Date.now();
                let clicked = false;
                const isCombined = () => !!document.querySelector('.btn--undo-combine, .tag--combined');
                const tryClick = () => {
                    if (isCombined()) return true;
                    const btn = document.querySelector(CONFIG.selectors.combineOrdersButton) || Array.from(document.querySelectorAll('button,a')).find(el => /combine/i.test(el.textContent || ''));
                    if (btn) {
                        btn.click();
                        clicked = true;
                        return 'clicked';
                    }
                    return false;
                };
                while (Date.now() - start < timeoutMs) {
                    const res = tryClick();
                    if (res === true) return true;
                    if (res === 'clicked') {
                        await new Promise(r => setTimeout(r, 600));
                        if (isCombined()) return true;
                    } else {
                        await new Promise(r => setTimeout(r, 250));
                    }
                }
                return clicked;
            };

            new MutationObserver((mutations) => {
                mutations.forEach(m => {
                    m.addedNodes.forEach(n => {
                        if (n.nodeType === 1) {
                            if (n.matches && n.matches(CONFIG.selectors.removableNotices)) n.remove();
                            // Re-apply pruning if button lists change
                            if (n.matches && n.matches('ul.button-list, ul.button-list *')) pruneButtonList();
                            // If service actions area appears, try to combine orders
                            if ((n.matches && n.matches(CONFIG.selectors.serviceActions)) || (n.closest && n.closest(CONFIG.selectors.serviceActions))) {
                                ensureOrdersCombined();
                            }
                            // Re-inject the batch-selection controls if eBay
                            // re-renders the batch-select bar.
                            if ((n.matches && n.matches(CONFIG.selectors.batchSelect)) || (n.querySelector && n.querySelector(CONFIG.selectors.batchSelect))) {
                                refreshBatchSelectControls();
                            }
                        }
                    });
                });
            }).observe(document.body, { childList: true, subtree: true });
            document.querySelector('.button-list .edit')?.closest('li')?.remove();
            document.querySelector('.button-list .remove')?.closest('li')?.remove();
            document.querySelector('.button-list .combine')?.closest('li')?.remove();

            // New code to update header links
            const headerLinks = document.querySelector('.piped-links.header__links');
            if (headerLinks) {
                headerLinks.innerHTML = USER_CONFIG.headerLinks
                    .map(link => `<li><a href="${link.href}" target="_blank">${link.text}</a></li>`)
                    .join('');
            }

            // Auto-send is deliberately NOT reset here. This line used to
            // force it back to true on every page load while its comment
            // claimed it reset to OFF "for safety" — so the toggle never
            // actually persisted and buyer messages could auto-send after a
            // reload you thought you had turned off. It now keeps whatever
            // was last chosen; the panel reads it via GM_getValue.
            // Remove any legacy header toggle if one exists from previous versions
            document.querySelector('#auto-send-messages-toggle')?.closest('span')?.remove();
            // Attempt to combine orders before proceeding
            ensureOrdersCombined();

            // Add the batch-selection controls (defined at IIFE scope so the
            // label-pill toggle handler can refresh their counts too).
            refreshBatchSelectControls();

            console.debug('[Tampermonkey][INIT] Header & base layout adjustments complete');
        }

        // --- Batch selection controls ---
        // A row of filters next to eBay's native "Select all". Each one checks
        // exactly the orders it matches and unchecks everything else, so picking
        // a filter REPLACES the selection rather than adding to it — that is what
        // makes the SKU panel shrink and the print button become
        // "Print N Selected Envelopes" for that subset.
        //
        // Already-shipped cards are excluded from both the counts and the
        // selection. A filter that offers to print envelopes you packed an hour
        // ago is worse than no filter at all.
        function batchSelectCandidates() {
            return Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .filter(order => !isOrderCardDone(order));
        }

        const BATCH_SELECT_FILTERS = [
            {
                key: 'standard-envelope',
                label: 'Select standard envelope',
                title: 'Check only plain-envelope orders: no eBay label, no manila, no LG',
                emptyTitle: 'Nothing to select: no plain-envelope orders left to pack',
                match: order => order.dataset.shipsWithLabel !== 'true' &&
                    !order.classList.contains(CONFIG.classNames.highlightManila) &&
                    !order.classList.contains(CONFIG.classNames.highlightLg)
            },
            {
                key: 'canada',
                label: 'Select 🇨🇦 Canada',
                title: 'Check every order shipping to Canada',
                emptyTitle: 'Nothing to select: no Canadian orders left to pack',
                match: order => order.dataset.isCanadian === 'true'
            }
        ];

        // eBay's "Select all" box is driven only by its own click handler — it
        // does not derive from how many orders are actually ticked. So narrowing
        // the selection underneath it used to leave it sitting there checked
        // while only some orders were selected.
        //
        // It is always moved with a real .click(), never a .checked assignment.
        // Assigning would desync eBay's internal "all selected" flag from what
        // the box shows, and the user's next click on it would then appear to do
        // nothing at all.
        function syncSelectAllCheckbox() {
            const master = document.querySelector(CONFIG.selectors.selectAllCheckbox);
            if (!master) return;
            const boxes = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .map(order => order.querySelector(CONFIG.selectors.checkbox))
                .filter(Boolean);
            const allChecked = boxes.length > 0 && boxes.every(cb => cb.checked);
            if (allChecked === master.checked) return;
            if (allChecked) {
                // Safe to click: toggle-all "on" over an already-full list
                // changes no order, and eBay's flag ends up honest.
                master.click();
            } else {
                // Assigned, NOT clicked. A click here runs eBay's toggle-all,
                // which would wipe the very selection this filter just made.
                // A stale internal flag is a far cheaper bug than losing the
                // user's selection. Indeterminate is the honest picture anyway:
                // some orders are ticked, not all.
                master.checked = false;
                master.indeterminate = boxes.some(cb => cb.checked);
            }
            console.debug(`[Tampermonkey][SELECT] select-all → ${allChecked ? 'checked' : 'partial/none'}`);
        }

        // Applying a filter clicks up to a couple of dozen checkboxes in a row,
        // and each real click fires the per-order change listener below —
        // rebuilding the whole SKU panel (which re-parses every card) and
        // re-deriving both filter boxes. A 15-order filter ran that work 15
        // times and cost about half a second of visible lag. eBay's own
        // "Select all" feels instant only because React assigns .checked
        // programmatically and fires no change events at all.
        //
        // This flag gives the batch the same shape: per-click repaints are
        // suppressed while it runs, and the panel and the filter boxes are
        // rebuilt exactly once at the end. try/finally because a throw mid-loop
        // leaving the flag stuck on would freeze the panel for the rest of the
        // session — a far worse bug than the one being fixed.
        let batchSelectionInFlight = false;

        // Counts every real click the batch issues, so the debug line below can
        // say whether the time went into eBay's React commits or this script's
        // own repaint. Guessing wrong about which half is expensive costs a
        // release, so the numbers are printed rather than assumed.
        function runBatchSelection(mutate) {
            if (batchSelectionInFlight) { mutate(); return; }
            batchSelectionInFlight = true;
            try {
                mutate();
            } finally {
                batchSelectionInFlight = false;
            }
            try { skuManagerRef?.createSKUPackingList(); } catch (e) { console.error('[Tampermonkey][SELECT] panel repaint failed:', e); }
            refreshBatchSelectControls();
        }

        // Every real .click() on an order checkbox costs eBay a full React
        // commit, and N of them cost N commits — that, not this script's
        // repaint, is why ticking 15 cards one at a time lags. eBay's own
        // "Select all" does the whole list in a single commit, which is the
        // entire reason it feels instant by comparison.
        //
        // Measured on 18 real orders (v4.49 profiling, since removed): a commit
        // costs 60-95ms REGARDLESS of how many cards it touches — one card
        // 61ms, all eighteen 66-94ms — while this script's whole repaint is
        // 4-7ms. So the cost is per commit, not per card, and counting clicks
        // is the right model. Do not "optimise" this by making the repaint
        // cheaper; that was tried in v4.47 and moved nothing.
        //
        // So take the cheaper route to the same end state instead of always
        // walking card by card:
        //   direct  — click only the cards whose state differs from the target
        //   via-all — let toggle-all select the page in one commit, then click
        //             off the few cards that should not be selected
        // For "standard envelope" over 16 orders that is ~2 commits instead of
        // ~16. Both routes use real clicks, so eBay's internal selection flag
        // stays as honest as it was before.
        //
        // Each route ends with the same comparison pass, so if toggle-all does
        // not land the way we expect the batch still converges on the right
        // selection — it just costs what the direct route would have cost. A
        // cheap route that can silently select the wrong orders would be much
        // worse than a slow one.
        function applyBatchSelectFilter(filter) {
            const master = document.querySelector(CONFIG.selectors.selectAllCheckbox);
            const rows = orderCheckboxRows();
            // Shipped cards are never targets, so both routes untick them and
            // the old separate cleanup pass is no longer needed.
            const target = new Set();
            rows.forEach(row => {
                if (!isOrderCardDone(row.order) && filter.match(row.order)) target.add(row.order);
            });

            const differing = () => rows.filter(row => row.cb.checked !== target.has(row.order)).length;
            const masterOn = !!(master && master.checked);
            // Toggle-all costs one commit from off, two from on (off, then on).
            const viaAllCost = master ? (masterOn ? 2 : 1) + rows.filter(row => !target.has(row.order)).length : Infinity;
            const directCost = differing();
            const route = viaAllCost < directCost ? 'via-all' : 'direct';

            if (route === 'via-all') {
                if (masterOn) master.click();
                master.click();
            } else if (masterOn) {
                // Reset through eBay's own toggle-all when it is on, so the pass
                // below starts from a clean state rather than fighting a master
                // flag that still believes everything is selected.
                master.click();
            }

            rows.forEach(row => {
                const shouldCheck = target.has(row.order);
                // A real click, not a .checked assignment, so eBay's React
                // selection state and this script's listeners both stay in sync.
                if (row.cb.checked !== shouldCheck) row.cb.click();
            });

            if (master) master.indeterminate = false;
            // Put the master back on if this filter happened to cover every
            // order on the page — an unchecked box over a fully ticked list is
            // the same lie in the other direction.
            syncSelectAllCheckbox();
            console.debug(`[Tampermonkey][SELECT] ${filter.key} → ${target.size} order(s) checked via ${route}`);
        }

        // Injects or refreshes the whole row. A filter matching nothing renders
        // DISABLED rather than disappearing: a control that vanishes makes the
        // bar jump around and leaves you guessing whether the feature broke or
        // the orders simply ran out. Safe to call repeatedly — on init, on a
        // batch-select re-render, on a label-pill toggle, on every ship.
        function orderCheckboxRows() {
            return Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .map(order => ({ order: order, cb: order.querySelector(CONFIG.selectors.checkbox) }))
                .filter(row => row.cb);
        }

        // Derived state, never remembered. A filter's box reads as ON only while
        // the current selection is exactly what that filter would produce — untick
        // one card by hand and it drops immediately. That is the whole point: the
        // box answers "is this list filtered right now?", not "did I click this a
        // while ago?", and the second question is the one that lies.
        //   'exact'   — selection is precisely this filter's set
        //   'partial' — selection is a non-empty subset of it, nothing outside
        //   'none'    — anything else, including a selection reaching outside
        function filterSelectionState(filter) {
            const rows = orderCheckboxRows();
            const matched = new Set();
            rows.forEach(row => {
                if (!isOrderCardDone(row.order) && filter.match(row.order)) matched.add(row.order);
            });
            if (matched.size === 0) return 'none';
            let insideChecked = 0, outsideChecked = 0;
            rows.forEach(row => {
                if (!row.cb.checked) return;
                if (matched.has(row.order)) insideChecked++;
                else outsideChecked++;
            });
            if (outsideChecked > 0) return 'none';
            if (insideChecked === matched.size) return 'exact';
            return insideChecked > 0 ? 'partial' : 'none';
        }

        function clearAllOrderSelection() {
            const master = document.querySelector(CONFIG.selectors.selectAllCheckbox);
            const rows = orderCheckboxRows();
            // eBay's toggle-all is the cheapest way to clear everything, and using
            // it keeps their internal flag honest. From a partial selection it
            // takes two commits (all on, then all off) — still far cheaper than
            // one commit per ticked card once more than a couple are ticked.
            if (master && master.checked) {
                master.click();
            } else if (master && rows.filter(row => row.cb.checked).length > 2) {
                master.click();
                master.click();
            }
            // Whatever toggle-all left behind, clear the direct way.
            rows.forEach(row => { if (row.cb.checked) row.cb.click(); });
            if (master) master.indeterminate = false;
        }

        function refreshBatchSelectControls() {
            const batchSelect = document.querySelector(CONFIG.selectors.batchSelect);
            if (!batchSelect) return;
            const candidates = batchSelectCandidates();
            // Drop any control whose filter has been retired, so an element left
            // by an earlier version cannot outlive it in a re-rendered bar.
            const liveKeys = BATCH_SELECT_FILTERS.map(f => f.key);
            batchSelect.querySelectorAll('[data-batch-filter]').forEach(el => {
                if (!liveKeys.includes(el.dataset.batchFilter)) el.remove();
            });

            BATCH_SELECT_FILTERS.forEach(filter => {
                let count = 0;
                candidates.forEach(order => { if (filter.match(order)) count++; });

                let boxWrap = batchSelect.querySelector(`.checkbox[data-batch-filter="${filter.key}"]`);
                let labelEl = batchSelect.querySelector(`label[data-batch-filter="${filter.key}"]`);

                if (!boxWrap || !labelEl) {
                    // Built as a checkbox + label sibling pair, with eBay's own
                    // classes, appended as direct children of .batch-select —
                    // exactly the shape of their "Select all". Three earlier
                    // attempts to align a bespoke span against their label all
                    // drifted by a pixel or so; being the same kind of element in
                    // the same flex row is the only way that stays fixed.
                    // CLONED from eBay's own "Select all" checkbox rather than
                    // rebuilt. v4.33 hand-made a <span class="checkbox"> with a
                    // bare <input> and the box was invisible: eBay hides the raw
                    // input and draws the visible control from sibling icon
                    // markup, so a lookalike wrapper renders nothing at all.
                    // Cloning inherits whatever their structure actually is,
                    // including any of it I have not seen.
                    // :not([data-batch-part]) so the second filter clones eBay's
                    // original rather than a copy of the first filter's copy.
                    const template = batchSelect.querySelector('span.checkbox:not([data-batch-part])');
                    if (template) {
                        boxWrap = template.cloneNode(true);
                    } else {
                        boxWrap = document.createElement('span');
                        boxWrap.className = 'checkbox';
                        const fallback = document.createElement('input');
                        fallback.type = 'checkbox';
                        boxWrap.appendChild(fallback);
                    }
                    boxWrap.dataset.batchFilter = filter.key;
                    boxWrap.dataset.batchPart = 'box';
                    const input = boxWrap.querySelector('input');
                    if (input) {
                        // Strip the master's identity off the copy — a duplicate
                        // id or data-testid would make this box answer to eBay's
                        // own label and tests.
                        input.removeAttribute('id');
                        input.removeAttribute('data-testid');
                        input.removeAttribute('aria-label');
                        input.checked = false;
                        input.indeterminate = false;
                        // The input never toggles itself — pointer-events:none
                        // sends the click to its wrapper, and its state is always
                        // recomputed from the real selection below. A checkbox
                        // that could be ticked independently of the orders it
                        // describes would be worse than no checkbox at all.
                        input.tabIndex = -1;
                        input.setAttribute('aria-hidden', 'true');
                        // Marked as already wired so the SKU-panel change listener
                        // pass skips it; this box is display-only.
                        input.dataset.skuChangeListenerAdded = 'true';
                    }

                    labelEl = document.createElement('label');
                    labelEl.className = `field__label ${CONFIG.classNames.batchSelectBtn}`;
                    labelEl.dataset.batchFilter = filter.key;
                    labelEl.dataset.batchPart = 'label';
                    labelEl.setAttribute('role', 'button');

                    const activate = (event) => {
                        event.preventDefault();
                        if (labelEl.getAttribute('aria-disabled') === 'true') return;
                        // Clicking an already-exact filter clears the selection,
                        // which is what a ticked checkbox should do when clicked.
                        // One repaint for the whole batch, not one per order.
                        runBatchSelection(() => {
                            if (filterSelectionState(filter) === 'exact') clearAllOrderSelection();
                            else applyBatchSelectFilter(filter);
                        });
                    };
                    boxWrap.addEventListener('click', activate);
                    labelEl.addEventListener('click', activate);
                    labelEl.addEventListener('keydown', (event) => {
                        if (event.key === 'Enter' || event.key === ' ') activate(event);
                    });

                    batchSelect.append(boxWrap, labelEl);
                }

                const disabled = count === 0;
                const state = disabled ? 'none' : filterSelectionState(filter);
                const input = boxWrap.querySelector('input');

                labelEl.textContent = `${filter.label} (${count})`;
                labelEl.setAttribute('aria-disabled', disabled ? 'true' : 'false');
                labelEl.tabIndex = disabled ? -1 : 0;
                labelEl.classList.toggle(CONFIG.classNames.selectBatchBtnDisabled, disabled);
                boxWrap.classList.toggle(CONFIG.classNames.selectBatchBtnDisabled, disabled);
                labelEl.title = disabled ? filter.emptyTitle : filter.title;

                boxWrap.dataset.batchState = state;
                if (input) {
                    input.disabled = disabled;
                    input.checked = state === 'exact';
                    // Native indeterminate only shows if eBay renders the real
                    // input; the data-batch-state hook above carries the same
                    // fact for CSS when they render an icon instead.
                    input.indeterminate = state === 'partial';
                }
            });
            try { renderEarningsTotal(); } catch (err) { console.error('[Earnings] total failed:', err); }
        }

        // --- Address Warning Banner ---
        // Scans all order cards for existing ⚠ address badges (already placed by
        // processOrderCard via validateAddress) and renders a thin summary banner
        // directly below the .orders-filters bar. One jump-link per flagged order.
        let addressBannerDismissed = false;
        function refreshAddressBanner() {
            const isDarkMode = localStorage.getItem(CONFIG.localStorageKeys.darkMode) !== 'false';
            if (addressBannerDismissed) {
                const banner = document.getElementById('altheastix-address-banner');
                if (banner) banner.style.display = 'none';
                return;
            }

            // Collect orders that carry a warning badge
            const flagged = [];
            document.querySelectorAll(CONFIG.selectors.orderItem).forEach(orderItem => {
                if (!orderItem.querySelector(`.${CONFIG.classNames.addrWarningBadge}`)) return;
                const name = readBuyerFullName(orderItem) || orderItem.id || 'Order';
                flagged.push({ id: orderItem.id, name });
            });

            // Find or create the banner element
            let banner = document.getElementById('altheastix-address-banner');
            if (!banner) {
                banner = document.createElement('div');
                banner.id = 'altheastix-address-banner';
                const filtersEl = document.querySelector(CONFIG.selectors.ordersFilters);
                if (filtersEl) {
                    filtersEl.insertAdjacentElement('afterend', banner);
                } else {
                    const ordersContainer = document.querySelector(CONFIG.selectors.ordersContainer);
                    if (ordersContainer) ordersContainer.prepend(banner);
                }
            }

            if (flagged.length === 0) {
                banner.style.display = 'none';
                return;
            }

            banner.style.display = '';
            banner.innerHTML = '';

            const summary = document.createElement('span');
            summary.style.cssText = 'font-weight: 700; white-space: nowrap;';
            summary.textContent = flagged.length === 1
                ? '⚠ Address issue on 1 order:'
                : `⚠ Address issues on ${flagged.length} orders:`;
            banner.appendChild(summary);

            flagged.forEach((o, i) => {
                const a = document.createElement('a');
                a.href = '#';
                a.textContent = o.name;
                a.style.cssText = `color: ${isDarkMode ? '#FFB347' : '#92400e'}; font-weight: 600; text-decoration: underline; cursor: pointer; white-space: nowrap;`;
                a.addEventListener('click', e => {
                    e.preventDefault();
                    document.getElementById(o.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
                banner.appendChild(a);
                if (i < flagged.length - 1) {
                    const sep = document.createTextNode(' · ');
                    banner.appendChild(sep);
                }
            });

            const dismissBtn = document.createElement('button');
            dismissBtn.textContent = '×';
            dismissBtn.title = 'Dismiss';
            dismissBtn.style.cssText = `margin-left: auto; padding: 0 4px; background: none; border: none; cursor: pointer; font-size: 15px; line-height: 1; color: ${isDarkMode ? '#FFB347' : '#92400e'}; opacity: 0.7; flex-shrink: 0;`;
            dismissBtn.addEventListener('mouseenter', () => { dismissBtn.style.opacity = '1'; });
            dismissBtn.addEventListener('mouseleave', () => { dismissBtn.style.opacity = '0.7'; });
            dismissBtn.addEventListener('click', () => {
                addressBannerDismissed = true;
                banner.style.display = 'none';
            });
            banner.appendChild(dismissBtn);
        }

        // --- Order Card Processing ---
        // This function iterates over each order card on the page, redesigning it,
        // extracting data, and adding new UI elements like action buttons and info blocks.
        // Strips every node the script injects into an order card so
        // processOrderCard can safely run again on a card eBay has re-rendered
        // (see the combined-card re-render watchdog in main()). Without this,
        // any injected node that survived the re-render (e.g. the +note links
        // living in the hidden .grouping_summary) would be duplicated.
        function cleanupCardInjections(orderItem) {
            const cn = CONFIG.classNames;
            const staleSelectors = [
                cn.shippingInfoBlock, cn.buyerNoteCallout, cn.addNoteLink,
                cn.addTrackingLink, cn.reviseLink, cn.addrWarningBadge,
                cn.addrOkBadge, cn.messageContainer, cn.markAsShippedBtn,
                cn.envPrintRow, cn.printEnvelopeBtn, cn.buyLabelLink, cn.shippedLabel,
                cn.shipFailedBanner, cn.shipQueuedBadge, cn.msgFailedPill, cn.msgSentPill, cn.envReprintPill, 'pp-buyer'
            ].map(c => '.' + c).join(', ');
            orderItem.querySelectorAll(staleSelectors).forEach(el => el.remove());
            // The pending overlay is handled separately: an order that is
            // still in flight must KEEP its overlay through an eBay re-render.
            // Stripping it used to disarm the deadline timer (which bails when
            // the overlay is gone) and read as a cancellation to the batch
            // queue, leaving a genuinely in-flight order with no overlay, no
            // banner and no timer — stuck and statusless.
            if (orderItem.dataset.shipInFlight !== '1') {
                orderItem.querySelectorAll('.' + cn.pendingOverlay).forEach(el => el.remove());
            }
            // The failed banner has just been stripped, so drop the matching
            // class too rather than leaving a red border with nothing in it.
            // checkAndFinalizeCardState re-applies confirmed state after a
            // re-render; a failure is not worth resurrecting, and the card
            // returns to a normal, re-clickable state.
            orderItem.classList.remove(cn.orderShipFailed);
            orderItem.querySelectorAll('.ship-when-wrap').forEach(el => el.remove());
            orderItem.querySelectorAll('.thank-you-checkbox').forEach(el => el.parentElement?.remove());
        }

        // Reads a buyer's name off a card without dragging the validation badge
        // along. The badge is a <span> placed INSIDE .print__address__fullname
        // and its tooltip is a child node that CSS hides but textContent still
        // reads, so the naive read returns "Jane Doe\u2714Address looks correct".
        // Only the element's OWN text nodes are joined, which skips the badge
        // whatever it happens to contain.
        // Rebuilds a card's address block from plain lines (v4.63 Fix). The name
        // stays in eBay's span so readBuyerFullName still finds it, and the badge
        // is re-derived from the fixed lines rather than carried over.
        function writeAddressLines(addrEl, lines, warnings, fixedChanges) {
            const cn = CONFIG.classNames;
            const badge = warnings.length
                ? `<span class="${cn.addrWarningBadge}">⚠<span class="${cn.addrWarningTooltip}">${warnings.map(w => `• ${addrEsc(w)}`).join('<br>')}</span></span>`
                : `<span class="${cn.addrOkBadge}">✔<span class="${cn.addrOkTooltip}">${fixedChanges.length
                    ? `Address fixed:<br>${fixedChanges.map(c => `• ${addrEsc(c)}`).join('<br>')}`
                    : 'Address looks correct'}</span></span>`;
            const last = lines.length - 1;
            const isCountry = /^(united states|canada)$/i.test(lines[last] || '');
            addrEl.innerHTML = `<span class="${cn.addressFullname}">${addrEsc(lines[0])}${badge}<br></span>`
                + lines.slice(1).map((l, i) => (isCountry && i + 1 === last)
                    ? `<span class="print__address__country">${addrEsc(l)}<br></span>`
                    : `${addrEsc(l)}<br>`).join('');
        }

        // Adds the USPS answer to the card's address badge. A USPS warning turns
        // a ✔ into ⚠ (and so into the banner); a pass only adds a line to the
        // tooltip. Skipped or failed checks say why, and change nothing else.
        // The buyer's eBay username after the order id, as "| username |" (v5.28).
        // It rides on the address answer (the Mini reads it from the same eBay
        // order), so it costs no extra request. Held in the page only.
        function ppNextInjected(link) {
            let n = link.nextElementSibling;
            while (n && n.classList.contains('pp-buyer')) n = n.nextElementSibling;
            return n;
        }
        function paintBuyer(card, username) {
            // The order id people see is the copy in the card's header; eBay's
            // own sits hidden in .unique_order_id_container (the fallback).
            const link = card.querySelector(`.${CONFIG.classNames.shippingInfoBlock} a[href*="orderId"]`)
                || card.querySelector('.unique_order_id_container a[href*="orderId"]');
            if (!link || !username || card.querySelector('.pp-buyer')) return;
            const span = document.createElement('span');
            span.className = 'pp-buyer';
            const a = document.createElement('a');
            // All of this buyer's orders in Seller Hub (v5.31), not their public profile.
            a.href = 'https://www.ebay.com/sh/ord?search=' + encodeURIComponent('buyerusername:' + username) + '&filter=' + encodeURIComponent('status:ALL_ORDERS');
            a.target = '_blank'; a.rel = 'noopener';
            a.title = "All orders from this buyer";
            const icon = document.createElement('span');
            icon.className = 'pp-buyer-icon';
            icon.textContent = '👤';
            a.append(icon, username);
            span.append('|', a, '|');
            link.after(span);
        }
        async function applyUspsCheck(card, orderId) {
            const res = await ppAddress(orderId);
            if (!res || !card.isConnected) return;
            paintBuyer(card, res.buyer);
            card.dataset.uspsStatus = res.status || 'error';
            card.dataset.uspsNotes = JSON.stringify(res.notes || []);
            card.dataset.uspsSuggestion = JSON.stringify(res.suggestion || []);
            paintUsps(card);
        }
        // Real earnings next to the Total (v4.69): what the order pays Javier
        // after the discount, eBay's transaction fees and the General ad fee,
        // read from the Mini (pipeline/order_earnings.py). A combined card sums
        // its orders. The tooltip shows the arithmetic and what is left out.
        function earningsFor(ids) {
            const rs = ids.map(id => ppEarningsCache.get(id));
            if (rs.some(r => !r)) return { state: 'wait' };
            if (rs.some(r => r.earnings == null || r.profit_before_postage == null)) {
                return { state: 'unknown', why: rs.map(r => r.detail).filter(Boolean)[0] || 'not available' };
            }
            const sum = k => rs.reduce((a, r) => a + (Number(r[k]) || 0), 0);
            return {
                state: 'ok', earnings: sum('earnings'), subtotal: sum('subtotal'), discount: sum('discount'),
                shipping: sum('shipping'), fees: sum('fees'), adFee: sum('ad_fee'),
                adPosted: rs.some(r => r.ad_fee_posted), cancelled: rs.some(r => r.cancelled),
                profitBeforePostage: sum('profit_before_postage'), stickerCost: sum('sticker_cost_total'), stickers: sum('stickers'),
                orders: rs.length, packUnknown: rs.some(r => r.pack_unknown),
                // per-size sticker cost, merged across the card's orders
                stickerLines: Object.values(rs.flatMap(r => r.sticker_lines || []).reduce((acc, l) => {
                    const k = l.size;
                    acc[k] = acc[k] || { size: k, n: 0, unit: l.unit };
                    acc[k].n += l.n;
                    return acc;
                }, {}))
            };
        }
        // Postage per envelope, Javier's figures (Nov 11 2026). One card is one
        // envelope, even when it carries combined orders. Tracked wins over
        // large, large over standard. Overridable in USER_CONFIG.postageEstimate.
        function postageFor(card) {
            // Same figures as data/shipping-costs.json on the Mini, which sends
            // them with the earnings; these defaults only cover a cold start.
            const cfg = Object.assign({ standard: 0.10, large: 0.25, tracked: 0.78, packing: 0.15 },
                (ppEconomics && ppEconomics.shipping) || {},
                (typeof USER_CONFIG !== 'undefined' && USER_CONFIG.postageEstimate) || {});
            const out = (postage, kind) => ({ postage, packing: cfg.packing, amount: postage + cfg.packing, kind });
            if (card.dataset.shipsWithLabel === 'true') return out(cfg.tracked, 'eBay tracked label (over $' + USER_CONFIG.trackingOrderAmountThreshold + ')');
            if (card.classList.contains(CONFIG.classNames.highlightManila) || card.classList.contains(CONFIG.classNames.highlightLg)) {
                return out(cfg.large, 'large envelope');
            }
            return out(cfg.standard, 'standard envelope');
        }
        // A spinner plus an animated ellipsis, for "the Mini is working on it".
        function ppLoadingNodes(label) {
            const spin = document.createElement('span');
            spin.className = 'pp-spin';
            spin.setAttribute('aria-hidden', 'true');
            const text = document.createElement('span');
            text.className = 'pp-dots';
            text.textContent = label;
            return [spin, text];
        }
        // Profit after the Total (v4.72: profit only). The tooltip carries the
        // whole arithmetic, from what the buyer paid down to the estimate.
        function paintEarnings(card) {
            const total = card.querySelector(`.${CONFIG.classNames.shippingInfoBlock} .pp-total`);
            const ids = (card.dataset.orderId || '').split(',').filter(Boolean);
            if (!total || !ids.length) return;
            if (!ppApiEnabled()) { card.querySelector('.pp-earn-wrap')?.remove(); return; }
            let wrap = card.querySelector(`.${CONFIG.classNames.shippingInfoBlock} .pp-earn-wrap`);
            if (!wrap) {
                wrap = document.createElement('span');
                wrap.className = 'pp-earn-wrap';
                wrap.append(document.createTextNode(' · '));
                const inner = document.createElement('span');
                inner.className = 'pp-earn';
                wrap.append(inner);
                total.after(wrap);
            }
            const span = wrap.querySelector('.pp-earn');
            const e = earningsFor(ids);
            const state = e.state === 'wait' && ppMini.down ? 'down' : e.state;
            span.classList.toggle('pp-earn-wait', state !== 'ok');
            // Re-render only on a change of state, so the spinner does not restart on every repaint.
            if (state === 'wait') {
                if (span.dataset.state !== 'wait') { span.textContent = ''; span.append(...ppLoadingNodes('Profit')); }
                span.dataset.state = 'wait';
                span.title = 'Asking the Mini';
                return;
            }
            span.dataset.state = state;
            span.classList.remove('pp-earn-loss');
            if (state === 'down') {
                span.textContent = 'Profit —';
                span.title = ppMiniDownText() + '\nShipping and messages use tabs meanwhile. The figure fills in when it answers.';
                return;
            }
            if (state === 'unknown') { span.textContent = 'Profit ?'; span.title = 'Profit unknown: ' + e.why; return; }
            const m = v => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
            const ec = ppEconomics || {};
            const post = postageFor(card);
            const profit = e.profitBeforePostage - post.amount;
            span.textContent = `Profit ~${m(profit)}` + (e.cancelled ? ' (cancel requested)' : '');
            span.classList.toggle('pp-earn-loss', profit < 0);
            span.title = [
                `Subtotal ${m(e.subtotal)}`,
                e.discount ? `− Discount ${m(e.discount)}` : null,
                e.shipping ? `+ Shipping paid ${m(e.shipping)}` : null,
                `− eBay transaction fees ${m(e.fees)}`,
                e.adPosted ? `− Ad fee (General) ${m(e.adFee)}` : '− Ad fee: none booked',
                `= eBay pays ${m(e.earnings)}`,
                ...(e.stickerLines.length ? e.stickerLines.map(l =>
                    `− ${m(l.n * l.unit)} for ${l.n} × ${l.size === 'blended' ? 'sticker of unknown size' : l.size} at $${Number(l.unit).toFixed(2)}`)
                    : [`− ${m(e.stickerCost)} for ${e.stickers} sticker${e.stickers === 1 ? '' : 's'}`]),
                `− ${m(post.postage)} postage, ${post.kind}`,
                `− ${m(post.packing)} envelope and printing`,
                `≈ Profit ${m(profit)}`,
                '',
                'Sticker cost by size is what stock on the shelf cost (last 12 months of print orders, Sticker Mule promos included).',
                'Not included: Priority ad clicks.',
                e.packUnknown ? 'A pack listed without a count was counted as 1 sticker, so this is high.' : null
            ].filter(l => l !== null).join('\n');
        }
        // "Est. profit: $X" at the right of the "checked just now" row (v4.79, Javier). The
        // profit on the orders still to ship; shipped cards drop out as they are marked.
        function renderEarningsTotal() {
            const panel = document.getElementById(CONFIG.ids.skuPanelContainer);
            if (!panel) return;
            // The profit row fills in after the Defaults panel was placed: lay out again whenever
            // the SKU panel changes height (v4.76).
            if (!panel.ppResizeWatched && typeof ResizeObserver !== 'undefined') {
                panel.ppResizeWatched = true;
                new ResizeObserver(() => { try { updateSkuPanelPosition(); } catch (err) {} }).observe(panel);
            }
            let el = document.getElementById('pp-earn-total');
            const row = panel.querySelector(`.${CONFIG.classNames.orderWatchStatus}`);
            if (!el) {
                el = document.createElement('span');
                el.id = 'pp-earn-total';
            }
            if (row && el.parentElement !== row) row.appendChild(el);
            else if (!row && !el.isConnected) {
                // Order watch turned off: no status row, so give the figure a row of its own.
                const own = document.createElement('div');
                own.className = CONFIG.classNames.orderWatchStatus;
                own.append(el);
                const title = panel.querySelector('h2.sku-title');
                if (title) title.insertAdjacentElement('afterend', own); else panel.prepend(own);
            }
            if (!ppApiEnabled()) { el.textContent = ''; el.dataset.sig = ''; return; }
            // v5.25: no "Est. profit: $0.00" before any card has been read.
            if (!document.querySelector(`${CONFIG.selectors.orderItem}[data-order-id]`)) { el.textContent = ''; el.dataset.sig = ''; return; }
            let n = 0, waiting = 0, unknown = 0, profitSum = 0, paid = 0;
            batchSelectCandidates().forEach(card => {
                const ids = (card.dataset.orderId || '').split(',').filter(Boolean);
                if (!ids.length) return;
                const e = earningsFor(ids);
                if (e.state === 'wait') waiting++;
                else if (e.state === 'unknown') unknown++;
                else { profitSum += e.profitBeforePostage - postageFor(card).amount; paid += e.earnings; n++; }
            });
            const down = ppMini.down;
            const sig = [n, waiting, unknown, profitSum.toFixed(2), down, !!ppEarningsError].join('|');
            if (el.dataset.sig === sig && el.childNodes.length) return; // keeps the spinner from restarting
            el.dataset.sig = sig;
            el.textContent = '';
            el.classList.toggle('pp-earn-warn', down);
            const money = (profitSum < 0 ? '−$' : '$') + Math.abs(profitSum).toFixed(2);
            if (down) {
                el.append(`⚠ Est. profit: ${n ? money : '—'} · `);
                const retry = document.createElement('a');
                retry.textContent = 'retry';
                retry.addEventListener('click', async (ev) => {
                    ev.preventDefault();
                    retry.textContent = '';
                    retry.append(...ppLoadingNodes('checking'));
                    if (!(await ppRetryMini())) { el.dataset.sig = ''; renderEarningsTotal(); }
                });
                el.append(retry);
            } else if (n === 0 && waiting) {
                el.append(...ppLoadingNodes('Est. profit'));
            } else {
                el.append(`Est. profit: ${money}`);
                if (waiting) { const sp = document.createElement('span'); sp.className = 'pp-spin'; el.append(sp); }
            }
            const lines = [
                `Estimated profit on the ${n} order${n === 1 ? '' : 's'} still to ship.`,
                `eBay pays $${paid.toFixed(2)} for them after the discount, fees and General ad fees.`,
                'Then: average sticker cost by size, postage per envelope ($0.10 standard, $0.25 large, $0.78 tracked) and $0.15 for the envelope and printing.',
                'Not included: Priority ad clicks. Hover a card for its breakdown.'
            ];
            if (waiting) lines.push(`${waiting} order${waiting === 1 ? '' : 's'} still loading.`);
            if (unknown) lines.push(`${unknown} order${unknown === 1 ? '' : 's'} could not be priced and are left out.`);
            if (down) lines.push('', ppMiniDownText(), 'Ship, message and notes go through tabs until it answers.');
            else if (ppEarningsError) lines.push('', `Last request failed: ${ppEarningsError}`);
            el.title = lines.join('\n');
        }
        // AUTO-RELOAD (v4.87, Javier: "it checks for a new version anytime I put focus on the tab.
        // After that, checks every 5 minutes or so. If I put the focus and a new version is
        // available, it automatically refreshes." No buttons, no waiting for idle).
        //  - Focus on the tab: check at once (the Mini answers in ~0.3s); a newer version reloads.
        //  - Nothing else (v4.89, Javier): a new version only ever comes from a coding session,
        //    never while picking and packing, so there is no timer. Checking on focus is enough.
        //  - Never mid-flight: a running shipping batch, an order waiting for eBay, an address
        //    being edited or an open dialog would break or be lost, so the reload waits for it to
        //    finish (re-checked every 5s, no network).
        // The commit comes from the Mini (POST /pp/version: one git lookup per 4s however many tabs
        // ask), so GitHub's 60-an-hour API limit is never touched; with no Mini login it falls back
        // to the GitHub API at most every 5 minutes. Only this page reloads itself.
        // Settings starts collapsed on every page load (v4.98, Javier). Opening it holds for the
        // rest of the visit, even though the panel is rebuilt on every tick and ship; it is not
        // remembered across reloads.
        let ppSettingsOpen = false;
        const ppAutoReload = { pending: null, blockedBy: '', lastApiCheck: 0, paint: null, busy: false, retry: null };
        function ppReloadBlocker() {
            if (shipQueue && shipQueue.running) return 'a shipping batch is running';
            if (document.querySelector(`.${CONFIG.classNames.pendingOverlay}`)) return 'an order is waiting for eBay';
            if (document.querySelector(`.${CONFIG.classNames.isEditingAddress}`)) return 'an address is being edited';
            if (document.querySelector('.altheastix-history-overlay, .custom-envelope-overlay, .canned-modal-overlay')) return 'a dialog is open';
            return '';
        }
        async function ppFindNewer() {
            let sha = null;
            if (ppApiEnabled() && !ppMini.down) {
                const r = await ppRequest('/pp/version', {}, 4000);
                if (r.transport === 'ok' && r.http === 200 && r.data && /^[0-9a-f]{40}$/.test(r.data.sha || '')) sha = r.data.sha;
            }
            let c = null;
            try { c = GM_getValue(PP_CACHE_KEY, null); } catch (e) {}
            if (sha && (!c || c.sha !== sha)) c = await ppRefreshLatest(sha);
            else if (!sha && Date.now() - Math.max(ppAutoReload.lastApiCheck, (c && c.checkedAt) || 0) > 5 * 60000) {
                ppAutoReload.lastApiCheck = Date.now();
                c = await ppRefreshLatest();
            }
            let bad = null;
            try { bad = GM_getValue(PP_BAD_KEY, null); } catch (e) {}
            return (c && c.code && c.sha !== bad && ppVersionNum(c.version) > ppVersionNum(PP_RUNNING_NOW.version)) ? c : null;
        }
        async function ppAutoCheck(trigger) {
            let auto = false;
            try { auto = !!GM_getValue(PP_AUTO_KEY, false); } catch (e) {}
            if (!auto || ppAutoReload.busy) return;
            ppAutoReload.busy = true;
            try {
                if (!ppAutoReload.pending && trigger !== 'retry') {
                    try { ppAutoReload.pending = await ppFindNewer(); } catch (e) { return; }
                    if (ppAutoReload.pending) console.log('[Auto-update] ' + ppAutoReload.pending.version + ' is out (' + trigger + ')');
                }
                if (!ppAutoReload.pending) return;
                const why = ppReloadBlocker();
                const inUse = !document.hidden && document.hasFocus();
                ppAutoReload.blockedBy = why || (trigger === 'timer' && inUse ? 'reloads when you come back to this tab' : '');
                if (ppAutoReload.paint) ppAutoReload.paint();
                if (why) {
                    clearTimeout(ppAutoReload.retry);
                    ppAutoReload.retry = setTimeout(() => ppAutoCheck('retry'), 5000);
                    return;
                }
                if (trigger === 'timer' && inUse) return;           // reload on the next focus instead
                console.log('[Auto-update] reloading for ' + ppAutoReload.pending.version);
                location.reload();
            } finally { ppAutoReload.busy = false; }
        }
        if (!ppAutoReload.started) {
            ppAutoReload.started = true;
            window.addEventListener('focus', () => ppAutoCheck('focus'));
            document.addEventListener('visibilitychange', () => { if (!document.hidden) ppAutoCheck('focus'); });
        }

        ppEarningsOnUpdate = () => {
            document.querySelectorAll(CONFIG.selectors.orderItem).forEach(card => {
                try { paintEarnings(card); } catch (err) { console.error('[Earnings] paint failed:', err); }
            });
            try { renderEarningsTotal(); } catch (err) { console.error('[Earnings] total failed:', err); }
        };

        // MISSING SKUs (v5.01, Javier: "so I can always use this page as a demo"). eBay shows the
        // SKU an item had when it was ORDERED, so older orders show none and the pick list stayed
        // nearly empty. The Mini maps the item number on the card to the listing's SKU today
        // (POST /pp/skus: current listings first, then order history for ended listings). The SKU
        // is added as a "SKU: X" line marked with *, so every part of the script that reads SKUs
        // (pick list, highlights, sort, printing) treats it like any other. A variation listing is
        // filled only when the card shows which variation it is: a wrong SKU on a pick list is
        // worse than none.
        const ppItemSkus = new Map();          // item number -> candidates (or [] when unknown)
        const ppSkuQueue = new Set();
        let ppSkuTimer = null;
        // v5.25: true from the moment a SKU lookup is queued until the Mini answers (or fails).
        // While it is true the SKU box shows a spinner instead of a partial pick list:
        // orders with no SKU on eBay are missing from the box until the lookup lands, and a
        // box reading "(1)" for a second before jumping to "(42)" looks like a wrong count.
        let ppSkuLoading = false;
        function itemNumberOf(item) {
            const a = item.querySelector(`${CONFIG.selectors.itemDescription} h2 a:not(.${CONFIG.classNames.reviseLink})`);
            const m = (a && a.getAttribute('href') || '').match(/[?&]item=(\d{9,15})/);
            return m ? m[1] : null;
        }
        function pickSku(cands, item) {
            if (!cands || !cands.length) return null;
            if (cands.length === 1) return cands[0].sku;
            // The card shows the variation it sold (e.g. "3 inches"); match single-value variations only.
            const seen = Array.from(item.querySelectorAll('ul li')).map(l => l.textContent.toLowerCase()).join(' | ');
            const hits = cands.filter(c => {
                const val = (c.variation.split('=')[1] || '').trim().toLowerCase();
                return val && !val.includes(';') && seen.includes(val);
            });
            return hits.length === 1 ? hits[0].sku : null;
        }
        function fillMissingSkus(card) {
            if (!ppApiEnabled()) return false;
            let changed = false;
            card.querySelectorAll('.item').forEach(item => {
                const ul = item.querySelector('ul[class*="item__details"]');
                if (!ul || Array.from(ul.children).some(li => /^SKU:/.test(li.textContent.trim()))) return;
                const id = itemNumberOf(item);
                if (!id) return;
                if (!ppItemSkus.has(id)) { ppSkuQueue.add(id); return; }
                const sku = pickSku(ppItemSkus.get(id), item);
                if (!sku) return;
                const li = document.createElement('li');
                li.className = 'pp-sku-filled';
                li.textContent = 'SKU: ' + sku;
                li.title = "This order has no SKU on eBay; this is the listing's SKU today (item " + id + ').';
                ul.prepend(li);
                changed = true;
            });
            if (ppSkuQueue.size) { ppSkuLoading = true; clearTimeout(ppSkuTimer); ppSkuTimer = setTimeout(ppFlushSkus, 300); }
            return changed;
        }
        async function ppFlushSkus() {
            try {
                await ppFlushSkusInner();
            } finally {
                // Never leave the box spinning: a failed lookup shows what is known.
                if (!ppSkuQueue.size) {
                    ppSkuLoading = false;
                    ppFirstFlushPart('skus');
                    try { repaintSkuPanel(); } catch (e) { console.error('[SKU fill] panel repaint failed:', e); }
                }
            }
        }
        async function ppFlushSkusInner() {
            const ids = Array.from(ppSkuQueue).filter(id => !ppItemSkus.has(id));
            ppSkuQueue.clear();
            for (let i = 0; i < ids.length; i += 200) {
                const r = await ppRequest('/pp/skus', { item_ids: ids.slice(i, i + 200) }, 20000);
                if (!(r.transport === 'ok' && r.http === 200 && r.data && r.data.status === 'ok')) return; // ask again next render
                ids.slice(i, i + 200).forEach(id => ppItemSkus.set(id, (r.data.skus || {})[id] || []));
            }
            let any = false;
            document.querySelectorAll(CONFIG.selectors.orderItem).forEach(card => {
                if (!fillMissingSkus(card)) return;
                any = true;
                // What the per-card pass derives from SKUs, redone for the filled ones.
                const skus = Array.from(card.querySelectorAll(`${CONFIG.selectors.itemDetailsContainer} li`))
                    .map(li => li.innerText).filter(t => t.startsWith('SKU: ')).map(t => t.toLowerCase());
                const cn = CONFIG.classNames;
                card.classList.remove(cn.highlightManila, cn.borderManila, cn.highlightLg, cn.borderLg, cn.highlightMultiItem);
                if (skus.some(t => t.includes('manila'))) card.classList.add(cn.highlightManila, cn.borderManila);
                else if (skus.some(t => t.includes('lg'))) card.classList.add(cn.highlightLg, cn.borderLg);
                else if (skus.length > 1) card.classList.add(cn.highlightMultiItem);
                sortCardItemsBySku(card);
            });
            if (any) { try { repaintSkuPanel(); } catch (e) { console.error('[SKU fill] panel repaint failed:', e); } }
        }

        // Items inside a card, sorted by SKU: box letter, then number, then the rest (v5.00, Javier:
        // "sort the SKUs inside a multi-SKU order by SKU ID, starting with A"). A21 < A22 < A49 <
        // A49 DeadLove < B18 < ... Visual only, through CSS `order` on eBay's flex container: the
        // elements are not moved, so eBay's page code and everything here that walks the items
        // (printing, the SKU panel, messages) still sees eBay's own order. No SKU sorts last.
        function sortCardItemsBySku(card) {
            const items = Array.from(card.querySelectorAll('.item'));
            if (items.length < 2 || new Set(items.map(i => i.parentElement)).size !== 1) return;
            const keyOf = (it) => {
                const li = Array.from(it.querySelectorAll(`${CONFIG.selectors.itemDetailsContainer} li`))
                    .find(l => /^SKU:\s*/.test(l.textContent.trim()));
                const sku = li ? li.textContent.trim().replace(/^SKU:\s*/, '') : '';
                const m = sku.match(/^([A-Za-z]+)(\d+)/);
                return { sku: sku, box: m ? m[1].toUpperCase() : '\uffff', num: m ? parseInt(m[2], 10) : Infinity };
            };
            const ranked = items.map((it, i) => ({ it, i, k: keyOf(it) })).sort((a, b) =>
                a.k.box.localeCompare(b.k.box) || (a.k.num - b.k.num) ||
                a.k.sku.localeCompare(b.k.sku, undefined, { numeric: true, sensitivity: 'base' }) || (a.i - b.i));
            ranked.forEach((x, rank) => {
                x.it.style.order = String(rank);
                x.it.classList.toggle('pp-last-item', rank === ranked.length - 1);
            });
            alignCompactColumns(card);
        }

        // Compact rows line up like a table (v5.10, Javier: "put all the Qty fields aligned with
        // each other"). Each item is its own list, so CSS cannot share a column width across them:
        // the SKU and Qty cells of every row in the card are set to the widest one in that card.
        function alignCompactColumns(card) {
            if (!card.classList.contains('pp-compact')) return;
            const lists = Array.from(card.querySelectorAll(`.item ${CONFIG.selectors.itemDetailsContainer}`));
            [/^SKU:/, /^(Qty|Quantity):/i].forEach(re => {
                const cells = lists.map(ul => Array.from(ul.children).find(li => re.test(li.textContent.trim()))).filter(Boolean);
                cells.forEach(li => { li.style.minWidth = ''; li.style.marginLeft = ''; });
                // Left edges first: the filled-SKU marker shifts some rows by a few pixels.
                const lefts = cells.map(li => li.getBoundingClientRect().left);
                const maxLeft = Math.max(...lefts);
                cells.forEach((li, i) => { if (maxLeft - lefts[i] > 0.5) li.style.marginLeft = (maxLeft - lefts[i]) + 'px'; });
                const w = Math.max(0, ...cells.map(li => li.getBoundingClientRect().width));
                if (w > 0) cells.forEach(li => { li.style.minWidth = Math.ceil(w) + 'px'; });
            });
        }

        // Re-checks the address exactly as the card now shows it, after Fix or
        // Edit (v4.67). Sends street to City/State/ZIP only: not the buyer's
        // name, not the country line. US addresses only.
        async function recheckCardAddress(card) {
            const cn = CONFIG.classNames;
            const addrEl = card.querySelector(`.${cn.addressContainer}`);
            const oid = (card.dataset.orderId || '').split(',')[0];
            if (!addrEl || !oid || !ppApiEnabled()) return;
            const badges = addrEl.querySelectorAll(`.${cn.addrWarningBadge}, .${cn.addrOkBadge}`);
            badges.forEach(b => b.style.display = 'none');
            const lines = addrEl.innerText.split('\n').map(l => l.trim()).filter(l => l);
            badges.forEach(b => b.style.display = '');
            if (!/^united states$/i.test(lines[lines.length - 1] || '')) return;
            const body = lines.slice(1, -1);
            if (body.length < 2) return;
            card.dataset.uspsStatus = 'checking';
            card.dataset.uspsNotes = JSON.stringify(['re-checking the corrected address…']);
            card.dataset.uspsSuggestion = '[]';
            paintUsps(card);
            const r = await ppRequest('/pp/address', { order_id: oid, lines: body }, 30000);
            const res = (r.transport === 'ok' && r.http === 200 && r.data) ? r.data : { status: 'error', notes: [ppDescribe(r)] };
            if (!card.isConnected) return;
            card.dataset.uspsStatus = res.status || 'error';
            card.dataset.uspsNotes = JSON.stringify(res.notes || []);
            card.dataset.uspsSuggestion = JSON.stringify(res.suggestion || []);
            paintUsps(card);
        }
        function paintUsps(card) {
            const cn = CONFIG.classNames;
            const status = card.dataset.uspsStatus;
            const addrEl = card.querySelector(`.${cn.addressContainer}`);
            if (!status || !addrEl) return;
            let badge = addrEl.querySelector(`.${cn.addrWarningBadge}, .${cn.addrOkBadge}`);
            if (!badge) return;
            if (status === 'warn' && badge.classList.contains(cn.addrOkBadge)) {
                const warn = document.createElement('span');
                warn.className = cn.addrWarningBadge;
                warn.innerHTML = `⚠<span class="${cn.addrWarningTooltip}"></span>`;
                badge.replaceWith(warn);
                badge = warn;
            }
            const tip = badge.querySelector(`.${cn.addrWarningTooltip}, .${cn.addrOkTooltip}`);
            if (!tip) return;
            tip.querySelectorAll('.usps-line').forEach(e => e.remove());
            const notes = JSON.parse(card.dataset.uspsNotes || '[]');
            const sugg = JSON.parse(card.dataset.uspsSuggestion || '[]');
            const prefix = (status === 'ok' || status === 'warn') ? '' : status === 'checking' ? 'USPS: ' : 'USPS check skipped: ';
            const line = document.createElement('span');
            line.className = 'usps-line';
            line.innerHTML = (tip.textContent.trim() ? '<br>' : '')
                + notes.map(n => `• ${prefix}${addrEsc(n)}`).join('<br>')
                + (sugg.length ? `<br>USPS version:<br>${sugg.map(addrEsc).join('<br>')}` : '');
            tip.appendChild(line);
            syncUseUspsButton(card, sugg);
            refreshAddressBanner();
        }
        // Shows "Use USPS" next to Edit/Copy when USPS offers an address that
        // differs from the card's (v4.68). While a USPS version is applied the
        // button reads "Undo USPS" and stays, whatever the re-check says.
        function syncUseUspsButton(card, sugg) {
            const cn = CONFIG.classNames;
            const actions = card.querySelector(CONFIG.selectors.addressActions);
            if (!actions) return;
            let btn = actions.querySelector(`.${cn.useUspsBtn}`);
            const applied = !!card.querySelector(`.${cn.addressContainer}`)?.dataset.preUspsHtml;
            if (!sugg.length && !applied) { btn?.previousSibling?.nodeType === 3 && btn.previousSibling.remove(); btn?.remove(); return; }
            if (!btn) {
                btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `fake-link ${cn.useUspsBtn}`;
                btn.title = 'Replace the address with the USPS version shown under the badge';
                const anchor = actions.querySelector(`.${cn.fixAddressBtn}`) || actions.querySelector(`.${cn.copyAddressBtn}`);
                if (!anchor) return;
                anchor.after(document.createTextNode('\u00a0\u00a0'), btn);
            }
            btn.textContent = applied ? 'Undo USPS' : 'Use USPS';
        }

        function readBuyerFullName(cardOrNameEl) {
            if (!cardOrNameEl) return '';
            const nameEl = cardOrNameEl.classList?.contains(CONFIG.classNames.addressFullname)
                ? cardOrNameEl
                : cardOrNameEl.querySelector('.print__address__fullname');
            if (!nameEl) return '';
            return Array.from(nameEl.childNodes)
                .filter(node => node.nodeType === Node.TEXT_NODE)
                .map(node => node.textContent)
                .join('')
                .trim();
        }

        function processOrderCard(orderItem, index) {
            console.debug(`[Tampermonkey][ORDERS] Processing order card index=${index}`);
            orderItem.id = `order-item-${index}`;
            const tcellItem = orderItem.querySelector(CONFIG.selectors.tcellItem);
            if (!tcellItem) {
                console.warn(`[Tampermonkey] Skipping incomplete order card at index ${index}.`);
                return;
            }
            cleanupCardInjections(orderItem);
            orderItem.querySelector('.btn--undo-combine')?.remove();
            const orderIdLinks = orderItem.querySelectorAll('.unique_order_id_container a[href*="orderId"]');
            const orderIdsArray = Array.from(orderIdLinks).map(link => new URLSearchParams(link.href).get('orderId') || link.innerText.trim()).filter(id => id);
            // Demo grouping (v5.07): the merged orders' ids ride on the host card, so profit is the
            // real sum of every order shown on it, exactly as for one of eBay's combined cards.
            if (PP_DEMO && orderItem.dataset.ppDemoIds) orderItem.dataset.ppDemoIds.split(',').forEach(id => { if (id && !orderIdsArray.includes(id)) orderIdsArray.push(id); });
            const allOrderIds = orderIdsArray.join(',');
            if (allOrderIds) orderItem.dataset.orderId = allOrderIds;

            if (orderItem.querySelector(`.${CONFIG.classNames.addressContainer}`)?.innerText.includes('Canada')) {
                orderItem.dataset.isCanadian = 'true';
                orderItem.querySelector(`.${CONFIG.classNames.addressContainer}`).innerHTML = orderItem.querySelector(`.${CONFIG.classNames.addressContainer}`).innerHTML.replace(/Canada/g, '<b><span style="color: red;">Canada</span></b>');
            }

            // --- Address integrity check ---
            // Validates the structural soundness of domestic shipping addresses and
            // injects a ⚠ icon with a hover tooltip listing any issues found.
            {
                const addrEl = orderItem.querySelector(`.${CONFIG.classNames.addressContainer}`);
                if (addrEl) {
                    const addrLines = addrEl.innerText.split('\n').map(l => l.trim()).filter(l => l);
                    const addrWarnings = validateAddress(addrLines);
                    const unitFix = normalizeAddressUnits(addrLines);
                    if (unitFix.changes.length) {
                        orderItem.dataset.addrFixable = '1';
                        addrWarnings.push(...unitFix.changes.map(c => `Fixable: ${c}`));
                    }
                    const fullnameEl = orderItem.querySelector(`.${CONFIG.classNames.addressFullname}`);
                    const badgeInsert = el => {
                        if (!fullnameEl) { addrEl.prepend(el); return; }
                        const br = fullnameEl.querySelector('br');
                        br ? fullnameEl.insertBefore(el, br) : fullnameEl.appendChild(el);
                    };
                    if (addrWarnings.length > 0) {
                        const tooltipItems = addrWarnings.map(w => `• ${addrEsc(w)}`).join('<br>');
                        const badge = document.createElement('span');
                        badge.className = CONFIG.classNames.addrWarningBadge;
                        badge.innerHTML = `⚠<span class="${CONFIG.classNames.addrWarningTooltip}">${tooltipItems}</span>`;
                        badgeInsert(badge);
                    } else {
                        const badge = document.createElement('span');
                        badge.className = CONFIG.classNames.addrOkBadge;
                        badge.innerHTML = `✔<span class="${CONFIG.classNames.addrOkTooltip}">Address looks correct</span>`;
                        badgeInsert(badge);
                    }
                }
            }

            if (allOrderIds && ppApiEnabled()) applyUspsCheck(orderItem, allOrderIds.split(',')[0]);
            if (allOrderIds && ppApiEnabled()) ppQueueEarnings(allOrderIds.split(','));

            // --- Append "United States" for domestic orders ---
            // eBay only renders a .print__address__country span for international
            // destinations (e.g. Canada); US addresses have no country line at all.
            // Absence of that span is the reliable US signal, so add the country
            // line explicitly — Copy and Print Envelope both read the address
            // block's text, so they pick it up automatically. Runs after the
            // integrity check so validation still sees eBay's original lines.
            {
                const addrEl = orderItem.querySelector(`.${CONFIG.classNames.addressContainer}`);
                if (addrEl && !addrEl.querySelector('.print__address__country')) {
                    const countrySpan = document.createElement('span');
                    countrySpan.className = 'print__address__country';
                    countrySpan.innerHTML = 'United States<br>';
                    addrEl.appendChild(countrySpan);
                }
            }

            orderItem.querySelectorAll(`${CONFIG.selectors.itemDescription} a[href*="&item="]`).forEach(itemLink => {
                const itemIDMatch = itemLink.href.match(/&item=(\d+)/);
                if (itemIDMatch?.[1]) {
                    const h2 = itemLink.closest(CONFIG.selectors.itemDescription)?.querySelector('h2');
                    if (h2) h2.insertAdjacentHTML('beforeend', ` <a href="${CONFIG.urls.revisePrefix}${itemIDMatch[1]}" target="_blank" class="${CONFIG.classNames.reviseLink}">revise</a>`);
                }
            });

            const orderIdContainer = orderItem.querySelector(CONFIG.selectors.orderIdContainer);
            const transactionCell = orderItem.querySelector(CONFIG.selectors.tcellTransaction);
            if (orderIdContainer && transactionCell) {
                let totalItemsPrice = 0;
                orderItem.querySelectorAll('.item').forEach(itemElement => {
                    const detailsList = itemElement.querySelector(CONFIG.selectors.itemDetailsContainer);
                    if (detailsList) {
                        let qty = 1;
                        const qtyLi = Array.from(detailsList.querySelectorAll('li')).find(li => /^(Quantity|Qty):/i.test(li.innerText.trim()));
                        if (qtyLi) {
                            const m = qtyLi.innerText.match(/^(?:Quantity|Qty):\s*(\d+)/i);
                            if (m) qty = parseInt(m[1], 10) || 1;
                        }

                        const priceLi = Array.from(detailsList.querySelectorAll('li')).find(li => li.innerText.trim().startsWith("Item price:") || li.innerText.trim().startsWith("Sold for:"));
                        if (priceLi) {
                            const priceMatch = priceLi.innerText.match(/\$(\d+\.\d{2})/);
                            if (priceMatch?.[1]) totalItemsPrice += parseFloat(priceMatch[1]);
                        }
                    }
                });

                // Orders over the tracking threshold ship with an eBay label (with
                // tracking), not a hand-addressed envelope. Tag the card so the
                // batch-selection filters can exclude it from the bulk envelope
                // run, and so it gets a +tracking link. Derived from the price
                // alone since v4.36 — the 📦 pill that used to let this be
                // toggled by hand is gone.
                const shipsWithLabel = totalItemsPrice > USER_CONFIG.trackingOrderAmountThreshold;
                orderItem.dataset.shipsWithLabel = shipsWithLabel ? 'true' : 'false';

                if (shipsWithLabel) {
                    orderIdLinks.forEach(link => {
                        const orderId = new URLSearchParams(link.href).get('orderId') || link.innerText.trim();
                        if (!ppNextInjected(link) || !ppNextInjected(link).classList.contains(CONFIG.classNames.addTrackingLink)) {
                            const actionType = USER_CONFIG.useAlternativeTracking ? 'track-v2' : 'track-v1';
                            link.insertAdjacentHTML('afterend', `<a href="#" class="${CONFIG.classNames.addTrackingLink}" data-action="${actionType}" data-order-id="${orderId}">+tracking</a>`);
                        }
                    });
                }

                orderIdLinks.forEach(link => {
                    const orderId = new URLSearchParams(link.href).get('orderId') || link.innerText.trim();
                    const noteLink = `<a href="#" class="${CONFIG.classNames.addNoteLink}" data-order-id="${orderId}">+note</a>`;
                    const trackingLink = ppNextInjected(link);

                    if (trackingLink && trackingLink.classList.contains(CONFIG.classNames.addTrackingLink)) {
                        // If tracking link exists, insert note link after it
                        trackingLink.insertAdjacentHTML('afterend', noteLink);
                    } else {
                        // Otherwise, insert note link after the order ID link
                        link.insertAdjacentHTML('afterend', noteLink);
                    }
                });

                const infoBlock = document.createElement('div');
                infoBlock.className = CONFIG.classNames.shippingInfoBlock;
                const totalHTML = totalItemsPrice > USER_CONFIG.trackingOrderAmountThreshold
                    ? `<strong style="color: #000; background: #ffd54f; padding: 2px 6px; border-radius: 4px; font-weight: 700;" class="pp-total">Total: $${totalItemsPrice.toFixed(2)}</strong>`
                    : `<strong class="pp-total">Total: $${totalItemsPrice.toFixed(2)}</strong>`;
                // Shipping is shown only when it matters (v4.93, Javier): when the buyer paid for it,
                // or the order goes to Canada. "Free Shipping" on every card was noise.
                let shippingText = '';
                if (transactionCell.querySelector(CONFIG.selectors.buyerPaidService)?.innerText.trim() && !transactionCell.querySelector(CONFIG.selectors.buyerPaidService)?.innerText.trim().includes("$0.00")) {
                    const shippingCostMatch = transactionCell.querySelector(CONFIG.selectors.buyerPaidService)?.innerText.trim().match(/\$\d+\.\d{2}/);
                    if (shippingCostMatch) shippingText = `Shipping: <span style="font-weight: bold; color: red;">${shippingCostMatch[0]}</span>`;
                }
                if (orderItem.dataset.isCanadian === 'true') shippingText = shippingText ? `${shippingText} 🇨🇦` : '🇨🇦 Canada';
                // The pipe gets its own element with equal margins: as plain " │ " text the space
                // after it collapsed against the Total pill (12px left, 4px right, v4.94).
                const sep = '<span class="pp-sep">│</span>';
                infoBlock.innerHTML = `<p>${orderIdContainer.innerHTML.trim()}${sep}${totalHTML}${shippingText ? `${sep}${shippingText}` : ''}</p>`;
                tcellItem.insertBefore(infoBlock, tcellItem.firstChild);
                transactionCell.style.display = 'none';

                // --- Buyer note callout ---
                // eBay tucks any buyer-left note inside .grouping_summary, which the
                // script hides wholesale. Surface it as a soft callout right under the
                // shipping info line so friendly notes don't get lost. Text-only
                // (textContent) to avoid injecting any buyer-supplied markup.
                const buyerNoteText = orderItem.querySelector('.buyer_note')?.textContent.trim();
                if (buyerNoteText) {
                    const noteEl = document.createElement('div');
                    noteEl.className = CONFIG.classNames.buyerNoteCallout;
                    noteEl.innerHTML = `<span class="buyer-note-icon">💬</span><span class="buyer-note-text"><span class="buyer-note-label">Buyer note:</span></span>`;
                    noteEl.querySelector('.buyer-note-text').append(buyerNoteText);
                    infoBlock.after(noteEl);
                }
            }

            fillMissingSkus(orderItem);
            let hasManila = false, hasLg = false, skuCount = 0;
            orderItem.querySelectorAll(`${CONFIG.selectors.itemDetailsContainer} li`).forEach(li => {
                const text = li.innerText;
                // Compact rows show just the price (v4.92, Javier). Done in CSS from this attribute,
                // so the li keeps its "Sold for:" text, which other code here reads.
                const priceOnly = text.trim().match(/^(?:Sold for|Item price):\s*(\S+)/i);
                if (priceOnly) li.dataset.ppPrice = priceOnly[1];
                if (/^(Quantity|Qty):\s*/i.test(text) && parseInt(text.replace(/^(?:Quantity|Qty):\s*/i, '')) > 1) li.classList.add(CONFIG.classNames.quantityMulti);
                if (text.startsWith("SKU: ")) {
                    skuCount++;
                    if (text.toLowerCase().includes('manila')) hasManila = true;
                    else if (text.toLowerCase().includes('lg')) hasLg = true;
                }
            });
            // Orders with 3+ items get one compact row per item (v4.90).
            orderItem.classList.toggle('pp-compact', orderItem.querySelectorAll('.item').length >= 3);
            sortCardItemsBySku(orderItem);
            if (hasManila) orderItem.classList.add(CONFIG.classNames.highlightManila, CONFIG.classNames.borderManila);
            else if (hasLg) orderItem.classList.add(CONFIG.classNames.highlightLg, CONFIG.classNames.borderLg);
            else if (skuCount > 1) orderItem.classList.add(CONFIG.classNames.highlightMultiItem);

            const addressActions = orderItem.querySelector(CONFIG.selectors.addressActions);
            if (addressActions) {
                addressActions.innerHTML = `<button type="button" class="fake-link ${CONFIG.classNames.editAddressBtn}" id="${CONFIG.ids.editAddressButton}${index}">Edit</button>&nbsp;&nbsp;<button type="button" class="fake-link ${CONFIG.classNames.copyAddressBtn}" id="${CONFIG.ids.copyAddressButton}${index}">Copy</button>`
                    + (orderItem.dataset.addrFixable === '1' ? `&nbsp;&nbsp;<button type="button" class="fake-link ${CONFIG.classNames.fixAddressBtn}" title="Apply the fixes listed under ⚠">Fix</button>` : '');
                const shipButton = document.createElement('button');
                shipButton.type = 'button';
                shipButton.className = CONFIG.classNames.markAsShippedBtn;
                shipButton.dataset.orderId = allOrderIds;
                shipButton.textContent = 'Mark as Shipped & Msg';
                shipButton.setAttribute('data-order-item-id', orderItem.id);
                const firstOrderId = allOrderIds.split(',')[0];

                const shipTomorrowContainer = document.createElement('div');
                shipTomorrowContainer.className = 'ship-when-wrap';
                shipTomorrowContainer.style.cssText = 'margin-top: 8px; text-align: left;';
                const shipTomorrowCheckboxId = `ship-tomorrow-checkbox-${index}`;
                const shipWhenFmt = { weekday: 'short', month: 'short', day: 'numeric' };
                const shipTodayLabel = new Date().toLocaleDateString('en-US', shipWhenFmt);
                const shipTomorrowLabel = computeNextShipDateSkippingSunday(1).toLocaleDateString('en-US', shipWhenFmt);
                shipTomorrowContainer.innerHTML = `
                    <input type="checkbox" id="${shipTomorrowCheckboxId}" class="ship-tomorrow-checkbox" checked hidden>
                    <div class="ship-when-row">
                        <span class="ship-when-label">Ships</span>
                        <div class="ship-when-seg" role="group" aria-label="Ship date">
                            <button type="button" class="ship-when-btn" data-when="today" aria-pressed="false">Today</button>
                            <button type="button" class="ship-when-btn ship-when-active" data-when="tomorrow" aria-pressed="true">Tomorrow</button>
                        </div>
                        <span class="ship-when-preview" data-today-label="${shipTodayLabel}" data-tomorrow-label="${shipTomorrowLabel}">${shipTomorrowLabel}</span>
                    </div>
                `;

                const thankYouMsgContainer = document.createElement('div');
                thankYouMsgContainer.style.cssText = 'margin-top: 4px; text-align: left;';
                const thankYouCheckboxId = `thank-you-checkbox-${index}`;
                thankYouMsgContainer.innerHTML = `
                    <input type="checkbox" id="${thankYouCheckboxId}" class="thank-you-checkbox" style="vertical-align: middle;" checked>
                    <label for="${thankYouCheckboxId}" class="thank-you-label" style="vertical-align: middle; font-size: 12px;">Send thank you msg</label>
                `;

                const messageContainer = document.createElement('div');
                messageContainer.className = CONFIG.classNames.messageContainer;

                const messageSelect = document.createElement('select');
                messageSelect.className = CONFIG.classNames.cannedMessageSelect;
                messageSelect.innerHTML = `
                    <option value="empty">Empty Message</option>
                    <option value="canned1">Late + Gift</option>
                    <option value="canned3">Late, no gift</option>
                    <option value="canned4">Preorder Sticker</option>
                `;

                const sendMessageButton = document.createElement('button');
                sendMessageButton.type = 'button';
                sendMessageButton.className = CONFIG.classNames.sendCannedMessageBtn;
                sendMessageButton.dataset.orderId = firstOrderId;
                sendMessageButton.textContent = 'Message';

                messageContainer.append(messageSelect, sendMessageButton);
                addressActions.after(messageContainer, shipButton, thankYouMsgContainer, shipTomorrowContainer);
            }
            const printButton = document.createElement('button');
            printButton.id = `${CONFIG.ids.createTemplateButton}${index}`;
            printButton.className = CONFIG.classNames.printEnvelopeBtn;
            printButton.textContent = "Print Envelope";
            const printRow = document.createElement('div');
            printRow.className = CONFIG.classNames.envPrintRow;
            printRow.appendChild(printButton);
            tcellItem.appendChild(printRow);

            renderPrintHistoryNote(orderItem);

            // "Buy shipping label" link — opens eBay's single-label page in a
            // focused tab; the /ship/single automation pre-fills it for an eBay
            // Standard Envelope (see the buy_label branch below).
            const firstOrderIdForLabel = (allOrderIds || '').split(',')[0];
            if (firstOrderIdForLabel) {
                const buyLabelLink = document.createElement('a');
                buyLabelLink.className = CONFIG.classNames.buyLabelLink;
                buyLabelLink.textContent = 'Buy shipping label →';
                buyLabelLink.href = `https://www.ebay.com/ship/single/${firstOrderIdForLabel}?tm_action=buy_label`;
                buyLabelLink.title = 'Open eBay\'s Buy Shipping Label page, pre-filled for an eBay Standard Envelope';
                buyLabelLink.addEventListener('click', (e) => {
                    e.preventDefault();
                    openAutomationTab(buyLabelLink.href, { active: true });
                });
                // Right after the button, before any "Sent to printer" note.
                printRow.insertBefore(buyLabelLink, printButton.nextSibling);
            }
            orderItem.style.opacity = '1';
        }

        // Which envelope format an order card packs into. LG-tagged orders —
        // SKU containing "lg", the blue-highlighted ones — need the large
        // envelope; everything else is a #10. The class is the primary signal
        // (processOrderCard sets it on every rebuild); the SKU scan is a
        // fallback for a card that has somehow lost its highlight, so the
        // format never silently degrades to #10 on a big item.
        function envelopeFormatForCard(orderItem) {
            if (!orderItem) return ENVELOPE_FORMATS.standard;
            if (orderItem.classList.contains(CONFIG.classNames.highlightLg)) return ENVELOPE_FORMATS.large;
            if (orderItem.classList.contains(CONFIG.classNames.highlightManila)) return ENVELOPE_FORMATS.standard;
            const skuLis = Array.from(orderItem.querySelectorAll(`${CONFIG.selectors.itemDetailsContainer} li`))
                .map(li => li.innerText)
                .filter(t => t.startsWith('SKU: '));
            if (skuLis.some(t => t.toLowerCase().includes('manila'))) return ENVELOPE_FORMATS.standard;
            if (skuLis.some(t => t.toLowerCase().includes('lg'))) return ENVELOPE_FORMATS.large;
            return ENVELOPE_FORMATS.standard;
        }

        // --- Envelope Printing Helper ---
        // Collects addresses from order cards and opens a single print window
        // with all envelopes. A batch that mixes #10 and large orders still
        // prints as ONE job — the page size is carried per envelope by a CSS
        // named page (see envelopePrintCSS).
        // ===================================================================
        // ENVELOPE HISTORY
        // ===================================================================
        // A durable record of what was printed and what eBay confirmed as
        // shipped, kept in GM storage so it survives reloads, tab closes and
        // script updates. It answers two questions the page itself cannot:
        // "did this order already go out?" and "have I printed this envelope
        // before?".
        //
        // ONE ROW PER ORDER ID, not per card. eBay confirms shipment per order
        // id, so a per-card row would have to guess which half of a combined
        // card a confirmation belonged to — the same trap as the single-slot
        // GM payloads that lost 11 of 12 orders in a batch. The cost is that a
        // combined card prints ONE envelope but writes TWO rows, so every row
        // carries `group`, the first order id on the card it was printed with:
        // count distinct groups for envelopes, rows for orders.
        //
        // Timestamps are epoch ms, formatted only at render time. A stored
        // pre-formatted date is a date you can no longer sort or filter.
        const ENVELOPE_HISTORY_MAX = 1500;
        let envelopeHistoryCache = null;

        function envelopeHistory() {
            if (envelopeHistoryCache) return envelopeHistoryCache;
            try {
                const raw = GM_getValue(ENVELOPE_HISTORY_KEY, null);
                const parsed = !raw ? {} : (typeof raw === 'string' ? JSON.parse(raw) : raw);
                envelopeHistoryCache = (parsed && typeof parsed === 'object') ? parsed : {};
                cleanLegacyBuyerNames(envelopeHistoryCache);
            } catch (e) {
                console.warn('[Altheastix][hist] history unreadable — starting from empty:', e);
                envelopeHistoryCache = {};
            }
            return envelopeHistoryCache;
        }

        // Rows written before v4.53 hold the badge text in their buyer name.
        // Cleaned in place on load, and saved back only when something actually
        // changed, so an already-clean store costs one pass and no write.
        function cleanLegacyBuyerNames(map) {
            let dirty = false;
            Object.values(map).forEach(row => {
                if (!row || typeof row.buyer !== 'string') return;
                const cleaned = row.buyer.split(/[\u2714\u26A0]/)[0].trim();
                if (cleaned !== row.buyer) { row.buyer = cleaned; dirty = true; }
            });
            if (dirty) {
                try {
                    GM_setValue(ENVELOPE_HISTORY_KEY, JSON.stringify(map));
                    console.log('[Altheastix][hist] cleaned badge text out of stored buyer names');
                } catch (e) { console.warn('[Altheastix][hist] could not save cleaned names:', e); }
            }
        }

        function writeEnvelopeHistory(map) {
            try {
                const ids = Object.keys(map);
                if (ids.length > ENVELOPE_HISTORY_MAX) {
                    // Oldest touched go first, so the store cannot grow forever.
                    ids.sort((a, b) => (map[a].lastTouchedAt || 0) - (map[b].lastTouchedAt || 0));
                    ids.slice(0, ids.length - ENVELOPE_HISTORY_MAX).forEach(id => { delete map[id]; });
                }
                GM_setValue(ENVELOPE_HISTORY_KEY, JSON.stringify(map));
                envelopeHistoryCache = map;
                return true;
            } catch (e) {
                // Never let a failed write break a print or a shipment. The
                // history is a record of the work, not part of doing it.
                console.error('[Altheastix][hist] could not save history:', e);
                return false;
            }
        }

        // Reads what a card can tell us about itself. textContent, not
        // innerText: innerText forces a layout pass per read and this runs over
        // every item of every card being printed.
        function cardHistoryFacts(card) {
            const ids = (card.dataset.orderId || '').split(',').map(s => s.trim()).filter(Boolean);
            const buyer = readBuyerFullName(card);
            const skus = [];
            card.querySelectorAll('.item').forEach(itemEl => {
                const details = itemEl.querySelector('[class*="item__details"]');
                if (!details) return;
                details.querySelectorAll('li').forEach(li => {
                    const text = (li.textContent || '').trim();
                    if (text.startsWith('SKU:')) skus.push(text.replace('SKU:', '').trim());
                });
            });
            return { ids: ids, buyer: buyer, skus: skus };
        }

        function findCardByAnyOrderId(orderId) {
            return Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .find(card => (card.dataset.orderId || '').split(',').map(s => s.trim()).includes(orderId)) || null;
        }

        // `entries` is [{ card, format, size, canada }], one per envelope that
        // was actually built — not per card asked for, since a card with no
        // address block produces nothing to record.
        function recordEnvelopesPrinted(entries) {
            const map = envelopeHistory();
            const now = Date.now();
            let rows = 0, envelopes = 0;
            entries.forEach(entry => {
                const facts = cardHistoryFacts(entry.card);
                if (!facts.ids.length) return;
                envelopes++;
                const group = facts.ids[0];
                facts.ids.forEach(id => {
                    const prev = map[id] || {};
                    map[id] = Object.assign({}, prev, {
                        orderId: id,
                        group: group,
                        buyer: facts.buyer || prev.buyer || '',
                        skus: facts.skus.join(' | ') || prev.skus || '',
                        format: entry.format || prev.format || '',
                        size: entry.size || prev.size || '',
                        canada: !!entry.canada,
                        firstPrintedAt: prev.firstPrintedAt || now,
                        lastPrintedAt: now,
                        printCount: (prev.printCount || 0) + 1,
                        shippedAt: prev.shippedAt || null,
                        lastTouchedAt: now
                    });
                    rows++;
                });
            });
            if (rows) writeEnvelopeHistory(map);
            // Repaint each card's note from the history we just wrote. A failed
            // write leaves the note showing the older count, which is correct:
            // the note reports what was recorded, not what was attempted.
            entries.forEach(entry => renderPrintHistoryNote(entry.card, { animate: true }));
            console.log(`[Altheastix][hist] print recorded — ${envelopes} envelope(s), ${rows} order row(s)`);
        }

        // Called when eBay CONFIRMS a shipment, never when one is merely
        // requested — a row here means the order actually went out.
        function recordEnvelopeShipped(orderId) {
            if (!orderId || PP_DEMO) return;   // demo shipments are not real: keep them out of History
            const map = envelopeHistory();
            const now = Date.now();
            const prev = map[orderId] || {};
            // An order can ship without ever printing an envelope here (an eBay
            // label, or a print from before this feature existed), so the row is
            // created rather than requiring a matching print.
            let buyer = prev.buyer || '', skus = prev.skus || '';
            if (!buyer || !skus) {
                const card = findCardByAnyOrderId(orderId);
                if (card) {
                    const facts = cardHistoryFacts(card);
                    buyer = buyer || facts.buyer;
                    skus = skus || facts.skus.join(' | ');
                }
            }
            map[orderId] = Object.assign({}, prev, {
                orderId: orderId,
                group: prev.group || orderId,
                buyer: buyer,
                skus: skus,
                // First confirmation wins. A second one is eBay repeating
                // itself, not the order shipping twice.
                shippedAt: prev.shippedAt || now,
                lastTouchedAt: now
            });
            writeEnvelopeHistory(map);
            console.log(`[Altheastix][hist] shipped recorded — ${orderId}`);
        }

        // The print-before warning shown on a card: the busiest prior row among
        // this card's order ids, or null if none of them was ever printed.
        function priorPrintForCard(card) {
            const map = envelopeHistory();
            const ids = (card.dataset.orderId || '').split(',').map(s => s.trim()).filter(Boolean);
            let best = null;
            ids.forEach(id => {
                const row = map[id];
                if (!row || !row.printCount) return;
                if (!best || (row.lastPrintedAt || 0) > (best.lastPrintedAt || 0)) best = row;
            });
            return best;
        }

        // Draws (or redraws) the "Sent to printer" note on ONE card from
        // whatever the history currently says, and is the only place that note
        // is built. Called on every card render AND straight after a print, so
        // the card answers the click instead of waiting for eBay's next
        // repaint. Safe to call on a card that was never printed: it removes a
        // stale note and stops.
        //
        // A quiet warning, not a block: reprinting is sometimes exactly what
        // you want (a jam, a smudge), so this says what happened and gets out
        // of the way. Worded "sent to printer", not "printed": the browser
        // never reports whether the print dialog was confirmed, so
        // lastPrintedAt is only when the job was handed off.
        function renderPrintHistoryNote(card, options) {
            try {
                if (!card) return;
                const row = card.querySelector(`.${CONFIG.classNames.envPrintRow}`);
                if (!row) return;
                row.querySelectorAll(`.${CONFIG.classNames.envReprintPill}`).forEach(el => el.remove());
                const prior = priorPrintForCard(card);
                if (!prior) return;
                const note = document.createElement('span');
                note.className = CONFIG.classNames.envReprintPill;
                if (options && options.animate) note.classList.add(CONFIG.classNames.envPrintNoteFresh);
                const ago = historyAgo(prior.lastPrintedAt);
                // "last 3d ago" reads fine; "last today" does not.
                const when = /ago$/.test(ago) ? `last ${ago}` : ago;
                note.textContent = prior.printCount === 1
                    ? `Sent to printer ${ago}`
                    : `Sent to printer ${prior.printCount}× · ${when}`;
                note.title = `Last sent to printer ${historyStamp(prior.lastPrintedAt)}` +
                    `\nThe browser can't tell whether the print dialog was confirmed or cancelled.` +
                    (prior.shippedAt ? `\nShipped ${historyStamp(prior.shippedAt)}` : '\nNot confirmed as shipped yet');
                row.appendChild(note);
            } catch (e) { console.warn('[Altheastix][hist] print note skipped:', e); }
        }

        function historyAgo(ms) {
            if (!ms) return '';
            const days = Math.floor((Date.now() - ms) / 86400000);
            if (days <= 0) return 'today';
            if (days === 1) return 'yesterday';
            if (days < 30) return `${days}d ago`;
            const months = Math.floor(days / 30);
            return months === 1 ? '1mo ago' : `${months}mo ago`;
        }

        function historyStamp(ms) {
            if (!ms) return '';
            const d = new Date(ms);
            return `${d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit' })} ${d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' })}`;
        }

        function envelopeHistoryRows() {
            return Object.values(envelopeHistory())
                .sort((a, b) => (b.lastTouchedAt || 0) - (a.lastTouchedAt || 0));
        }

        function envelopeHistoryCSV(rows) {
            const header = ['order_id', 'envelope_group', 'buyer', 'skus', 'format', 'size', 'canada',
                'print_count', 'first_printed', 'last_printed', 'shipped_at', 'status'];
            const esc = (v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
            const lines = [header.join(',')];
            rows.forEach(r => {
                const status = r.shippedAt ? 'shipped' : (r.printCount ? 'printed, not shipped' : 'recorded');
                lines.push([r.orderId, r.group, r.buyer, r.skus, r.format, r.size, r.canada ? 'yes' : 'no',
                    r.printCount || 0, historyStamp(r.firstPrintedAt), historyStamp(r.lastPrintedAt),
                    historyStamp(r.shippedAt), status].map(esc).join(','));
            });
            return lines.join('\r\n');
        }

        function downloadEnvelopeHistoryCSV(rows) {
            // BOM first, or Excel opens the accented buyer names as mojibake.
            const blob = new Blob(['﻿' + envelopeHistoryCSV(rows)], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `altheastix-envelopes-${new Date().toISOString().slice(0, 10)}.csv`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            console.log(`[Altheastix][hist] exported ${rows.length} row(s) to CSV`);
        }

        function altheastixEnvelopeHistory(copy) {
            const rows = envelopeHistoryRows();
            const shipped = rows.filter(r => r.shippedAt).length;
            const openPrints = rows.filter(r => r.printCount && !r.shippedAt).length;
            console.log(`[Altheastix][hist] ${rows.length} order row(s) — ${new Set(rows.filter(r => r.printCount).map(r => r.group)).size} envelope(s), ${shipped} shipped, ${openPrints} printed but not shipped`);
            console.table(rows.slice(0, 100).map(r => ({
                order: r.orderId, buyer: r.buyer, skus: r.skus, prints: r.printCount || 0,
                printed: historyStamp(r.lastPrintedAt), shipped: historyStamp(r.shippedAt)
            })));
            if (copy) {
                try { GM_setClipboard(envelopeHistoryCSV(rows)); console.log('[Altheastix][hist] CSV copied to clipboard.'); }
                catch (e) { console.warn('[Altheastix][hist] clipboard copy failed:', e); }
            }
            return rows;
        }

        // --- History modal ---
        // Deliberately a modal rather than another fixed panel: the SKU panel
        // and the defaults panel already stack against the viewport height and
        // a third one would fight them for space on short screens.
        function showEnvelopeHistoryModal() {
            document.querySelector('.altheastix-history-overlay')?.remove();
            const isDarkMode = localStorage.getItem(CONFIG.localStorageKeys.darkMode) !== 'false';
            const bg = isDarkMode ? '#1e1e1e' : '#fff';
            const fg = isDarkMode ? '#e0e0e0' : '#000';
            const inputBg = isDarkMode ? '#2c2c2c' : '#fff';
            const inputBorder = isDarkMode ? '#555' : '#ccc';
            const mutedFg = isDarkMode ? '#999' : '#888';
            const accent = isDarkMode ? '#78BFFF' : '#0070d2';
            const rowBorder = isDarkMode ? '#333' : '#eee';

            const overlay = document.createElement('div');
            overlay.className = 'altheastix-history-overlay';
            overlay.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.5);z-index:10001;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);';
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

            const modal = document.createElement('div');
            modal.style.cssText = `background:${bg};color:${fg};border-radius:12px;padding:20px 24px;width:980px;max-width:94vw;max-height:88vh;display:flex;flex-direction:column;box-shadow:0 8px 30px rgba(0,0,0,0.3);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;`;

            const header = document.createElement('div');
            header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;';
            const title = document.createElement('h3');
            title.textContent = 'Envelope history';
            title.style.cssText = `margin:0;font-size:18px;color:${fg};`;
            const closeBtn = document.createElement('button');
            closeBtn.textContent = '✕';
            closeBtn.style.cssText = `background:none;border:none;font-size:18px;cursor:pointer;color:${mutedFg};padding:4px 8px;border-radius:4px;`;
            closeBtn.onclick = () => overlay.remove();
            header.append(title, closeBtn);

            const controls = document.createElement('div');
            controls.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;';
            const rangeSel = document.createElement('select');
            [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['0', 'Everything']]
                .forEach(([value, label]) => {
                    const opt = document.createElement('option');
                    opt.value = value; opt.textContent = label;
                    rangeSel.appendChild(opt);
                });
            rangeSel.value = '30';
            rangeSel.style.cssText = `padding:6px 8px;border-radius:6px;border:1px solid ${inputBorder};background:${inputBg};color:${fg};font-size:13px;`;
            const search = document.createElement('input');
            search.type = 'search';
            search.placeholder = 'Filter by order id, buyer or SKU…';
            search.style.cssText = `flex:1;min-width:200px;padding:6px 10px;border-radius:6px;border:1px solid ${inputBorder};background:${inputBg};color:${fg};font-size:13px;`;
            const onlyOpen = document.createElement('label');
            onlyOpen.style.cssText = `display:flex;align-items:center;gap:6px;font-size:13px;color:${mutedFg};cursor:pointer;`;
            const onlyOpenBox = document.createElement('input');
            onlyOpenBox.type = 'checkbox';
            onlyOpen.append(onlyOpenBox, document.createTextNode('Printed but not shipped'));
            const exportBtn = document.createElement('button');
            exportBtn.textContent = 'Export CSV';
            exportBtn.style.cssText = `padding:6px 12px;border-radius:6px;border:1px solid ${inputBorder};background:${inputBg};color:${fg};font-size:13px;font-weight:600;cursor:pointer;`;
            controls.append(rangeSel, search, onlyOpen, exportBtn);

            const summary = document.createElement('div');
            summary.style.cssText = `font-size:12px;color:${mutedFg};margin-bottom:8px;`;

            const tableWrap = document.createElement('div');
            tableWrap.style.cssText = 'overflow:auto;flex:1;min-height:120px;';
            const table = document.createElement('table');
            table.style.cssText = 'width:100%;border-collapse:collapse;font-size:12.5px;';
            const thead = document.createElement('thead');
            const headRow = document.createElement('tr');
            ['Order(s)', 'Buyer', 'SKUs', 'Prints', 'Printed', 'Shipped'].forEach(label => {
                const th = document.createElement('th');
                th.textContent = label;
                th.style.cssText = `text-align:left;padding:6px 8px;border-bottom:1px solid ${rowBorder};position:sticky;top:0;background:${bg};color:${mutedFg};font-weight:600;white-space:nowrap;`;
                headRow.appendChild(th);
            });
            thead.appendChild(headRow);
            const tbody = document.createElement('tbody');
            table.append(thead, tbody);
            tableWrap.appendChild(table);

            let visibleRows = [];
            const render = () => {
                const days = parseInt(rangeSel.value, 10);
                const cutoff = days > 0 ? Date.now() - days * 86400000 : 0;
                const needle = search.value.trim().toLowerCase();
                visibleRows = envelopeHistoryRows().filter(r => {
                    if (cutoff && (r.lastTouchedAt || 0) < cutoff) return false;
                    if (onlyOpenBox.checked && (!r.printCount || r.shippedAt)) return false;
                    if (!needle) return true;
                    return `${r.orderId} ${r.buyer} ${r.skus}`.toLowerCase().includes(needle);
                });
                // One row per ENVELOPE. A combined card is a single print job,
                // so listing its orders as separate rows would overstate how
                // many envelopes went out. The order ids stack inside the first
                // cell, and the Shipped cell keeps one entry per order, lined up
                // with them, because eBay confirms each order separately and an
                // envelope can sit half confirmed.
                const grouped = new Map();
                visibleRows.forEach(r => {
                    const key = r.group || r.orderId;
                    if (!grouped.has(key)) grouped.set(key, []);
                    grouped.get(key).push(r);
                });
                const envelopeRows = Array.from(grouped.values()).map(orders => {
                    // Stable order inside the cell, so the ids and their shipped
                    // entries always pair up the same way.
                    orders.sort((a, b) => String(a.orderId).localeCompare(String(b.orderId)));
                    const withPrint = orders.find(o => o.printCount) || orders[0];
                    return {
                        orders: orders,
                        buyer: (orders.find(o => o.buyer) || {}).buyer || '',
                        skus: (orders.find(o => o.skus) || {}).skus || '',
                        printCount: withPrint.printCount || 0,
                        canada: !!withPrint.canada,
                        lastPrintedAt: Math.max(...orders.map(o => o.lastPrintedAt || 0)),
                        lastTouchedAt: Math.max(...orders.map(o => o.lastTouchedAt || 0))
                    };
                }).sort((a, b) => b.lastTouchedAt - a.lastTouchedAt);

                tbody.textContent = '';
                if (!envelopeRows.length) {
                    const tr = document.createElement('tr');
                    const td = document.createElement('td');
                    td.colSpan = 6;
                    td.textContent = 'Nothing recorded for this filter yet.';
                    td.style.cssText = `padding:18px 8px;color:${mutedFg};text-align:center;`;
                    tr.appendChild(td);
                    tbody.appendChild(tr);
                } else {
                    const cellBase = `padding:5px 8px;border-bottom:1px solid ${rowBorder};vertical-align:top;`;
                    const addCell = (tr, extraStyle) => {
                        const td = document.createElement('td');
                        td.style.cssText = cellBase + (extraStyle || '');
                        tr.appendChild(td);
                        return td;
                    };
                    const addLine = (td, text, color) => {
                        const line = document.createElement('div');
                        // textContent throughout: buyer names, SKUs and order ids
                        // are page data, never markup.
                        line.textContent = text;
                        line.style.cssText = `line-height:1.55;${color ? `color:${color};` : ''}`;
                        td.appendChild(line);
                        return line;
                    };
                    const pendingColor = isDarkMode ? '#f0a35e' : '#b35c00';

                    envelopeRows.forEach(env => {
                        const tr = document.createElement('tr');

                        const orderTd = addCell(tr, 'white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;');
                        env.orders.forEach(o => addLine(orderTd, o.orderId));

                        addLine(addCell(tr), env.buyer || '\u2014');
                        addLine(addCell(tr), env.skus || '\u2014');
                        addLine(addCell(tr), env.printCount ? `${env.printCount}\u00d7${env.canada ? ' \ud83c\udde8\ud83c\udde6' : ''}` : '\u2014');
                        addLine(addCell(tr), env.lastPrintedAt ? historyStamp(env.lastPrintedAt) : '\u2014');

                        // One entry per order, never collapsed: a combined
                        // envelope with one order still unconfirmed must read as
                        // unfinished, not as shipped.
                        const shippedTd = addCell(tr, 'white-space:nowrap;');
                        env.orders.forEach(o => {
                            if (o.shippedAt) addLine(shippedTd, historyStamp(o.shippedAt));
                            else addLine(shippedTd, o.printCount ? 'not yet' : '\u2014', o.printCount ? pendingColor : '');
                        });

                        tbody.appendChild(tr);
                    });
                }
                const envelopes = envelopeRows.filter(env => env.printCount).length;
                const shipped = visibleRows.filter(r => r.shippedAt).length;
                const open = visibleRows.filter(r => r.printCount && !r.shippedAt).length;
                summary.textContent = `${envelopes} envelope(s) \u00b7 ${visibleRows.length} order(s) \u00b7 ${shipped} shipped \u00b7 ${open} printed but not shipped`;
            };

            rangeSel.addEventListener('change', render);
            search.addEventListener('input', render);
            onlyOpenBox.addEventListener('change', render);
            exportBtn.addEventListener('click', () => downloadEnvelopeHistoryCSV(visibleRows));

            const footer = document.createElement('div');
            footer.style.cssText = `margin-top:10px;font-size:11px;color:${mutedFg};`;
            footer.textContent = 'Printed is recorded when an envelope goes to the printer; shipped only when eBay confirms it. Kept locally in this browser.';

            modal.append(header, controls, summary, tableWrap, footer);
            overlay.appendChild(modal);
            document.body.appendChild(overlay);
            render();
            search.focus();

            const onEsc = (e) => {
                if (e.key !== 'Escape') return;
                overlay.remove();
                document.removeEventListener('keydown', onEsc);
            };
            document.addEventListener('keydown', onEsc);
        }

        try {
            unsafeWindow.altheastixEnvelopeHistory = altheastixEnvelopeHistory;
        } catch (e) {
            try {
                window.altheastixEnvelopeHistory = altheastixEnvelopeHistory;
            } catch (e2) { console.warn('[Altheastix][hist] diagnostics not reachable from the page console.'); }
        }

        // Another tab (a shipping automation tab, or a second bulk page) can
        // write history too, so drop the cache when it changes underneath us.
        try {
            GM_addValueChangeListener(ENVELOPE_HISTORY_KEY, (name, oldValue, newValue, remote) => {
                if (remote) envelopeHistoryCache = null;
            });
        } catch (e) {}

        function printEnvelopes(orderCards) {
            const envelopeHTMLs = [];
            const usedFormats = [];
            const debugRows = [];
            const printedEntries = [];
            orderCards.forEach(orderItem => {
                const addressEl = orderItem.querySelector(`.${CONFIG.classNames.addressContainer}`);
                if (!addressEl) return;
                const format = envelopeFormatForCard(orderItem);
                const addrBadges = addressEl.querySelectorAll(`.${CONFIG.classNames.addrWarningBadge}, .${CONFIG.classNames.addrOkBadge}`);
                addrBadges.forEach(b => b.style.display = 'none');
                const addressHTML = addressEl.innerText.replaceAll("\n", "<br>");
                addrBadges.forEach(b => b.style.display = '');
                const isCanadian = orderItem.dataset.isCanadian === 'true'
                    || /canada/i.test(addressEl.innerText);
                // Stamp reminder: sized to fit under a standard USPS international stamp (~1.25in × 1.5in)
                const stampReminder = isCanadian
                    ? `<div style="position:absolute;top:${format.stampTopPx}px;right:0;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:5px 6px;border:1px dashed rgba(0,0,0,0.18);border-radius:2px;text-align:center;font-family:Arial;box-sizing:border-box;opacity:0.35;"><span style="font-size:22px;line-height:1;">🇨🇦</span><span style="font-size:10px;font-weight:bold;color:#444;line-height:1.2;white-space:nowrap;">Int'l Stamp</span></div>`
                    : '';
                envelopeHTMLs.push(buildEnvelopeHTML(addressHTML, format, stampReminder));
                usedFormats.push(format);
                printedEntries.push({ card: orderItem, format: format.key, size: format.sizeLabel, canada: isCanadian });
                debugRows.push({ card: orderItem.id || '(no id)', format: format.key, size: format.sizeLabel, canada: isCanadian });
            });
            if (envelopeHTMLs.length === 0) return;
            // Recorded here, not after window.print(): the browser never tells
            // us whether the user actually completed or cancelled the print
            // dialog, so "sent to the printer" is the only honest event. A
            // cancelled print shows as a print in the history, which is the
            // safe direction for a reprint warning.
            try { recordEnvelopesPrinted(printedEntries); } catch (e) { console.error('[Altheastix][hist] print not recorded:', e); }
            const css = envelopePrintCSS(usedFormats);
            const largeCount = usedFormats.filter(f => f.key === 'large').length;
            console.log(`[Altheastix][env] printing ${envelopeHTMLs.length} envelope(s): ${envelopeHTMLs.length - largeCount} standard, ${largeCount} large`);
            console.table(debugRows);
            console.debug('[Altheastix][env] page CSS →', css);
            const printwin = window.open("", "_blank");
            printwin.document.write(`<html><head><style>${css}</style></head><body>` + envelopeHTMLs.join('') + '</body></html>');
            printwin.document.close();
            printwin.focus();
            printwin.print();
            printwin.close();
        }

        // Console diagnostic: what each order card on the page WOULD print on,
        // without opening a print dialog. Run altheastixEnvelopeReport() in the
        // console to check LG detection against the cards you can see.
        function altheastixEnvelopeReport() {
            const cards = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem));
            const rows = cards.map(card => {
                const format = envelopeFormatForCard(card);
                const skus = Array.from(card.querySelectorAll(`${CONFIG.selectors.itemDetailsContainer} li`))
                    .map(li => li.innerText.trim())
                    .filter(t => t.startsWith('SKU: '))
                    .map(t => t.replace(/^SKU:\s*/, ''))
                    .join(' | ');
                return {
                    card: card.id || '(no id)',
                    order: card.dataset.orderId || '',
                    format: format.key,
                    size: format.sizeLabel,
                    lgClass: card.classList.contains(CONFIG.classNames.highlightLg),
                    manilaClass: card.classList.contains(CONFIG.classNames.highlightManila),
                    skus: skus
                };
            });
            console.log(`[Altheastix][env] ${rows.length} card(s); large=${rows.filter(r => r.format === 'large').length}`);
            console.table(rows);
            console.log('[Altheastix][env] CSS for printing all of them →', envelopePrintCSS(rows.map(r => ENVELOPE_FORMATS[r.format])));
            return rows;
        }
        try {
            unsafeWindow.altheastixEnvelopeReport = altheastixEnvelopeReport;
        } catch (e) {
            try {
                window.altheastixEnvelopeReport = altheastixEnvelopeReport;
            } catch (e2) { console.warn('[Altheastix][env] diagnostics not reachable from the page console.'); }
        }

        // Sets the "ship today vs tomorrow" state for one order card: the hidden
        // checkbox the ship/message logic reads, the segmented-button styling,
        // and the live ship-date preview.
        function setShipWhenState(cardEl, isTomorrow) {
            if (!cardEl) return;
            const cb = cardEl.querySelector('.ship-tomorrow-checkbox');
            if (cb instanceof HTMLInputElement) cb.checked = isTomorrow;
            cardEl.querySelectorAll('.ship-when-btn').forEach((b) => {
                const active = (b.dataset.when === 'tomorrow') === isTomorrow;
                b.classList.toggle('ship-when-active', active);
                b.setAttribute('aria-pressed', String(active));
            });
            const preview = cardEl.querySelector('.ship-when-preview');
            if (preview) {
                const todayLabel = preview.dataset.todayLabel || '';
                const tomorrowLabel = preview.dataset.tomorrowLabel || '';
                preview.textContent = isTomorrow ? tomorrowLabel : todayLabel;
            }
        }

        // Greys out the message-dependent control on a card (the ship-date
        // segmented control) when its thank-you message is turned off, and
        // keeps the Mark-as-Shipped button label in sync ("& Msg" when on).
        function setCardMsgGating(cardEl, thankYouOn) {
            if (!cardEl) return;
            const wrap = cardEl.querySelector('.ship-when-wrap');
            if (wrap) wrap.classList.toggle('is-msg-disabled', !thankYouOn);
            const shipBtn = cardEl.querySelector('.' + CONFIG.classNames.markAsShippedBtn);
            if (shipBtn && !shipBtn.classList.contains(CONFIG.classNames.markAsShippedWaiting)) {
                shipBtn.textContent = thankYouOn ? 'Mark as Shipped & Msg' : 'Mark as Shipped';
            }
        }

        // ===================================================================
        // SHIP OUTCOME TRACKING
        // ===================================================================
        // A ship request used to have exactly one possible ending on this
        // page: confirmation. If the automation tab died, was closed, never
        // loaded, or hit its own watchdog, nothing was ever written back and
        // the card sat forever showing a green check over the words "Marked as
        // Shipped". It now has three endings — pending, confirmed, failed —
        // and two independent ways to reach the third:
        //
        //   1. SHIP_FAILED_KEY, written by the automation tab's watchdog.
        //      Fast and specific, but useless if the tab never got far enough
        //      to arm a watchdog.
        //   2. A deadline timer here on the main page. Slower, but it cannot
        //      be defeated by a tab that is gone.
        //
        // Whichever lands first wins; a confirmation arriving late always
        // beats a failure, so a merely-slow eBay resolves to shipped.

        const shipDeadlineTimers = new Map();

        // --- Ship diagnostics ---
        // Every state transition in the ship lifecycle logs here, and the last
        // 300 entries are kept so a whole batch can be dumped in one go:
        //   altheastixShipReport()      → copyable text summary
        //   altheastixShipReport(true)  → also copies it to the clipboard
        // Function declarations, not const arrows: this file has been bitten
        // before by a helper still in its TDZ when an early caller reached it.
        const shipLogBuffer = [];
        function SHIPDBG(event, data) {
            const stamp = new Date().toLocaleTimeString('en-US', { hour12: false });
            const entry = { t: stamp, event: event, data: data === undefined ? null : data };
            shipLogBuffer.push(entry);
            if (shipLogBuffer.length > 300) shipLogBuffer.shift();
            console.log(`[Altheastix][ship] ${stamp} ${event}`, data === undefined ? '' : data);
        }
        // Defaults-panel diagnostics. Same shape as SHIPDBG, separate buffer,
        // because the failure mode here is silent: a setting reverts and
        // nothing on screen says so. Console helpers:
        //   altheastixConfigReport()  → stored values + per-card state
        //   altheastixConfigDryRun()  → what the NEXT repaint would change,
        //                               without changing anything
        const cfgLogBuffer = [];
        function CFGDBG(event, data) {
            const stamp = new Date().toLocaleTimeString('en-US', { hour12: false });
            cfgLogBuffer.push({ t: stamp, event: event, data: data === undefined ? null : data });
            if (cfgLogBuffer.length > 200) cfgLogBuffer.shift();
            console.log(`[Altheastix][cfg] ${stamp} ${event}`, data === undefined ? '' : data);
        }
        function cfgStoredDefaults() {
            let thanks = true, tomorrow = true, autoSend = true;
            try { thanks = !!GM_getValue(THANK_YOU_GLOBAL_KEY, true); } catch (e) {}
            try { tomorrow = !!GM_getValue(SHIP_WHEN_TOMORROW_KEY, true); } catch (e) {}
            try { autoSend = !!GM_getValue(AUTO_SEND_MESSAGES_KEY, true); } catch (e) {}
            return { thankYou: thanks, shipTomorrow: tomorrow, autoSend: autoSend };
        }
        function cfgCardState(card) {
            const thanksBox = card.querySelector('.thank-you-checkbox');
            const activeBtn = card.querySelector('.ship-when-btn.ship-when-active');
            return {
                card: card.id,
                seeded: card.dataset.cfgSeeded === '1',
                thankYou: thanksBox instanceof HTMLInputElement ? thanksBox.checked : null,
                shipWhen: activeBtn ? activeBtn.dataset.when : null
            };
        }
        function altheastixConfigReport() {
            const stored = cfgStoredDefaults();
            const cards = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem)).map(cfgCardState);
            const drift = cards.filter((c) => c.thankYou !== stored.thankYou || (c.shipWhen === 'tomorrow') !== stored.shipTomorrow);
            console.log('[Altheastix][cfg] stored defaults:', stored);
            console.log(`[Altheastix][cfg] ${cards.length} cards, ${drift.length} differing from defaults (per-card overrides):`);
            console.table(cards);
            return { stored: stored, cards: cards, overrides: drift };
        }
        // No-op simulator: reports exactly which cards the next repaint would
        // touch. Before v4.37 this was "all of them" every single time.
        function altheastixConfigDryRun() {
            const stored = cfgStoredDefaults();
            const all = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem));
            const wouldSeed = all.filter((c) => c.dataset.cfgSeeded !== '1');
            const wouldPreserve = all.filter((c) => c.dataset.cfgSeeded === '1');
            console.log('[Altheastix][cfg] DRY RUN — no changes made');
            console.log(`  stored defaults      : thankYou=${stored.thankYou} shipTomorrow=${stored.shipTomorrow} autoSend=${stored.autoSend}`);
            console.log(`  would seed (new)     : ${wouldSeed.length}`, wouldSeed.map((c) => c.id));
            console.log(`  would leave untouched: ${wouldPreserve.length}`);
            return { stored: stored, wouldSeed: wouldSeed.map((c) => c.id), wouldPreserve: wouldPreserve.map((c) => c.id) };
        }
        try {
            unsafeWindow.altheastixConfigReport = altheastixConfigReport;
            unsafeWindow.altheastixConfigDryRun = altheastixConfigDryRun;
        } catch (e) {
            window.altheastixConfigReport = altheastixConfigReport;
            window.altheastixConfigDryRun = altheastixConfigDryRun;
        }
        function shipCardState(card) {
            if (!card) return 'no-card';
            if (card.classList.contains(CONFIG.classNames.orderShipped)) return 'confirmed';
            if (card.classList.contains(CONFIG.classNames.orderShipFailed)) return 'failed';
            if (card.querySelector(`.${CONFIG.classNames.pendingOverlay}`)) return 'pending';
            return 'idle';
        }
        function altheastixShipReport(copy) {
            const cards = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem));
            const lines = [];
            lines.push('=== Altheastix ship report ===');
            lines.push(`version: ${(typeof GM_info !== 'undefined' && GM_info?.script?.version) || 'unknown'}`);
            lines.push(`queue: running=${shipQueue.running} total=${shipQueue.total} current=${shipQueue.current} done=${shipQueue.done} failed=${shipQueue.failed} skipped=${shipQueue.skipped} stopRequested=${shipQueue.stopRequested}`);
            lines.push(`sweep: sweeping=${shipQueue.sweeping} attempted=${shipQueue.sweepAttempted} recovered=${shipQueue.sweepRecovered} pendingCandidates=${messageRescueCandidates().length}`);
            lines.push(`deadline timers armed: ${shipDeadlineTimers.size} [${Array.from(shipDeadlineTimers.keys()).join(', ')}]`);
            lines.push(`--- cards (${cards.length}) ---`);
            cards.forEach(c => {
                lines.push([
                    c.id,
                    'state=' + shipCardState(c),
                    'ids=' + (c.dataset.orderId || '-'),
                    'confirmed=' + (c.dataset.confirmedIds || '-'),
                    'note=' + (c.dataset.shipNoteSent || '0'),
                    'msgQueued=' + (c.dataset.shipMsgSent || '0'),
                    'msgOutcome=' + (c.dataset.msgOutcome || '-'),
                    'undone=' + (c.dataset.shipUndone || '0'),
                    'checked=' + (c.querySelector(CONFIG.selectors.checkbox)?.checked ? '1' : '0'),
                    'shippable=' + (isCardShippable(c) ? '1' : '0')
                ].join(' '));
            });
            lines.push(`--- log (${shipLogBuffer.length}) ---`);
            shipLogBuffer.forEach(e => {
                lines.push(`${e.t} ${e.event}${e.data !== null ? ' ' + JSON.stringify(e.data) : ''}`);
            });
            const text = lines.join('\n');
            console.log(text);
            if (copy) { try { GM_setClipboard(text); console.log('[Altheastix][ship] report copied to clipboard.'); } catch (e) {} }
            return text;
        }
        // Dry-run harness. Drives the card state machine directly so the three
        // visual states, the retry button, the badge counter and the batch
        // bookkeeping can all be exercised without opening a single automation
        // tab or touching a real order on eBay.
        //   altheastixShipSimulate('fail', 'order-item-3')
        //   altheastixShipSimulate('confirm', 'order-item-3')
        //   altheastixShipSimulate('pending', 'order-item-3')
        //   altheastixShipSimulate('reset', 'order-item-3')
        function altheastixShipSimulate(kind, cardId) {
            const card = document.getElementById(cardId);
            if (!card) { console.warn('[Altheastix][ship] no card with id ' + cardId); return; }
            SHIPDBG('simulate', { kind: kind, card: cardId });
            if (kind === 'fail') {
                markCardShipFailed(card, 'Simulated failure (dry run — nothing was sent to eBay).');
            } else if (kind === 'confirm') {
                card.dataset.confirmedIds = card.dataset.orderId || '';
                clearShipDeadline(card);
                clearShipFailedState(card);
                markCardQueued(card, false);
                card.querySelector(`.${CONFIG.classNames.pendingOverlay}`)?.remove();
                card.classList.add(CONFIG.classNames.orderShipped);
                const btn = card.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
                if (btn) {
                    const lbl = document.createElement('span');
                    lbl.className = CONFIG.classNames.shippedLabel;
                    lbl.innerHTML = '✓ Shipped';
                    btn.replaceWith(lbl);
                }
                repaintSkuPanel();
            } else if (kind === 'msgfail') {
                // Produces a real, retryable message-failure pill so the rescue
                // sweep has something to find. Nothing is sent to eBay.
                markCardMessageFailed(card, {
                    reason: 'Simulated message failure (dry run — nothing was sent to eBay).',
                    action: 'auto_message',
                    retryable: true
                });
            } else if (kind === 'pending') {
                markCardQueued(card, true);
            } else if (kind === 'reset') {
                clearShipDeadline(card);
                clearShipFailedState(card);
                markCardQueued(card, false);
                card.querySelector(`.${CONFIG.classNames.pendingOverlay}`)?.remove();
                card.classList.remove(CONFIG.classNames.orderShipped);
                delete card.dataset.confirmedIds;
                delete card.dataset.shipNoteSent;
                delete card.dataset.shipMsgSent;
                delete card.dataset.shipUndone;
                delete card.dataset.shipInFlight;
                delete card.dataset.shipAttemptAt;
                delete card.dataset.msgOutcome;
                delete card.dataset.msgFailedReason;
                delete card.dataset.msgFailedAction;
                delete card.dataset.msgFailedRetryable;
                delete card.dataset.msgFailedAt;
                delete card.dataset.msgSweepAttempted;
                card.querySelectorAll(`.${CONFIG.classNames.msgFailedPill}`).forEach(el => el.remove());
                // 'confirm' replaces the ship button with the ✓ Shipped span,
                // exactly as a real confirmation does. Reset has to put the
                // button back, or the card comes out of the dry run looking
                // untouched while being permanently unshippable.
                ensureShipButton(card);
                repaintSkuPanel();
            } else {
                console.warn("[Altheastix][ship] kind must be 'fail' | 'confirm' | 'msgfail' | 'pending' | 'reset'");
                return;
            }
            syncPendingBadge();
            console.log('[Altheastix][ship] ' + cardId + ' is now: ' + shipCardState(card));
        }

        // Read-only look at what the rescue sweep would pick up if a batch
        // ended right now. Opens nothing, sends nothing — the sweep itself only
        // ever runs at the end of a real batch, so this is the way to check the
        // selection logic without mailing a buyer to find out.
        function altheastixShipSweepPreview() {
            const cards = messageRescueCandidates();
            const lines = ['=== Altheastix message rescue preview ==='];
            lines.push(`would retry: ${cards.length}`);
            cards.forEach(c => {
                lines.push([
                    c.id,
                    'ids=' + (c.dataset.orderId || '-'),
                    'action=' + (c.dataset.msgFailedAction || '-'),
                    'retryable=' + (c.dataset.msgFailedRetryable || '0'),
                    'sweptAlready=' + (c.dataset.msgSweepAttempted || '0'),
                    'why=' + (c.dataset.msgFailedReason || '-')
                ].join(' '));
            });
            const skipped = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .filter(c => c.dataset.msgOutcome === 'failed' && !cards.includes(c));
            if (skipped.length) {
                lines.push(`--- failed but NOT eligible (${skipped.length}) ---`);
                skipped.forEach(c => {
                    lines.push([
                        c.id,
                        'retryable=' + (c.dataset.msgFailedRetryable || '0'),
                        'action=' + (c.dataset.msgFailedAction || '-'),
                        'sweptAlready=' + (c.dataset.msgSweepAttempted || '0')
                    ].join(' '));
                });
            }
            const text = lines.join('\n');
            console.log(text);
            return text;
        }

        // Reachable from the page console (userscripts run in their own scope).
        try {
            unsafeWindow.altheastixShipReport = altheastixShipReport;
            unsafeWindow.altheastixShipSimulate = altheastixShipSimulate;
            unsafeWindow.altheastixShipSweepPreview = altheastixShipSweepPreview;
        } catch (e) {
            try {
                window.altheastixShipReport = altheastixShipReport;
                window.altheastixShipSimulate = altheastixShipSimulate;
                window.altheastixShipSweepPreview = altheastixShipSweepPreview;
            } catch (e2) { console.warn('[Altheastix][ship] diagnostics not reachable from the page console.'); }
        }

        // ===================================================================
        // ORDER WATCH — background staleness detector
        // ===================================================================
        // This page renders one snapshot of the work list and then never
        // updates itself, so a tab left open through a packing session can be
        // quietly missing sales that came in ten minutes ago.
        //
        // eBay's own bulk UI gets its work list from
        //   /ship/single/api/fulfilment/v2/orders/available
        //     -> {"nextOrderIds":["25-15048-98836", ...]}
        // a ~2KB authenticated GET listing EVERY order awaiting shipment —
        // 99 of them at the time of writing, against the 10 rendered here.
        // That mismatch is why the baseline is a snapshot of the API's id set
        // taken at load rather than the ids on the page: diffing against the
        // page would report ~89 phantom "new" orders on the first tick.
        //
        // Additions only. An id leaving the list means shipped/cancelled and
        // is never a reason to nag. And this NEVER auto-reloads: automation
        // tabs may be in flight and an address may be half-edited.

        const ORDER_WATCH_ENDPOINT = 'https://www.ebay.com/ship/single/api/fulfilment/v2/orders/available';
        const ORDER_WATCH_MAX_INTERVAL_MS = 15 * 60 * 1000;

        const orderWatch = {
            baseline: null,          // Set of ids present at load; null until armed
            newIds: new Set(),       // ids seen since, absent from the baseline
            lastPollAt: 0,
            nextPollAt: 0,
            lastResult: 'never',     // 'ok' | 'inconclusive' | 'error' | 'never'
            lastError: '',
            lastCount: 0,
            consecutiveFailures: 0,
            pollCount: 0,
            skipCount: 0,
            lastSkipReason: '',
            capWarned: false,
            checking: false,
            lastManualAt: 0,
            timer: null
        };

        const watchLogBuffer = [];
        function WATCHDBG(event, data) {
            const stamp = new Date().toLocaleTimeString('en-US', { hour12: false });
            watchLogBuffer.push({ t: stamp, event: event, data: data === undefined ? null : data });
            if (watchLogBuffer.length > 200) watchLogBuffer.shift();
            console.log(`[Altheastix][watch] ${stamp} ${event}`, data === undefined ? '' : data);
        }

        // Page-context fetch on purpose. GM_xmlhttpRequest would issue this
        // from the extension context, without the sec-fetch-* headers eBay's
        // own call carries — and this origin runs bot detection
        // (cas.avalon.perfdrive.com). One request every few minutes to an
        // endpoint the app itself polls should look like ordinary use.
        async function orderWatchFetchIds() {
            const res = await fetch(ORDER_WATCH_ENDPOINT + '?_=' + Date.now(), {
                credentials: 'include',
                cache: 'no-store',
                headers: { accept: 'application/json' }
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (!data || !Array.isArray(data.nextOrderIds)) {
                throw new Error('unexpected shape: ' + (Object.keys(data || {}).join(',') || 'empty'));
            }
            return data.nextOrderIds.filter(id => typeof id === 'string' && id.length > 0);
        }

        // Reasons to sit this round out. Suppressed once the baseline exists —
        // arming it is worth doing even on a hidden tab, since the whole point
        // is to fix the window start at page load.
        function orderWatchSuspendReason() {
            try {
                if (shipQueue && shipQueue.running) return 'batch ship running';
                if (document.querySelector(`.${CONFIG.classNames.pendingOverlay}`)) return 'automation tab in flight';
                if (document.hidden) return 'tab hidden';
            } catch (e) {}
            return '';
        }

        async function orderWatchTick(force) {
            if (orderWatch.baseline && !force) {
                const reason = orderWatchSuspendReason();
                if (reason) {
                    orderWatch.skipCount++;
                    orderWatch.lastSkipReason = reason;
                    WATCHDBG('skip', { reason: reason });
                    renderOrderWatchStatus();
                    return;
                }
            }
            // The status line has to settle back to a truthful state whichever
            // way the poll ends — including the throwing ways. Hence finally,
            // rather than a call at each of the four exit points.
            orderWatch.checking = true;
            renderOrderWatchStatus();
            try {
                await orderWatchPoll();
            } finally {
                orderWatch.checking = false;
                renderOrderWatchStatus();
            }
        }

        async function orderWatchPoll() {
            orderWatch.lastSkipReason = '';
            orderWatch.pollCount++;

            let ids;
            try {
                ids = await orderWatchFetchIds();
            } catch (e) {
                // A sign-in redirect, an interstitial, a shape change and a
                // dropped connection all land here. None of them is evidence
                // of a new order, so none of them badges — they just back off.
                orderWatch.consecutiveFailures++;
                orderWatch.lastResult = 'error';
                orderWatch.lastError = String(e && e.message ? e.message : e);
                WATCHDBG('error', { attempt: orderWatch.consecutiveFailures, error: orderWatch.lastError });
                return;
            }

            orderWatch.lastPollAt = Date.now();

            if (ids.length === 0) {
                // Indistinguishable from "everything is shipped", and crying
                // wolf costs more than a late notice. Treat as inconclusive.
                orderWatch.consecutiveFailures++;
                orderWatch.lastResult = 'inconclusive';
                WATCHDBG('inconclusive', { reason: 'empty list', attempt: orderWatch.consecutiveFailures });
                return;
            }

            orderWatch.consecutiveFailures = 0;
            orderWatch.lastResult = 'ok';
            orderWatch.lastError = '';
            orderWatch.lastCount = ids.length;

            // If eBay ever truncates this list, a new order could arrive past
            // the cut and never be seen. Say so once rather than pretending to
            // cover a case we cannot see.
            if (ids.length >= 100 && !orderWatch.capWarned) {
                orderWatch.capWarned = true;
                WATCHDBG('possible-cap', { count: ids.length, note: 'list may be truncated; new orders past the cut would be missed' });
            }

            if (!orderWatch.baseline) {
                orderWatch.baseline = new Set(ids);
                WATCHDBG('baseline', { count: ids.length, onPage: document.querySelectorAll(CONFIG.selectors.orderItem).length });
                return;
            }

            let added = 0;
            ids.forEach(id => {
                if (!orderWatch.baseline.has(id) && !orderWatch.newIds.has(id)) {
                    orderWatch.newIds.add(id);
                    added++;
                }
            });

            if (added > 0) {
                WATCHDBG('new-orders', { added: added, pending: orderWatch.newIds.size, listSize: ids.length });
                renderOrderWatchPill();
                syncPendingBadge();
            } else {
                WATCHDBG('no-change', { listSize: ids.length });
            }
        }

        function scheduleOrderWatch() {
            if (orderWatch.timer) clearTimeout(orderWatch.timer);
            const base = Math.max(1, USER_CONFIG.orderWatchIntervalMinutes || 5) * 60 * 1000;
            const wait = Math.min(base * Math.min(Math.pow(2, orderWatch.consecutiveFailures), 3), ORDER_WATCH_MAX_INTERVAL_MS);
            orderWatch.nextPollAt = Date.now() + wait;
            orderWatch.timer = setTimeout(() => {
                orderWatchTick().catch(e => WATCHDBG('tick-threw', String(e))).then(scheduleOrderWatch, scheduleOrderWatch);
            }, wait);
        }

        function startOrderWatch() {
            if (USER_CONFIG.enableOrderWatch === false) {
                WATCHDBG('disabled', { reason: 'USER_CONFIG.enableOrderWatch is false' });
                return;
            }
            WATCHDBG('start', { intervalMinutes: USER_CONFIG.orderWatchIntervalMinutes || 5 });
            // Lazy refresher: 30s is enough to keep "checked 4m ago" honest
            // without re-rendering anything once a second.
            setInterval(renderOrderWatchStatus, 30000);
            // Arm the baseline immediately so the "since you loaded" window
            // really starts at load, then fall into the normal cadence.
            orderWatchTick(true).then(scheduleOrderWatch, scheduleOrderWatch);

            // Coming back to a tab that has been hidden for a while is exactly
            // when the page is most likely to be stale — check on the spot
            // instead of waiting out the remainder of the interval.
            document.addEventListener('visibilitychange', () => {
                if (document.hidden || !orderWatch.baseline) return;
                const base = Math.max(1, USER_CONFIG.orderWatchIntervalMinutes || 5) * 60 * 1000;
                if (Date.now() - orderWatch.lastPollAt < base) return;
                WATCHDBG('visible-recheck', { staleMs: Date.now() - orderWatch.lastPollAt });
                orderWatchTick().then(scheduleOrderWatch, scheduleOrderWatch);
            });
        }

        // The signal itself: a pill under the SKU panel title. PrintSKUTable
        // wipes the panel on every repaint, so it calls this on the way out
        // and the pill re-appears rather than vanishing on the next redraw.
        function renderOrderWatchPill() {
            const container = document.getElementById(CONFIG.ids.skuPanelContainer);
            if (!container) return;
            container.querySelector(`.${CONFIG.classNames.orderWatchPill}`)?.remove();
            const count = orderWatch.newIds.size;
            if (count < 1) return;

            // A div, not an <a>. Pointing an anchor at the current page makes
            // it a visited link forever, and :visited then owns its colour.
            // This was never navigation anyway — it is a reload button.
            const pill = document.createElement('div');
            pill.className = CONFIG.classNames.orderWatchPill;
            pill.setAttribute('role', 'button');
            pill.setAttribute('tabindex', '0');
            pill.title = 'eBay has orders this page has not seen. Finish what you are doing, then refresh.';
            const label = document.createElement('span');
            label.textContent = `🔔 ${count} new order${count === 1 ? '' : 's'} since load`;
            const action = document.createElement('span');
            action.className = CONFIG.classNames.orderWatchPillAction;
            action.textContent = 'Refresh';
            pill.append(label, action);

            const onPillActivate = (event) => {
                event.preventDefault();
                // Reloading mid-batch would strand the queue and lose the
                // per-card state that tells you what actually shipped.
                if (shipQueue.running) {
                    action.textContent = 'wait — batch running';
                    setTimeout(() => { action.textContent = 'Refresh'; }, 2500);
                    return;
                }
                WATCHDBG('refresh-clicked', { pending: orderWatch.newIds.size });
                window.location.reload();
            };
            pill.addEventListener('click', onPillActivate);
            pill.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') onPillActivate(event);
            });

            const title = container.querySelector('h2.sku-title');
            if (title) title.insertAdjacentElement('afterend', pill);
            else container.prepend(pill);
        }

        // The status line. Silence from the watcher is ambiguous — "nothing new"
        // and "this died an hour ago" look identical — so a thin line under the
        // pill slot says when it last succeeded, goes amber when it is failing
        // or backed off, and carries the manual check. Deliberately not a
        // countdown: it updates on poll and on a lazy 30s timer, not per second.
        function orderWatchAgo(ms) {
            const secs = Math.round(ms / 1000);
            if (secs < 60) return 'just now';
            const mins = Math.round(secs / 60);
            if (mins < 60) return mins + 'm ago';
            return Math.round(mins / 60) + 'h ago';
        }

        function orderWatchDuration(ms) {
            const secs = Math.round(ms / 1000);
            if (secs < 60) return secs + 's';
            const mins = Math.round(secs / 60);
            if (mins < 60) return mins + 'm';
            return Math.round(mins / 60) + 'h';
        }

        function orderWatchStatusState() {
            const base = Math.max(1, USER_CONFIG.orderWatchIntervalMinutes || 5) * 60 * 1000;
            if (orderWatch.checking) return { tone: 'ok', text: 'checking…' };
            if (!orderWatch.baseline) return { tone: 'ok', text: 'starting…' };
            if (orderWatch.consecutiveFailures > 0) {
                const what = orderWatch.lastResult === 'inconclusive' ? 'unreadable' : 'failed';
                // nextPollAt is only set once the retry is actually scheduled,
                // which is a beat after the failure lands — don't render a
                // confident "retrying in 0s" in that gap.
                const untilRetry = orderWatch.nextPollAt - Date.now();
                const when = untilRetry > 1000 ? `in ${orderWatchDuration(untilRetry)}` : 'shortly';
                return { tone: 'warn', text: `last check ${what} — retrying ${when}` };
            }
            const age = Date.now() - orderWatch.lastPollAt;
            // Two intervals with nothing to show means the timer itself is gone
            // (a suspended tab, a thrown scheduler) — worth saying out loud,
            // because the pill's silence would otherwise read as reassurance.
            if (age > base * 2) return { tone: 'warn', text: `no check in ${orderWatchDuration(age)}` };
            return { tone: 'ok', text: `checked ${orderWatchAgo(age)}` };
        }

        function renderOrderWatchStatus() {
            const container = document.getElementById(CONFIG.ids.skuPanelContainer);
            if (!container) return;
            if (USER_CONFIG.enableOrderWatch === false) {
                container.querySelector(`.${CONFIG.classNames.orderWatchStatus}`)?.remove();
                return;
            }
            let el = container.querySelector(`.${CONFIG.classNames.orderWatchStatus}`);
            if (!el) {
                el = document.createElement('div');
                el.className = CONFIG.classNames.orderWatchStatus;
                const label = document.createElement('span');
                label.className = CONFIG.classNames.orderWatchStatusLabel;
                const action = document.createElement('span');
                action.className = CONFIG.classNames.orderWatchStatusAction;
                action.textContent = 'check now';
                action.title = 'Ask eBay for the current order list right now';
                action.addEventListener('click', orderWatchCheckNow);
                el.append(label, action);
                // Below the pill when there is one, so news stays on top.
                const pill = container.querySelector(`.${CONFIG.classNames.orderWatchPill}`);
                const title = container.querySelector('h2.sku-title');
                if (pill) pill.insertAdjacentElement('afterend', el);
                else if (title) title.insertAdjacentElement('afterend', el);
                else container.prepend(el);
            }
            const state = orderWatchStatusState();
            el.classList.toggle(CONFIG.classNames.orderWatchStatusWarn, state.tone === 'warn');
            const label = el.querySelector(`.${CONFIG.classNames.orderWatchStatusLabel}`);
            if (label) label.textContent = `· ${state.text} ·`;
            if (!el.querySelector('#pp-earn-total')) { try { renderEarningsTotal(); } catch (e) {} }
        }

        function flashOrderWatchStatus(text) {
            const container = document.getElementById(CONFIG.ids.skuPanelContainer);
            const label = container?.querySelector(`.${CONFIG.classNames.orderWatchStatusLabel}`);
            if (!label) return;
            label.textContent = `· ${text} ·`;
            clearTimeout(flashOrderWatchStatus._timer);
            flashOrderWatchStatus._timer = setTimeout(renderOrderWatchStatus, 2200);
        }

        // Manual check. Forced, so it ignores the suspend rules — you asked.
        // Debounced because this origin runs bot detection and an impatient
        // double-click should not turn into a burst of identical requests.
        function orderWatchCheckNow() {
            if (orderWatch.checking) return;
            const sinceManual = Date.now() - (orderWatch.lastManualAt || 0);
            if (sinceManual < 20000) {
                flashOrderWatchStatus(`just checked — wait ${Math.ceil((20000 - sinceManual) / 1000)}s`);
                return;
            }
            orderWatch.lastManualAt = Date.now();
            WATCHDBG('manual-check', { pending: orderWatch.newIds.size });
            orderWatchTick(true).then(scheduleOrderWatch, scheduleOrderWatch);
        }

        // --- Order watch diagnostics ---
        //   altheastixWatchReport()          → copyable state + event log
        //   altheastixWatchReport(true)      → also copies it to the clipboard
        //   altheastixWatchSimulate('new', 2)→ fake 2 new orders, no eBay contact
        //   altheastixWatchSimulate('clear') → clear the pill and start over
        //   altheastixWatchSimulate('poll')  → force one real check right now
        function altheastixWatchReport(copy) {
            const lines = [];
            const ago = ms => (ms ? Math.round((Date.now() - ms) / 1000) + 's ago' : 'never');
            lines.push('=== Altheastix order watch report ===');
            lines.push(`version: ${(typeof GM_info !== 'undefined' && GM_info?.script?.version) || 'unknown'}`);
            lines.push(`enabled: ${USER_CONFIG.enableOrderWatch !== false} interval: ${USER_CONFIG.orderWatchIntervalMinutes || 5}min`);
            lines.push(`baseline: ${orderWatch.baseline ? orderWatch.baseline.size + ' ids' : 'NOT ARMED'}`);
            lines.push(`cards on page: ${document.querySelectorAll(CONFIG.selectors.orderItem).length}`);
            lines.push(`last result: ${orderWatch.lastResult}${orderWatch.lastError ? ' (' + orderWatch.lastError + ')' : ''}`);
            lines.push(`last good poll: ${ago(orderWatch.lastPollAt)} listSize=${orderWatch.lastCount}`);
            lines.push(`next poll in: ${orderWatch.nextPollAt ? Math.max(0, Math.round((orderWatch.nextPollAt - Date.now()) / 1000)) + 's' : 'unscheduled'}`);
            lines.push(`polls: ${orderWatch.pollCount} skips: ${orderWatch.skipCount}${orderWatch.lastSkipReason ? ' (last: ' + orderWatch.lastSkipReason + ')' : ''} failures: ${orderWatch.consecutiveFailures}`);
            lines.push(`suspend check right now: ${orderWatchSuspendReason() || 'clear'}`);
            lines.push(`new since load (${orderWatch.newIds.size}): ${Array.from(orderWatch.newIds).join(', ') || '-'}`);
            lines.push(`pill in DOM: ${document.querySelector('.' + CONFIG.classNames.orderWatchPill) ? 'yes' : 'no'}`);
            lines.push(`status line: ${document.querySelector('.' + CONFIG.classNames.orderWatchStatus) ? orderWatchStatusState().tone + ' — ' + orderWatchStatusState().text : 'NOT IN DOM'}`);
            lines.push(`manual check: ${orderWatch.lastManualAt ? orderWatchAgo(Date.now() - orderWatch.lastManualAt) : 'never'}`);
            lines.push(`--- log (${watchLogBuffer.length}) ---`);
            watchLogBuffer.forEach(e => {
                lines.push(`${e.t} ${e.event}${e.data !== null ? ' ' + JSON.stringify(e.data) : ''}`);
            });
            const text = lines.join('\n');
            console.log(text);
            if (copy) { try { GM_setClipboard(text); console.log('[Altheastix][watch] report copied to clipboard.'); } catch (e) {} }
            return text;
        }

        function altheastixWatchSimulate(kind, n) {
            if (kind === 'new') {
                const howMany = Math.max(1, parseInt(n, 10) || 1);
                if (!orderWatch.baseline) orderWatch.baseline = new Set();
                for (let i = 0; i < howMany; i++) {
                    orderWatch.newIds.add('SIM-' + (orderWatch.newIds.size + 1) + '-' + Math.floor(Math.random() * 100000));
                }
                WATCHDBG('simulate', { kind: 'new', added: howMany, pending: orderWatch.newIds.size });
                renderOrderWatchPill();
                syncPendingBadge();
            } else if (kind === 'clear') {
                orderWatch.newIds.clear();
                WATCHDBG('simulate', { kind: 'clear' });
                renderOrderWatchPill();
                syncPendingBadge();
            } else if (kind === 'stale') {
                // Paints the amber state. Not sticky — the next successful poll
                // resets consecutiveFailures and the line goes quiet again.
                orderWatch.consecutiveFailures = 2;
                orderWatch.lastResult = 'error';
                orderWatch.lastError = 'simulated';
                WATCHDBG('simulate', { kind: 'stale' });
                renderOrderWatchStatus();
            } else if (kind === 'fresh') {
                orderWatch.consecutiveFailures = 0;
                orderWatch.lastResult = 'ok';
                orderWatch.lastError = '';
                orderWatch.lastPollAt = Date.now();
                WATCHDBG('simulate', { kind: 'fresh' });
                renderOrderWatchStatus();
            } else if (kind === 'poll') {
                WATCHDBG('simulate', { kind: 'poll' });
                orderWatchTick(true).then(() => altheastixWatchReport(), () => altheastixWatchReport());
            } else {
                console.warn("[Altheastix][watch] kind must be 'new' | 'clear' | 'stale' | 'fresh' | 'poll'");
                return;
            }
            console.log('[Altheastix][watch] pending new orders: ' + orderWatch.newIds.size);
        }

        try {
            unsafeWindow.altheastixWatchReport = altheastixWatchReport;
            unsafeWindow.altheastixWatchSimulate = altheastixWatchSimulate;
        } catch (e) {
            try {
                window.altheastixWatchReport = altheastixWatchReport;
                window.altheastixWatchSimulate = altheastixWatchSimulate;
            } catch (e2) { console.warn('[Altheastix][watch] diagnostics not reachable from the page console.'); }
        }

        // The tab's own watchdog, plus room for tab startup and the second
        // page load (/mesh/ord/details → /om/shipment/update).
        function shipDeadlineMs() {
            return ((USER_CONFIG.automationTabTimeoutSeconds || 45) * 1000) + 25000;
        }

        function startShipDeadline(orderCard) {
            if (!orderCard || !orderCard.id) return;
            clearShipDeadline(orderCard);
            const id = orderCard.id;
            const timer = setTimeout(() => {
                shipDeadlineTimers.delete(id);
                const card = document.getElementById(id);
                if (!card) return;
                if (card.classList.contains(CONFIG.classNames.orderShipped)) return;
                // Read the explicit markers, never the overlay's presence — an
                // eBay re-render can remove the overlay from a card that is
                // genuinely still in flight, and inferring "undone" from that
                // is what silently disarmed this backstop.
                if (card.dataset.shipUndone === '1') return;
                if (card.dataset.shipInFlight !== '1') return;
                SHIPDBG('deadline:fired', { card: id, afterMs: shipDeadlineMs() });
                markCardShipFailed(card, 'No confirmation from eBay within ' + Math.round(shipDeadlineMs() / 1000) + 's.');
            }, shipDeadlineMs());
            shipDeadlineTimers.set(id, timer);
        }

        function clearShipDeadline(orderCard) {
            if (!orderCard || !orderCard.id) return;
            const timer = shipDeadlineTimers.get(orderCard.id);
            if (timer) { clearTimeout(timer); shipDeadlineTimers.delete(orderCard.id); }
        }

        // Wipe any failed banner/state so a retry starts from a clean card.
        function clearShipFailedState(orderCard) {
            if (!orderCard) return;
            orderCard.classList.remove(CONFIG.classNames.orderShipFailed);
            orderCard.querySelectorAll(`.${CONFIG.classNames.shipFailedBanner}`).forEach(el => el.remove());
        }

        // Returns the card's Mark as Shipped button, rebuilding it if it has
        // gone missing. It legitimately disappears in two ways: a confirmation
        // replaces it with the ✓ Shipped span, and cleanupCardInjections strips
        // it during an eBay re-render. Without this, a card that reaches the
        // failed state with no button gets a Retry that silently does nothing.
        function ensureShipButton(card) {
            if (!card) return null;
            const existing = card.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
            if (existing) return existing;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = CONFIG.classNames.markAsShippedBtn;
            btn.dataset.orderId = card.dataset.orderId || '';
            btn.setAttribute('data-order-item-id', card.id);
            btn.textContent = card.querySelector('.thank-you-checkbox')?.checked
                ? 'Mark as Shipped & Msg' : 'Mark as Shipped';
            const shippedLabel = card.querySelector(`.${CONFIG.classNames.shippedLabel}`);
            if (shippedLabel) { shippedLabel.replaceWith(btn); return btn; }
            const msgContainer = card.querySelector(`.${CONFIG.classNames.messageContainer}`);
            if (msgContainer) { msgContainer.insertAdjacentElement('afterend', btn); return btn; }
            const addressActions = card.querySelector(CONFIG.selectors.addressActions);
            if (addressActions) { addressActions.insertAdjacentElement('afterend', btn); return btn; }
            return null; // no sensible anchor — caller must cope
        }

        function markCardShipFailed(orderCard, why) {
            if (!orderCard) return;
            // A confirmation that landed first always wins.
            if (orderCard.classList.contains(CONFIG.classNames.orderShipped)) return;
            if (orderCard.classList.contains(CONFIG.classNames.orderShipFailed)) return;
            clearShipDeadline(orderCard);
            delete orderCard.dataset.shipInFlight;
            markCardQueued(orderCard, false);
            orderCard.querySelector(`.${CONFIG.classNames.pendingOverlay}`)?.remove();
            orderCard.classList.add(CONFIG.classNames.orderShipFailed);

            const shipBtn = ensureShipButton(orderCard);
            if (shipBtn) {
                shipBtn.disabled = false;
                shipBtn.classList.remove(CONFIG.classNames.markAsShippedWaiting);
                shipBtn.textContent = orderCard.querySelector('.thank-you-checkbox')?.checked
                    ? 'Mark as Shipped & Msg' : 'Mark as Shipped';
            }

            const firstOrderId = (orderCard.dataset.orderId || '').split(',')[0];
            const banner = document.createElement('div');
            banner.className = CONFIG.classNames.shipFailedBanner;

            const text = document.createElement('span');
            text.className = 'ship-failed-text';
            text.textContent = 'Not confirmed as shipped';
            const whyEl = document.createElement('span');
            whyEl.className = 'ship-failed-why';
            whyEl.textContent = why || 'The automation tab did not report back.';
            text.appendChild(whyEl);

            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'ship-retry-btn';
            retryBtn.textContent = 'Retry';
            if (shipQueue.running) {
                retryBtn.disabled = true;
                retryBtn.title = 'A batch is running — retry when it finishes';
            } else if (!shipBtn) {
                // Nowhere to hang a ship request. Say so rather than offering a
                // button that does nothing; Open is the working escape hatch.
                retryBtn.disabled = true;
                retryBtn.title = 'This card lost its ship control — reload the page, or use Open to finish it on eBay';
            }
            retryBtn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                // This listener is its own path into runShipForCard and does
                // NOT go through the delegated handler, so it needs the same
                // batch guard. Without it, clicking Retry on a card that fails
                // mid-batch puts a second ship tab in flight.
                if (shipQueue.running) {
                    SHIPDBG('retry-click:blocked-during-batch', { card: orderCard.id });
                    return;
                }
                const btn = ensureShipButton(orderCard);
                if (btn) {
                    await runShipForCard(orderCard, btn);
                } else {
                    SHIPDBG('retry-click:no-ship-button', { card: orderCard.id });
                    console.warn('[Ship] Retry has nothing to click on ' + orderCard.id + ' — reload the page.');
                }
            });

            const openLink = document.createElement('a');
            openLink.className = 'ship-open-link';
            openLink.textContent = 'Open';
            openLink.href = firstOrderId
                ? `https://www.ebay.com/mesh/ord/details?orderid=${firstOrderId}`
                : 'https://www.ebay.com/sh/ord';
            openLink.target = '_blank';
            openLink.rel = 'noopener';
            openLink.title = 'Open the order without automation, to finish it by hand';

            const dismissBtn = document.createElement('button');
            dismissBtn.type = 'button';
            dismissBtn.className = 'ship-dismiss-btn';
            dismissBtn.textContent = '✕';
            dismissBtn.title = 'Dismiss';
            dismissBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                clearShipFailedState(orderCard);
                syncPendingBadge();
            });

            banner.append(text, retryBtn, openLink, dismissBtn);
            // Never fall back to the card's SIBLING position: every cleanup
            // path (dismiss, re-render, confirmation) scopes its query to
            // inside the card, so a banner placed outside it can never be
            // removed again and floats between cards for the rest of the day.
            if (shipBtn) {
                shipBtn.insertAdjacentElement('afterend', banner);
            } else {
                (orderCard.querySelector(CONFIG.selectors.tcellItem) || orderCard).appendChild(banner);
            }
            syncPendingBadge();
            repaintSkuPanel();
            console.warn('[Ship] Card ' + orderCard.id + ' failed: ' + (why || 'unknown'));
        }

        // The message failed but the ORDER still shipped, so this is a pill on an
        // otherwise-good card, not the red ship-failure banner. Retry just
        // reopens the message tab: the text is still sitting in GM storage,
        // because a message is only consumed once it reaches the composer.
        // v4.60. Shows that the thank-you went out, and by which route, so a
        // sent message no longer looks the same as one that was never tried.
        // Stashed on the card like the failure pill, so an eBay re-render
        // can rebuild it.
        function markCardMessageSent(orderCard, via, at) {
            if (!orderCard) return;
            orderCard.dataset.msgOutcome = 'sent';
            orderCard.dataset.msgSentVia = via || 'tab';
            orderCard.dataset.msgSentAt = String(at || Date.now());
            orderCard.querySelectorAll(`.${CONFIG.classNames.msgFailedPill}, .${CONFIG.classNames.msgSentPill}`).forEach(el => el.remove());
            const firstOrderId = (orderCard.dataset.orderId || '').split(',')[0];
            const when = new Date(Number(orderCard.dataset.msgSentAt)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
            const pill = document.createElement('div');
            pill.className = CONFIG.classNames.msgSentPill;
            pill.title = orderCard.dataset.msgSentVia === 'api'
                ? `Thank-you sent through the eBay API at ${when}. eBay accepted it; it is in Messages → Sent.`
                : `Thank-you sent from the message tab at ${when}.`;
            pill.append(`✉ Thanked ${when}${orderCard.dataset.msgSentVia === 'api' ? ' · API' : ''}`);
            if (firstOrderId) {
                const view = document.createElement('a');
                view.textContent = 'view';
                view.href = `https://www.ebay.com/mesh/ord/details?orderid=${firstOrderId}`;
                view.target = '_blank';
                view.rel = 'noopener';
                view.title = 'Open the order on eBay to read the conversation';
                pill.appendChild(view);
            }
            const anchor = orderCard.querySelector(`.${CONFIG.classNames.shippedLabel}`)
                || orderCard.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
            if (anchor) anchor.insertAdjacentElement('afterend', pill);
            else (orderCard.querySelector(CONFIG.selectors.tcellItem) || orderCard).appendChild(pill);
        }

        function markCardMessageFailed(orderCard, payload) {
            if (!orderCard) return;
            const p = payload || {};
            const why = p.reason || 'The buyer message did not go out.';
            // Stashed so the pill can be rebuilt after an eBay re-render wipes
            // it — otherwise the card silently returns to an unqualified green
            // tick and the only record of the failure is gone.
            orderCard.dataset.msgOutcome = 'failed';
            orderCard.dataset.msgFailedReason = why;
            orderCard.dataset.msgFailedAction = p.action || '';
            orderCard.dataset.msgFailedRetryable = p.retryable ? '1' : '0';
            // Stamped so the rescue sweep can tell a SECOND failure apart from
            // a first one it is still waiting on.
            orderCard.dataset.msgFailedAt = String(Date.now());
            orderCard.querySelectorAll(`.${CONFIG.classNames.msgFailedPill}`).forEach(el => el.remove());
            const firstOrderId = (orderCard.dataset.orderId || '').split(',')[0];

            const pill = document.createElement('div');
            pill.className = CONFIG.classNames.msgFailedPill;

            const text = document.createElement('span');
            text.className = 'msg-failed-text';
            text.textContent = '✉ Message not sent';
            const whyEl = document.createElement('span');
            whyEl.className = 'msg-failed-why';
            whyEl.textContent = why;
            text.appendChild(whyEl);

            // Retry only where it can actually work. Once the draft has been
            // pasted the queued message is consumed, so reopening the tab would
            // find nothing and stop silently — Open is the honest control there.
            // Open is ALWAYS present, Retry is additional. During a batch the
            // Retry starts disabled, and an auto-message failure almost always
            // lands mid-batch — so an either/or would leave the pill with no
            // working control in precisely its most common case.
            const openLink = document.createElement('a');
            openLink.className = 'msg-open-link';
            openLink.textContent = 'Open';
            openLink.href = firstOrderId
                ? `https://www.ebay.com/mesh/ord/details?orderid=${firstOrderId}`
                : 'https://www.ebay.com/sh/ord';
            openLink.target = '_blank';
            openLink.rel = 'noopener';
            openLink.title = 'Open the order on eBay to send the message by hand';

            // Retry only where it can work AND where we know which draft to
            // reopen. An unknown action must never fall through to auto_message:
            // that would peek the thank-you draft and, with auto-send on, mail
            // the buyer something the seller never chose.
            const knownAction = p.action === 'auto_message' || p.action === 'manual_message';
            let retryBtn = null;
            if (p.retryable && firstOrderId && knownAction) {
                retryBtn = document.createElement('button');
                retryBtn.type = 'button';
                retryBtn.textContent = 'Retry message';
                retryBtn.title = 'Reopen the message tab — the draft is still queued';
                if (shipQueue.running) {
                    retryBtn.disabled = true;
                    retryBtn.title = 'A batch is running — retry when it finishes';
                }
                retryBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    // The message tab opens in the FOREGROUND; clicking this
                    // mid-batch would yank focus off a live send.
                    if (shipQueue.running) {
                        SHIPDBG('message:retry-blocked-during-batch', { card: orderCard.id });
                        return;
                    }
                    // Validate BEFORE disabling, so a bad action can never leave
                    // a dead button as the card's only control.
                    const act = orderCard.dataset.msgFailedAction;
                    if (act !== 'auto_message' && act !== 'manual_message') {
                        SHIPDBG('message:retry-unknown-action', { card: orderCard.id, action: act });
                        return;
                    }
                    retryBtn.disabled = true;
                    retryBtn.textContent = 'Retrying…';
                    SHIPDBG('message:retry', { card: orderCard.id, orderId: firstOrderId, action: act });
                    // The pill stays until a result comes back and replaces it —
                    // clearing it on click would leave a clean-looking card if
                    // the retry also fails.
                    openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${firstOrderId}&tm_action=${act}`, { active: true });
                    // If no result ever arrives — the seller closes the tab, or
                    // it dies outside the composer waits — re-arm rather than
                    // leaving a dead "Retrying…" button as the only control.
                    setTimeout(() => {
                        if (retryBtn.isConnected && retryBtn.textContent === 'Retrying…') {
                            retryBtn.disabled = false;
                            retryBtn.textContent = 'Retry message';
                        }
                    }, 90000);
                });
            }

            const dismissBtn = document.createElement('button');
            dismissBtn.type = 'button';
            dismissBtn.className = 'msg-dismiss-btn';
            dismissBtn.textContent = '✕';
            dismissBtn.title = 'Dismiss';
            dismissBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                pill.remove();
                // Clear the stash too, or the pill resurrects on the next
                // eBay re-render.
                delete orderCard.dataset.msgOutcome;
                delete orderCard.dataset.msgFailedReason;
                delete orderCard.dataset.msgFailedAction;
                delete orderCard.dataset.msgFailedRetryable;
            });

            if (retryBtn) pill.append(text, retryBtn, openLink, dismissBtn);
            else pill.append(text, openLink, dismissBtn);
            const anchor = orderCard.querySelector(`.${CONFIG.classNames.shippedLabel}`)
                || orderCard.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
            if (anchor) anchor.insertAdjacentElement('afterend', pill);
            else (orderCard.querySelector(CONFIG.selectors.tcellItem) || orderCard).appendChild(pill);
            SHIPDBG('message:failed', { card: orderCard.id, reason: why });
        }

        // Deliberately the SAME matcher processShipmentConfirmation uses. The
        // two keys are written from two different URLs (?orderid= and
        // ?orderId=); an asymmetric matcher here would make failures silently
        // un-routable while confirmations kept working — and failure is the
        // far less exercised path, so that is exactly where it would hide.
        function findCardByOrderId(orderId) {
            if (!orderId) return null;
            const card = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .find(c => c.dataset.orderId?.includes(orderId)) || null;
            if (!card) console.warn('[Ship] Failure reported for order ' + orderId + ' but no card matched it.');
            return card;
        }

        // Resolves once the card reaches a terminal state. Polled rather than
        // promise-plumbed so it stays correct no matter which of the several
        // paths (listener, poller, deadline) actually resolved the card.
        function awaitCardShipResolution(orderCard, timeoutMs) {
            return new Promise(resolve => {
                const started = Date.now();
                const iv = setInterval(() => {
                    if (!document.body.contains(orderCard)) { clearInterval(iv); resolve('gone'); return; }
                    if (orderCard.classList.contains(CONFIG.classNames.orderShipped)) { clearInterval(iv); resolve('confirmed'); return; }
                    if (orderCard.classList.contains(CONFIG.classNames.orderShipFailed)) { clearInterval(iv); resolve('failed'); return; }
                    // Undo pressed mid-queue — treat as the user taking over.
                    // This checks an explicit marker rather than the absence of
                    // the pending overlay, because the overlay also disappears
                    // when eBay re-renders a combined card and the re-render
                    // watchdog reprocesses it. Reading that as "cancelled" let
                    // the queue start the next order while this one was still
                    // in flight — two ship tabs at once, which is precisely
                    // what the single-slot CONFIRMED_SHIP_KEY cannot survive.
                    if (orderCard.dataset.shipUndone === '1') { clearInterval(iv); resolve('cancelled'); return; }
                    if (Date.now() - started > timeoutMs) { clearInterval(iv); resolve('timeout'); }
                }, 500);
            });
        }

        // ===================================================================
        // BATCH SHIP QUEUE
        // ===================================================================
        // Strictly one order at a time, waiting on a real outcome rather than
        // a fixed sleep. Serial is not a performance compromise here, it is
        // the only safe option: the thank-you message tab is deliberately
        // opened in the FOREGROUND so paste/auto-send runs with focus, and
        // several of those at once would fight over the browser. Serialising
        // also sidesteps the single-slot CONFIRMED_SHIP_KEY, which two
        // simultaneous ship tabs could otherwise clobber.

        const shipQueue = { running: false, stopRequested: false, total: 0, done: 0, failed: 0, skipped: 0, current: 0,
            sweeping: false, sweepAttempted: 0, sweepRecovered: 0 };
        // PrintSKUTable owns the "Ship N Selected" button, but skuManager is a
        // local of main(). The queue needs to force a panel repaint when it
        // finishes, or the button stays stuck reading "Shipping…".
        let skuManagerRef = null;
        function repaintSkuPanel() {
            try { skuManagerRef?.createSKUPackingList(); } catch (e) { console.error('[Ship] panel repaint failed:', e); }
            // Shipping an order changes what each filter would match, so the
            // counts in the batch bar have to move with it.
            try { refreshBatchSelectControls(); } catch (e) { console.error('[Ship] batch control refresh failed:', e); }
        }

        function shipDock() {
            return document.getElementById('altheastix-ship-dock');
        }

        function renderShipDock(statusText) {
            const dock = shipDock();
            if (!dock) return;
            dock.classList.add('visible');
            updateSkuPanelPosition(); // the dock's left offset is set there
            const settled = shipQueue.done + shipQueue.failed + shipQueue.skipped;
            const pct = shipQueue.total ? Math.round((settled / shipQueue.total) * 100) : 0;
            dock.innerHTML = '';

            const title = document.createElement('div');
            title.className = 'dock-title';
            const titleText = document.createElement('span');
            titleText.textContent = statusText || `Shipping ${shipQueue.current} of ${shipQueue.total}`;
            title.appendChild(titleText);
            dock.appendChild(title);

            const counts = document.createElement('div');
            counts.className = 'dock-counts';
            const ok = document.createElement('span');
            ok.className = 'ok';
            ok.textContent = `${shipQueue.done} shipped`;
            counts.append(ok, document.createTextNode(' · '));
            if (shipQueue.failed > 0) {
                const bad = document.createElement('span');
                bad.className = 'bad';
                bad.textContent = `${shipQueue.failed} failed`;
                counts.append(bad, document.createTextNode(' · '));
            }
            if (shipQueue.skipped > 0) counts.append(document.createTextNode(`${shipQueue.skipped} skipped · `));
            counts.append(document.createTextNode(`${Math.max(0, shipQueue.total - settled)} to go`));
            dock.appendChild(counts);

            const bar = document.createElement('div');
            bar.className = 'dock-bar';
            const fill = document.createElement('div');
            fill.className = 'dock-bar-fill';
            fill.style.width = pct + '%';
            bar.appendChild(fill);
            dock.appendChild(bar);

            const actions = document.createElement('div');
            actions.className = 'dock-actions';

            if (shipQueue.running) {
                const stop = document.createElement('button');
                stop.type = 'button';
                stop.className = 'dock-stop';
                stop.textContent = 'Stop after this one';
                stop.addEventListener('click', () => {
                    shipQueue.stopRequested = true;
                    renderShipDock('Stopping after the current order…');
                });
                actions.appendChild(stop);
            } else {
                if (shipQueue.failed > 0) {
                    const retryAll = document.createElement('button');
                    retryAll.type = 'button';
                    retryAll.textContent = `Retry ${shipQueue.failed} failed`;
                    retryAll.addEventListener('click', () => {
                        const failedCards = Array.from(document.querySelectorAll(
                            `${CONFIG.selectors.orderItem}.${CONFIG.classNames.orderShipFailed}`));
                        if (failedCards.length) startShipQueue(failedCards);
                    });
                    actions.appendChild(retryAll);
                }
                const close = document.createElement('button');
                close.type = 'button';
                close.textContent = 'Close';
                close.addEventListener('click', () => dock.classList.remove('visible'));
                actions.appendChild(close);
            }
            dock.appendChild(actions);
        }

        // A card is shippable if it isn't already shipped and isn't mid-flight.
        function isCardShippable(card) {
            if (!card) return false;
            if (card.classList.contains(CONFIG.classNames.orderShipped)) return false;
            if (card.querySelector(`.${CONFIG.classNames.pendingOverlay}`)) return false;
            return !!card.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
        }

        function selectedShippableCards() {
            return Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                .filter(card => card.querySelector(CONFIG.selectors.checkbox)?.checked)
                .filter(isCardShippable);
        }

        // --- Message rescue sweep ---
        // A batch can finish with every order shipped and one or two buyers
        // never messaged: the message tab dies, eBay's composer takes too long,
        // the watchdog fires. Until now that landed as a pill on the card and
        // the seller had to notice it and click Retry by hand, once per card,
        // after the batch they had already walked away from.
        //
        // So the batch takes one more automated swing before it hands over.
        // Exactly one, per card, per batch — the marker is set BEFORE the tab
        // opens, so a throw, a reload or a re-render can never turn this into a
        // loop that keeps mailing the same buyer. Anything still failing after
        // that keeps its pill and stays the seller's to finish, which is the
        // honest outcome: two automated failures is evidence that something
        // needs eyes, not evidence that a third try would land.
        const MESSAGE_SWEEP_TIMEOUT_MS = (USER_CONFIG.automationTabTimeoutSeconds + 15) * 1000;

        function messageRescueCandidates() {
            return Array.from(document.querySelectorAll(CONFIG.selectors.orderItem)).filter(card => {
                if (card.dataset.msgOutcome !== 'failed') return false;
                // retryable is false once the draft has been consumed — reopening
                // the tab would find nothing queued and stop silently.
                if (card.dataset.msgFailedRetryable !== '1') return false;
                if (card.dataset.msgSweepAttempted === '1') return false;
                const act = card.dataset.msgFailedAction;
                if (act !== 'auto_message' && act !== 'manual_message') return false;
                return !!(card.dataset.orderId || '').split(',')[0];
            });
        }

        // Resolves 'sent' | 'failed' | 'timeout' | 'gone'. A repeat failure is
        // told apart from "still waiting" by msgFailedAt changing, so a second
        // failure is noticed the moment it lands instead of waiting out the
        // whole timeout.
        function awaitMessageResolution(card, timeoutMs) {
            const failedAtBefore = card.dataset.msgFailedAt || '';
            return new Promise(resolve => {
                const started = Date.now();
                const tick = () => {
                    if (!document.body.contains(card)) return resolve('gone');
                    const outcome = card.dataset.msgOutcome;
                    if (outcome && outcome !== 'failed') return resolve('sent');
                    if (outcome === 'failed' && (card.dataset.msgFailedAt || '') !== failedAtBefore) return resolve('failed');
                    if (Date.now() - started > timeoutMs) return resolve('timeout');
                    setTimeout(tick, 500);
                };
                tick();
            });
        }

        async function runMessageRescueSweep() {
            const cards = messageRescueCandidates();
            if (cards.length === 0) {
                SHIPDBG('sweep:none');
                return { attempted: 0, recovered: 0 };
            }
            shipQueue.sweeping = true;
            SHIPDBG('sweep:start', { orders: cards.length });
            let attempted = 0, recovered = 0;
            for (let i = 0; i < cards.length; i++) {
                if (shipQueue.stopRequested) { SHIPDBG('sweep:stopped-by-user', { atIndex: i }); break; }
                const card = cards[i];
                const orderId = (card.dataset.orderId || '').split(',')[0];
                const act = card.dataset.msgFailedAction;
                // Re-validated at the moment of use, not just at collection. The
                // action decides WHICH draft is reopened, and an unknown one must
                // never fall through to auto_message — that would mail the buyer
                // a thank-you the seller never chose.
                if ((act !== 'auto_message' && act !== 'manual_message') || !orderId) {
                    SHIPDBG('sweep:skip', { card: card.id, action: act, orderId: orderId });
                    continue;
                }
                card.dataset.msgSweepAttempted = '1';
                attempted++;
                renderShipDock(`Retrying message ${attempted} of ${cards.length}…`);
                SHIPDBG('sweep:attempt', { card: card.id, orderId: orderId, action: act });
                // Watch BEFORE opening, or a fast result could land before the
                // listener exists and be missed entirely.
                const settled = awaitMessageResolution(card, MESSAGE_SWEEP_TIMEOUT_MS);
                // Background, unlike the manual Retry button. That one is a
                // deliberate click and deserves focus; this is cleanup running
                // after the seller has probably looked away, and a foreground tab
                // per failure would yank them back once per card.
                openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${orderId}&tm_action=${act}`, { active: false });
                const outcome = await settled;
                SHIPDBG('sweep:result', { card: card.id, outcome: outcome });
                if (outcome === 'sent') recovered++;
                if (i < cards.length - 1) await new Promise(r => setTimeout(r, 1500));
            }
            shipQueue.sweeping = false;
            shipQueue.sweepAttempted = attempted;
            shipQueue.sweepRecovered = recovered;
            SHIPDBG('sweep:end', { attempted: attempted, recovered: recovered, stillFailing: attempted - recovered });
            return { attempted: attempted, recovered: recovered };
        }

        async function startShipQueue(cards) {
            if (shipQueue.running) return;
            const queueCards = cards.filter(isCardShippable);
            if (queueCards.length === 0) return;

            shipQueue.running = true;
            shipQueue.stopRequested = false;
            shipQueue.total = queueCards.length;
            shipQueue.done = 0;
            shipQueue.failed = 0;
            shipQueue.skipped = 0;
            shipQueue.current = 0;

            // Each batch is entitled to its own one rescue attempt per card, so
            // last batch's marker must not suppress this batch's retry.
            document.querySelectorAll(CONFIG.selectors.orderItem)
                .forEach(c => { delete c.dataset.msgSweepAttempted; });

            const perOrderTimeout = shipDeadlineMs() + 5000;
            SHIPDBG('queue:start', { orders: queueCards.length, perOrderTimeout: perOrderTimeout });
            renderShipDock('Starting…');
            queueCards.forEach(c => markCardQueued(c, true));
            repaintSkuPanel();

            // Everything below is wrapped: a single throw used to leave
            // shipQueue.running true forever, which silently disabled batch
            // shipping for the rest of the session with no way back but a
            // reload. One bad order must never cost the other twenty-four.
            try {
                for (let i = 0; i < queueCards.length; i++) {
                    if (shipQueue.stopRequested) {
                        queueCards.slice(i).forEach(c => markCardQueued(c, false));
                        SHIPDBG('queue:stopped-by-user', { atIndex: i });
                        break;
                    }
                    const card = queueCards[i];
                    markCardQueued(card, false);
                    if (!document.body.contains(card) || !isCardShippable(card)) {
                        shipQueue.skipped++;
                        SHIPDBG('order:skipped', { card: card.id, state: shipCardState(card) });
                        renderShipDock();
                        continue;
                    }
                    shipQueue.current = i + 1;
                    renderShipDock();
                    card.scrollIntoView({ behavior: 'smooth', block: 'center' });

                    // Rebuild rather than fail: a card can lose its button to an
                    // eBay re-render between selection and its turn in the queue.
                    const btn = ensureShipButton(card);
                    if (!btn) {
                        shipQueue.failed++;
                        markCardShipFailed(card, 'The card lost its Mark as Shipped button before the batch reached it.');
                        SHIPDBG('order:no-button', { card: card.id });
                        renderShipDock();
                        continue;
                    }

                    SHIPDBG('order:begin', { n: i + 1, of: queueCards.length, card: card.id, ids: card.dataset.orderId });
                    let outcome;
                    try {
                        await runShipForCard(card, btn);
                        outcome = await awaitCardShipResolution(card, perOrderTimeout);
                    } catch (err) {
                        outcome = 'threw';
                        console.error('[Ship] Order threw during batch:', err);
                        markCardShipFailed(card, 'The ship request threw: ' + (err?.message || err));
                    }
                    SHIPDBG('order:end', { card: card.id, outcome: outcome, state: shipCardState(card) });

                    if (outcome === 'confirmed') shipQueue.done++;
                    else if (outcome === 'cancelled' || outcome === 'gone') shipQueue.skipped++;
                    else {
                        shipQueue.failed++;
                        if (outcome === 'timeout') {
                            markCardShipFailed(card, 'The batch gave up waiting for eBay to confirm.');
                        }
                    }
                    renderShipDock();
                    // A breath between orders so eBay isn't hit back to back.
                    if (i < queueCards.length - 1 && !shipQueue.stopRequested) {
                        await new Promise(r => setTimeout(r, 1200));
                    }
                }
            } catch (err) {
                console.error('[Ship] Batch aborted:', err);
                SHIPDBG('queue:threw', { message: err?.message || String(err) });
            } finally {
                queueCards.forEach(c => markCardQueued(c, false));
                // One last automated attempt at the messages that failed during
                // this batch, before anything is handed back to the seller.
                // shipQueue.running is deliberately still true here: it keeps the
                // pills' Retry buttons disabled so the seller cannot race the
                // sweep on the same card. Skipped when the batch was stopped by
                // hand — someone who hit Stop does not want more tabs opening.
                let sweep = { attempted: 0, recovered: 0 };
                if (!shipQueue.stopRequested) {
                    try {
                        sweep = await runMessageRescueSweep();
                    } catch (err) {
                        shipQueue.sweeping = false;
                        console.error('[Ship] Message rescue sweep threw:', err);
                        SHIPDBG('sweep:threw', { message: err?.message || String(err) });
                    }
                }
                shipQueue.running = false;
                shipQueue.current = shipQueue.total;
                // Re-enable the Retry controls that were disabled because a
                // batch was running. Without this they stay dead for the rest
                // of the session — and a message failure raised DURING a batch
                // is the ordinary case, not the edge case.
                document.querySelectorAll(
                    `.${CONFIG.classNames.msgFailedPill} button[disabled], .${CONFIG.classNames.shipFailedBanner} .ship-retry-btn[disabled]`
                ).forEach(b => {
                    if (b.classList.contains('msg-dismiss-btn')) return;
                    if (b.textContent === 'Retrying…') return;
                    b.disabled = false;
                    b.title = '';
                });
                const stopped = shipQueue.stopRequested;
                // Say what the sweep did. A silent recovery is indistinguishable
                // from never having tried, and a silent failure reads as success.
                let sweepTail = '';
                if (sweep.attempted > 0) {
                    const stillFailing = sweep.attempted - sweep.recovered;
                    sweepTail = stillFailing > 0
                        ? ` · ${sweep.recovered}/${sweep.attempted} messages recovered, ${stillFailing} still need you`
                        : ` · all ${sweep.attempted} retried message${sweep.attempted === 1 ? '' : 's'} sent`;
                }
                renderShipDock((stopped
                    ? `Stopped — ${shipQueue.done} shipped, ${shipQueue.failed} failed`
                    : (shipQueue.failed > 0
                        ? `Finished with ${shipQueue.failed} problem${shipQueue.failed === 1 ? '' : 's'}`
                        : `All ${shipQueue.done} shipped`)) + sweepTail);
                // Repaint so the panel button leaves its "Shipping…" state.
                repaintSkuPanel();
                SHIPDBG('queue:finished', { done: shipQueue.done, failed: shipQueue.failed, skipped: shipQueue.skipped });
            }
        }

        // A card waiting its turn shows a badge, so it is obvious which orders
        // the batch still owns and that clicking them by hand is a bad idea.
        function markCardQueued(card, isQueued) {
            if (!card) return;
            const existing = card.querySelector(`.${CONFIG.classNames.shipQueuedBadge}`);
            if (!isQueued) { existing?.remove(); return; }
            if (existing) return;
            const shipBtn = card.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
            if (!shipBtn) return;
            const badge = document.createElement('div');
            badge.className = CONFIG.classNames.shipQueuedBadge;
            badge.textContent = '⏳ Queued for batch shipping';
            shipBtn.insertAdjacentElement('afterend', badge);
        }

        // Pre-flight. Never start a batch without saying exactly what it will
        // do — especially the message count, because those tabs take focus.
        function confirmShipBatch(cards) {
            const withMsg = cards.filter(c => c.querySelector('.thank-you-checkbox')?.checked).length;
            const withNote = cards.filter(c => c.querySelector('.ship-tomorrow-checkbox')?.checked).length;
            const withShippedNote = cards.length - withNote;
            // 30s/order, not 20: measured across two real batches (12 orders,
            // 2026-08-23) the wall-clock cost was ~29s each — eBay confirms in
            // 23–31s and the inter-order pause and tab teardown add the rest.
            // The old 20s estimate under-promised a 10-order run by ~40%.
            // v5.04: that 30s is the TAB path. Through the Mini API (v4.57+)
            // the Mini's ledger shows consecutive batch shipments 6-7s apart
            // (20 of 22 gaps, Nov 9-12 2026), ship + note + thank-you included,
            // so 8s/order. Tabs stay at 30s when the API is off or the Mini is down.
            const viaApi = ppApiEnabled() && !ppMini.down;
            const secsEach = viaApi ? 8 : 30;
            const totalSecs = cards.length * secsEach;
            const timeText = totalSecs < 60 ? `~${Math.max(5, Math.round(totalSecs / 5) * 5)}s`
                : `~${Math.round(totalSecs / 60)} min`;

            const overlay = document.createElement('div');
            overlay.className = 'canned-modal-overlay';
            const content = document.createElement('div');
            content.className = 'canned-modal-content';

            const h3 = document.createElement('h3');
            h3.textContent = `Ship ${cards.length} order${cards.length === 1 ? '' : 's'}?`;
            content.appendChild(h3);

            const list = document.createElement('ul');
            list.className = 'ship-confirm-list';
            [
                ['Orders to mark shipped', cards.length],
                ['Thank-you messages', withMsg],
                ['"Will be shipped on" notes', withNote],
                ['"Shipped on" notes', withShippedNote],
                [viaApi ? 'Rough time via Mini API (~8s each)' : 'Rough time via eBay tabs (~30s each)', timeText]
            ].forEach(([label, value]) => {
                const li = document.createElement('li');
                const l = document.createElement('span');
                l.textContent = label;
                const v = document.createElement('b');
                v.textContent = String(value);
                li.append(l, v);
                list.appendChild(li);
            });
            content.appendChild(list);

            if (viaApi) {
                const info = document.createElement('p');
                info.className = 'ship-confirm-warn';
                info.textContent = 'Shipping, notes and thank-yous go through the Mini API: no tabs open and the browser stays usable. An order the API cannot finish falls back to eBay tabs, which take about 30s each.';
                content.appendChild(info);
            } else if (withMsg > 0) {
                const warn = document.createElement('p');
                warn.className = 'ship-confirm-warn';
                warn.textContent = `${withMsg} message tab${withMsg === 1 ? '' : 's'} will open in the foreground and take focus as they go, so the browser won't be usable during the run. Turn off "Send thank you msg" in Settings to keep everything in background tabs.`;
                content.appendChild(warn);
            }

            const buttons = document.createElement('div');
            buttons.className = 'canned-modal-buttons';
            const cancel = document.createElement('button');
            cancel.className = 'canned-modal-button secondary';
            cancel.textContent = 'Cancel';
            cancel.addEventListener('click', () => overlay.remove());
            const go = document.createElement('button');
            go.className = 'canned-modal-button primary';
            go.textContent = `Ship ${cards.length}`;
            go.addEventListener('click', () => {
                overlay.remove();
                startShipQueue(cards);
            });
            buttons.append(cancel, go);
            content.appendChild(buttons);

            overlay.appendChild(content);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
            const esc = (e) => {
                if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', esc); }
            };
            document.addEventListener('keydown', esc);
            document.body.appendChild(overlay);
        }

        // --- Ship one card (extracted verbatim from the old click handler) ---
        // Both the per-card button and the batch queue go through here, so the
        // two paths can never drift. Behaviour is unchanged apart from three
        // things: the overlay no longer claims success before eBay has
        // confirmed anything, a failure deadline is armed, and any previous
        // failed state on the card is cleared before a retry.
        // v5.20: while a card is being shipped through the Mini API (or the
        // demo), it shows a spinner and the step in progress. The tab path has
        // its own pending overlay and clears this one before drawing it.
        function setCardBusy(card, text) {
            if (!card) return;
            let el = card.querySelector(':scope > .pp-busy-overlay');
            if (!el) {
                el = document.createElement('div');
                el.className = 'pp-busy-overlay';
                el.innerHTML = '<div class="pp-busy-pill"><span class="pp-busy-spinner"></span><span class="pp-busy-text"></span></div>';
                card.appendChild(el);
            }
            card.classList.add('pp-card-busy');
            el.querySelector('.pp-busy-text').textContent = text;
        }
        function updateCardBusy(card, text) {
            const el = card && card.querySelector(':scope > .pp-busy-overlay .pp-busy-text');
            if (el) el.textContent = text;
        }
        function clearCardBusy(card) {
            if (!card) return;
            card.classList.remove('pp-card-busy');
            card.querySelectorAll(':scope > .pp-busy-overlay').forEach(el => el.remove());
            card.querySelectorAll('.pp-btn-busy').forEach(el => el.classList.remove('pp-btn-busy'));
        }
        async function runShipForCard(orderItemElement, target) {
            try {
                return await runShipForCardInner(orderItemElement, target);
            } finally {
                clearCardBusy(orderItemElement);
            }
        }
        async function runShipForCardInner(orderItemElement, target) {
            if (!orderItemElement || !target) return;
            // Bail before touching any state if there is nothing to ship —
            // otherwise the batch clears the card's banner, opens nothing, and
            // then burns the full per-order timeout waiting for a confirmation
            // that was never requested.
            // Returns true if a ship request actually went out. Bail before
            // touching any state when there is nothing to ship — otherwise the
            // batch clears the card's banner, opens nothing, and then burns the
            // full per-order timeout waiting for a confirmation never requested.
            if (!target.dataset.orderId) {
                SHIPDBG('order:no-order-id', { card: orderItemElement.id });
                markCardShipFailed(orderItemElement, 'This card has no eBay order id — nothing to mark as shipped.');
                return false;
            }
            clearShipFailedState(orderItemElement);
            delete orderItemElement.dataset.shipUndone;
            // Stamped so a late failure report from a PREVIOUS attempt can be
            // recognised as stale and ignored, instead of tearing down the
            // retry that is currently in flight.
            orderItemElement.dataset.shipAttemptAt = String(Date.now());
            SHIPDBG('order:ship-requested', { card: orderItemElement.id, ids: target.dataset.orderId });
            const orderIdString = target.dataset.orderId;
            if (orderIdString && orderItemElement) {
                const shipTomorrowCheckbox = orderItemElement.querySelector('.ship-tomorrow-checkbox');
                const thankYouCheckbox = orderItemElement.querySelector('.thank-you-checkbox');
                const firstOrderId = orderIdString.split(',')[0];

                // Mini API first (v4.57). Each order id on a combined card is
                // marked separately; whatever the API did not ship goes through
                // the tabs below, exactly as before.
                const apiShippedIds = [];
                let apiShipWhy = '';
                if (PP_DEMO || ppApiEnabled()) {
                    target.textContent = 'Shipping via API…';
                    target.disabled = true;
                    target.classList.add('pp-btn-busy');
                    const nIds = orderIdString.split(',').length;
                    setCardBusy(orderItemElement, nIds > 1 ? `Marking ${nIds} orders as shipped…` : 'Marking as shipped…');
                    for (const oid of orderIdString.split(',')) {
                        const res = await ppShip(oid);
                        SHIPDBG('order:api-ship', { card: orderItemElement.id, ok: res.ok, status: res.status || '', why: res.why || '' });
                        if (res.ok) apiShippedIds.push(oid);
                        else apiShipWhy = res.why;
                    }
                    if (apiShipWhy) console.warn('[Ship] Mini API did not ship every order, falling back to tabs:', apiShipWhy);
                }
                const apiShippedAll = apiShippedIds.length === orderIdString.split(',').length;

                // The `…Sent` guards make this safe to call twice on one card.
                // Only the SHIP step can fail and be retried; the note and the
                // message are one-shot side effects, and re-running them would
                // send the buyer a second thank-you every time you hit Retry.
                // Every shipped order gets a dated note, not just the ones
                // deferred to tomorrow. A same-day order used to get none at
                // all, which left no record on eBay of when it actually went
                // out — the one case where the note matters most.
                // Every order gets its dated note, API or not (v4.61: v4.57
                // skipped "Shipped on" after an API shipment; Javier wants it
                // kept). Since v4.62 it is written through the Mini API, one
                // note per order id on the card; any order the API could not
                // note falls back to the background tab. A note replaces the
                // previous one, so the fallback can never leave two.
                if (orderItemElement.dataset.shipNoteSent !== '1') {
                    orderItemElement.dataset.shipNoteSent = '1';
                    const shipsTomorrow = !!(shipTomorrowCheckbox && shipTomorrowCheckbox.checked);
                    const noteDate = shipsTomorrow ? computeNextShipDateSkippingSunday(1) : new Date();
                    const options = { weekday: 'long', month: 'short', day: 'numeric' };
                    const formattedDate = noteDate.toLocaleDateString('en-US', options);
                    const noteText = shipsTomorrow
                        ? `Will be shipped on ${formattedDate}`
                        : `Shipped on ${formattedDate}`;

                    const tabNoteIds = [];
                    updateCardBusy(orderItemElement, 'Adding the dated note…');
                    for (const oid of orderIdString.split(',')) {
                        const res = (PP_DEMO || ppApiEnabled()) ? await ppNote(oid, noteText) : { ok: false, why: 'API off' };
                        SHIPDBG('order:api-note', { card: orderItemElement.id, ok: res.ok, why: res.why || '' });
                        if (!res.ok) tabNoteIds.push(oid);
                        const noteLink = orderItemElement.querySelector(`.${CONFIG.classNames.addNoteLink}[data-order-id="${oid}"]`);
                        if (noteLink && res.ok) { noteLink.textContent = 'note ✅'; noteLink.title = `${noteText} · via API`; }
                    }
                    // The tab path has only ever noted the card's first order;
                    // keep that when the API is off, and note every order the
                    // API failed on when it is on.
                    const tabTargets = (PP_DEMO || ppApiEnabled()) ? tabNoteIds : [firstOrderId];
                    for (const oid of tabTargets) {
                        await queueOrderNote(oid, noteText);
                        openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${oid}&tm_action=add_note`, { active: false });
                        const noteLink = orderItemElement.querySelector(`.${CONFIG.classNames.addNoteLink}[data-order-id="${oid}"]`);
                        if (noteLink) noteLink.textContent = 'note ✅';
                    }
                }

                if (thankYouCheckbox && thankYouCheckbox.checked && orderItemElement.dataset.shipMsgSent !== '1') {
                    orderItemElement.dataset.shipMsgSent = '1';
                    updateCardBusy(orderItemElement, 'Sending the thank-you…');
                    let shipmentDate = new Date();
                    if (shipTomorrowCheckbox && shipTomorrowCheckbox.checked) {
                        shipmentDate = computeNextShipDateSkippingSunday(1);
                    }
                    const options = { weekday: 'long', month: 'short', day: 'numeric' };
                    const isToday = (new Date()).toDateString() === shipmentDate.toDateString();
                    const formattedShipmentDate = `${isToday ? 'today, ' : ''}${shipmentDate.toLocaleDateString('en-US', options)}`;
                    // Extract buyer name for personalization
                    const fullNameEl = orderItemElement.querySelector('.print__address__fullname');
                    const buyerName = readBuyerFullName(fullNameEl);
                    const buyerFirst = buyerName.split(/\s+/)[0] || 'there';
                    // Determine total item quantity and content type (sticker, magnet, or mixed)
                    let totalItemQty = 0;
                    let totalItemsPrice = 0;
                    let containsSticker = false;
                    let containsMagnet = false;

                    orderItemElement.querySelectorAll('.item').forEach(itemEl => {
                        let qty = 1;
                        const detailsList = itemEl.querySelector('[class*="item__details"]');
                        if (detailsList) {
                            const qtyLi = Array.from(detailsList.querySelectorAll('li')).find(li => li.innerText.trim().startsWith('Quantity:'));
                            if (qtyLi) {
                                const m = qtyLi.innerText.match(/Quantity:\s*(\d+)/);
                                if (m) qty = parseInt(m[1], 10) || 1;
                            }
                            const priceLi = Array.from(detailsList.querySelectorAll('li')).find(li => li.innerText.trim().startsWith('Item price:') || li.innerText.trim().startsWith('Sold for:'));
                            if (priceLi) {
                                const pm = priceLi.innerText.match(/\$(\d+\.\d{2})/);
                                if (pm?.[1]) totalItemsPrice += parseFloat(pm[1]) * qty;
                            }
                        }
                        const itemTitle = itemEl.querySelector('.item__description h2 a')?.textContent.toLowerCase() || '';
                        // A "2-pack" bought once is still two stickers (v5.33).
                        totalItemQty += qty * stickersPerUnit(itemTitle, detailsList ? detailsList.innerText : '');

                        if (itemTitle.includes('sticker')) {
                            containsSticker = true;
                        }
                        if (itemTitle.includes('magnet')) {
                            containsMagnet = true;
                        }
                    });

                    const plural = totalItemQty !== 1;
                    let productWord = plural ? 'goodies' : 'item'; // Mixed or unrecognised
                    if (containsSticker && !containsMagnet) {
                        productWord = plural ? 'stickers' : 'sticker';
                    } else if (containsMagnet && !containsSticker) {
                        productWord = plural ? 'magnets' : 'magnet';
                    }
                    const pronounSubj = plural ? 'they' : 'it';
                    const pronounObj = plural ? 'them' : 'it';
                    const demonstrative = plural ? 'these' : 'this';
                    const demonstrativeCap = plural ? 'These' : 'This';
                    // Determine if destination is Canada to adjust delivery note (needs plural computed)
                    const isCanadianDest = orderItemElement.dataset.isCanadian === 'true' || /canada/i.test(orderItemElement.querySelector(`.${CONFIG.classNames.addressContainer}`)?.textContent || '');
                    const dn = CONFIG.deliveryNotes;
                    let deliveryNote = isCanadianDest
                        ? dn.canada
                        : `${plural ? dn.usualPlural : dn.usualSingular}, ${dn.patienceVariants[Math.floor(Math.random() * dn.patienceVariants.length)]}`;
                    // Dated seasonal notes (v5.34): appended only inside their window, so they
                    // switch themselves off (e.g. holiday delivery disclaimer until Dec 24 night).
                    // The fallback copy matters: "Always run the latest version" evals the new
                    // script but keeps Tampermonkey's cached @require config, which has no
                    // `seasonal` key, so without it the note would silently never appear (v5.35).
                    const PP_SEASONAL_FALLBACK = [{
                        from: '2026-12-12T00:00:00-08:00',
                        until: '2026-12-25T00:00:00-08:00',
                        text: 'Heads-up for the holidays: USPS is at peak volume, so we can\u2019t guarantee delivery before Christmas.'
                    }];
                    const seasonalNow = Date.now();
                    (Array.isArray(dn.seasonal) ? dn.seasonal : PP_SEASONAL_FALLBACK).forEach(n => {
                        const from = n.from ? Date.parse(n.from) : -Infinity;
                        const until = n.until ? Date.parse(n.until) : NaN;
                        if (n.text && !isNaN(until) && seasonalNow >= from && seasonalNow < until) deliveryNote += ` ${n.text}`;
                    });
                    // Dynamic tracking note based on order total value vs threshold
                    const threshold = USER_CONFIG.trackingOrderAmountThreshold || 25;
                    const trackingNote = totalItemsPrice > threshold
                        ? ''
                        : `To keep prices fair, orders at or under $${threshold} ship without tracking.`;
                    const templates = CONFIG.messageTemplates?.thankYouDrafts || [];
                    const template = templates[Math.floor(Math.random() * templates.length)] || 'Hello {BUYER_FIRST}, thanks for your order! We will ship it on {SHIP_DATE}.';
                    let messageText = applyTemplate(template, {
                        BUYER_NAME: buyerName,
                        BUYER_FIRST: buyerFirst,
                        SHIP_DATE: formattedShipmentDate,
                        STICKER_WORD: productWord,
                        PRONOUN_SUBJ: pronounSubj,
                        PRONOUN_OBJ: pronounObj,
                        DEMONSTRATIVE: demonstrative,
                        DEMONSTRATIVE_CAP: demonstrativeCap,
                        IS_ARE: plural ? 'are' : 'is',
                        VERB_S: plural ? '' : 's',
                        DESIGN_WORD: plural ? 'designs' : 'design',
                        DELIVERY_NOTE: deliveryNote,
                        TRACKING_NOTE: trackingNote
                    });
                    // Never send a raw {TOKEN} (e.g. a newer config than this script knows).
                    if (/\{[A-Z0-9_]+\}/.test(messageText)) {
                        messageText = `Hi ${buyerFirst}, thanks for your order! We will ship it on ${formattedShipmentDate}. ${deliveryNote}\n\n${trackingNote}\n\nThe Altheastix Team`;
                    }
                    // Smooth out awkward phrasing like "on today, Friday Oct 10" -> "today, Friday Oct 10"
                    // Append a random musician quote at the very end (controlled by USER_CONFIG.enableQuotesInMessages)
                    const quotesEnabled = USER_CONFIG.enableQuotesInMessages !== false;
                    let chosenQuote = '';
                    if (quotesEnabled) {
                        const allSKUsText = Array.from(orderItemElement.querySelectorAll('.item .item__description h2 a')).map(a => a.textContent.toLowerCase()).join(' ');
                        const quoteKeywords = CONFIG.quoteKeywords || {};
                        const quotes = CONFIG.quotes || {};
                        let matchedGroup = null;

                        for (const group in quoteKeywords) {
                            if (quoteKeywords[group].some(keyword => allSKUsText.includes(keyword.toLowerCase()))) {
                                matchedGroup = group;
                                break;
                            }
                        }

                        if (matchedGroup && quotes[matchedGroup] && quotes[matchedGroup].length > 0) {
                            const groupQuotes = quotes[matchedGroup];
                            chosenQuote = groupQuotes[Math.floor(Math.random() * groupQuotes.length)];
                        } else {
                            const allQuotes = Object.values(quotes).flat();
                            if (allQuotes.length > 0) {
                                chosenQuote = allQuotes[Math.floor(Math.random() * allQuotes.length)];
                            }
                        }
                    }
                    const finalMessageText = (messageText + (chosenQuote ? `\n\n***\n\n${chosenQuote}` : ''))
                        .replace(/\bon\s+today\b(?=[^\w]|$)/gi, 'today')
                        // Collapse any leftover blank lines from an empty {TRACKING_NOTE}
                        .replace(/\n{3,}/g, '\n\n');
                    // Mini API first, but only when auto-send is on: with it off
                    // the tab leaves a draft for review, which the API cannot do.
                    let apiMsg = null;
                    let autoSendOn = true;
                    try { autoSendOn = !!GM_getValue(AUTO_SEND_MESSAGES_KEY, true); } catch (e) {}
                    if (PP_DEMO || (ppApiEnabled() && autoSendOn)) {
                        apiMsg = await ppMessage(firstOrderId, finalMessageText);
                        SHIPDBG('message:api', { card: orderItemElement.id, outcome: apiMsg.outcome, why: apiMsg.why || '' });
                    }
                    if (apiMsg && apiMsg.demo) {
                        // Demo: shown on this card only. The shared result key would reach any real bulk tab.
                        orderItemElement.dataset.msgOutcome = 'sent';
                        markCardMessageSent(orderItemElement, 'api', Date.now());
                    } else if (apiMsg && apiMsg.outcome === 'sent') {
                        await reportMessageResult(firstOrderId, 'sent', '', { action: 'auto_message', via: 'api' });
                    } else if (apiMsg && apiMsg.outcome === 'unknown') {
                        // Not retryable on purpose: a retry would open the tab and
                        // could thank the buyer a second time.
                        await reportMessageResult(firstOrderId, 'failed',
                            `Sent through the Mini, but it could not confirm eBay delivered it (${apiMsg.why}). Check the buyer conversation on eBay before sending again.`,
                            { action: 'auto_message', retryable: false });
                    } else {
                        if (apiMsg) console.warn('[Buyer-Msg] Mini API did not send, falling back to the tab:', apiMsg.why);
                        try {
                            await queueBuyerMessage(MESSAGE_SEND_KEY, firstOrderId, finalMessageText);
                        } catch (err) {
                            // The flag is set before the write so a retry can never
                            // double-send. If the write itself failed then nothing
                            // was queued, so let a retry attempt it again.
                            delete orderItemElement.dataset.shipMsgSent;
                            throw err;
                        }
                        // Open the message tab in the foreground so paste/auto-send runs with focus
                        openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${firstOrderId}&tm_action=auto_message`, { active: true });
                    }
                }

                if (apiShippedAll) {
                    // Resolved through the same handler a tab confirmation uses,
                    // so history, the SKU panel and the batch queue all see it.
                    for (const oid of apiShippedIds) {
                        if (ppConfirmShipment) await ppConfirmShipment(oid);
                        else await GM_setValue(CONFIRMED_SHIP_KEY, { orderId: oid, timestamp: Date.now() });
                    }
                    return true;
                }
                const orderIds = orderIdString.split(',').filter(id => !apiShippedIds.includes(id));
                clearCardBusy(orderItemElement);
                const overlay = document.createElement('div');
                overlay.className = CONFIG.classNames.pendingOverlay;
                overlay.innerHTML = `<div class="${CONFIG.classNames.pendingOverlayContent}"><div class="${CONFIG.classNames.processingIcon}"></div><span id="overlay-text"></span><span class="pending-sub" id="overlay-sub"></span></div>`;
                const undoBtn = document.createElement('button');
                undoBtn.textContent = 'Undo';
                undoBtn.style.cssText = 'margin-top:8px;padding:3px 10px;font-size:12px;border-radius:4px;background:#f5f5f5;color:#666;border:1px solid #ddd;cursor:pointer;font-weight:normal;opacity:0.7;';
                undoBtn.onclick = (e) => {
                    e.stopPropagation();
                    overlay.remove();
                    target.textContent = orderItemElement.querySelector('.thank-you-checkbox')?.checked ? 'Mark as Shipped & Msg' : 'Mark as Shipped';
                    target.disabled = false;
                    target.classList.remove(CONFIG.classNames.markAsShippedWaiting);
                    orderItemElement.dataset.shipUndone = '1';
                    delete orderItemElement.dataset.shipInFlight;
                    clearShipDeadline(orderItemElement);
                    SHIPDBG('order:undone', { card: orderItemElement.id });
                    syncPendingBadge();
                };
                overlay.firstChild.appendChild(undoBtn);
                // Set the instant the overlay exists, NOT after the tab loop:
                // a combined card opens one tab per order id with a 1s gap
                // between them, and an eBay re-render landing inside that
                // window would otherwise strip the overlay and leave real ship
                // tabs in flight with no overlay, no timer and no banner.
                orderItemElement.dataset.shipInFlight = '1';
                orderItemElement.appendChild(overlay);
                syncPendingBadge();
                const textElement = overlay.querySelector('#overlay-text');
                target.textContent = 'Requested...';
                target.disabled = true;
                target.classList.add(CONFIG.classNames.markAsShippedWaiting);
                for (let i = 0; i < orderIds.length; i++) {
                    textElement.textContent = `Opening tab ${i + 1} of ${orderIds.length}...`;
                    // tm_attempt lets a failure report identify WHICH attempt it
                    // belongs to. Stamping the report with Date.now() is not
                    // enough: a watchdog from attempt 1 fires after attempt 2
                    // has already started, so by report time it looks newer.
                    openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${orderIds[i]}&tm_action=ship&tm_attempt=${orderItemElement.dataset.shipAttemptAt || ''}`, { active: false });
                    if (i < orderIds.length - 1) await new Promise(resolve => setTimeout(resolve, CONFIG.timing.sequentialTabDelay));
                }
                // Partly shipped through the API: confirm those now, the tabs
                // confirm the rest as usual.
                for (const oid of apiShippedIds) {
                    if (ppConfirmShipment) await ppConfirmShipment(oid);
                }
                textElement.textContent = 'Marked as shipped — confirming…';
                const subElement = overlay.querySelector('#overlay-sub');
                if (subElement) subElement.textContent = `waiting up to ${Math.round(shipDeadlineMs() / 1000)}s for eBay`;
                startShipDeadline(orderItemElement);
            }
            return true;
        }

        // --- Global Event Listeners ---
        // A single, delegated event listener on the main orders container.
        // It handles clicks for all custom actions like 'Copy Address', 'Add Note', 'Mark as Shipped', etc.
        function setupGlobalEventListeners(skuManager) {
            const ordersContainerForEvents = document.querySelector(CONFIG.selectors.ordersContainer);
            if (!ordersContainerForEvents) return;

            // Hovering a pill in the SKU box fades the pills of every other order, so the SKUs of
            // that one order stand out (v5.13, Javier). Delegated from the document because the
            // panel's pills are rebuilt on every repaint.
            if (!document.documentElement.dataset.ppPillFocus) {
                document.documentElement.dataset.ppPillFocus = '1';
                const clearFocus = (list) => {
                    list.classList.remove('pp-order-focus');
                    list.querySelectorAll('.pp-focus-match').forEach(p => p.classList.remove('pp-focus-match'));
                };
                // v5.23: applied from mousemove as well as mouseover, and again after every panel
                // repaint. A repaint rebuilds the pills under a still mouse and fires no new
                // mouseover, so the fade used to vanish (or never appear) until the mouse moved
                // onto another pill — most visible on single-order pills, which have no
                // neighbour of the same order to move onto.
                const applyFocus = (target) => {
                    const list = document.getElementById(CONFIG.ids.skuList);
                    if (!list) return;
                    const pill = target && target.closest && target.closest(`.${CONFIG.classNames.skuItem}[data-order-item-id]`);
                    if (!pill || !list.contains(pill)) { if (list.classList.contains('pp-order-focus')) clearFocus(list); return; }
                    const id = pill.dataset.orderItemId;
                    // v5.24 (Javier): a single-SKU order has nothing to group, so its pill
                    // changes nothing: no fade on the others, no glow on itself.
                    const sameOrder = list.querySelectorAll(`.${CONFIG.classNames.skuItem}[data-order-item-id="${id}"]`).length;
                    if (sameOrder < 2) { if (list.classList.contains('pp-order-focus')) clearFocus(list); return; }
                    if (list.classList.contains('pp-order-focus') && pill.classList.contains('pp-focus-match')) return;
                    list.querySelectorAll(`.${CONFIG.classNames.skuItem}`).forEach(p => p.classList.toggle('pp-focus-match', p.dataset.orderItemId === id));
                    list.classList.add('pp-order-focus');
                };
                document.addEventListener('mouseover', (event) => applyFocus(event.target));
                document.addEventListener('mousemove', (event) => applyFocus(event.target), { passive: true });
                window.ppReapplyPillFocus = () => {
                    const list = document.getElementById(CONFIG.ids.skuList);
                    const hovered = list && list.querySelector(`.${CONFIG.classNames.skuItem}:hover`);
                    if (hovered) applyFocus(hovered);
                };
            }

            ordersContainerForEvents.addEventListener('mouseover', (event) => {
                const orderItem = event.target.closest(CONFIG.selectors.orderItem);
                if (orderItem) {
                    document.querySelectorAll(`#${CONFIG.ids.skuList} .${CONFIG.classNames.skuItem}[data-order-item-id="${orderItem.id}"]`).forEach(sku => sku.classList.add('sku-highlight-hover'));
                }
            });
            ordersContainerForEvents.addEventListener('mouseout', () => {
                document.querySelectorAll(`#${CONFIG.ids.skuList} .sku-highlight-hover`).forEach(sku => sku.classList.remove('sku-highlight-hover'));
            });

            ordersContainerForEvents.addEventListener('click', async function(event) {
                const target = event.target;
                const orderItemElement = target.closest(CONFIG.selectors.orderItem);
                if (target.classList.contains('ship-when-btn')) {
                    event.preventDefault();
                    setShipWhenState(orderItemElement, target.dataset.when === 'tomorrow');
                    return;
                }
                if (target.classList.contains('thank-you-checkbox')) {
                    setCardMsgGating(orderItemElement, target.checked);
                    return;
                }
                if (target.classList.contains(CONFIG.classNames.addNoteLink)) {
                    event.preventDefault(); event.stopPropagation();
                    const orderId = target.dataset.orderId;
                    document.querySelector('.tracking-tooltip')?.remove();
                    const tooltip = document.createElement('div');
                    tooltip.className = 'tracking-tooltip';
                    tooltip.innerHTML = `
                        <label for="note-input-${orderId}" style="font-size: 12px; font-weight: bold;">Note for order ${orderId}:</label>
                        <select class="note-canned-response">
                            <option value="">Select a canned response...</option>
                            <option value="ship-tomorrow">Will ship tomorrow</option>
                            <option value="pending-restock">Pending restock</option>
                        </select>
                        <textarea id="note-input-${orderId}" class="note-tooltip-input" style="height: 80px; resize: vertical;" placeholder="this is a text"></textarea>
                        <button type="button" class="tracking-tooltip-submit" data-order-id="${orderId}">Submit</button>
                    `;
                    document.body.appendChild(tooltip);
                    const noteInput = tooltip.querySelector('.note-tooltip-input');
                    const cannedResponseSelect = tooltip.querySelector('.note-canned-response');

                    // Pre-populate with "Will ship tomorrow" note by default (Sunday -> Monday)
                    const tomorrow = computeNextShipDateSkippingSunday(1);
                    const options = { weekday: 'long', month: 'short', day: 'numeric' };
                    const formattedDate = tomorrow.toLocaleDateString('en-US', options);
                    noteInput.value = `Will be shipped on ${formattedDate}`;

                    cannedResponseSelect.addEventListener('change', (e) => {
                        if (e.target.value === 'ship-tomorrow') {
                            const tomorrow = computeNextShipDateSkippingSunday(1);
                            const options = { weekday: 'long', month: 'short', day: 'numeric' };
                            const formattedDate = tomorrow.toLocaleDateString('en-US', options);
                            noteInput.value = `Will be shipped on ${formattedDate}`;
                        } else if (e.target.value === 'pending-restock') {
                            const today = new Date();
                            const options = { weekday: 'long', month: 'short', day: 'numeric' };
                            const formattedDate = today.toLocaleDateString('en-US', options);
                            noteInput.value = `Not shipped on ${formattedDate}. Pending restock`;
                        }
                    });

                    noteInput.focus({ preventScroll: true });
                    const rect = target.getBoundingClientRect();
                    tooltip.style.left = `${rect.left + window.scrollX}px`;
                    tooltip.style.top = `${rect.bottom + window.scrollY + 5}px`;
                    const closeTooltipHandler = (e) => {
                        if (!tooltip.contains(e.target)) {
                            tooltip.remove();
                            document.removeEventListener('click', closeTooltipHandler, true);
                        }
                    };
                    setTimeout(() => document.addEventListener('click', closeTooltipHandler, true), 0);
                    tooltip.querySelector('.tracking-tooltip-submit').addEventListener('click', async (e) => {
                        e.stopPropagation();
                        const noteText = noteInput.value.trim();
                        if (noteText) {
                            await queueOrderNote(orderId, noteText);
                            openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${orderId}&tm_action=add_note`, { active: false });
                            target.textContent = 'note ✅';
                        }
                        tooltip.remove();
                        document.removeEventListener('click', closeTooltipHandler, true);
                    });
                    tooltip.addEventListener('click', e => e.stopPropagation());
                    return;
                }
                if (target.classList.contains(CONFIG.classNames.addTrackingLink) && !target.classList.contains(CONFIG.classNames.trackingLinkSubmitted)) {
                    event.preventDefault(); event.stopPropagation();
                    const orderId = target.dataset.orderId;
                    const action = target.dataset.action;
                    document.querySelector('.tracking-tooltip')?.remove();
                    const tooltip = document.createElement('div');
                    tooltip.className = 'tracking-tooltip';
                    tooltip.innerHTML = `
                        <label for="tracking-input-${orderId}" style="font-size: 12px; font-weight: bold;">Tracking for order ${orderId}:</label>
                        <input type="text" id="tracking-input-${orderId}" class="tracking-tooltip-input" placeholder="XXXX XXXX XXXX XXXX XXXX XX" value="${USER_CONFIG.defaultTrackingNumber}">
                        <label class="tracking-autosubmit-label" style="display:flex; align-items:center; gap:6px; font-size:12px; margin-top:6px; cursor:pointer;">
                            <input type="checkbox" class="tracking-autosubmit-checkbox" checked>
                            Auto-press Save on eBay
                        </label>
                        <button type="button" class="tracking-tooltip-submit" data-order-id="${orderId}">Submit</button>
                    `;
                    document.body.appendChild(tooltip);
                    const trackingInput = tooltip.querySelector('.tracking-tooltip-input');
                    trackingInput.addEventListener('focus', () => setTimeout(() => { trackingInput.selectionStart = trackingInput.selectionEnd = trackingInput.value.length; }, 0));
                    trackingInput.addEventListener('input', (e) => {
                        const input = e.target;
                        let value = input.value.replace(/\D/g, '').substring(0, 22);
                        input.value = value.match(/.{1,4}/g)?.join(' ') || '';
                    });
                    trackingInput.focus({ preventScroll: true });
                    trackingInput.addEventListener('keydown', e => e.key === 'Enter' && (e.preventDefault(), tooltip.querySelector('.tracking-tooltip-submit').click()));
                    const rect = target.getBoundingClientRect();
                    tooltip.style.left = `${rect.left + window.scrollX}px`;
                    tooltip.style.top = `${rect.bottom + window.scrollY + 5}px`;
                    const closeTooltipHandler = (e) => {
                        if (!tooltip.contains(e.target)) {
                            tooltip.remove();
                            document.removeEventListener('click', closeTooltipHandler, true);
                        }
                    };
                    setTimeout(() => document.addEventListener('click', closeTooltipHandler, true), 0);
                    tooltip.querySelector('.tracking-tooltip-submit').addEventListener('click', async (e) => {
                        e.stopPropagation();
                        const trackingNumberClean = tooltip.querySelector('.tracking-tooltip-input').value.replace(/\s/g, '');
                        if (trackingNumberClean.length !== 22) {
                            alert('Tracking number must be exactly 22 digits.');
                            return;
                        }
                        if (target) {
                            target.textContent = 'track ✅';
                            target.classList.add(CONFIG.classNames.trackingLinkSubmitted);
                        }
                        if (action === 'track-v2') {
                            const autoSubmit = tooltip.querySelector('.tracking-autosubmit-checkbox')?.checked ?? true;
                            await GM_setValue(TRACKING_ADD_KEY_V2, { orderId: orderId, trackingNumber: trackingNumberClean, autoSubmit: autoSubmit });
                            openAutomationTab(`https://www.ebay.com/ship/tr/update?orders=${orderId}`, { active: true });
                        } else {
                            await GM_setValue(TRACKING_ADD_KEY, { orderId: orderId, trackingNumber: trackingNumberClean, timestamp: Date.now() });
                            openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${orderId}&tm_action=track`, { active: true });
                        }
                        tooltip.remove();
                        document.removeEventListener('click', closeTooltipHandler, true);
                    });
                    tooltip.addEventListener('click', e => e.stopPropagation());
                    return;
                }
                if (target.classList.contains(CONFIG.classNames.markAsShippedBtn)) {
                    event.preventDefault();
                    // A manual click during a batch would put two ship tabs in
                    // flight at once, and the single-slot CONFIRMED_SHIP_KEY
                    // can only carry one — the loser rides its deadline to a
                    // red "failed" banner on an order eBay actually shipped.
                    if (shipQueue.running) {
                        SHIPDBG('manual-click:blocked-during-batch', { card: orderItemElement?.id });
                        const prev = target.textContent;
                        target.textContent = 'Batch running…';
                        setTimeout(() => { if (target.textContent === 'Batch running…') target.textContent = prev; }, 1600);
                        return;
                    }
                    await runShipForCard(orderItemElement, target);
                    return;
                }
                if (target.classList.contains(CONFIG.classNames.sendCannedMessageBtn)) {
                    event.preventDefault();
                    const orderId = target.dataset.orderId;
                    const messageSelect = target.closest(`.${CONFIG.classNames.messageContainer}`).querySelector(`.${CONFIG.classNames.cannedMessageSelect}`);
                    const selectedMessageKey = messageSelect.value;

                    if (selectedMessageKey === 'canned1' || selectedMessageKey === 'canned3' || selectedMessageKey === 'canned4') {
                        const isGift = selectedMessageKey === 'canned1';
                        const isPreorder = selectedMessageKey === 'canned4';
                        const template = CONFIG.manualMessageDrafts[selectedMessageKey] || '';

                        // Resolve the buyer's first name up front so the live preview can use it.
                        // eBay buyer names sometimes arrive ALL CAPS — humanizeName() title-cases
                        // them so the greeting reads as if hand-written ("GEORGE" -> "George").
                        const orderItemEl = target.closest(CONFIG.selectors.orderItem);
                        const fullNameEl = orderItemEl?.querySelector('.print__address__fullname');
                        const buyerName = readBuyerFullName(fullNameEl);
                        const buyerFirst = humanizeName(buyerName.split(/\s+/)[0] || 'there');

                        const modalOverlay = document.createElement('div');
                        modalOverlay.className = 'canned-modal-overlay';

                        const modalContent = document.createElement('div');
                        modalContent.className = 'canned-modal-content';

                        let surpriseStickerInput = '';
                        if (isGift) {
                            surpriseStickerInput = '<input type="text" id="surprise-sticker" class="canned-modal-input" placeholder="Surprise Sticker Name">';
                        }

                        const previewBlock = `
                                <div class="canned-modal-preview-label">Live preview <span class="canned-modal-preview-status" id="canned-preview-status" style="display:none;">— edited by hand (<a id="canned-preview-reset">reset</a>)</span></div>
                                <div class="canned-modal-preview" id="canned-preview" contenteditable="true" spellcheck="true"></div>`;

                        if (isPreorder) {
                            modalContent.innerHTML = `
                                <h3>Customize "Preorder Sticker" Message</h3>
                                <input type="text" id="sticker-name" class="canned-modal-input" placeholder="Sticker Name">
                                <input type="text" id="shipping-date" class="canned-modal-input" placeholder="Shipping Date">
                                ${previewBlock}
                                <div class="canned-modal-buttons">
                                    <button class="canned-modal-button secondary" id="cancel-canned">Cancel</button>
                                    <button class="canned-modal-button primary" id="generate-canned">Generate Message</button>
                                </div>
                            `;
                        } else {
                            modalContent.innerHTML = `
                                <h3>Customize "${isGift ? 'Late + Gift' : 'Late, no gift'}" Message</h3>
                                <input type="text" id="sticker-name" class="canned-modal-input" placeholder="Sticker Name">
                                <input type="text" id="arrival-date" class="canned-modal-input" placeholder="Expected Arrival Date">
                                ${surpriseStickerInput}
                                ${previewBlock}
                                <div class="canned-modal-buttons">
                                    <button class="canned-modal-button secondary" id="cancel-canned">Cancel</button>
                                    <button class="canned-modal-button primary" id="generate-canned">Generate Message</button>
                                </div>
                            `;
                        }

                        modalOverlay.appendChild(modalContent);
                        document.body.appendChild(modalOverlay);

                        // Builds the fully interpolated message from the current modal inputs.
                        // Shared by the live preview and the final "Generate Message" action so
                        // that what the user previews is exactly what gets sent.
                        const buildMessageText = () => {
                            const stickerName = (document.getElementById('sticker-name')?.value || '').trim();
                            const arrivalDate = !isPreorder ? (document.getElementById('arrival-date')?.value || '').trim() : '';
                            const shippingDate = isPreorder ? (document.getElementById('shipping-date')?.value || '').trim() : '';
                            const surpriseSticker = isGift ? (document.getElementById('surprise-sticker')?.value || '').trim() : '';
                            return applyTemplate(template, {
                                BUYER_FIRST: buyerFirst,
                                STICKER_NAME: stickerName,
                                ARRIVAL_DATE: arrivalDate,
                                SHIPPING_DATE: shippingDate,
                                SURPRISE_STICKER: surpriseSticker
                            });
                        };

                        // Live preview: re-render the interpolated message on every keystroke.
                        // The buyer's custom field values are shown in an accent color so changes
                        // stand out from the fixed template text; fields not yet filled render as
                        // a pill placeholder instead of leaving a blank gap.
                        const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => (
                            { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
                        const previewFields = {
                            STICKER_NAME: { id: 'sticker-name', label: 'sticker name' },
                            ARRIVAL_DATE: { id: 'arrival-date', label: 'arrival date' },
                            SHIPPING_DATE: { id: 'shipping-date', label: 'shipping date' },
                            SURPRISE_STICKER: { id: 'surprise-sticker', label: 'surprise sticker' }
                        };
                        const previewEl = modalContent.querySelector('#canned-preview');
                        // Manual-edit support: the preview is contenteditable so the user can
                        // tweak any part of the final message text directly. As soon as the
                        // user types inside the preview, template sync stops (so field inputs
                        // don't clobber the hand edits), an "edited by hand" indicator appears,
                        // and the message sent is taken verbatim from the preview. The reset
                        // link discards manual edits and restores the template-synced preview.
                        let previewManuallyEdited = false;
                        const previewStatusEl = modalContent.querySelector('#canned-preview-status');
                        const renderPreview = () => {
                            if (previewManuallyEdited) return;
                            let html = '';
                            let lastIndex = 0;
                            let match;
                            const tokenRe = /\{([A-Z0-9_]+)\}/g;
                            while ((match = tokenRe.exec(template)) !== null) {
                                html += escapeHtml(template.slice(lastIndex, match.index));
                                const key = match[1];
                                const field = previewFields[key];
                                if (key === 'BUYER_FIRST') {
                                    html += escapeHtml(buyerFirst);
                                } else if (field) {
                                    const value = (document.getElementById(field.id)?.value || '').trim();
                                    html += value
                                        ? `<span class="canned-modal-token">${escapeHtml(value)}</span>`
                                        : `<span class="canned-modal-pill">${escapeHtml(field.label)}</span>`;
                                } else {
                                    html += escapeHtml(match[0]);
                                }
                                lastIndex = match.index + match[0].length;
                            }
                            html += escapeHtml(template.slice(lastIndex));
                            previewEl.innerHTML = html;
                        };
                        modalContent.querySelectorAll('.canned-modal-input').forEach((input) => {
                            input.addEventListener('input', renderPreview);
                        });
                        renderPreview();

                        previewEl.addEventListener('input', () => {
                            if (!previewManuallyEdited) {
                                previewManuallyEdited = true;
                                previewStatusEl.style.display = '';
                            }
                        });
                        previewStatusEl.querySelector('#canned-preview-reset').addEventListener('click', (e) => {
                            e.preventDefault();
                            previewManuallyEdited = false;
                            previewStatusEl.style.display = 'none';
                            renderPreview();
                        });

                        document.getElementById('cancel-canned').addEventListener('click', () => {
                            modalOverlay.remove();
                        });

                        document.getElementById('generate-canned').addEventListener('click', async () => {
                            // If the preview was hand-edited, send exactly what's shown there
                            // (innerText preserves the line breaks of the pre-wrap preview).
                            const messageText = previewManuallyEdited
                                ? previewEl.innerText.trim()
                                : buildMessageText();

                            await queueBuyerMessage(MANUAL_MESSAGE_SEND_KEY, orderId, messageText);
                            openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${orderId}&tm_action=manual_message`, { active: true });

                            modalOverlay.remove();
                        });

                    } else {
                        let messageText = '';
                        if (selectedMessageKey !== 'empty') {
                            const template = CONFIG.manualMessageDrafts[selectedMessageKey] || '';
                            if (template) {
                                const orderItemElement = target.closest(CONFIG.selectors.orderItem);
                                const fullNameEl = orderItemElement.querySelector('.print__address__fullname');
                                const buyerName = readBuyerFullName(fullNameEl);
                                const buyerFirst = humanizeName(buyerName.split(/\s+/)[0] || 'there');
                                messageText = applyTemplate(template, { BUYER_FIRST: buyerFirst });
                            }
                        }

                        await queueBuyerMessage(MANUAL_MESSAGE_SEND_KEY, orderId, messageText);
                        openAutomationTab(`https://www.ebay.com/mesh/ord/details?orderid=${orderId}&tm_action=manual_message`, { active: true });
                    }
                    return;
                }
                if (target.matches(CONFIG.selectors.itemImage)) {
                    createImageZoomHandler(target);
                    return;
                }
                if (!orderItemElement) return;
                const addressElement = orderItemElement.querySelector(`.${CONFIG.classNames.addressContainer}`);
                const addressActions = orderItemElement.querySelector(CONFIG.selectors.addressActions);
                if (target.classList.contains(CONFIG.classNames.copyAddressBtn)) {
                    event.preventDefault();
                    if (addressElement) {
                        GM_setClipboard(addressElement.innerText);
                        ordersContainerForEvents.querySelectorAll(`.${CONFIG.classNames.copyAddressBtn}`).forEach(btn => { if (btn !== target) btn.innerText = 'Copy'; });
                        target.innerText = 'Copied!';
                    }
                }
                if (target.classList.contains(CONFIG.classNames.editAddressBtn)) {
                    event.preventDefault(); event.stopPropagation();
                    const editBtn = addressActions?.querySelector(`.${CONFIG.classNames.editAddressBtn}`);
                    const copyBtn = addressActions?.querySelector(`.${CONFIG.classNames.copyAddressBtn}`);
                    if (!addressElement || !editBtn || !copyBtn) return;
                    if (orderItemElement.classList.contains(CONFIG.classNames.isEditingAddress)) {
                        // Save: read the edited lines and rebuild the address HTML.
                        // Preserve the validation badge (⚠ / ✔) that was detached when entering edit mode
                        // by re-injecting it into the rebuilt first line, so editing the address never
                        // mutates or strips the status icon.
                        const inputs = Array.from(addressElement.querySelectorAll(`.${CONFIG.classNames.addressEditInput}`));
                        const lines = inputs.map(input => input.value.trim()).filter(line => line);
                        // Rebuilt like a Fix (v4.67): the name stays in eBay's span (the
                        // thank-you reads it), the badge is re-derived from the edited
                        // lines, and the edited address is re-checked against USPS.
                        if (lines.length) {
                            writeAddressLines(addressElement, lines, validateAddress(lines), []);
                            recheckCardAddress(orderItemElement);
                        } else {
                            addressElement.innerHTML = '';
                        }
                        delete addressElement.dataset.savedBadgeHtml;
                        orderItemElement.classList.remove(CONFIG.classNames.isEditingAddress);
                        editBtn.textContent = 'Edit';
                        copyBtn.style.display = 'inline';
                        addressActions.querySelector(`.${CONFIG.classNames.cancelWrapper}`)?.remove();
                    } else {
                        orderItemElement.classList.add(CONFIG.classNames.isEditingAddress);
                        addressElement.dataset.originalHtml = addressElement.innerHTML;
                        // Detach the validation badge(s) BEFORE reading innerText so the ⚠ / ✔
                        // character doesn't get captured into the name line. We stash the badge
                        // HTML and re-attach it on save (or restore the original HTML on cancel).
                        const badgeEls = Array.from(addressElement.querySelectorAll(
                            `.${CONFIG.classNames.addrWarningBadge}, .${CONFIG.classNames.addrOkBadge}`
                        ));
                        addressElement.dataset.savedBadgeHtml = badgeEls.map(b => b.outerHTML).join('');
                        badgeEls.forEach(b => b.remove());
                        const addressLines = addressElement.innerText.split('\n').map(l => l.trim()).filter(line => line !== '');
                        addressElement.innerHTML = '';
                        addressLines.forEach(line => {
                            const input = document.createElement('input'); input.type = 'text'; input.className = CONFIG.classNames.addressEditInput; input.value = line; addressElement.appendChild(input);
                        });
                        editBtn.textContent = 'Save';
                        copyBtn.style.display = 'none';
                        editBtn.insertAdjacentHTML('afterend', `<span class="${CONFIG.classNames.cancelWrapper}">&nbsp;&nbsp;<button type="button" class="fake-link ${CONFIG.classNames.cancelAddressBtn}">Cancel</button></span>`);
                    }
                }
                if (target.classList.contains(CONFIG.classNames.fixAddressBtn)) {
                    event.preventDefault(); event.stopPropagation();
                    if (!addressElement || orderItemElement.classList.contains(CONFIG.classNames.isEditingAddress)) return;
                    if (addressElement.dataset.preFixHtml) {
                        addressElement.innerHTML = addressElement.dataset.preFixHtml;
                        delete addressElement.dataset.preFixHtml;
                        // The restored HTML carries the original USPS line; match the data to it.
                        const orig = ppAddressCache.get((orderItemElement.dataset.orderId || '').split(',')[0]);
                        if (orig) {
                            orderItemElement.dataset.uspsStatus = orig.status;
                            orderItemElement.dataset.uspsNotes = JSON.stringify(orig.notes || []);
                            orderItemElement.dataset.uspsSuggestion = JSON.stringify(orig.suggestion || []);
                        }
                        target.textContent = 'Fix';
                    } else {
                        const before = addressElement.innerHTML;
                        const badgeEls = Array.from(addressElement.querySelectorAll(`.${CONFIG.classNames.addrWarningBadge}, .${CONFIG.classNames.addrOkBadge}`));
                        badgeEls.forEach(b => b.remove());
                        const lines = addressElement.innerText.split('\n').map(l => l.trim()).filter(l => l);
                        const fix = normalizeAddressUnits(lines);
                        if (!fix.changes.length) { addressElement.innerHTML = before; return; }
                        writeAddressLines(addressElement, fix.lines, validateAddress(fix.lines), fix.changes);
                        recheckCardAddress(orderItemElement);
                        addressElement.dataset.preFixHtml = before;
                        target.textContent = 'Undo fix';
                    }
                    refreshAddressBanner();
                }
                if (target.classList.contains(CONFIG.classNames.useUspsBtn)) {
                    event.preventDefault(); event.stopPropagation();
                    if (!addressElement || orderItemElement.classList.contains(CONFIG.classNames.isEditingAddress)) return;
                    const ds = orderItemElement.dataset;
                    if (addressElement.dataset.preUspsHtml) {
                        addressElement.innerHTML = addressElement.dataset.preUspsHtml;
                        const prev = JSON.parse(addressElement.dataset.preUspsState || '{}');
                        delete addressElement.dataset.preUspsHtml;
                        delete addressElement.dataset.preUspsState;
                        ds.uspsStatus = prev.status || '';
                        ds.uspsNotes = prev.notes || '[]';
                        ds.uspsSuggestion = prev.suggestion || '[]';
                        syncUseUspsButton(orderItemElement, JSON.parse(ds.uspsSuggestion));
                    } else {
                        const sugg = JSON.parse(ds.uspsSuggestion || '[]');
                        if (!sugg.length) return;
                        const name = readBuyerFullName(orderItemElement);
                        if (!name) return;
                        const before = addressElement.innerHTML;
                        const state = JSON.stringify({ status: ds.uspsStatus, notes: ds.uspsNotes, suggestion: ds.uspsSuggestion });
                        // USPS writes the unit on the street line; split it onto its own line.
                        const fix = normalizeAddressUnits([name, ...sugg, 'United States']);
                        writeAddressLines(addressElement, fix.lines, validateAddress(fix.lines), ['USPS version applied']);
                        addressElement.dataset.preUspsHtml = before;
                        addressElement.dataset.preUspsState = state;
                        syncUseUspsButton(orderItemElement, []);
                        recheckCardAddress(orderItemElement);
                    }
                    refreshAddressBanner();
                }
                if (target.classList.contains(CONFIG.classNames.cancelAddressBtn)) {
                    event.preventDefault();
                    // Restoring originalHtml also restores the badge, since it was captured before detach.
                    if (addressElement) addressElement.innerHTML = addressElement.dataset.originalHtml;
                    if (addressElement) delete addressElement.dataset.savedBadgeHtml;
                    orderItemElement.classList.remove(CONFIG.classNames.isEditingAddress);
                    const editBtn = addressActions?.querySelector(`.${CONFIG.classNames.editAddressBtn}`);
                    if (editBtn) editBtn.textContent = 'Edit';
                    const copyBtn = addressActions?.querySelector(`.${CONFIG.classNames.copyAddressBtn}`);
                    if (copyBtn) copyBtn.style.display = 'inline';
                    target.closest(`.${CONFIG.classNames.cancelWrapper}`)?.remove();
                }
                if (target.classList.contains(CONFIG.classNames.printEnvelopeBtn)) {
                    event.preventDefault();
                    if (orderItemElement) printEnvelopes([orderItemElement]);
                }
            });
            document.querySelectorAll(CONFIG.selectors.checkbox).forEach(cb => {
                if (!cb.dataset.skuChangeListenerAdded) {
                    cb.addEventListener('change', () => {
                        // A batch filter is mid-flight and will repaint once it
                        // finishes; doing it per click is the same work N times.
                        if (batchSelectionInFlight) return;
                        skuManager.createSKUPackingList();
                        // Ticking or unticking a single order by hand can take the
                        // selection out of (or into) a filter's exact set, and the
                        // boxes are only honest if they re-derive on every change.
                        refreshBatchSelectControls();
                    });
                    cb.dataset.skuChangeListenerAdded = 'true';
                }
            });
        }

        // --- Favicon & Tab Title Pending Badge ---
        // Draws a dynamic favicon (dark rounded square with "A") with a red
        // balloon showing the number of pending (unshipped) SKUs, and prefixes
        // the tab title with "(N)". When nothing is pending, shows a green
        // check instead. Called from PrintSKUTable so it updates on every
        // panel refresh and shipped confirmation. (Works in Firefox; Safari
        // ignores dynamic favicons, hence the title fallback too.)
        // Fetches eBay's real favicon once via GM_xmlhttpRequest and converts
        // it to a data URL so it can be drawn on a canvas without tainting it
        // (a cross-origin <img> would block toDataURL). Resolves to a loaded
        // Image, or null on any failure (the badge then falls back to a dark
        // "A" square).
        let ebayFaviconPromise = null;
        function getEbayFaviconImage() {
            if (!ebayFaviconPromise) {
                ebayFaviconPromise = new Promise((resolve) => {
                    const finish = (dataUrl) => {
                        if (!dataUrl) return resolve(null);
                        const img = new Image();
                        img.onload = () => resolve(img);
                        img.onerror = () => resolve(null);
                        img.src = dataUrl;
                    };
                    try {
                        GM_xmlhttpRequest({
                            method: 'GET',
                            url: 'https://www.ebay.com/favicon.ico',
                            responseType: 'blob',
                            timeout: 10000,
                            onload: (res) => {
                                try {
                                    const reader = new FileReader();
                                    reader.onload = () => finish(reader.result);
                                    reader.onerror = () => finish(null);
                                    reader.readAsDataURL(res.response);
                                } catch (e) { finish(null); }
                            },
                            onerror: () => finish(null),
                            ontimeout: () => finish(null)
                        });
                    } catch (e) { finish(null); }
                });
            }
            return ebayFaviconPromise;
        }

        function updatePendingBadge(pendingCount) {
            try {
                // Skip the redraw if the count is unchanged AND our favicon is
                // still in place (eBay occasionally re-injects its own icon)
                const ourIcon = document.querySelector('link[data-altheastix-favicon]');
                // The order watch also writes to the tab title, so the
                // skip-if-unchanged key has to cover both counts or a new
                // order would never make it into the title.
                const newOrderCount = (typeof orderWatch !== 'undefined' && orderWatch.newIds) ? orderWatch.newIds.size : 0;
                const cacheKey = pendingCount + '/' + newOrderCount;
                if (cacheKey === updatePendingBadge._lastCount && ourIcon) return;
                updatePendingBadge._lastCount = cacheKey;

                const baseTitle = 'Altheastix: Pick-and-Pack';
                const newSuffix = newOrderCount > 0 ? ` — 🔔${newOrderCount} new` : '';
                document.title = (pendingCount > 0 ? `(${pendingCount}) ${baseTitle}` : baseTitle) + newSuffix;

                getEbayFaviconImage().then((baseImg) => drawFaviconCounter(baseImg, pendingCount));
            } catch (e) {
                console.debug('[Tampermonkey][BADGE] updatePendingBadge failed:', e);
            }
        }

        // Draws the favicon at 128px (crisp on high-DPI): eBay's real favicon
        // as the base, with a white rounded box — 65% of the icon's width,
        // justified bottom-right — showing the unshipped count in black.
        // All-shipped: green check balloon instead. If the eBay icon couldn't
        // be fetched, the base falls back to a dark rounded square with "A".
        function drawFaviconCounter(baseImg, pendingCount) {
            try {
                const size = 128;
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = size;
                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';

                if (baseImg) {
                    ctx.drawImage(baseImg, 0, 0, size, size);
                } else {
                    ctx.fillStyle = '#1f1f1f';
                    if (typeof ctx.roundRect === 'function') {
                        ctx.beginPath();
                        ctx.roundRect(0, 0, size, size, 24);
                        ctx.fill();
                    } else {
                        ctx.fillRect(0, 0, size, size);
                    }
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 60px sans-serif';
                    ctx.fillText('A', 42, 44);
                }

                if (pendingCount > 0) {
                    // White counter box: 65% of the icon's width, bottom-right
                    const bw = 83, bh = 72, bx = size - bw, by = size - bh, r = 16;
                    ctx.beginPath();
                    if (typeof ctx.roundRect === 'function') {
                        ctx.roundRect(bx, by, bw, bh, r);
                    } else {
                        ctx.rect(bx, by, bw, bh);
                    }
                    ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
                    ctx.fill();
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = '#999999';
                    ctx.stroke();
                    const label = pendingCount > 99 ? '99+' : String(pendingCount);
                    ctx.fillStyle = '#000000';
                    ctx.font = `bold ${label.length >= 3 ? 36 : (label.length === 2 ? 50 : 60)}px sans-serif`;
                    ctx.fillText(label, bx + bw / 2, by + bh / 2 + 2);
                } else {
                    // All shipped: green check balloon, bottom-right
                    const bx = 96, by = 96, br = 30;
                    ctx.beginPath();
                    ctx.arc(bx, by, br, 0, Math.PI * 2);
                    ctx.fillStyle = '#2e7d32';
                    ctx.fill();
                    ctx.lineWidth = 6;
                    ctx.strokeStyle = '#ffffff';
                    ctx.stroke();
                    ctx.lineWidth = 8;
                    ctx.lineCap = 'round';
                    ctx.lineJoin = 'round';
                    ctx.beginPath();
                    ctx.moveTo(bx - 13, by + 1);
                    ctx.lineTo(bx - 4, by + 11);
                    ctx.lineTo(bx + 14, by - 10);
                    ctx.stroke();
                }

                // Swap the favicon in (remove eBay's, append ours)
                document.querySelectorAll('link[rel*="icon"]').forEach(l => l.remove());
                const link = document.createElement('link');
                link.rel = 'icon';
                link.type = 'image/png';
                link.dataset.altheastixFavicon = '1';
                link.href = canvas.toDataURL('image/png');
                document.head.appendChild(link);
            } catch (e) {
                console.debug('[Tampermonkey][BADGE] drawFaviconCounter failed:', e);
            }
        }

        // A card counts as "done" for the favicon counter ONLY once the
        // shipment is confirmed. It used to also count the pending overlay,
        // which meant a request that silently failed made the tab look MORE
        // finished than it was — the counter dropped and never came back. A
        // card in flight is still work outstanding, so it still counts.
        function isOrderCardDone(card) {
            return !!card && card.classList.contains(CONFIG.classNames.orderShipped);
        }

        // Recounts pending SKUs directly from ALL order cards and redraws the
        // favicon/title. Deliberately does NOT read the SKU panel pills: when
        // checkboxes are selected, the panel shrinks to the selected subset,
        // but the badge must always show the total unshipped count. Cheap:
        // updatePendingBadge no-ops when unchanged.
        function syncPendingBadge() {
            let pending = 0;
            document.querySelectorAll(CONFIG.selectors.orderItem).forEach(card => {
                if (isOrderCardDone(card)) return;
                card.querySelectorAll('.item').forEach(itemEl => {
                    const detailsList = itemEl.querySelector('[class*="item__details"]');
                    if (!detailsList) return;
                    const hasSku = Array.from(detailsList.querySelectorAll('li')).some(li => li.innerText.trim().startsWith('SKU:'));
                    if (hasSku) pending++;
                });
            });
            updatePendingBadge(pending);
        }

        // --- SKU Management Logic ---
        // Contains all logic for creating, displaying, and updating the "SKUs to Pack" panel.
        function setupSkuLogic() {
            let SKU = [];
            function PrintSKUTable() {
                const container = document.getElementById(CONFIG.ids.skuPanelContainer);
                if (!container) return;
                container.innerHTML = '';
                // Update favicon counter + tab title. Counts from all order
                // cards (not the SKU array, which may be a selected subset).
                syncPendingBadge();
                const isDarkMode = localStorage.getItem(CONFIG.localStorageKeys.darkMode) !== 'false';
                const title = document.createElement('h2');
                title.className = 'sku-title';
                const titleText = document.createElement('span');
                titleText.textContent = ppSkuLoading ? 'SKUs to Pick and Pack' : `SKUs to Pick and Pack (${SKU.length})`;
                // Dark mode moved to the defaults-panel header in v4.37; the
                // SKU title bar is now just the title.
                title.append(titleText);
                container.appendChild(title);
                // The panel is rebuilt from scratch on every repaint, so the
                // watch pill and status line have to be re-hung here or they
                // disappear the first time an order is marked shipped.
                renderOrderWatchPill();
                renderOrderWatchStatus();

                const contentWrapper = document.createElement('div');
                contentWrapper.id = CONFIG.ids.skuContentWrapper;
                container.appendChild(contentWrapper);

                if (ppSkuLoading) {
                    const waiting = document.querySelectorAll(`${CONFIG.selectors.orderItem} .item`).length;
                    contentWrapper.insertAdjacentHTML('beforeend',
                        `<div class="pp-panel-loading"><span class="pp-busy-spinner"></span><span>Loading SKUs for ${waiting} item${waiting === 1 ? '' : 's'}…</span></div>`);
                }
                if (SKU.length > 0 && !ppSkuLoading) {
                    const flexContainer = document.createElement('div');
                    flexContainer.id = CONFIG.ids.skuList;
                    let orderIdToColorMap = {};
                    let colorIndex = 0;
                    const multiItemOrderIds = [...new Set(SKU.filter(s => s.isMultiItemOrder).map(s => s.orderId))];
                    const orderPalette = distinctOrderColors(multiItemOrderIds.length);
                    multiItemOrderIds.forEach(id => { orderIdToColorMap[id] = orderPalette[colorIndex++]; });
                    for (let k = 0; k < SKU.length; k++) {
                        if (k > 0 && SKU[k].text.substring(0, 1).toLowerCase() !== SKU[k - 1].text.substring(0, 1).toLowerCase()) {
                            flexContainer.insertAdjacentHTML('beforeend', `<div class="${CONFIG.classNames.skuGroupSeparator}"></div>`);
                        }
                        const skuObject = SKU[k];
                        const skuItemLink = document.createElement('a');
                        skuItemLink.className = CONFIG.classNames.skuItem;
                        skuItemLink.href = `#order-item-${skuObject.orderId}`;
                        skuItemLink.dataset.orderItemId = `order-item-${skuObject.orderId}`;
                        const canadaFlag = skuObject.isCanadian ? ' 🇨🇦' : '';
                        skuItemLink.innerHTML = skuObject.text.toLowerCase().includes("lg") ? skuObject.text.replace(/lg/gi, `<span class="${CONFIG.classNames.highlightYellow}">$&</span>`) + canadaFlag : skuObject.text + canadaFlag;
                        skuItemLink.addEventListener('click', function(event) {
                            event.preventDefault();
                            const targetOrder = document.getElementById(this.dataset.orderItemId);
                            if (targetOrder) {
                                targetOrder.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                const isDark = localStorage.getItem(CONFIG.localStorageKeys.darkMode) !== 'false';
                                const originalBg = window.getComputedStyle(targetOrder).backgroundColor;
                                targetOrder.style.backgroundColor = isDark ? '#4a6b9f' : '#a0c4ff';
                                setTimeout(() => { targetOrder.style.backgroundColor = originalBg; }, 1500);
                            }
                        });
                        const parentOrderCard = document.getElementById(`order-item-${skuObject.orderId}`);
                        if (parentOrderCard?.classList.contains(CONFIG.classNames.orderShipped)) {
                             skuItemLink.innerHTML = '✔️ ' + skuItemLink.innerHTML;
                             skuItemLink.classList.add(CONFIG.classNames.skuShipped);
                        }
                        // Orders above the tracking threshold ship with a
                        // tracked label. Appended last so it stays at the end
                        // of the pill even after the shipped ✔️ is prepended.
                        if (skuObject.shipsWithLabel) {
                            skuItemLink.insertAdjacentHTML('beforeend', `<span class="${CONFIG.classNames.skuTrackingMark}">*</span>`);
                        }
                        if (skuObject.isMultiItemOrder) {
                            skuItemLink.style.backgroundColor = orderIdToColorMap[skuObject.orderId];
                            skuItemLink.classList.add('sku-order-colored');
                            skuItemLink.style.fontWeight = 'bold';
                            skuItemLink.style.borderColor = isDarkMode ? '#666' : '#888';
                            // Dark text on every order colour; the multi-qty class's
                            // !important amber text was unreadable on some hues (v5.21).
                            skuItemLink.style.setProperty('color', '#111', 'important');
                        } else {
                            if (skuObject.text.toLowerCase().includes("lg")) skuItemLink.classList.add(CONFIG.classNames.skuLg);
                            if (skuObject.text.toLowerCase().includes("manila")) skuItemLink.classList.add(CONFIG.classNames.skuManila);
                        }
                        if (skuObject.quantity > 1 && !skuItemLink.classList.contains(CONFIG.classNames.skuManila)) skuItemLink.classList.add(CONFIG.classNames.skuMultiQty);
                        flexContainer.appendChild(skuItemLink);
                    }
                    contentWrapper.appendChild(flexContainer);
                    // Keep the hover fade across a repaint (v5.23).
                    if (window.ppReapplyPillFocus) requestAnimationFrame(() => window.ppReapplyPillFocus());
                }

                const allOrderItems = document.querySelectorAll(CONFIG.selectors.orderItem);
                const checkedCheckboxes = document.querySelectorAll(`${CONFIG.selectors.orderItem} ${CONFIG.selectors.checkbox}:checked`);
                if (allOrderItems.length > 0) {
                    const printButton = document.createElement('button');
                    printButton.id = CONFIG.ids.printAllEnvelopesButton;
                    printButton.style.cssText = `display: block; width: 100%; margin-top: 15px; padding: 8px 12px; font-size: 14px; font-weight: 700; text-align: center; cursor: pointer; border-radius: 4px; transition: all 150ms ease-in-out; border: 2px solid ${isDarkMode ? '#555' : '#DAE3F3'}; background: ${isDarkMode ? '#3a3a3a' : '#fff'}; color: ${isDarkMode ? '#e0e0e0' : '#272C34'};`;
                    if (checkedCheckboxes.length > 0) {
                        printButton.textContent = `Print ${checkedCheckboxes.length} Selected Envelope(s)`;
                        printButton.onclick = () => printEnvelopes(Array.from(allOrderItems).filter(oi => oi.querySelector(CONFIG.selectors.checkbox)?.checked));
                    } else {
                        printButton.textContent = `Print All ${allOrderItems.length} Envelopes`;
                        printButton.onclick = () => printEnvelopes(Array.from(allOrderItems));
                    }
                    contentWrapper.appendChild(printButton);

                    // Batch ship, driven by the same checkboxes that drive
                    // "Print N Selected". Deliberately absent when nothing is
                    // checked — there is no "Ship All" here, because shipping
                    // the whole page by accident is not a recoverable click.
                    if (checkedCheckboxes.length > 0) {
                        const shippable = selectedShippableCards();
                        const shipSelectedBtn = document.createElement('button');
                        shipSelectedBtn.type = 'button';
                        shipSelectedBtn.className = CONFIG.classNames.shipSelectedBtn;
                        if (shipQueue.running) {
                            shipSelectedBtn.textContent = 'Shipping…';
                            shipSelectedBtn.disabled = true;
                        } else if (shippable.length === 0) {
                            shipSelectedBtn.textContent = 'Selected orders already shipped';
                            shipSelectedBtn.disabled = true;
                        } else {
                            shipSelectedBtn.textContent = `Ship ${shippable.length} Selected Order${shippable.length === 1 ? '' : 's'}`;
                            shipSelectedBtn.title = 'Mark each selected order as shipped, one at a time, waiting for eBay to confirm each before starting the next';
                            shipSelectedBtn.addEventListener('click', () => {
                                const cards = selectedShippableCards();
                                if (cards.length) confirmShipBatch(cards);
                            });
                        }
                        contentWrapper.appendChild(shipSelectedBtn);
                    }
                }

                // --- CUSTOM ENVELOPE FEATURE (link in SKU panel) ---
                const customEnvLink = document.createElement('a');
                customEnvLink.href = '#';
                customEnvLink.textContent = '✉ Custom Envelope';
                customEnvLink.style.cssText = `font-size:12px;color:${isDarkMode ? '#78BFFF' : '#3665f3'};text-decoration:none;cursor:pointer;opacity:0.75;transition:opacity 0.2s;`;
                customEnvLink.onmouseenter = () => { customEnvLink.style.opacity = '1'; };
                customEnvLink.onmouseleave = () => { customEnvLink.style.opacity = '0.75'; };
                customEnvLink.addEventListener('click', (e) => { e.preventDefault(); showCustomEnvelopeModal(); });
                // One line under the buttons: Custom Envelope on the left, History on the right.
                const panelLinksRow = document.createElement('div');
                panelLinksRow.style.cssText = 'display:flex;justify-content:space-between;align-items:baseline;margin-top:8px;';
                panelLinksRow.appendChild(customEnvLink);
                contentWrapper.appendChild(panelLinksRow);
                // --- END CUSTOM ENVELOPE FEATURE (link) ---

                // Last child of the panel, right-aligned: the bottom right
                // corner. Somewhere you go occasionally, not an action
                // competing with Print and Ship, so it stays muted and small
                // rather than sitting centred among the buttons.
                const historyLink = document.createElement('a');
                historyLink.href = '#';
                historyLink.textContent = 'History';
                historyLink.title = 'What was printed and what eBay confirmed as shipped';
                historyLink.style.cssText = `font-size:11px;color:${isDarkMode ? '#8a8a8a' : '#999'};text-decoration:none;cursor:pointer;transition:color 0.2s;`;
                historyLink.onmouseenter = () => { historyLink.style.color = isDarkMode ? '#78BFFF' : '#3665f3'; };
                historyLink.onmouseleave = () => { historyLink.style.color = isDarkMode ? '#8a8a8a' : '#999'; };
                historyLink.addEventListener('click', (e) => { e.preventDefault(); showEnvelopeHistoryModal(); });
                setTimeout(() => { try { if (ppEarningsOnUpdate) ppEarningsOnUpdate(); } catch (err) { console.error('[Earnings] refill failed:', err); } }, 0);
                panelLinksRow.appendChild(historyLink);

                // --- Defaults panel (separate floating panel) ---
                // Every control here is persisted in GM storage and re-read on
                // each rebuild. PrintSKUTable() runs on every checkbox change
                // and every ship confirmation, so anything hardcoded here gets
                // silently re-applied to the whole page several times a session.
                const configSection = document.createElement('div');
                configSection.id = 'altheastix-config-panel';
                configSection.style.cssText = 'padding: 10px 15px;';

                const CFG_COLLAPSED_KEY = 'configPanelCollapsed';
                const cfgIsCollapsed = !ppSettingsOpen;

                const cfgHeader = document.createElement('div');
                cfgHeader.style.cssText = `display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; color: ${isDarkMode ? '#e0e0e0' : '#333'}; cursor: pointer; user-select: none;`;
                const cfgTitle = document.createElement('span');
                cfgTitle.textContent = 'Settings';
                cfgTitle.style.cssText = 'flex: 0 0 auto;';
                // While collapsed, the header says what is set, so it rarely needs opening.
                const cfgSummary = document.createElement('span');
                cfgSummary.style.cssText = `flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 400; color: ${isDarkMode ? '#8a8a8a' : '#888'};`;
                const cfgChevron = document.createElement('span');
                cfgChevron.textContent = cfgIsCollapsed ? '▸' : '▾';
                cfgChevron.style.cssText = 'font-size: 11px; opacity: 0.6;';

                // Dark mode lives here now (was in the SKU title bar). It sits
                // in the header, not the body, so it stays reachable while the
                // panel is collapsed — which is its default state.
                const darkWrap = document.createElement('div');
                darkWrap.className = 'sku-toggles';
                const darkModeToggle = document.createElement('label');
                darkModeToggle.className = CONFIG.classNames.darkModeSwitch;
                darkModeToggle.title = 'Toggle dark mode';
                darkModeToggle.innerHTML = `<input type="checkbox" ${isDarkMode ? 'checked' : ''}><span class="${CONFIG.classNames.darkModeSlider}"></span>`;
                const darkModeEmoji = document.createElement('span');
                darkModeEmoji.textContent = isDarkMode ? '🌙' : '☀️';
                darkModeEmoji.style.cssText = 'font-size: 16px; line-height: 1;';
                darkWrap.append(darkModeToggle, darkModeEmoji);
                // Clicking the switch must not also collapse the panel.
                darkWrap.addEventListener('click', (e) => e.stopPropagation());
                darkModeToggle.querySelector('input').addEventListener('change', (e) => {
                    localStorage.setItem(CONFIG.localStorageKeys.darkMode, String(e.target.checked));
                    injectRadicalStyles();
                    PrintSKUTable();
                });

                cfgHeader.append(cfgTitle, cfgSummary, darkWrap, cfgChevron);
                configSection.appendChild(cfgHeader);

                const cfgBody = document.createElement('div');
                cfgBody.style.cssText = `margin-top: 8px; display: ${cfgIsCollapsed ? 'none' : 'block'};`;

                // Persisted defaults, read once per rebuild.
                let thanksDefault = true;
                let shipTomorrowDefault = true;
                let autoSendDefault = true;
                try { thanksDefault = !!GM_getValue(THANK_YOU_GLOBAL_KEY, true); } catch (e) {}
                try { shipTomorrowDefault = !!GM_getValue(SHIP_WHEN_TOMORROW_KEY, true); } catch (e) {}
                try { autoSendDefault = !!GM_getValue(AUTO_SEND_MESSAGES_KEY, true); } catch (e) {}
                CFGDBG('panel:read', { thanks: thanksDefault, shipTomorrow: shipTomorrowDefault, autoSend: autoSendDefault });

                // Builds one "label + switch" row. The explanatory copy used to
                // occupy a permanent 50% column beside every row; it is a
                // tooltip now, which halves the panel height.
                function buildToggleRow(id, labelText, helpText, checked) {
                    const rowEl = document.createElement('div');
                    rowEl.style.cssText = 'display:flex; align-items:center; gap:8px; margin-top: 14px;';
                    rowEl.title = helpText;
                    const switchLabel = document.createElement('label');
                    switchLabel.className = CONFIG.classNames.darkModeSwitch;
                    const input = document.createElement('input');
                    input.type = 'checkbox';
                    input.id = id;
                    input.checked = checked;
                    const sliderEl = document.createElement('span');
                    sliderEl.className = CONFIG.classNames.darkModeSlider;
                    switchLabel.append(input, sliderEl);
                    const labelEl = document.createElement('span');
                    labelEl.textContent = labelText;
                    labelEl.style.cssText = `flex:1 1 auto; font-size: 12px; color: ${isDarkMode ? '#ccc' : '#333'}; line-height: 1.25;`;
                    const helpMark = document.createElement('span');
                    helpMark.textContent = 'ⓘ';
                    helpMark.title = helpText;
                    helpMark.style.cssText = `font-size: 11px; opacity: 0.45; cursor: help; color: ${isDarkMode ? '#aaa' : '#666'};`;
                    rowEl.append(switchLabel, labelEl, helpMark);
                    return { row: rowEl, input: input };
                }

                // Row: thank-you master switch (shown first — it gates the rest).
                const thanksRow = buildToggleRow(
                    'thank-you-global-toggle',
                    'Send thank you msg (all orders)',
                    'Toggles "+ thank you msg" on every order.',
                    thanksDefault
                );
                const rowThanks = thanksRow.row;
                const cbThanks = thanksRow.input;
                cfgBody.appendChild(rowThanks);

                // Row: auto-send.
                const autoRow = buildToggleRow(
                    'auto-send-messages-toggle',
                    'auto-send messages',
                    'When ON, messages send automatically after drafting.',
                    autoSendDefault
                );
                const row = autoRow.row;
                const cb = autoRow.input;
                cfgBody.appendChild(row);

                cb.addEventListener('change', (e) => {
                    const on = !!e.target.checked;
                    try { GM_setValue(AUTO_SEND_MESSAGES_KEY, on); } catch (err) {}
                    CFGDBG('autoSend:set', on);
                });

                // Row: Mini API (v4.57). ON means ship and thank-you go through
                // the eBay API on the Mini, with tabs only as the fallback. It
                // reads as OFF until this browser has logged in to the Mini.
                if (ppConfigured()) {
                    let apiPref = true;
                    try { apiPref = !!GM_getValue(PP_USE_API_KEY, true); } catch (e) {}
                    const apiRow = buildToggleRow(
                        'mini-api-toggle',
                        'Ship & message via Mini API',
                        'ON: mark shipped and send the thank-you through the eBay API on the Mac Mini, falling back to tabs if it cannot. Needs this browser on Tailscale and a one-time login.',
                        apiPref && ppApiEnabled()
                    );
                    cfgBody.appendChild(apiRow.row);
                    const apiStatus = document.createElement('div');
                    apiStatus.style.cssText = `font-size: 11px; margin: 2px 0 0 46px; color: ${isDarkMode ? '#999' : '#777'};`;
                    const paintApiStatus = () => {
                        apiStatus.textContent = '';
                        let hasToken = false;
                        try { hasToken = !!GM_getValue(PP_TOKEN_KEY, ''); } catch (e) {}
                        if (hasToken && ppApiEnabled() && ppMini.down) {
                            const warn = document.createElement('span');
                            warn.textContent = '⚠ Mini not responding, using tabs · ';
                            warn.title = ppMiniDownText();
                            warn.style.color = isDarkMode ? '#d99e3c' : '#9a6a08';
                            const retry = document.createElement('a');
                            retry.href = '#';
                            retry.textContent = 'retry';
                            retry.addEventListener('click', async (e) => {
                                e.preventDefault();
                                retry.textContent = 'checking…';
                                await ppRetryMini();
                                paintApiStatus();
                            });
                            apiStatus.append(warn, retry, ' · ');
                        }
                        if (hasToken) {
                            if (!(ppApiEnabled() && ppMini.down)) apiStatus.append(ppApiEnabled() ? 'logged in · ' : 'logged in, off, using tabs · ');
                            const out = document.createElement('a');
                            out.href = '#';
                            out.textContent = 'log out';
                            out.addEventListener('click', async (e) => {
                                e.preventDefault();
                                out.textContent = 'logging out…';
                                await ppLogout();
                                apiRow.input.checked = false;
                                CFGDBG('miniApi:logout', true);
                                paintApiStatus();
                            });
                            apiStatus.appendChild(out);
                            return;
                        }
                        apiStatus.append('not logged in, using tabs · ');
                        const link = document.createElement('a');
                        link.href = '#';
                        link.textContent = 'log in';
                        link.addEventListener('click', async (e) => {
                            e.preventDefault();
                            if (await ppLogin()) {
                                try { GM_setValue(PP_USE_API_KEY, true); } catch (err) {}
                                apiRow.input.checked = true;
                            }
                            paintApiStatus();
                        });
                        apiStatus.appendChild(link);
                    };
                    paintApiStatus();
                    ppMini.hooks.status = () => { if (apiStatus.isConnected) paintApiStatus(); };
                    cfgBody.appendChild(apiStatus);
                    apiRow.input.addEventListener('change', async (e) => {
                        const on = !!e.target.checked;
                        let hasToken = false;
                        try { hasToken = !!GM_getValue(PP_TOKEN_KEY, ''); } catch (err) {}
                        if (on && !hasToken && !(await ppLogin())) {
                            e.target.checked = false;
                            paintApiStatus();
                            return;
                        }
                        try { GM_setValue(PP_USE_API_KEY, on); } catch (err) {}
                        CFGDBG('miniApi:set', on);
                        paintApiStatus();
                    });
                }

                // Row: always run the latest version (v4.77).
                {
                    let autoPref = false;
                    try { autoPref = !!GM_getValue(PP_AUTO_KEY, false); } catch (e) {}
                    const autoRow = buildToggleRow(
                        'auto-latest-toggle',
                        'Always run the latest version',
                        'ON: every page runs the newest version from GitHub, so updates arrive on the next reload without pasting. Checked at most every 5 minutes. A newer pasted version still wins, and a version that fails to start is skipped.',
                        autoPref
                    );
                    cfgBody.appendChild(autoRow.row);
                    const autoStatus = document.createElement('div');
                    autoStatus.style.cssText = `font-size: 11px; margin: 2px 0 0 46px; color: ${isDarkMode ? '#999' : '#777'};`;
                    const short = v => (String(v).match(/v\d+\.\d+/) || [v])[0];
                    // "update now" (v4.80, Javier): check GitHub at once, skipping the 5-minute
                    // wait, and reload by itself when a newer version is there.
                    const paintAuto = (note) => {
                        const r = PP_RUNNING_NOW;
                        autoStatus.textContent = (r.source === 'installed' ? `running installed ${short(r.version)}`
                            : `running ${short(r.version)} from GitHub (${r.sha.slice(0, 7)})`) + (note ? ' · ' + note : '');
                        if (!note && ppAutoReload.pending && autoRow.input.checked) {
                            const now = document.createElement('a');
                            now.href = '#';
                            now.textContent = 'reload now';
                            now.addEventListener('click', (ev) => { ev.preventDefault(); location.reload(); });
                            const wait = ppAutoReload.blockedBy;
                            autoStatus.append(` · ${short(ppAutoReload.pending.version)} ready` +
                                (wait ? (wait.startsWith('reloads') ? `: ${wait}` : `: reloads when done (${wait})`) : ': reloading…') + ' · ', now);
                            return;
                        }
                        if (!note && autoRow.input.checked) {
                            const link = document.createElement('a');
                            link.href = '#';
                            link.textContent = 'update now';
                            link.title = 'Check GitHub now and reload if there is a newer version';
                            link.addEventListener('click', (ev) => { ev.preventDefault(); updateNow(); });
                            autoStatus.append(' · ', link);
                        }
                    };
                    const updateNow = async () => {
                        autoStatus.textContent = '';
                        autoStatus.append(...ppLoadingNodes('checking GitHub'));
                        try {
                            let sha = null;
                            if (ppApiEnabled() && !ppMini.down) {
                                const r = await ppRequest('/pp/version', {}, 6000);
                                if (r.transport === 'ok' && r.http === 200 && r.data) sha = r.data.sha;
                            }
                            const c = await ppRefreshLatest(sha);
                            let bad = null;
                            try { bad = GM_getValue(PP_BAD_KEY, null); } catch (err) {}
                            if (ppVersionNum(c.version) <= ppVersionNum(PP_RUNNING_NOW.version)) {
                                paintAuto('up to date');
                                setTimeout(() => paintAuto(), 4000);
                            } else if (bad === c.sha) {
                                paintAuto(`${short(c.version)} failed to start before, so it is skipped`);
                            } else {
                                paintAuto(`${short(c.version)} found, reloading…`);
                                setTimeout(() => location.reload(), 700);
                            }
                        } catch (err) { paintAuto('could not reach GitHub: ' + err.message); }
                    };
                    paintAuto();
                    ppAutoReload.paint = () => { if (autoStatus.isConnected) paintAuto(); };
                    cfgBody.appendChild(autoStatus);
                    autoRow.input.addEventListener('change', async (e) => {
                        const on = !!e.target.checked;
                        try { GM_setValue(PP_AUTO_KEY, on); } catch (err) {}
                        CFGDBG('autoLatest:set', on);
                        if (!on) { paintAuto('off: reload to run the installed copy'); return; }
                        updateNow();
                    });
                }

                // Row: ship date (global) — segmented Today/Tomorrow.
                const rowShip = document.createElement('div');
                rowShip.style.cssText = 'display:flex; align-items:center; gap:8px; margin-top: 14px;';
                rowShip.title = 'Sets every order to tell the buyer it ships today or tomorrow.';

                // Label and pill share one line. The label is flex:0 0 auto so
                // the pill sits immediately beside it rather than being pushed
                // to the far edge; the ⓘ takes the leftover space and stays in
                // the same help column as the two toggle rows above.
                const leftHalfShip = document.createElement('div');
                leftHalfShip.style.cssText = 'flex:1 1 auto; display:flex; flex-direction:row; align-items:center; gap:10px; min-width:0;';
                const segShip = document.createElement('div');
                segShip.className = 'ship-when-seg';
                segShip.setAttribute('role', 'group');
                segShip.setAttribute('aria-label', 'Ship date for all orders');
                segShip.innerHTML = `
                    <button type="button" class="ship-when-btn${shipTomorrowDefault ? '' : ' ship-when-active'}" data-when="today" aria-pressed="${shipTomorrowDefault ? 'false' : 'true'}">Today</button>
                    <button type="button" class="ship-when-btn${shipTomorrowDefault ? ' ship-when-active' : ''}" data-when="tomorrow" aria-pressed="${shipTomorrowDefault ? 'true' : 'false'}">Tomorrow</button>
                `;
                const labelSpanShip = document.createElement('span');
                labelSpanShip.textContent = 'ship date (all orders)';
                labelSpanShip.style.cssText = `flex: 0 0 auto; font-size: 12px; color: ${isDarkMode ? '#ccc' : '#333'}; line-height: 1.25;`;
                leftHalfShip.append(labelSpanShip, segShip);

                const shipHelp = document.createElement('span');
                shipHelp.textContent = 'ⓘ';
                shipHelp.title = 'Sets every order to tell the buyer it ships today or tomorrow.';
                shipHelp.style.cssText = `font-size: 11px; opacity: 0.45; cursor: help; color: ${isDarkMode ? '#aaa' : '#666'};`;

                rowShip.append(leftHalfShip, shipHelp);
                cfgBody.appendChild(rowShip);

                // Choosing a ship day persists it AND applies it to every card.
                // An explicit click is the one moment a global is allowed to
                // overwrite per-card overrides.
                segShip.addEventListener('click', (e) => {
                    const btn = e.target.closest('.ship-when-btn');
                    if (!btn) return;
                    const isTomorrow = btn.dataset.when === 'tomorrow';
                    try { GM_setValue(SHIP_WHEN_TOMORROW_KEY, isTomorrow); } catch (err) {}
                    segShip.querySelectorAll('.ship-when-btn').forEach((b) => {
                        const active = (b.dataset.when === 'tomorrow') === isTomorrow;
                        b.classList.toggle('ship-when-active', active);
                        b.setAttribute('aria-pressed', String(active));
                    });
                    const cards = document.querySelectorAll(CONFIG.selectors.orderItem);
                    cards.forEach((card) => {
                        setShipWhenState(card, isTomorrow);
                        card.dataset.cfgSeeded = '1';
                    });
                    CFGDBG('shipWhen:set', { tomorrow: isTomorrow, cards: cards.length });
                });

                // Grey out the message-dependent controls (auto-send + ship date)
                // here and on every card when no thank-you message will be sent.
                function applyMsgGating(on) {
                    row.classList.toggle('is-msg-disabled', !on);
                    rowShip.classList.toggle('is-msg-disabled', !on);
                    document.querySelectorAll(CONFIG.selectors.orderItem).forEach((card) => setCardMsgGating(card, on));
                }

                // Toggling the master switch persists it and applies it to all
                // cards — again, an explicit click, so overwriting is intended.
                cbThanks.addEventListener('change', (e) => {
                    const check = !!e.target.checked;
                    try { GM_setValue(THANK_YOU_GLOBAL_KEY, check); } catch (err) {}
                    document.querySelectorAll('.thank-you-checkbox').forEach((box) => {
                        if (box instanceof HTMLInputElement) box.checked = check;
                    });
                    document.querySelectorAll(CONFIG.selectors.orderItem).forEach((card) => { card.dataset.cfgSeeded = '1'; });
                    applyMsgGating(check);
                    CFGDBG('thanks:set', check);
                });

                configSection.appendChild(cfgBody);
                const paintCfgSummary = () => {
                    const on = (key, d) => { try { return !!GM_getValue(key, d); } catch (e) { return d; } };
                    // The ship date always; anything else only when it is NOT the usual setting,
                    // so a normal day reads just "ships Tomorrow" and fits the narrow panel.
                    const parts = [
                        'ships ' + (on(SHIP_WHEN_TOMORROW_KEY, true) ? 'Tomorrow' : 'Today'),
                        on(THANK_YOU_GLOBAL_KEY, true) ? null : 'no thank-you',
                        on(AUTO_SEND_MESSAGES_KEY, true) ? null : 'no auto-send',
                        ppConfigured() && !ppApiEnabled() ? 'Mini off' : null,
                        on(PP_AUTO_KEY, false) ? null : 'no auto-update'
                    ].filter(Boolean);
                    cfgSummary.textContent = cfgBody.style.display === 'none' ? parts.join(' · ') : '';
                    cfgSummary.title = cfgSummary.textContent;
                };
                paintCfgSummary();
                cfgHeader.addEventListener('click', () => {
                    const nowCollapsed = cfgBody.style.display !== 'none';
                    cfgBody.style.display = nowCollapsed ? 'none' : 'block';
                    cfgChevron.textContent = nowCollapsed ? '▸' : '▾';
                    ppSettingsOpen = !nowCollapsed;
                    paintCfgSummary();
                    updateSkuPanelPosition();
                });

                const cfgContainer = document.getElementById('altheastix-config-container');
                if (cfgContainer) {
                    cfgContainer.innerHTML = '';
                    cfgContainer.appendChild(configSection);
                }
                updateSkuPanelPosition();

                // --- Seed new cards only ---
                // This used to blanket-apply the globals to EVERY card on every
                // repaint, which reverted per-card overrides (and, because the
                // values were hardcoded, reverted the globals themselves). Now
                // only cards that have never been seeded get the defaults, so a
                // card the user changed by hand survives a repaint, while cards
                // newly added by the combine-orders observer still start right.
                setTimeout(() => {
                    const fresh = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem))
                        .filter((card) => card.dataset.cfgSeeded !== '1');
                    fresh.forEach((card) => {
                        setShipWhenState(card, shipTomorrowDefault);
                        const box = card.querySelector('.thank-you-checkbox');
                        if (box instanceof HTMLInputElement) box.checked = thanksDefault;
                        card.dataset.cfgSeeded = '1';
                    });
                    // Gating is presentation only — safe to re-derive every time.
                    applyMsgGating(cbThanks.checked);
                    CFGDBG('seed', { seeded: fresh.length, skipped: document.querySelectorAll(CONFIG.selectors.orderItem).length - fresh.length });
                }, 0);
            }

            function createSKUPackingList() {
                const allOrderElements = document.querySelectorAll(CONFIG.selectors.orderItem);
                SKU = [];
                const checkedOrderIds = new Set(Array.from(document.querySelectorAll(`${CONFIG.selectors.orderItem} ${CONFIG.selectors.checkbox}:checked`)).map(cb => cb.closest(CONFIG.selectors.orderItem).id));
                let ordersToProcess = (checkedOrderIds.size > 0) ? Array.from(allOrderElements).filter(el => checkedOrderIds.has(el.id)) : Array.from(allOrderElements);
                const parsedOrders = [];
                ordersToProcess.forEach(orderEl => {
                    const globalOrderIndex = parseInt(orderEl.id.replace('order-item-', ''));
                    if (isNaN(globalOrderIndex)) return;
                    const itemElements = orderEl.querySelectorAll('.item');
                    const itemsInThisOrder = [];
                    itemElements.forEach(itemEl => {
                        let skuValue = '', designValue = '', quantity = 1;
                        const detailsList = itemEl.querySelector('[class*="item__details"]');
                        if (!detailsList) return;
                        const allLis = Array.from(detailsList.querySelectorAll('li'));
                        const skuLi = allLis.find(li => li.innerText.trim().startsWith("SKU:"));
                        if (skuLi) skuValue = skuLi.innerText.trim().replace("SKU:", "").trim();
                        const designLi = allLis.find(li => li.innerText.trim().startsWith("Design:"));
                        if (designLi) designValue = designLi.innerText.trim().replace("Design:", "").trim();
                        const qtyLi = allLis.find(li => /^(Quantity|Qty):/i.test(li.innerText.trim()));
                        if (qtyLi) {
                            const quantityMatch = qtyLi.innerText.trim().match(/^(?:Quantity|Qty):\s*(\d+)/i);
                            if (quantityMatch?.[1]) quantity = parseInt(quantityMatch[1], 10);
                        }
                        if (skuValue) itemsInThisOrder.push({ sku: skuValue, design: designValue, quantity: quantity });
                    });
                    if (itemsInThisOrder.length > 0) {
                        parsedOrders.push({
                            orderId: globalOrderIndex,
                            isCanadian: orderEl.dataset.isCanadian === 'true',
                            // Set by processOrderCard from the order total vs.
                            // trackingOrderAmountThreshold — the same test that
                            // paints the "Total:" pill yellow.
                            shipsWithLabel: orderEl.dataset.shipsWithLabel === 'true',
                            isMarkedAsShipped: orderEl.classList.contains(CONFIG.classNames.orderShipped),
                            items: itemsInThisOrder
                        });
                    }
                });
                parsedOrders.forEach(order => {
                    // Consolidate items with the same SKU+Design within one order
                    const consolidated = new Map();
                    order.items.forEach(item => {
                        const key = `${item.sku}|||${item.design}`;
                        if (consolidated.has(key)) {
                            consolidated.get(key).quantity += item.quantity;
                        } else {
                            consolidated.set(key, { sku: item.sku, design: item.design, quantity: item.quantity });
                        }
                    });
                    const mergedItems = Array.from(consolidated.values());
                    const isMultiItemOrder = mergedItems.length > 1;
                    mergedItems.forEach(item => {
                        let displayText = item.sku;
                        if (item.design) displayText += ` (${item.design})`;
                        if (item.quantity > 1) displayText += ` x${item.quantity}`;
                        SKU.push({
                            text: displayText,
                            quantity: item.quantity,
                            isMultiItemOrder,
                            orderId: order.orderId,
                            isCanadian: order.isCanadian,
                            shipsWithLabel: order.shipsWithLabel,
                            isMarkedAsShipped: order.isMarkedAsShipped
                        });
                    });
                });
                SKU.sort((a, b) => a.text.localeCompare(b.text));
                PrintSKUTable();
            }

            return { createSKUPackingList };
        }

        // --- CUSTOM ENVELOPE FEATURE (modal) ---
        // Opens a modal that lets the user paste a raw address block, auto-parses it into
        // structured fields for review/edit, and prints a single ad-hoc envelope.
        function showCustomEnvelopeModal() {
            const isDarkMode = localStorage.getItem(CONFIG.localStorageKeys.darkMode) !== 'false';
            const bg = isDarkMode ? '#1e1e1e' : '#fff';
            const fg = isDarkMode ? '#e0e0e0' : '#000';
            const inputBg = isDarkMode ? '#2c2c2c' : '#fff';
            const inputBorder = isDarkMode ? '#555' : '#ccc';
            const accent = isDarkMode ? '#3665f3' : '#0070d2';
            const mutedFg = isDarkMode ? '#999' : '#888';

            // Overlay
            const overlay = document.createElement('div');
            overlay.className = 'custom-envelope-overlay';
            overlay.style.cssText = `position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.5);z-index:10001;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);`;

            // Modal
            const modal = document.createElement('div');
            modal.className = 'custom-envelope-modal';
            modal.style.cssText = `background:${bg};color:${fg};border-radius:12px;padding:24px;width:460px;max-width:92vw;max-height:88vh;overflow-y:auto;box-shadow:0 8px 30px rgba(0,0,0,0.3);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;`;

            // Header
            const header = document.createElement('div');
            header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;';
            const title = document.createElement('h3');
            title.textContent = '✉ Custom Envelope';
            title.style.cssText = `margin:0;font-size:18px;color:${fg};`;
            const closeBtn = document.createElement('button');
            closeBtn.textContent = '✕';
            closeBtn.style.cssText = `background:none;border:none;font-size:18px;cursor:pointer;color:${mutedFg};padding:4px 8px;border-radius:4px;`;
            closeBtn.onclick = () => overlay.remove();
            header.append(title, closeBtn);
            modal.appendChild(header);

            // Instruction
            const hint = document.createElement('p');
            hint.textContent = 'Paste a full address block below — fields update automatically.';
            hint.style.cssText = `font-size:12px;color:${mutedFg};margin:0 0 10px;`;
            modal.appendChild(hint);

            // Textarea
            const textarea = document.createElement('textarea');
            textarea.placeholder = 'Pablo Cazenave\n26615 Godfrey Cove Ct\nApt 206\nKaty, TX 77494-0415\nUnited States';
            textarea.style.cssText = `width:100%;box-sizing:border-box;min-height:110px;padding:10px;border-radius:8px;border:1px solid ${inputBorder};background:${inputBg};color:${fg};font-size:14px;font-family:inherit;resize:vertical;outline:none;transition:border-color 0.2s;`;
            textarea.addEventListener('focus', () => { textarea.style.borderColor = accent; });
            textarea.addEventListener('blur', () => { textarea.style.borderColor = inputBorder; });
            modal.appendChild(textarea);

            // Parsed fields container
            const fieldsContainer = document.createElement('div');
            fieldsContainer.style.cssText = 'margin-top:14px;display:flex;flex-direction:column;gap:8px;';

            const fieldDefs = [
                { key: 'name', label: 'Name' },
                { key: 'street', label: 'Street' },
                { key: 'line2', label: 'Apt / Unit / Extra' },
                { key: 'cityStateZip', label: 'City, State ZIP' },
                { key: 'country', label: 'Country' }
            ];

            const fieldInputs = {};
            fieldDefs.forEach(def => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;align-items:center;gap:8px;';
                const label = document.createElement('label');
                label.textContent = def.label;
                label.style.cssText = `font-size:12px;font-weight:600;color:${mutedFg};width:110px;flex-shrink:0;text-align:right;`;
                const input = document.createElement('input');
                input.type = 'text';
                input.dataset.field = def.key;
                input.style.cssText = `flex:1;padding:6px 10px;border-radius:6px;border:1px solid ${inputBorder};background:${inputBg};color:${fg};font-size:13px;font-family:inherit;outline:none;transition:border-color 0.2s;`;
                input.addEventListener('focus', () => { input.style.borderColor = accent; });
                input.addEventListener('blur', () => { input.style.borderColor = inputBorder; });
                fieldInputs[def.key] = input;
                row.append(label, input);
                fieldsContainer.appendChild(row);
            });
            modal.appendChild(fieldsContainer);

            // --- Envelope size picker ---
            // Defaults to #10. `selectedFormat` is what the Print button reads;
            // the two buttons are a plain segmented control so the choice is
            // visible without opening a dropdown.
            let selectedFormat = ENVELOPE_FORMATS.standard;
            const sizeRow = document.createElement('div');
            sizeRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:14px;';
            const sizeLabel = document.createElement('label');
            sizeLabel.textContent = 'Envelope';
            sizeLabel.style.cssText = `font-size:12px;font-weight:600;color:${mutedFg};width:110px;flex-shrink:0;text-align:right;`;
            const sizeSeg = document.createElement('div');
            sizeSeg.style.cssText = `display:inline-flex;border:1px solid ${inputBorder};border-radius:6px;overflow:hidden;`;
            const sizeButtons = [];
            const paintSizeButtons = () => {
                sizeButtons.forEach(btn => {
                    const active = btn.dataset.format === selectedFormat.key;
                    btn.style.background = active ? accent : (isDarkMode ? '#2c2c2c' : '#f5f5f5');
                    btn.style.color = active ? '#fff' : fg;
                    btn.style.fontWeight = active ? '700' : '500';
                    btn.setAttribute('aria-pressed', String(active));
                });
            };
            [ENVELOPE_FORMATS.standard, ENVELOPE_FORMATS.large].forEach(fmt => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.format = fmt.key;
                btn.textContent = `${fmt.label} (${fmt.sizeLabel})`;
                btn.title = `Print at ${fmt.sizeLabel}`;
                btn.style.cssText = 'border:none;padding:6px 12px;font-size:12px;cursor:pointer;font-family:inherit;';
                btn.addEventListener('click', () => { selectedFormat = fmt; paintSizeButtons(); });
                sizeButtons.push(btn);
                sizeSeg.appendChild(btn);
            });
            paintSizeButtons();
            sizeRow.append(sizeLabel, sizeSeg);
            modal.appendChild(sizeRow);

            // Live parsing: debounced, fires on every textarea change
            let parseTimer = null;
            const runParse = () => {
                const parsed = parseAddressBlock(textarea.value);
                fieldDefs.forEach(def => {
                    fieldInputs[def.key].value = parsed[def.key] || '';
                });
            };
            textarea.addEventListener('input', () => {
                clearTimeout(parseTimer);
                parseTimer = setTimeout(runParse, 250);
            });
            // Also fire on paste immediately (paste event fires before input)
            textarea.addEventListener('paste', () => {
                clearTimeout(parseTimer);
                setTimeout(runParse, 50);
            });

            // Buttons row
            const btnRow = document.createElement('div');
            btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;margin-top:18px;';

            const cancelBtn = document.createElement('button');
            cancelBtn.textContent = 'Cancel';
            cancelBtn.style.cssText = `padding:8px 18px;border-radius:6px;border:1px solid ${inputBorder};background:${isDarkMode ? '#333' : '#f5f5f5'};color:${fg};font-size:14px;cursor:pointer;font-weight:600;`;
            cancelBtn.onclick = () => overlay.remove();

            const printBtn = document.createElement('button');
            printBtn.textContent = 'Print Envelope';
            printBtn.style.cssText = `padding:8px 18px;border-radius:6px;border:none;background:${accent};color:#fff;font-size:14px;cursor:pointer;font-weight:700;transition:background 0.2s;`;
            printBtn.onmouseenter = () => { printBtn.style.background = isDarkMode ? '#5a82f5' : '#005fb8'; };
            printBtn.onmouseleave = () => { printBtn.style.background = accent; };

            printBtn.onclick = () => {
                // Build address HTML from the editable fields (not the raw textarea)
                const parts = fieldDefs
                    .map(def => fieldInputs[def.key].value.trim())
                    .filter(v => v.length > 0);
                if (parts.length === 0) { alert('Please paste an address first.'); return; }
                const addressHTML = parts.join('<br>');
                const envelopeHTML = buildEnvelopeHTML(addressHTML, selectedFormat, '');
                const css = envelopePrintCSS([selectedFormat]);
                console.log(`[Altheastix][env] custom envelope → ${selectedFormat.key} (${selectedFormat.sizeLabel})`);
                const printwin = window.open("", "_blank");
                printwin.document.write(`<html><head><style>${css}</style></head><body>${envelopeHTML}</body></html>`);
                printwin.document.close();
                printwin.focus();
                printwin.print();
                printwin.close();
                overlay.remove();
            };

            btnRow.append(cancelBtn, printBtn);
            modal.appendChild(btnRow);

            // Close on overlay click (outside modal)
            overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
            // Close on Escape
            const escHandler = (e) => { if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', escHandler); } };
            document.addEventListener('keydown', escHandler);

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            // Auto-focus textarea
            setTimeout(() => textarea.focus(), 50);
        }
        // --- END CUSTOM ENVELOPE FEATURE (modal) ---

        // --- Main Execution Function ---
        // This is the core function that orchestrates the script's execution on the main page.
        // It calls the initialization, processing, and event listener setup functions in order.
        // --- Auto-set "Show postage cost on label" → No ---
        // eBay's "Edit labels" modal (opened from an order card's proof-of-delivery
        // "Edit" link) has a "Show postage cost on label" dropdown. Force it to "No"
        // (value "false") whenever the modal appears, so the postage amount is never
        // printed on the label. Respects a later manual change on the same node.
        function autoHidePostageCostOnLabel() {
            const applyNo = () => {
                document.querySelectorAll('.bulk-edit_postage_cost_on_label select').forEach(sel => {
                    if (sel.dataset._postageForcedNo) return;
                    if (sel.value !== 'false') setAndTriggerInputValue(sel, 'false');
                    sel.dataset._postageForcedNo = '1';
                });
            };
            applyNo();
            new MutationObserver(applyNo).observe(document.body, { childList: true, subtree: true });
        }

        // Demo mode (see PP_DEMO): merge single-item cards into multi-SKU cards. The first three
        // stay single, then every card is a 4-, 3- or 2-SKU order. Runs once, before the cards are processed, so the
        // pick list, highlights, compact rows and SKU sort all see the grouped cards as real ones.
        function ppDemoGroupCards() {
            if (!PP_DEMO) return;
            const cards = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem)).filter(c =>
                c.querySelector(CONFIG.selectors.tcellItem) && c.querySelectorAll('.item').length === 1);
            // v5.12 (Javier): three single-SKU orders first, then only multi-SKU ones (4, 3, 2, ...).
            const lead = [1, 1, 1], cycle = [4, 3, 2];
            const sizeAt = (n) => n < lead.length ? lead[n] : cycle[(n - lead.length) % cycle.length];
            let i = 0, p = 0, grouped = 0, removed = 0;
            while (i < cards.length) {
                let size = sizeAt(p);
                // Never leave a lone single at the end: it joins the last group instead.
                if (p++ >= lead.length && cards.length - (i + size) === 1) size++;
                const group = cards.slice(i, i + size);
                i += group.length;
                if (group.length < 2) continue;
                const host = group[0];
                const holder = host.querySelector('.item').parentElement;
                const donorIds = [];
                group.slice(1).forEach(donor => {
                    donor.querySelectorAll('.unique_order_id_container a[href*="orderId"]').forEach(link =>
                        donorIds.push(new URLSearchParams(link.href).get('orderId') || link.innerText.trim()));
                    donor.querySelectorAll('.item').forEach(it => holder.appendChild(it.cloneNode(true)));
                    donor.remove();
                    removed++;
                });
                host.dataset.ppDemoGrouped = String(group.length);
                host.dataset.ppDemoIds = donorIds.filter(Boolean).join(',');
                grouped++;
            }
            console.log(`[Demo] grouped ${grouped + removed} single-item cards into ${grouped}`);
        }

        async function main() {
            console.debug('[Tampermonkey][MAIN] main() start');
            initializePageLayout();
            // v5.27: wait only until the cards have settled, not a fixed 1.8s. The pause exists so
            // eBay can combine orders (initializePageLayout clicks "combine") before the cards are
            // read. Settled = no combine button left to act on, and the same cards and items for
            // 400ms. Still capped at the old 1.8s, so it can only ever be faster than before.
            await (async () => {
                const t0 = Date.now(), CAP = 1800, QUIET = 400;
                const sig = () => document.querySelectorAll(CONFIG.selectors.orderItem).length + ':' +
                    document.querySelectorAll(`${CONFIG.selectors.orderItem} .item`).length;
                const combinePending = () => !document.querySelector('.btn--undo-combine, .tag--combined') &&
                    !!document.querySelector(CONFIG.selectors.combineOrdersButton);
                let last = sig(), since = Date.now();
                while (Date.now() - t0 < CAP) {
                    await new Promise(r => setTimeout(r, 100));
                    const now = sig();
                    if (now !== last) { last = now; since = Date.now(); continue; }
                    if (!combinePending() && Date.now() - since >= QUIET) break;
                }
                console.debug(`[Tampermonkey][MAIN] cards settled after ${Date.now() - t0}ms`);
            })();
            updateSkuPanelPosition();
            updateSkuPanelOnScroll(); // Initial check
            const skuManager = setupSkuLogic();
            try { ppDemoGroupCards(); } catch (e) { console.error('[Demo] grouping failed:', e); }
            document.querySelectorAll(CONFIG.selectors.orderItem).forEach((orderItem, index) => processOrderCard(orderItem, index));
            setupGlobalEventListeners(skuManager);
            skuManagerRef = skuManager; // so the batch queue can repaint the panel
            skuManager.createSKUPackingList();
            // v5.26: the address checks' head start counts from here, once SKU and profit
            // requests can actually be queued. No SKU lookup needed means that part is done.
            ppArmFirstFlushCap();
            if (!ppSkuLoading) ppFirstFlushPart('skus');
            refreshAddressBanner();
            autoHidePostageCostOnLabel();
            startOrderWatch();
            console.debug('[Tampermonkey][MAIN] Order cards processed & SKU panel built');

            // Favicon counter safety sync: recount pending SKU pills every 3s
            // and redraw when the count changes in either direction (orders
            // marked shipped OR unmarked) or eBay re-injected its own favicon.
            // updatePendingBadge skips the redraw when nothing changed, so
            // this is effectively free.
            setInterval(syncPendingBadge, 3000);

            // Listen for note confirmation
            GM_addValueChangeListener(CONFIRMED_NOTE_KEY, (name, oldValue, newValue) => {
                if (newValue && newValue.orderId) {
                    updateNoteLink(newValue.orderId, newValue.status);
                    GM_setValue(CONFIRMED_NOTE_KEY, null); // Clear after processing
                }
            });

            const checkAndFinalizeCardState = (orderCard) => {
                const confirmedIds = (orderCard.dataset.confirmedIds || '').split(',').filter(Boolean);
                const allIdsOnCard = (orderCard.dataset.orderId || '').split(',').filter(Boolean);
                if (allIdsOnCard.length > 0 && allIdsOnCard.every(id => confirmedIds.includes(id))) {
                    orderCard.querySelector(`.${CONFIG.classNames.pendingOverlay}`)?.remove();
                    // A confirmation always beats a failure, however late it
                    // arrives — a merely-slow eBay must resolve to "shipped",
                    // not leave a red card behind.
                    clearShipDeadline(orderCard);
                    clearShipFailedState(orderCard);
                    markCardQueued(orderCard, false);
                    delete orderCard.dataset.shipInFlight;
                    orderCard.classList.add(CONFIG.classNames.orderShipped);
                    SHIPDBG('order:confirmed', { card: orderCard.id, ids: orderCard.dataset.orderId });
                    const shipButton = orderCard.querySelector(`.${CONFIG.classNames.markAsShippedBtn}`);
                    if (shipButton) {
                        const shippedLabel = document.createElement('span');
                        shippedLabel.className = CONFIG.classNames.shippedLabel;
                        shippedLabel.innerHTML = '✓ Shipped';
                        shipButton.replaceWith(shippedLabel);
                    }
                    skuManager.createSKUPackingList();
                }
            };
            const processShipmentConfirmation = async (confirmedOrderId) => {
                if (!confirmedOrderId) return;
                // Before the card lookup: an order whose card has already left
                // the page still belongs in the history.
                try { recordEnvelopeShipped(confirmedOrderId); } catch (e) { console.error('[Altheastix][hist] shipment not recorded:', e); }
                const orderCard = Array.from(document.querySelectorAll(CONFIG.selectors.orderItem)).find(card => card.dataset.orderId?.includes(confirmedOrderId));
                if (orderCard) {
                    let confirmedIds = (orderCard.dataset.confirmedIds || '').split(',').filter(Boolean);
                    if (!confirmedIds.includes(confirmedOrderId)) {
                        confirmedIds.push(confirmedOrderId);
                        orderCard.dataset.confirmedIds = confirmedIds.join(',');
                    }
                    checkAndFinalizeCardState(orderCard);
                    skuManager.createSKUPackingList();
                }
            };
            ppConfirmShipment = processShipmentConfirmation;
            GM_addValueChangeListener(CONFIRMED_SHIP_KEY, async (name, oldValue, newValue) => {
                 if (newValue?.orderId) {
                    await processShipmentConfirmation(newValue.orderId);
                    await GM_setValue(CONFIRMED_SHIP_KEY, null);
                }
            });
            setInterval(async () => {
                const confirmedOrder = await GM_getValue(CONFIRMED_SHIP_KEY, null);
                if (confirmedOrder?.orderId) {
                    await processShipmentConfirmation(confirmedOrder.orderId);
                    await GM_setValue(CONFIRMED_SHIP_KEY, null);
                }
            }, CONFIG.timing.pollingInterval);

            // Ship failures, mirroring the confirmation path above (listener
            // AND poller, because GM_addValueChangeListener does not fire
            // reliably in every Tampermonkey/Firefox combination).
            const processShipFailure = async (payload) => {
                if (!payload?.orderId) return;
                const card = findCardByOrderId(payload.orderId);
                if (!card) return;
                // Drop a report that belongs to an attempt we have already
                // moved past. The main-page deadline (70s) can fire before the
                // tab's own watchdog on the second page does, so a retry
                // started in between would otherwise be torn down by the
                // previous attempt's timeout landing late.
                // Match on the attempt id carried through the tab URL, not on
                // when the report was written — a watchdog fires long after
                // its attempt began, so by wall-clock it can look newer than
                // the retry it would otherwise tear down. If tm_attempt did
                // not survive eBay's navigation the id is absent, and the
                // guard degrades to the old permissive behaviour rather than
                // dropping a real failure.
                const attemptAt = card.dataset.shipAttemptAt || '';
                if (payload.attemptId && attemptAt && payload.attemptId !== attemptAt) {
                    SHIPDBG('failure:ignored-stale', { card: card.id, payloadAttempt: payload.attemptId, currentAttempt: attemptAt });
                    return;
                }
                SHIPDBG('failure:received', { card: card.id, orderId: payload.orderId, reason: payload.reason });
                markCardShipFailed(card, payload.reason || 'The automation tab timed out.');
            };
            GM_addValueChangeListener(SHIP_FAILED_KEY, async (name, oldValue, newValue) => {
                if (newValue?.orderId) {
                    await processShipFailure(newValue);
                    await GM_setValue(SHIP_FAILED_KEY, null);
                }
            });
            setInterval(async () => {
                const failed = await GM_getValue(SHIP_FAILED_KEY, null);
                if (failed?.orderId) {
                    await processShipFailure(failed);
                    await GM_setValue(SHIP_FAILED_KEY, null);
                }
            }, CONFIG.timing.pollingInterval);
            // Message outcomes, same listener + poller pair as the ship keys.
            const processMessageResult = async (payload) => {
                if (!payload?.orderId) return;
                const card = findCardByOrderId(payload.orderId);
                if (!card) return;
                if (payload.status === 'failed') {
                    markCardMessageFailed(card, payload);
                } else {
                    card.dataset.msgOutcome = payload.status || 'sent';
                    delete card.dataset.msgFailedReason;
                    delete card.dataset.msgFailedAction;
                    delete card.dataset.msgFailedRetryable;
                    card.querySelectorAll(`.${CONFIG.classNames.msgFailedPill}`).forEach(el => el.remove());
                    if ((payload.status || 'sent') === 'sent') markCardMessageSent(card, payload.via, payload.timestamp);
                    SHIPDBG('message:' + (payload.status || 'sent'), { card: card.id, orderId: payload.orderId });
                }
            };
            GM_addValueChangeListener(MESSAGE_RESULT_KEY, async (name, oldValue, newValue) => {
                if (newValue?.orderId) {
                    await processMessageResult(newValue);
                    await GM_setValue(MESSAGE_RESULT_KEY, null);
                }
            });
            setInterval(async () => {
                const result = await GM_getValue(MESSAGE_RESULT_KEY, null);
                if (result?.orderId) {
                    await processMessageResult(result);
                    await GM_setValue(MESSAGE_RESULT_KEY, null);
                }
            }, CONFIG.timing.pollingInterval);

            // Clear anything stale left by a previous session.
            GM_setValue(SHIP_FAILED_KEY, null);
            GM_setValue(MESSAGE_RESULT_KEY, null);

            // --- Combined-card re-render watchdog ---
            // eBay recalculates shipping for combined orders asynchronously and
            // re-renders those cards' inner grid cells AFTER the initial
            // processing pass, wiping every injected control (shipping-info
            // block, buttons, badges) while the reused <li> keeps its id/classes
            // and the hidden .grouping_summary keeps the injected +note links.
            // Watch the orders container and re-process any card that has lost
            // its shipping-info block. processOrderCard strips stale injections
            // first (cleanupCardInjections), so re-runs are safe.
            const ordersContainerToWatch = document.querySelector(CONFIG.selectors.ordersContainer) || document.body;
            let reprocessTimer = null;
            const reprocessWipedCards = () => {
                let reprocessed = 0;
                document.querySelectorAll(CONFIG.selectors.orderItem).forEach((card, pos) => {
                    if (card.querySelector(`.${CONFIG.classNames.shippingInfoBlock}`)) return; // still intact
                    if (!card.querySelector(CONFIG.selectors.tcellItem)) return; // mid-render / incomplete
                    // Reuse the index already stamped on the card so checkbox ids
                    // and SKU-panel references stay stable across re-processing.
                    const idMatch = (card.id || '').match(/^order-item-(\d+)$/);
                    const index = idMatch ? parseInt(idMatch[1], 10) : pos;
                    console.debug(`[Tampermonkey][ORDERS] Card index=${index} was re-rendered by eBay — re-processing`);
                    processOrderCard(card, index);
                    checkAndFinalizeCardState(card); // restore ✓ Shipped state if already confirmed
                    // cleanupCardInjections strips the message-failure pill, and
                    // nothing else would ever put it back — the card would go
                    // back to an unqualified green tick with the buyer still
                    // un-messaged. Rebuild it from the stash.
                    if (card.dataset.msgOutcome === 'sent' &&
                        !card.querySelector(`.${CONFIG.classNames.msgSentPill}`)) {
                        markCardMessageSent(card, card.dataset.msgSentVia, Number(card.dataset.msgSentAt) || undefined);
                    }
                    if (card.dataset.msgOutcome === 'failed' &&
                        !card.querySelector(`.${CONFIG.classNames.msgFailedPill}`)) {
                        markCardMessageFailed(card, {
                            reason: card.dataset.msgFailedReason,
                            action: card.dataset.msgFailedAction,
                            retryable: card.dataset.msgFailedRetryable === '1'
                        });
                    }
                    reprocessed++;
                });
                if (reprocessed > 0) {
                    skuManager.createSKUPackingList();
                    refreshAddressBanner();
                    refreshBatchSelectControls();
                    console.debug(`[Tampermonkey][ORDERS] Re-processed ${reprocessed} re-rendered card(s)`);
                }
            };
            new MutationObserver(() => {
                if (reprocessTimer) clearTimeout(reprocessTimer);
                reprocessTimer = setTimeout(reprocessWipedCards, 500);
            }).observe(ordersContainerToWatch, { childList: true, subtree: true });
            // Safety net in case the re-render happened between the processing
            // pass above and the observer attaching just now.
            reprocessWipedCards();
        }

        // --- Script Entry Point ---
        // This function is called when the script is ready to run, either after the
        // initial delay or when the page is detected to be fully loaded.
        async function executeMainScript() {
            if (scriptHasRun) { console.warn('[Tampermonkey][BOOT] executeMainScript() called but script already ran. Ignoring.'); return; }
            // Printed so "did my change even ship?" is answerable from the
            // Console alone — Tampermonkey only checks for updates on its own
            // schedule, and a stale copy looks exactly like a fix that failed.
            console.log(`[Tampermonkey][BOOT] Executing main script… (version ${(typeof GM_info !== 'undefined' && GM_info?.script?.version) || 'unknown'})`);
            scriptHasRun = true;
            if (fallbackTimer) clearTimeout(fallbackTimer);
            if (countdownInterval) clearInterval(countdownInterval);

            if (timerElement) {
                timerTextSpan.textContent = 'Processing orders...';
                forceRunButton.remove();
                timerElement.style.justifyContent = 'center';
                timerElement.style.gap = '0';
            }
            await main();
            if (blurOverlay) blurOverlay.style.opacity = '0';
            if (timerElement) timerElement.style.opacity = '0';
            setTimeout(() => {
                blurOverlay?.remove();
                timerElement?.remove();
            }, 500);
        }

        function waitForPageReady(callback) {
            const checkInterval = 200; // ms
            const timeout = 10000; // 10 seconds hard stop for polling loop (fallback still exists)
            const zeroOrderGrace = 1000; // ms before accepting a zero-order state as "ready" (reduced per request)
            let elapsedTime = 0;
            console.log('[Tampermonkey][STARTUP] Polling for readiness (Review button OR zero-order state)…');
            const intervalId = setInterval(() => {
                if (scriptHasRun) { clearInterval(intervalId); return; }
                elapsedTime += checkInterval;
                const reviewBtn = document.querySelector('button.btn.review-and-pay.btn--primary');
                if (reviewBtn) {
                    const disabled = reviewBtn.hasAttribute('disabled') || reviewBtn.disabled;
                    if (!disabled) {
                        console.log('[Tampermonkey][STARTUP] Ready via active Review purchase button.');
                        clearInterval(intervalId);
                        clearTimeout(fallbackTimer);
                        callback();
                        return;
                    }
                    if (elapsedTime % 2000 === 0) {
                        console.debug(`[Tampermonkey][STARTUP] Review button present but disabled (t=${(elapsedTime/1000).toFixed(1)}s)…`);
                    }
                } else if (elapsedTime % 2000 === 0) {
                    console.debug('[Tampermonkey][STARTUP] Still searching for Review button…');
                }

                // Zero-order scenario detection after grace period
                if (elapsedTime >= zeroOrderGrace) {
                    const anyOrder = document.querySelector(CONFIG.selectors.orderItem);
                    const container = document.querySelector(CONFIG.selectors.bulkLabelsAppCard);
                    const possibleEmptyCopy = container?.textContent?.toLowerCase() || '';
                    const emptyIndicators = ['no orders', 'no shipments', 'nothing to ship', 'no eligible', 'all caught up'];
                    const textualEmpty = emptyIndicators.some(s => possibleEmptyCopy.includes(s));
                    if (!anyOrder && container && textualEmpty) {
                        console.log('[Tampermonkey][STARTUP] Ready via zero-order state (no order cards).');
                        clearInterval(intervalId);
                        clearTimeout(fallbackTimer);
                        callback();
                        return;
                    }
                    // Heuristic: if container exists, still no orders, and near end of polling window (> 60% of timeout) treat as ready
                    if (!anyOrder && container && elapsedTime > timeout * 0.6) {
                        console.warn('[Tampermonkey][STARTUP] Proceeding (zero-order heuristic) without Review button.');
                        clearInterval(intervalId);
                        clearTimeout(fallbackTimer);
                        callback();
                        return;
                    }
                }

                if (elapsedTime >= timeout) {
                    console.error('[Tampermonkey][STARTUP] TIMEOUT: No readiness signal. Will rely on fallback timer or manual run.');
                    clearInterval(intervalId);
                }
            }, checkInterval);
        }


        window.addEventListener('resize', updateSkuPanelPosition);
        window.addEventListener('scroll', updateSkuPanelOnScroll);
        // Fallback timer in case the observer fails
        fallbackTimer = setTimeout(() => {
            if (!scriptHasRun) {
                console.warn('[Tampermonkey][FALLBACK] Fallback timer elapsed. Forcing script execution.');
                executeMainScript();
            }
        }, delay);
        // Start checking for the page to be ready
    waitForPageReady(executeMainScript);
    console.debug('[Tampermonkey][BOOT] Startup watchers armed. Waiting for trigger…');
    }
    // ===================================================================
    // LOGIC FOR THE EBAY AUTOMATION PAGES
    // ===================================================================
    else if (window.location.href.includes('ebay.com/mesh/ord/details') || window.location.href.includes('ebay.com/om/shipment/update') || window.location.href.includes('ebay.com/ship/trk/') || window.location.href.includes('ebay.com/ship/tr/update') || window.location.href.includes('ebay.com/ship/single/')) {
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        // --- Messaging Textarea Auto-Expand (Order Details page) ---
        (function enableFourLineTextarea() {
            if (!window.location.href.includes('ebay.com/mesh/ord/details')) return; // Only on order details
            const TARGET_ROWS = 8;
            const MIN_HEIGHT_EM = 6; // approximate for 4 lines incl. padding
            let attempts = 0;
            const maxAttempts = 60; // ~18s at 300ms
            const interval = setInterval(() => {
                attempts++;
                // Helper to adjust a found textarea
                const adjust = (ta) => {
                    if (!ta) return;
                    if (ta.dataset._expanded4lines) return; // idempotent
                    ta.setAttribute('rows', String(TARGET_ROWS));
                    ta.style.minHeight = `${MIN_HEIGHT_EM}em`;
                    ta.style.height = 'auto';
                    ta.dataset._expanded4lines = 'true';
                };
                // Check direct DOM first
                const directTA = document.querySelector('#imageupload__sendmessage--textbox, #textarea, textarea#imageupload__sendmessage--textbox, textarea.textbox__control[placeholder*="Send message"]');
                if (directTA) adjust(directTA);
                // Check iframe variant
                const iframe = document.querySelector('.ordui-m2m-panel__iframe');
                if (iframe && iframe.contentDocument) {
                    const iframeTA = iframe.contentDocument.querySelector('#imageupload__sendmessage--textbox, #textarea, textarea#imageupload__sendmessage--textbox, textarea.textbox__control[placeholder*="Send message"]');
                    if (iframeTA) adjust(iframeTA);
                }
                if (attempts >= maxAttempts) clearInterval(interval);
            }, 300);
        })();
        (async function() {
            if (window.location.href.startsWith('https://www.ebay.com/ship/tr/update')) {
                const trackingData = await GM_getValue(TRACKING_ADD_KEY_V2);
                if (trackingData?.trackingNumber) {
                    const trackingNumberClean = trackingData.trackingNumber.replace(/\s/g, '');
                    const trackingInputs = Array.from(await waitForAllElements('input[id^="trkNum_"]'));
                    if (trackingInputs.length === 0) {
                        await GM_setValue(TRACKING_ADD_KEY_V2, null);
                        return;
                    }
                    trackingInputs.forEach(input => {
                        setAndTriggerInputValue(input, trackingNumberClean);
                        const carrierInput = input.closest('td.textbox')?.nextElementSibling?.querySelector('input[type="text"][role="combobox"]');
                        if (carrierInput) setAndTriggerInputValue(carrierInput, 'USPS');
                    });

                    // Locate the Save button by its label so we never accidentally
                    // grab a dialog's "Continue" button (also .btn--primary).
                    const findSaveButton = () => Array.from(document.querySelectorAll('button.btn.btn--primary'))
                        .find(b => b.textContent.trim().toLowerCase() === 'save');
                    const saveBtn = findSaveButton();

                    if (trackingData.autoSubmit && saveBtn) {
                        await sleep(400); // let React settle so Save is enabled
                        saveBtn.click();

                        // eBay may interrupt Save with a validation dialog. Auto-continue
                        // past the two benign warnings, but STOP on a genuinely invalid
                        // number (that dialog warns about losing Top Rated Seller status).
                        const isDialogVisible = (el) => el && !el.hidden && el.getAttribute('aria-hidden') !== 'true';
                        const benignDialogIds = ['insuranceSignature', 'unknownCarrier'];
                        for (let i = 0; i < 25; i++) { // poll ~5s
                            await sleep(200);
                            if (isDialogVisible(document.getElementById('invalidUSPSTrkNumber'))) {
                                console.warn('[Track-v2] Invalid USPS tracking number — leaving tab open for manual review.');
                                break; // do NOT auto-continue past an invalid number
                            }
                            let handled = false;
                            for (const id of benignDialogIds) {
                                const dlg = document.getElementById(id);
                                if (isDialogVisible(dlg)) {
                                    dlg.querySelector('button.btn.btn--primary')?.click();
                                    handled = true;
                                    break;
                                }
                            }
                            if (handled) break; // Continue click proceeds with submission
                        }
                    } else if (saveBtn) {
                        saveBtn.focus(); // legacy behavior: fill only, user clicks Save
                    }
                    await GM_setValue(TRACKING_ADD_KEY_V2, null);
                }
                return;
            }

            const urlParams = new URLSearchParams(window.location.search);
            const urlOrderId = urlParams.get('orderid') || urlParams.get('orderId');
            const urlAction = urlParams.get('tm_action');
            if (!urlAction) return;

            if (urlAction === 'track') {
                const trackingData = await GM_getValue(TRACKING_ADD_KEY);
                if (window.location.href.startsWith('https://www.ebay.com/mesh/ord/details')) {
                    if (!trackingData || trackingData.orderId !== urlOrderId) return;
                    const itemIdElement = await waitForElement('.lineItemCardInfo__itemId span.sh-secondary:last-child');
                    const itemId = itemIdElement?.textContent.trim();
                    if (!itemId) { await GM_setValue(TRACKING_ADD_KEY, null); return; }
                    let transId = null;
                    const transIdRegex = /"transactionId":"(\d+)"/;
                    for (const script of document.querySelectorAll('script')) {
                        const match = script.innerHTML.match(transIdRegex);
                        if (match?.[1]) { transId = match[1]; break; }
                    }
                    if (!transId) { await GM_setValue(TRACKING_ADD_KEY, null); return; }
                    window.location.href = `https://www.ebay.com/ship/trk/trackings?itemid=${itemId}&transid=${transId}&tm_action=track`;
                }
                else if (window.location.href.includes('/ship/trk/')) {
                    if (!trackingData) return;
                    const trackingInput = await waitForElement('.add-tracking-control__input .textbox__control', el => !el.disabled);
                    const carrierInput = await waitForElement('input[role="combobox"]', el => !el.disabled);
                    if (!trackingInput || !carrierInput) return;
                    setAndTriggerInputValue(trackingInput, trackingData.trackingNumber);
                    await sleep(200);
                    carrierInput.click();
                    const listbox = await waitForElement('div[role="listbox"]');
                    if (!listbox) return;
                    const uspsOption = Array.from(listbox.querySelectorAll('[role="option"]')).find(opt => opt.textContent.trim().toUpperCase() === 'USPS');
                    if (uspsOption) {
                        uspsOption.click();
                        await sleep(200);
                        carrierInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
                        await GM_setValue(TRACKING_ADD_KEY, null);
                    }
                }
            }
            else if (urlAction === 'ship') {
                const SHIP_TIMEOUT = (USER_CONFIG.automationTabTimeoutSeconds || 45) * 1000;

                // Report a timeout back to the pick-and-pack tab so the card
                // stops pretending it shipped. Best-effort: if this tab is
                // already gone the main page's own deadline covers it.
                // tm_attempt rides along from the pick-and-pack tab so the main
                // page can tell a report about THIS attempt from one about an
                // attempt it has already given up on and retried.
                const shipAttemptId = urlParams.get('tm_attempt') || '';
                const reportShipFailure = (reason) => {
                    try { GM_setValue(SHIP_FAILED_KEY, { orderId: urlOrderId, reason: reason, attemptId: shipAttemptId, timestamp: Date.now() }); }
                    catch (e) { console.error('[Ship] Could not report failure:', e); }
                };

                if (window.location.pathname.startsWith('/mesh/ord/details')) {
                    const cancelWatchdog = startAutomationWatchdog('Mark as Shipped', SHIP_TIMEOUT,
                        () => reportShipFailure('The order page never reached eBay\'s shipment confirmation step.'));
                    const markAsShippedLink = await waitForElement('div[data-action-id="MARK_SHIPPED"] a', 12000);
                    if (markAsShippedLink) {
                        // This navigates the SAME tab to /om/shipment/update,
                        // where the branch below takes over and closes it. If
                        // that navigation never happens, the watchdog fires.
                        markAsShippedLink.click();
                    } else {
                        // No Mark-as-shipped action on the page. That is USUALLY
                        // because the order already shipped — but it is equally
                        // what a slow page, a changed layout, or a quietly
                        // logged-out session look like, and this branch used to
                        // report all of them as success. Ask eBay's own progress
                        // stepper instead of reasoning from an absence.
                        cancelWatchdog();
                        await waitForElement('.progress-stepper__items', 5000);
                        const orderStatus = readOrderShippedStatus(document);
                        console.log('[Ship] No Mark-as-shipped link. Stepper says: ' + orderStatus.status +
                            (orderStatus.date ? ' (' + orderStatus.date + ')' : ''));
                        if (orderStatus.status === 'shipped') {
                            await GM_setValue(CONFIRMED_SHIP_KEY, {
                                orderId: urlOrderId, timestamp: Date.now(),
                                alreadyShipped: true, shippedDate: orderStatus.date
                            });
                            finishAutomationTab('Order was already marked shipped' +
                                (orderStatus.date ? ' (' + orderStatus.date + ')' : ''));
                        } else {
                            // Quote eBay's own words back — "Ship by Aug 26" is
                            // a far more useful thing to read on the card than
                            // a generic failure string.
                            const stepperSays = orderStatus.label
                                ? ' (eBay shows "' + orderStatus.label + (orderStatus.date ? ' ' + orderStatus.date : '') + '")'
                                : '';
                            const why = orderStatus.status === 'not-shipped'
                                ? 'eBay still shows this order as NOT shipped' + stepperSays + ', and the "Mark as shipped" button never appeared.'
                                : 'Neither the "Mark as shipped" button nor a readable status stepper was found on this page.';
                            reportShipFailure(why);
                            // Deliberately NOT closing the tab: this is the one
                            // case where a human needs to look at the page.
                            showMsgBanner('Mark as Shipped failed — ' + why + ' Finish it by hand, then close this tab.', false);
                        }
                    }
                }
                else if (window.location.pathname.startsWith('/om/shipment/update')) {
                    const cancelWatchdog = startAutomationWatchdog('Shipment confirmation', SHIP_TIMEOUT,
                        () => reportShipFailure('eBay never acknowledged the shipment.'));
                    let done = false;
                    let observer = null;

                    const succeed = async (how) => {
                        if (done) return;
                        done = true;
                        cancelWatchdog();
                        if (observer) observer.disconnect();
                        console.log('[Ship] Confirmed via ' + how + '.');
                        await GM_setValue(CONFIRMED_SHIP_KEY, { orderId: urlOrderId, timestamp: Date.now() });
                        // A short delay so eBay's request finishes before the
                        // tab goes away, then close and hand focus back to the
                        // pick-and-pack tab (see openAutomationTab/setParent).
                        finishAutomationTab('Marked as shipped', 500);
                    };

                    const jsonSuccess = () => !!(document.body && document.body.textContent.includes('"ack":"SUCCESS"'));

                    // 1. Already the raw JSON response.
                    if (jsonSuccess()) { await succeed('JSON ack'); return; }

                    // 2. Watch for it arriving.
                    observer = new MutationObserver(() => {
                        if (!done && jsonSuccess()) succeed('JSON ack (observed)');
                    });
                    observer.observe(document.body, { childList: true, subtree: true });

                    // 3. Or a real confirmation page with a Confirm button. This
                    //    fallback never ran before — see the waitForElement note.
                    const confirmButton = await waitForElement(
                        'button.btn.btn--primary',
                        el => (el.innerText || '').toLowerCase().includes('confirm'),
                        8000
                    );
                    if (confirmButton && !done) {
                        console.log('[Ship] Clicking the Confirm button.');
                        confirmButton.click();
                        // Give the POST a beat; if the JSON ack lands first the
                        // observer wins and this is a no-op.
                        setTimeout(() => { if (!done) succeed('Confirm button'); }, 1800);
                    }
                    // If neither path resolves, the watchdog banners the tab
                    // instead of leaving a silent zombie.
                }
            }
            else if (urlAction === 'buy_label') {
                // Single-label page: pre-fill for an eBay Standard Envelope so the
                // seller only has to click "Buy shipping label".
                if (!window.location.pathname.startsWith('/ship/single/')) return;
                console.log('[Buy-Label] Pre-filling single-label form…');

                // 1. Package type → Custom size
                const customRadio = await waitForElement('input[data-testid="custom-size-radio-btn"]');
                if (customRadio && !customRadio.checked) customRadio.click();

                // Types into an input the way a human does. The length field ignores
                // plain value-injection (it snaps back to "1"), so we focus, select the
                // existing text, and use execCommand('insertText') — that fires the native
                // beforeinput/input events the field actually listens to (works in
                // Firefox, which is what Javier runs). Falls back to a direct value-set.
                const typeIntoInput = (selector, value) => {
                    const el = document.querySelector(selector);
                    if (!el) return false;
                    el.focus({ preventScroll: true });
                    try { el.setSelectionRange(0, (el.value || '').length); }
                    catch (e) { try { el.select(); } catch (_) {} }
                    let ok = false;
                    try { ok = document.execCommand('insertText', false, value); } catch (e) { ok = false; }
                    if (!ok || el.value !== value) setAndTriggerInputValue(el, value);
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                    el.dispatchEvent(new Event('blur', { bubbles: true }));
                    return el.value === value;
                };
                // Re-type a field until it holds its value (a few quick tries).
                const ensureTyped = async (selector, value, tries = 6) => {
                    for (let i = 0; i < tries; i++) {
                        if (document.querySelector(selector)?.value === value) return true;
                        typeIntoInput(selector, value);
                        await sleep(150);
                    }
                    return document.querySelector(selector)?.value === value;
                };
                // Longest side (9) goes in the length box: eBay rejects a too-short length
                // (clamps it up to its minimum) and the wider side exceeds the eBay
                // Standard Envelope width max of 6.125, so this is the order eBay accepts.
                const DIMS = [
                    ['input[name="dimensions.length"]', '9'],
                    ['input[name="dimensions.width"]',  '4.1'],
                    ['input[name="dimensions.height"]', '0.1'],
                ];

                // 2. Weight → 0 lb, 1 oz
                const lbInput = document.querySelector('input[aria-label="Package weight in pounds"]');
                const ozInput = await waitForElement('input[aria-label="Package weight in ounces"]');
                if (lbInput) setAndTriggerInputValue(lbInput, '0');
                if (ozInput) setAndTriggerInputValue(ozInput, '1');

                // 3. Dimensions → 9 × 4.1 × 0.1 in, entered via real-keystroke
                // insertText (plain value-injection was ignored / clamped by eBay).
                await waitForElement('input[name="dimensions.length"]');
                for (const [sel, val] of DIMS) await ensureTyped(sel, val);

                // 4. Service → eBay Standard Envelope. Poll for the radio (it appears once
                // eBay refetches rates for the new dimensions), click, and confirm.
                const ESE_SELECTOR = 'input[data-testid="EBAYSEND_US-STD_ENV-PACKAGE-DROP_OFF"]';
                for (let i = 0; i < 25; i++) {
                    const eseRadio = document.querySelector(ESE_SELECTOR);
                    if (eseRadio) {
                        if (!eseRadio.checked) eseRadio.click();
                        await sleep(200);
                        if (document.querySelector(ESE_SELECTOR)?.checked) break;
                    } else {
                        await sleep(200);
                    }
                }

                // 5. Redundant final pass: the rate refetch triggered by selecting the
                // service can revert a dimension (length especially). Re-type any field
                // that drifted, as the last action before the seller clicks Buy.
                await sleep(400);
                for (const [sel, val] of DIMS) await ensureTyped(sel, val);

                // 6. Click outside the dimension inputs so eBay commits the values and
                // recalculates — this is what flips the "Buy shipping label" button from
                // disabled to active. Blur the focused field, then dispatch a real click
                // sequence on a neutral part of the page.
                document.activeElement?.blur?.();
                const neutralTarget = document.querySelector('main') || document.body;
                ['mousedown', 'mouseup', 'click'].forEach(type =>
                    neutralTarget.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })));
                console.log('[Buy-Label] Done. Seller can confirm the purchase.');
                return;
            }
            else if (urlAction === 'manual_message') {
                await runBuyerMessageAutomation({
                    storageKey: MANUAL_MESSAGE_SEND_KEY,
                    orderId: urlOrderId,
                    autoSend: false,
                    action: 'manual_message',
                    label: 'Manual-Message'
                });
            }
            else if (urlAction === 'message') {
                 const messageButton = await waitForElement('div[data-action-id="MESSAGE_BUYER_PANEL"] button');
                 if (messageButton) messageButton.click();
            }
            else if (urlAction === 'auto_message') {
                // Default true so a fresh Tampermonkey profile matches the
                // "Auto-send messages" checkbox, which renders checked.
                const autoSendEnabled = !!(await GM_getValue(AUTO_SEND_MESSAGES_KEY, true));
                await runBuyerMessageAutomation({
                    storageKey: MESSAGE_SEND_KEY,
                    orderId: urlOrderId,
                    autoSend: autoSendEnabled,
                    action: 'auto_message',
                    label: 'Auto-Message'
                });
            }
            else if (urlAction === 'add_note') {
                (async () => {
                    try {
                        const noteText = await peekOrderNote(urlOrderId);
                        if (noteText === null) {
                            throw new Error('No note was queued for order ' + urlOrderId + '.');
                        }

                        await waitForElement('#itemInfo, .status-summary');
                        let addNoteButton = null;

                        const statusSummaryWidget = document.querySelector('.status-summary.widget');
                        if (statusSummaryWidget) {
                            const moreActionsButton = statusSummaryWidget.querySelector('.for-desktop .menu-button__button');
                            if (moreActionsButton) {
                                moreActionsButton.click();
                                addNoteButton = await waitForElement('.menu-button__item[data-action-id="ADD_NOTE"] button');
                            }
                        }

                        if (!addNoteButton) {
                            const itemInfoBlock = await waitForElement('#itemInfo');
                            const titleElement = itemInfoBlock.querySelector('h2.title span.sh-bold');
                            if (titleElement) {
                                if (titleElement.textContent.trim() === 'Item') {
                                    addNoteButton = itemInfoBlock.querySelector('.item-actions .fake-link[aria-label="Add note"]');
                                } else if (titleElement.textContent.trim() === 'Items') {
                                    const firstItemCard = itemInfoBlock.querySelector('.item-card');
                                    if (firstItemCard) {
                                        const moreActionsButton = firstItemCard.querySelector('.for-desktop .menu-button__button');
                                        if (moreActionsButton) {
                                            moreActionsButton.click();
                                            addNoteButton = await waitForElement('.menu-button__item[data-action-id="ADD_NOTE"] button');
                                        }
                                    }
                                }
                            }
                        }

                        if (addNoteButton) {
                            addNoteButton.click();
                            const noteTextarea = await waitForElement('.lightbox-dialog__main textarea');
                            const saveButton = await waitForElement('.lightbox-dialog__footer button.btn--primary');

                            // Realm-correct insertion, same as the message
                            // composer — the note dialog is in this document, so
                            // this is belt-and-braces, but it keeps one way of
                            // typing into a field across the whole script.
                            setAndTriggerInputValue(noteTextarea, noteText);
                            noteTextarea.blur();

                            setTimeout(async () => {
                                saveButton.click();
                                await GM_setValue(CONFIRMED_NOTE_KEY, { orderId: urlOrderId, status: 'success' });
                                // Remove ONLY this order's entry. The old code
                                // nulled the whole key and took any sibling
                                // tab's queued note down with it.
                                await consumeOrderNote(urlOrderId);
                                finishAutomationTab('Note added', 500);
                            }, 500);
                        } else {
                            throw new Error('Could not find the "Add Note" button on the page.');
                        }
                    } catch (error) {
                        console.error('Error during note automation:', error);
                        // Report against the order in the URL, not whatever
                        // happens to be sitting in storage — during a batch that
                        // used to be a different order entirely, so one failure
                        // marked an innocent card's note as failed.
                        await GM_setValue(CONFIRMED_NOTE_KEY, { orderId: urlOrderId, status: 'error', message: error.message });
                        // Do not close the tab on error to allow for debugging
                    }
                })();
            }
        })().catch(err => {
            // An exception in the dispatcher used to disappear into an
            // unhandled promise rejection and the tab just sat there looking
            // idle. Surface it the same way a failed send is surfaced.
            console.error('[Automation] tm_action handler crashed:', err);
            showMsgBanner('Automation error: ' + ((err && err.message) || err) +
                ' — nothing was completed on this tab. Finish it by hand.', false);
        });
    }

    // ===================================================================
    // UTILITY/HELPER FUNCTIONS
    // ===================================================================

    // Returns a new Date advanced by `daysAhead` days; if the result is Sunday, moves to Monday.
    function computeNextShipDateSkippingSunday(daysAhead = 1) {
        const d = new Date();
        d.setHours(0,0,0,0);
        d.setDate(d.getDate() + daysAhead);
        // 0 = Sunday, 1 = Monday, ... 6 = Saturday
        if (d.getDay() === 0) {
            d.setDate(d.getDate() + 1);
        }
        return d;
    }


    // ===================================================================
    // BUYER-MESSAGE AUTOMATION (tm_action=auto_message / manual_message)
    // ===================================================================
    // Why this is so defensive: the previous inline implementation failed
    // intermittently with the draft visible but unsent. Four reasons, all
    // timing-dependent, which is why it only happened "sometimes":
    //   1. It clicked "Message buyer" exactly once. That button ships in
    //      eBay's server-rendered HTML but lives inside a collapsed
    //      "More actions" menu, so the click landed before React had
    //      hydrated it and did nothing.
    //   2. The composer is a same-origin IFRAME (/contact/sendmsg). The old
    //      code grabbed the textarea the moment it appeared in the iframe's
    //      DOM — i.e. during parse, before the composer's own JS had bound
    //      its submit handler.
    //   3. It then took the FIRST Send button that looked un-disabled and
    //      clicked it. A server-rendered button has no `disabled` attribute
    //      until JS adds one, so the very first poll saw "enabled", clicked a
    //      button with no handler attached yet, and called clearInterval() —
    //      no retry was possible after that.
    //   4. Nothing verified the send. window.close() fired 1.2s later
    //      regardless, so a failure looked identical to a success.
    // This version waits for readiness, retries, verifies, and when it does
    // give up it says so loudly and leaves the tab open with the draft.

    // ===================================================================
    // AUTOMATION-TAB LIFECYCLE
    // ===================================================================
    // Every tm_action tab must end in one of two states: closed because the
    // job is done, or visibly flagged because it isn't. A tab that just sits
    // there open is the worst outcome — it looks finished and isn't.
    //
    // setParent:true is what returns focus to the pick-and-pack tab when an
    // automation tab closes: Tampermonkey re-selects the opener. Without it
    // Firefox falls through to whichever tab happens to sit next to the one
    // that closed — usually another automation tab. Background tabs
    // (active:false) never take focus in the first place, but they still need
    // the flag, because closing one while it IS focused (you clicked over to
    // check on it) should also land you back on pick-and-pack.
    function openAutomationTab(url, options) {
        if (PP_DEMO) { console.warn('[Demo] automation tab blocked:', url); return { close() {}, closed: true }; }
        const opts = Object.assign({ active: false }, options || {});
        opts.setParent = true;
        return GM_openInTab(url, opts);
    }

    // Hard stop for any automation tab. Returns a cancel function.
    // The optional onTimeout callback is how a timeout gets reported back to
    // the pick-and-pack tab; without it the failure only ever existed as a
    // banner on a tab nobody was looking at.
    function startAutomationWatchdog(label, timeoutMs, onTimeout) {
        const timer = setTimeout(() => {
            console.error('[Automation] ' + label + ' timed out after ' + Math.round(timeoutMs / 1000) + 's.');
            showMsgBanner(label + ' timed out — nothing was completed on this tab. Finish it by hand, then close the tab.', false);
            if (typeof onTimeout === 'function') {
                try { onTimeout(); } catch (e) { console.error('[Automation] onTimeout handler threw:', e); }
            }
        }, timeoutMs);
        return () => clearTimeout(timer);
    }

    // Close an automation tab, handing focus back to the opener. window.close()
    // needs @grant window.close (the header has it); Firefox still refuses it
    // in some configurations, so if we are still alive a moment later, say so
    // rather than leaving a tab that looks stuck.
    function finishAutomationTab(label, delayMs) {
        console.log('[Automation] ' + label + ' — done, closing tab.');
        setTimeout(() => {
            try { window.close(); } catch (e) {}
            setTimeout(() => showMsgBanner(label + ' ✔ — done. You can close this tab.', true), 1500);
        }, typeof delayMs === 'number' ? delayMs : 600);
    }

    // Function declarations, NOT const arrows — deliberately.
    //
    // The tm_action dispatcher above reaches the manual_message branch
    // SYNCHRONOUSLY: nothing in that path awaits before it calls
    // runBuyerMessageAutomation(), whose first statement is MSG_LOG(...).
    // Top-level execution of this file has not reached this line yet at that
    // moment, so a `const` here is still in its temporal dead zone and the
    // call threw "can't access lexical declaration 'MSG_LOG' before
    // initialization", rejecting the dispatcher promise before the message
    // panel was ever touched — no paste, no send, no banner, just a console
    // error. The auto_message branch hid the bug for two days: it awaits
    // GM_getValue() first, and that yield is enough for these to initialize.
    // Function declarations hoist, so the order stops mattering.
    // ===================================================================
    // MINI API (v4.57)
    // ===================================================================
    // Mark-as-shipped and the thank-you message go through the eBay API on
    // the Mac Mini, with the tab automation as the fallback. The Mini holds
    // every eBay credential. This script holds only a session token for the
    // Mini, in Tampermonkey storage, which page scripts cannot read.
    //
    // The fallback rules differ on purpose, because the fallback repeats the
    // action:
    //   ship     anything short of a clear yes falls back to the tab. Marking
    //            shipped twice is harmless: the tab reads eBay's stepper.
    //   message  only a definite "nothing went out" falls back. When the Mini
    //            cannot tell whether eBay sent it, the card says so and no tab
    //            opens, because a second thank-you is the failure to avoid.
    const PP_TOKEN_KEY = 'ebay_pp_mini_token';
    const PP_USE_API_KEY = 'ebay_pp_use_api';
    // Set by the confirmation handler once it exists, so an API shipment
    // resolves the card through exactly the same path as a tab confirmation.
    let ppConfirmShipment = null;

    function ppConfigured() {
        return !!(USER_CONFIG.miniApi && USER_CONFIG.miniApi.enabled !== false && USER_CONFIG.miniApi.base);
    }
    function ppApiEnabled() {
        if (!ppConfigured()) return false;
        let on = true, token = '';
        try { on = !!GM_getValue(PP_USE_API_KEY, true); token = GM_getValue(PP_TOKEN_KEY, '') || ''; } catch (e) { return false; }
        return on && !!token;
    }
    function ppRequest(path, body, timeoutMs) {
        return new Promise(resolve => {
            let token = '';
            try { token = GM_getValue(PP_TOKEN_KEY, '') || ''; } catch (e) {}
            const headers = { 'Content-Type': 'application/json', 'X-Altheastix-PP': '1' };
            if (token) headers.Authorization = 'Bearer ' + token;
            try {
                GM_xmlhttpRequest({
                    method: 'POST',
                    url: USER_CONFIG.miniApi.base + path,
                    headers: headers,
                    data: JSON.stringify(body || {}),
                    timeout: timeoutMs || 90000,
                    anonymous: true,
                    onload: r => {
                        ppNoteMini(true);
                        let data = null;
                        try { data = JSON.parse(r.responseText); } catch (e) {}
                        if (r.status === 401 && path !== '/pp/login') {
                            try { GM_setValue(PP_TOKEN_KEY, ''); } catch (e) {}
                        }
                        resolve({ transport: 'ok', http: r.status, data: data });
                    },
                    onerror: () => { ppNoteMini(false, 'could not be reached'); resolve({ transport: 'error' }); },
                    ontimeout: () => { ppNoteMini(false, 'did not answer in time'); resolve({ transport: 'timeout' }); }
                });
            } catch (e) {
                resolve({ transport: 'error' });
            }
        });
    }
    function ppNoteMini(up, why) {
        const was = ppMini.down;
        if (up) {
            ppMini.down = false; ppMini.why = ''; ppMini.probeDelay = 30000;
            clearTimeout(ppMini.probeTimer); ppMini.probeTimer = null;
        } else {
            if (!was) ppMini.since = Date.now();
            ppMini.down = true; ppMini.why = why;
            ppScheduleProbe();
        }
        if (was !== ppMini.down) {
            console.log('[Mini]', ppMini.down ? `not responding (${why})` : 'back');
            Object.values(ppMini.hooks).forEach(fn => { try { fn(); } catch (e) { console.error('[Mini] hook failed:', e); } });
        }
    }
    function ppScheduleProbe() {
        if (ppMini.probeTimer) return;
        const delay = ppMini.probeDelay;
        ppMini.nextProbeAt = Date.now() + delay;
        ppMini.probeTimer = setTimeout(() => {
            ppMini.probeTimer = null;
            ppMini.probeDelay = Math.min(delay * 2, 300000);
            ppRequest('/pp/status', {}, 10000);
        }, delay);
    }
    // "Retry now": probe at once. Resolves true when the Mini answered.
    async function ppRetryMini() {
        clearTimeout(ppMini.probeTimer); ppMini.probeTimer = null; ppMini.probeDelay = 30000;
        const r = await ppRequest('/pp/status', {}, 10000);
        return r.transport === 'ok';
    }
    function ppMiniDownText() {
        const mins = Math.max(0, Math.round((Date.now() - ppMini.since) / 60000));
        const next = Math.max(0, Math.round((ppMini.nextProbeAt - Date.now()) / 1000));
        return `The Mini ${ppMini.why || 'is not responding'}` + (mins ? ` (for ${mins} min)` : '') +
            (ppMini.probeTimer ? `. Checking again in ${next < 60 ? next + 's' : Math.round(next / 60) + ' min'}.` : '.');
    }
    function ppDescribe(r) {
        if (r.transport === 'error') return 'the Mini could not be reached';
        if (r.transport === 'timeout') return 'the Mini did not answer in time';
        return (r.data && r.data.detail) || `the Mini answered ${r.http}`;
    }
    // A real dialog rather than window.prompt, which cannot mask what is
    // typed (v4.58). The password goes straight to the Mini and is never
    // stored here; only the session token the Mini returns is kept.
    function ppLogin() {
        return new Promise(resolve => {
            // Same preference the page itself reads (CONFIG.localStorageKeys.darkMode).
            const dark = (() => {
                try {
                    const v = localStorage.getItem('darkModeEnabled');
                    return v === null ? USER_CONFIG.enableDarkModeByDefault !== false : v === 'true';
                } catch (e) { return false; }
            })();
            const fg = dark ? '#eee' : '#222', bg = dark ? '#2b2b2b' : '#fff', muted = dark ? '#aaa' : '#666';
            const backdrop = document.createElement('div');
            backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483646;display:flex;align-items:center;justify-content:center;';
            const box = document.createElement('form');
            box.style.cssText = `background:${bg};color:${fg};border-radius:10px;padding:20px 22px;width:320px;max-width:calc(100vw - 32px);box-shadow:0 10px 30px rgba(0,0,0,.3);font:13px/1.4 system-ui,sans-serif;text-align:left;`;
            const title = document.createElement('div');
            title.textContent = 'Log in to the Mini';
            title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:4px;';
            const help = document.createElement('div');
            help.textContent = 'The same password that unlocks the web report figures.';
            help.style.cssText = `color:${muted};margin-bottom:12px;`;
            const input = document.createElement('input');
            input.type = 'password';
            input.autocomplete = 'current-password';
            input.placeholder = 'Password';
            input.style.cssText = `width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid ${dark ? '#555' : '#ccc'};border-radius:6px;background:${dark ? '#1e1e1e' : '#fff'};color:${fg};font-size:14px;`;
            const err = document.createElement('div');
            err.style.cssText = 'color:#d93025;min-height:18px;margin-top:6px;font-size:12px;';
            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:6px;';
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.textContent = 'Cancel';
            cancel.style.cssText = `padding:6px 12px;border-radius:6px;border:1px solid ${dark ? '#555' : '#ccc'};background:transparent;color:${fg};cursor:pointer;`;
            const ok = document.createElement('button');
            ok.type = 'submit';
            ok.textContent = 'Log in';
            ok.style.cssText = 'padding:6px 14px;border-radius:6px;border:0;background:#3665f3;color:#fff;cursor:pointer;font-weight:600;';
            actions.append(cancel, ok);
            box.append(title, help, input, err, actions);
            backdrop.appendChild(box);
            document.body.appendChild(backdrop);
            input.focus();

            const close = (result) => { backdrop.remove(); document.removeEventListener('keydown', onKey, true); resolve(result); };
            const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } };
            document.addEventListener('keydown', onKey, true);
            cancel.addEventListener('click', () => close(false));
            backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(false); });
            box.addEventListener('submit', async (e) => {
                e.preventDefault();
                const pw = input.value;
                if (!pw) { err.textContent = 'Enter the password.'; return; }
                ok.disabled = true; ok.textContent = 'Checking…'; err.textContent = '';
                const r = await ppRequest('/pp/login', { password: pw }, 20000);
                input.value = '';
                if (r.transport === 'ok' && r.http === 200 && r.data && r.data.token) {
                    GM_setValue(PP_TOKEN_KEY, r.data.token);
                    close(true);
                    return;
                }
                err.textContent = 'Could not log in: ' + ppDescribe(r);
                ok.disabled = false; ok.textContent = 'Log in';
                input.focus();
            });
        });
    }
    // Ends the session on the Mini too, so a stolen copy of the token stops
    // working. The local token is cleared whatever the Mini answers: an
    // unreachable Mini must not leave this browser looking logged in.
    async function ppLogout() {
        await ppRequest('/pp/logout', {}, 10000);
        try { GM_setValue(PP_TOKEN_KEY, ''); } catch (e) {}
    }
    // Demo mode (v5.19, Javier: "make the Mark as shipped buttons and experience work in the demo
    // page as if it was real"): ship, note and thank-you answer as the Mini API would on success,
    // after a similar pause, so the real button states, overlay, batch queue and pills all run.
    // Nothing is sent to eBay or the Mini, and no tab ever opens (openAutomationTab refuses).
    function ppDemoPause(min, max) { return new Promise(r => setTimeout(r, min + Math.random() * (max - min))); }
    async function ppShip(orderId) {
        if (PP_DEMO) { await ppDemoPause(1200, 2000); return { ok: true, status: 'shipped', demo: true }; }
        // Known down: nothing is sent, so the tab path is safe and saves a timeout per order.
        if (ppMini.down) return { ok: false, why: ppMiniDownText() + ' Using tabs.' };
        const r = await ppRequest('/pp/ship', { order_id: orderId }, 90000);
        const st = r.data && r.data.status;
        if (r.transport === 'ok' && r.http === 200 && (st === 'shipped' || st === 'already_shipped')) {
            return { ok: true, status: st };
        }
        return { ok: false, why: ppDescribe(r) };
    }
    async function ppMessage(orderId, text) {
        if (PP_DEMO) { await ppDemoPause(700, 1100); return { outcome: 'sent', demo: true }; }
        // Known down: the request is never made, so nothing went out and the tab may send it.
        if (ppMini.down) return { outcome: 'fallback', why: ppMiniDownText() + ' Using tabs.' };
        const r = await ppRequest('/pp/message', { order_id: orderId, text: text }, 90000);
        const st = r.data && r.data.status;
        // The request may have been processed: never resend through a tab.
        if (r.transport === 'timeout') return { outcome: 'unknown', why: ppDescribe(r) };
        // Refused at the door (unreachable, not logged in, bad request): nothing was sent.
        if (r.transport === 'error' || [400, 401, 403, 404].includes(r.http)) return { outcome: 'fallback', why: ppDescribe(r) };
        if (r.http === 200 && (st === 'sent' || st === 'already_sent')) return { outcome: 'sent', status: st };
        if (r.http === 200 && st === 'failed') return { outcome: 'fallback', why: ppDescribe(r) };
        return { outcome: 'unknown', why: ppDescribe(r) };
    }

    // USPS deliverability, via Google Address Validation on the Mini (v4.64).
    // Read-only and cached per order on both ends, so a re-render costs nothing.
    const ppAddressCache = new Map();
    // v5.27: the cards' checks are collected for 50ms and sent as ONE request
    // (/pp/address-batch), which the Mini runs 12 at a time: ~1.3s for 17 cards
    // instead of ~13s one by one. If the batch route fails for any reason, each
    // order falls back to the single /pp/address request, exactly as before.
    const ppAddressWaiting = new Map();   // order id -> [resolve, ...]
    let ppAddressTimer = null;
    async function ppAddressSingle(orderId) {
        const r = await ppRequest('/pp/address', { order_id: orderId }, 30000);
        return (r.transport === 'ok' && r.http === 200 && r.data) ? r.data : null;
    }
    async function ppAddressFlush() {
        ppAddressTimer = null;
        const batch = Array.from(ppAddressWaiting.keys()).slice(0, 60);
        const waiters = batch.map(id => { const w = ppAddressWaiting.get(id); ppAddressWaiting.delete(id); return [id, w]; });
        if (ppAddressWaiting.size) ppAddressTimer = setTimeout(ppAddressFlush, 0);
        const r = await ppRequest('/pp/address-batch', { order_ids: batch }, 60000);
        const results = (r.transport === 'ok' && r.http === 200 && r.data && r.data.results) ? r.data.results : null;
        await Promise.all(waiters.map(async ([id, resolvers]) => {
            const res = results ? (results[id] || null) : (ppMini.down ? null : await ppAddressSingle(id));
            // Remember every answer for this page load, errors included: eBay
            // re-renders cards often, and re-asking after an error spent a check
            // from the Mini's daily allowance each time. A reload asks again.
            if (res) ppAddressCache.set(id, res);
            resolvers.forEach(fn => fn(res));
        }));
    }
    async function ppAddress(orderId) {
        if (ppAddressCache.has(orderId)) return ppAddressCache.get(orderId);
        await ppFirstFlush;
        if (ppAddressCache.has(orderId)) return ppAddressCache.get(orderId);
        if (ppMini.down) return null; // no badge change; the card's own layout check still shows
        return new Promise(resolve => {
            if (!ppAddressWaiting.has(orderId)) ppAddressWaiting.set(orderId, []);
            ppAddressWaiting.get(orderId).push(resolve);
            if (!ppAddressTimer) ppAddressTimer = setTimeout(ppAddressFlush, 50);
        });
    }

    // Real earnings per order, from the Mini (v4.69). Cards ask for their ids;
    // the asks are batched into one request a moment later, so a page of 40
    // cards is one round trip. Answers are kept for this page load. A failed
    // request is not cached, so the next re-render asks again.
    function ppQueueEarnings(ids) {
        ids.forEach(id => { if (id && !ppEarningsCache.has(id)) ppEarningsQueue.add(id); });
        clearTimeout(ppEarningsTimer);
        ppEarningsTimer = setTimeout(ppFlushEarnings, 400);
    }
    async function ppFlushEarnings() {
        const ids = Array.from(ppEarningsQueue).filter(id => !ppEarningsCache.has(id));
        ppEarningsQueue.clear();
        if (ppMini.down) { ids.forEach(id => ppEarningsQueue.add(id)); if (ppEarningsOnUpdate) ppEarningsOnUpdate(); return; }
        for (let i = 0; i < ids.length; i += 100) {
            const batch = ids.slice(i, i + 100);
            const r = await ppRequest('/pp/earnings', { order_ids: batch }, 20000);
            // Unreachable or slow: keep the ids, the Mini-back hook asks again.
            if (r.transport !== 'ok') { ids.slice(i).forEach(id => ppEarningsQueue.add(id)); ppEarningsError = ppDescribe(r); break; }
            const d = r.http === 200 ? r.data : null;
            if (d && d.orders) {
                Object.entries(d.orders).forEach(([id, v]) => ppEarningsCache.set(id, v));
                if (d.economics) ppEconomics = d.economics;
                ppEarningsError = d.status === 'ok' ? '' : (d.detail || 'the Mini could not read eBay');
            } else {
                ppEarningsError = ppDescribe(r);
            }
        }
        if (ppEarningsOnUpdate) ppEarningsOnUpdate();
        ppFirstFlushPart('earnings');
    }
    ppMini.hooks.earnings = () => {
        if (!ppMini.down && ppEarningsQueue.size) ppFlushEarnings();
        else if (ppEarningsOnUpdate) ppEarningsOnUpdate();
    };

    async function ppNote(orderId, text) {
        if (PP_DEMO) { await ppDemoPause(250, 450); return { ok: true, demo: true }; }
        if (ppMini.down) return { ok: false, why: ppMiniDownText() + ' Using tabs.' };
        const r = await ppRequest('/pp/note', { order_id: orderId, text: text }, 60000);
        // A note replaces itself, so anything short of a clear yes goes to the tab.
        if (r.transport === 'ok' && r.http === 200 && r.data && r.data.status === 'noted') return { ok: true };
        return { ok: false, why: ppDescribe(r) };
    }

    function msgSleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
    function MSG_LOG(...args) { console.log('[Buyer-Msg]', ...args); }

    // Message payloads are stored as a MAP keyed by order id. The old shape was
    // a single {orderId, message} object: two message tabs opened close together
    // clobbered each other, and the loser silently bailed on an order-id
    // mismatch without sending anything.
    async function queueBuyerMessage(storageKey, orderId, message) {
        let store = await GM_getValue(storageKey);
        if (!store || typeof store !== 'object' || Array.isArray(store) || typeof store.orderId === 'string') store = {};
        store[orderId] = { message: message, queuedAt: Date.now() };
        await GM_setValue(storageKey, store);
    }

    // Reading and deleting used to be one operation, and the delete happened
    // BEFORE the composer was even opened. So when the "Message buyer" panel
    // failed to open, the message was already gone from storage: reloading the
    // tab found nothing queued and gave up silently. Split in two, the message
    // survives every failure that happens before the text is actually in the
    // box, which is what makes a retry — by reload or by hand — possible at all.
    // --- Order-note payloads (same map discipline as buyer messages) ---
    // NOTE_ADD_KEY used to hold ONE { orderId, note } object. That is fine when
    // a single card is shipped by hand, and quietly lossy the moment a batch
    // runs: each order writes the slot and opens its note tab, and the note tab
    // is a BACKGROUND tab, so it is throttled and slow. Order N's write lands
    // while order N-1's tab is still reading, N-1 sees the wrong orderId and
    // throws "Note data mismatch or missing" — and that error path deliberately
    // leaves the tab OPEN. Worse, a tab that did succeed cleared the whole key
    // to null, so an in-flight sibling then found nothing at all. One missing
    // note could cascade into several.
    //
    // Keyed by order id, the tabs stop competing. Kept as function declarations
    // (not const arrows) because the tm_action dispatcher can reach these
    // before this point in the file has executed — see the note above MSG_LOG.
    async function queueOrderNote(orderId, note) {
        let store = await GM_getValue(NOTE_ADD_KEY);
        // Legacy single-payload shape, still possible right after an update.
        if (!store || typeof store !== 'object' || Array.isArray(store) || typeof store.orderId === 'string') store = {};
        store[orderId] = { note: note, queuedAt: Date.now() };
        await GM_setValue(NOTE_ADD_KEY, store);
    }
    async function peekOrderNote(orderId) {
        const store = await GM_getValue(NOTE_ADD_KEY);
        if (!store || typeof store !== 'object') return null;
        if (typeof store.orderId === 'string') {
            if (store.orderId !== orderId) return null;
            return typeof store.note === 'string' ? store.note : null;
        }
        const entry = store[orderId];
        if (!entry) return null;
        return typeof entry.note === 'string' ? entry.note : null;
    }
    async function consumeOrderNote(orderId) {
        const store = await GM_getValue(NOTE_ADD_KEY);
        if (!store || typeof store !== 'object') return;
        if (typeof store.orderId === 'string') {
            if (store.orderId === orderId) await GM_setValue(NOTE_ADD_KEY, {});
            return;
        }
        delete store[orderId];
        // Drop stale entries so the map can't grow without bound.
        const cutoff = Date.now() - 6 * 60 * 60 * 1000;
        Object.keys(store).forEach(k => {
            if (!store[k] || (store[k].queuedAt || 0) < cutoff) delete store[k];
        });
        await GM_setValue(NOTE_ADD_KEY, store);
    }

    async function peekBuyerMessage(storageKey, orderId) {
        const store = await GM_getValue(storageKey);
        if (!store || typeof store !== 'object') return null;
        // Legacy single-payload shape, still possible right after an update.
        if (typeof store.orderId === 'string') {
            if (store.orderId !== orderId) return null;
            return typeof store.message === 'string' ? store.message : null;
        }
        const entry = store[orderId];
        if (!entry) return null;
        return typeof entry.message === 'string' ? entry.message : null;
    }

    // Called only once the message has landed in the composer. Past that point
    // a re-run would double-paste (and, with auto-send on, double-send), so
    // that is the correct place to give up the ability to retry.
    async function consumeBuyerMessage(storageKey, orderId) {
        const store = await GM_getValue(storageKey);
        if (!store || typeof store !== 'object') return;
        if (typeof store.orderId === 'string') {
            if (store.orderId === orderId) await GM_setValue(storageKey, {});
            return;
        }
        delete store[orderId];
        // Drop stale entries so the map can't grow without bound.
        const cutoff = Date.now() - 6 * 60 * 60 * 1000;
        Object.keys(store).forEach(k => {
            if (!store[k] || (store[k].queuedAt || 0) < cutoff) delete store[k];
        });
        await GM_setValue(storageKey, store);
    }

    // Tells the pick-and-pack tab how the message actually ended up. Without
    // this a card could read a confident green "✓ Shipped" while the buyer got
    // nothing — the same failure-that-looks-like-success the ship path had.
    // `action` matters: auto and manual messages live in DIFFERENT storage keys,
    // so a retry must reopen the same one it came from. Retrying a manual
    // message as `auto_message` would peek the thank-you draft instead and, with
    // auto-send on, quietly send the buyer a message the seller never chose.
    // `retryable` is false once the text has already been consumed — offering a
    // Retry that cannot work is worse than offering none.
    async function reportMessageResult(orderId, status, reason, opts) {
        if (!orderId) return;
        const o = opts || {};
        try {
            await GM_setValue(MESSAGE_RESULT_KEY, {
                orderId: orderId,
                status: status,
                reason: reason || '',
                // No default: an absent action must render as non-retryable
                // rather than resolving to the auto thank-you path.
                action: o.action || '',
                retryable: !!o.retryable,
                via: o.via || 'tab',
                timestamp: Date.now()
            });
        } catch (e) { console.error('[Buyer-Msg] Could not report result:', e); }
    }

    // Fixed banner at the top of the order-details tab so a failure is
    // impossible to miss (the old code only whispered into the console).
    function showMsgBanner(text, ok, fallbackText) {
        try {
            let el = document.getElementById('altheastix-msg-banner');
            if (!el) {
                el = document.createElement('div');
                el.id = 'altheastix-msg-banner';
                el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:10px 16px;' +
                    'font:600 14px/1.45 system-ui,-apple-system,sans-serif;text-align:center;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.25);';
                document.body.appendChild(el);
            }
            el.style.background = ok ? '#2e7d32' : '#c62828';
            el.textContent = text;
            if (fallbackText) {
                const pre = document.createElement('textarea');
                pre.readOnly = true;
                pre.value = fallbackText;
                pre.style.cssText = 'display:block;width:100%;max-width:760px;margin:8px auto 0;height:110px;' +
                    'font:400 12px/1.4 ui-monospace,monospace;color:#111;padding:6px;border-radius:4px;border:0;';
                el.appendChild(pre);
            }
        } catch (e) { /* banner is best-effort */ }
    }

    function getComposerDoc() {
        const iframe = document.querySelector('.ordui-m2m-panel__iframe');
        if (!iframe) return null;
        let doc = null;
        try { doc = iframe.contentDocument; } catch (e) { return null; }
        if (!doc || !doc.location) return null;
        // The iframe ships with an empty src, so about:blank means the composer
        // has not been loaded into the panel yet. Fall back to "does it hold a
        // real textarea?" in case eBay ever populates it without navigating.
        const href = doc.location.href || '';
        const blank = !href || href === 'about:blank';
        if (blank && !doc.querySelector('textarea')) return null;
        return doc;
    }

    function findComposerTextarea(doc) {
        if (!doc) return null;
        const selectors = [
            '#imageupload__sendmessage--textbox',
            'textarea#imageupload__sendmessage--textbox',
            'textarea.textbox__control[placeholder*="Send message"]',
            'textarea[name*="message"]',
            'textarea'
        ];
        for (const sel of selectors) {
            let el = null;
            try { el = doc.querySelector(sel); } catch (e) { continue; }
            // Guard the tag: the old '#textarea' selector matched ANY element
            // that happened to carry id="textarea".
            if (el && el.tagName === 'TEXTAREA') return el;
        }
        return null;
    }

    // Deliberately strict. An older locator took any button whose text merely
    // contained "send", which on an order-details page also matches
    // "Send coupon".
    //
    // v4.43 — THE AUTO-SEND BUG. eBay's composer Send button now carries a text
    // label AND an identical aria-label AND an identical title:
    //   <button id="imageupload__send--button" data-testid="message-send-button"
    //           title="Send message" aria-label="Send message"
    //           class="imageupload__sendbutton" type="button">Send message</button>
    // v4.42 glued value + textContent + aria-label into ONE string, so this
    // button read as "Send message Send message" and failed /^send( message)?$/.
    // The second pass only considered type="submit", which this button is not.
    // findComposerSendButton therefore returned null: sendComposedMessage looped
    // for 25s without ever finding a control, clicked nothing, logged no
    // "Clicking Send" line, and ended in "Could not confirm the send after 0
    // click(s)" — the draft sitting in the box the whole time. That is the exact
    // reported symptom, and it is a pure locator failure: nothing to do with
    // trusted events, realms or Tampermonkey.
    //
    // Two changes: try eBay's own stable ids first, and match each label source
    // SEPARATELY so a control that labels itself three times still matches.
    function findComposerSendButton(doc) {
        if (!doc) return null;

        // 1. eBay's own identifiers. Cheapest, most stable, and immune to
        //    whatever the visible label happens to say next month.
        const byIdentifier = [
            '#imageupload__send--button',
            'button[data-testid="message-send-button"]',
            'button.imageupload__sendbutton'
        ];
        for (const sel of byIdentifier) {
            let el = null;
            try { el = doc.querySelector(sel); } catch (e) { continue; }
            if (el) return el;
        }

        // 2. Label match, per source. Never concatenated.
        let candidates = [];
        try { candidates = Array.from(doc.querySelectorAll('button, input[type="submit"]')); } catch (e) { return null; }
        const labelsOf = b => [b.value, b.textContent, b.getAttribute('aria-label'), b.getAttribute('title')]
            .map(v => (v || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        const isSend = /^send( message)?$/i;
        const banned = /coupon|copy|resend|cancel|attach|photo|image|offer/i;
        const clean = b => {
            const labels = labelsOf(b);
            return labels.length && !labels.some(l => banned.test(l)) ? labels : null;
        };

        let btn = candidates.find(b => { const l = clean(b); return l && l.some(x => isSend.test(x)); });
        if (!btn) btn = candidates.find(b => { const l = clean(b); return b.type === 'submit' && l && l.some(x => /\bsend\b/i.test(x)); });
        return btn || null;
    }

    // No-op locator test. Builds the exact markup eBay serves today in a
    // detached document and runs the real locator against it — no eBay contact,
    // safe on any page. Run altheastixSendLocatorTest() in the console.
    function altheastixSendLocatorTest() {
        const doc = document.implementation.createHTMLDocument('locator-test');
        doc.body.innerHTML =
            '<textarea id="imageupload__sendmessage--textbox"></textarea>' +
            '<button type="button" aria-label="Attach photo" title="Attach photo"></button>' +
            '<button type="button">Send coupon</button>' +
            '<div class="imageupload__send-btn-wrapper"><button data-testid="message-send-button" ' +
            'id="imageupload__send--button" title="Send message" class="imageupload__sendbutton" ' +
            'type="button" aria-label="Send message">Send message</button></div>';
        const found = findComposerSendButton(doc);
        const ok = !!found && found.id === 'imageupload__send--button';
        console.log('[Altheastix][sendlocator] ' + (ok ? 'PASS' : 'FAIL') +
            ' — locator returned ' + (found ? '#' + (found.id || '(no id)') + ' "' +
            (found.textContent || '').trim() + '"' : 'null'));
        return ok;
    }

    // Click "Message buyer" until the composer iframe actually loads. Only
    // clicks while the panel is closed, so a retry can't toggle it shut.
    async function openMessageBuyerPanel(timeout = 20000) {
        const start = Date.now();
        const panelIsOpen = () => {
            const p = document.querySelector('.ordui-m2m-panel');
            return !!p && !p.hasAttribute('hidden');
        };
        let clicks = 0;
        let lastClick = 0;
        while (Date.now() - start < timeout) {
            const doc = getComposerDoc();
            if (doc) return doc;
            if (!panelIsOpen() && (Date.now() - lastClick) > 1500) {
                const btn = document.querySelector('div[data-action-id="MESSAGE_BUYER_PANEL"] button');
                if (btn) {
                    clicks++;
                    lastClick = Date.now();
                    MSG_LOG('Clicking "Message buyer" (attempt ' + clicks + ')');
                    btn.click();
                }
            }
            await msgSleep(250);
        }
        MSG_LOG('Gave up waiting for the message panel after ' + clicks + ' click(s).');
        return null;
    }

    // Wait for the composer document to finish loading AND settle, so the
    // page's own scripts have bound their handlers before we touch anything.
    async function waitForComposerReady(timeout = 20000) {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            const doc = getComposerDoc();
            if (doc && doc.readyState === 'complete' && findComposerTextarea(doc)) {
                await msgSleep(700);
                const settledDoc = getComposerDoc();
                const textarea = findComposerTextarea(settledDoc || doc);
                if (settledDoc && textarea) return { doc: settledDoc, textarea: textarea };
            }
            await msgSleep(200);
        }
        return null;
    }

    // Set the value through the native setter (so React's value tracker sees
    // the change) and fire a full event set. Notably this never assigns to
    // .value directly the way the old spaceSim() did — that desynced React's
    // tracker and could leave the composer believing the box was empty.
    function insertComposerText(textarea, text) {
        const doc = textarea.ownerDocument;
        const win = doc.defaultView || window;
        try { textarea.focus({ preventScroll: true }); } catch (e) {}

        // Preferred path: make the composer's OWN document generate the input.
        // execCommand runs inside that document, so the resulting input event is
        // browser-generated and native to that realm — indistinguishable from
        // typing, which is the only thing some frameworks act on. This replaces
        // nothing: the synthetic path below still runs as the fallback.
        let native = false;
        try {
            textarea.setSelectionRange(0, textarea.value.length);
            if (text === '') {
                if (doc.execCommand('delete')) native = textarea.value === '';
            } else if (doc.execCommand('insertText', false, text)) {
                native = textarea.value === text;
            }
        } catch (e) {}
        MSG_LOG('insertComposerText: ' + (native ? 'native execCommand insert' : 'synthetic fallback') +
            ' (' + text.length + ' chars)');

        if (!native) setAndTriggerInputValue(textarea, text);

        const KeyEvt = win.KeyboardEvent || KeyboardEvent;
        const InpEvt = win.InputEvent || InputEvent;
        const Evt = win.Event || Event;
        ['keydown', 'keypress', 'keyup'].forEach(type => {
            try { textarea.dispatchEvent(new KeyEvt(type, { key: 'a', code: 'KeyA', bubbles: true, cancelable: true })); } catch (e) {}
        });
        if (!native) {
            try {
                textarea.dispatchEvent(new InpEvt('input', { data: text.slice(-1) || ' ', inputType: 'insertText', bubbles: true }));
            } catch (e) {}
        }
        // Built from the composer's own Event constructor, not this script's.
        textarea.dispatchEvent(new Evt('change', { bubbles: true }));
        try {
            textarea.focus({ preventScroll: true });
            textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
        } catch (e) {}
    }

    // Activate a control that lives in another document. The pointer events are
    // built with that document's own MouseEvent constructor, and the activation
    // itself is element.click() — a NATIVE click dispatched by the engine inside
    // the target realm, which no cross-realm wrapper can mangle. The old code
    // dispatched a sandbox-built MouseEvent('click') and nothing else, which is
    // the likeliest reason the composer's Send button was clicked all day
    // without eBay ever reacting.
    //
    // mousedown/mouseup first, then click, is the order a real pointer produces.
    // Only click() activates, so this cannot double-fire the button.
    function activateForeignControl(el) {
        const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        const ME = win.MouseEvent || MouseEvent;
        ['mousedown', 'mouseup'].forEach(type => {
            try { el.dispatchEvent(new ME(type, { bubbles: true, cancelable: true, view: win })); } catch (e) {}
        });
        let clicked = false;
        try { el.click(); clicked = true; } catch (e) {}
        if (!clicked) {
            try { el.dispatchEvent(new ME('click', { bubbles: true, cancelable: true, view: win })); } catch (e) {}
        }
        return clicked;
    }

    // Click Send, then prove it went through. Retries up to 4 times and only
    // reports success on positive evidence.
    async function sendComposedMessage(doc, textarea, timeout = 25000) {
        let startHref = '';
        try { startHref = doc.location.href; } catch (e) {}
        const evidenceOfSend = () => {
            if (!textarea.isConnected) return 'composer re-rendered';
            try {
                if (doc.location.href !== startHref) return 'composer navigated';
            } catch (e) { return 'composer navigated'; }
            const panel = document.querySelector('.ordui-m2m-panel');
            if (panel && panel.hasAttribute('hidden')) return 'panel closed itself';
            let body = '';
            try { body = (doc.body && doc.body.innerText) || ''; } catch (e) {}
            if (/message (was )?sent|your message has been sent/i.test(body)) return 'confirmation text';
            if (textarea.value === '') return 'draft box cleared';
            return null;
        };

        const start = Date.now();
        let clicks = 0;
        let lastClick = 0;
        let lastNudge = 0;
        let forced = false;
        let warnedNoButton = false;
        const clickSend = (btn) => {
            clicks++;
            lastClick = Date.now();
            const native = activateForeignControl(btn);
            MSG_LOG('Clicking Send (attempt ' + clicks + ', ' +
                (native ? 'native click()' : 'synthetic MouseEvent fallback') + ')');
        };

        while (Date.now() - start < timeout) {
            // Only trust the evidence checks once we have actually clicked —
            // otherwise a routine re-render would read as a successful send.
            if (clicks > 0) {
                const why = evidenceOfSend();
                if (why) { MSG_LOG('Send confirmed (' + why + ') after ' + clicks + ' click(s).'); return true; }
            }

            const btn = findComposerSendButton(doc);
            const enabled = !!btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';

            // v4.43: silence here used to be total. If the locator matches
            // nothing the loop simply spun for 25s and reported "0 click(s)"
            // with no clue why, which is how the v4.42 regression stayed
            // invisible. Say so once, and dump what the composer does contain.
            if (!btn && !warnedNoButton && (Date.now() - start) > 2000) {
                warnedNoButton = true;
                let all = [];
                try { all = Array.from(doc.querySelectorAll('button, input[type="submit"]')); } catch (e) {}
                console.error('[Buyer-Msg] No Send control matched the locator — ' + all.length +
                    ' candidate(s) in the composer. Nothing will be clicked.');
                try {
                    console.table(all.slice(0, 40).map(b => ({
                        tag: b.tagName, type: b.type, id: b.id,
                        text: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30),
                        aria: b.getAttribute('aria-label') || '', disabled: b.disabled
                    })));
                } catch (e) {}
            }

            if (clicks === 0) {
                if (enabled) {
                    clickSend(btn);
                } else if (btn && (Date.now() - start) > 3000 && (Date.now() - lastNudge) > 2000) {
                    // Still disabled: the composer does not believe there is any
                    // text. Re-fire the input events; force the flag off only as
                    // a genuine last resort, and keep verifying afterwards.
                    lastNudge = Date.now();
                    MSG_LOG('Send button still disabled — re-triggering input events.');
                    insertComposerText(textarea, textarea.value);
                    if (!forced && (Date.now() - start) > 8000) {
                        forced = true;
                        MSG_LOG('Forcing the Send button enabled (last resort).');
                        try { btn.disabled = false; btn.removeAttribute('aria-disabled'); } catch (e) {}
                    }
                }
            } else if (enabled && textarea.isConnected && textarea.value.trim() && clicks < 3 && (Date.now() - lastClick) > 5000) {
                // A click already went out. Never re-insert text or force the
                // button here — that is how you get a duplicate message. Retry
                // only when the composer looks completely untouched: still
                // enabled, still holding the draft, 5s later.
                clickSend(btn);
            }

            await msgSleep(300);
        }
        MSG_LOG('Could not confirm the send after ' + clicks + ' click(s).');
        return false;
    }

    async function runBuyerMessageAutomation(options) {
        const storageKey = options.storageKey;
        const urlOrderId = options.orderId;
        const autoSend = !!options.autoSend;
        const label = options.label || 'Buyer-Msg';
        MSG_LOG(label + ': starting for order ' + urlOrderId + ' (autoSend=' + autoSend + ')');

        // Peek — do NOT consume. The message stays in storage until it is
        // actually in the composer, so a reload can pick it up again.
        const message = await peekBuyerMessage(storageKey, urlOrderId);
        if (message === null) {
            console.warn('[Buyer-Msg] ' + label + ': nothing queued for order ' + urlOrderId + ' — stopping.');
            // This used to be the one exit that reported nothing at all, which
            // left a retry's "Retrying…" button stuck forever. Nothing to
            // consume here, and nothing to retry — so report it as final.
            await reportMessageResult(urlOrderId, 'failed',
                'Nothing was queued for this order — send the message by hand.',
                { action: options.action, retryable: false });
            return;
        }

        // The "Empty Message" option queues an empty string on purpose: it just
        // wants the Contact-buyer pane opened so the message can be typed by hand.
        // Nothing to paste, nothing to confirm — so no green banner either.
        const hasText = message.trim() !== '';

        // One self-reload before giving up. eBay's order page sometimes renders
        // without ever wiring up the Message buyer button, and a fresh load is
        // the only thing that reliably fixes it — clicking harder does not
        // (openMessageBuyerPanel already re-clicks every 1.5s for 20s).
        // Math.max(0, …) so a hand-edited negative tm_msg_retry can't slip under
        // the bound and reload repeatedly.
        const msgRetry = MSG_RETRY_AT_LOAD;
        const retryByReload = (why) => {
            if (msgRetry >= MESSAGE_PANEL_MAX_RETRIES) return false;
            // Only worth doing unattended. On a manual message the seller is
            // sitting right there — a surprise reload plus another 20s wait is
            // worse than just telling them, and they can click again themselves.
            if (!autoSend) return false;
            // Rebuild the URL from values held since page load rather than
            // re-reading location.search, which eBay's SPA may have rewritten
            // by now. Losing tm_action to a replaceState would reload into a
            // plain order page that does nothing and reports nothing.
            // Literal base, not window.location.href: if the SPA has pushed a
            // different path, reloading it could land somewhere the script's
            // @match doesn't cover — the tab would then do nothing and report
            // nothing, which is the exact failure this release exists to kill.
            if (options.action !== 'auto_message' && options.action !== 'manual_message') return false;
            const retryUrl = new URL('https://www.ebay.com/mesh/ord/details');
            retryUrl.searchParams.set('orderid', urlOrderId);
            retryUrl.searchParams.set('tm_action', options.action);
            retryUrl.searchParams.set('tm_msg_retry', String(msgRetry + 1));
            MSG_LOG(label + ': ' + why + ' — reloading this tab to try once more (attempt ' + (msgRetry + 2) + ').');
            showMsgBanner('Composer did not open — reloading to try once more…', false);
            window.location.href = retryUrl.toString();
            return true;
        };

        const composerDoc = await openMessageBuyerPanel();
        if (!composerDoc) {
            if (retryByReload('panel never opened')) return;
            await reportMessageResult(urlOrderId, 'failed', 'The "Message buyer" panel never opened.', { action: options.action, retryable: true });
            showMsgBanner('Auto-message failed: the "Message buyer" panel never opened.' +
                (hasText ? ' Draft below — send it by hand.' : ''), false, hasText ? message : null);
            return;
        }

        const ready = await waitForComposerReady();
        if (!ready) {
            if (retryByReload('composer never finished loading')) return;
            await reportMessageResult(urlOrderId, 'failed', 'The message box never finished loading.', { action: options.action, retryable: true });
            showMsgBanner('Auto-message failed: the message box never finished loading.' +
                (hasText ? ' Draft below — send it by hand.' : ''), false, hasText ? message : null);
            return;
        }

        if (!hasText) {
            // Empty draft: leave the composer focused and untouched, say nothing.
            MSG_LOG(label + ': empty message — pane opened, nothing inserted.');
            await consumeBuyerMessage(storageKey, urlOrderId);
            try { ready.textarea.focus({ preventScroll: true }); } catch (e) {}
            return;
        }

        insertComposerText(ready.textarea, message);
        // The text has landed. Past this point a re-run would double-paste, so
        // this is where the retry window closes.
        await consumeBuyerMessage(storageKey, urlOrderId);
        MSG_LOG(label + ': draft inserted (' + message.length + ' chars).');

        if (!autoSend) {
            await reportMessageResult(urlOrderId, 'drafted', 'Draft left in the box for manual review.', { action: options.action });
            showMsgBanner('Draft inserted — review it, then click Send.', true);
            return;
        }

        const sent = await sendComposedMessage(ready.doc, ready.textarea);
        if (sent) {
            await reportMessageResult(urlOrderId, 'sent', '', { action: options.action });
            showMsgBanner('Thank-you message sent ✔ — closing this tab…', true);
            finishAutomationTab('Thank-you message sent', 2500);
        } else {
            // The draft IS in the box — this tab stays open so it can be sent by
            // hand. The card is told anyway, because during a batch nobody is
            // watching this tab and the order would otherwise read as complete.
            await reportMessageResult(urlOrderId, 'failed', 'The draft was pasted but the Send click was not confirmed. The message tab is still open — send it there.', { action: options.action, retryable: false });
            showMsgBanner('AUTO-SEND FAILED — the draft is in the box, click Send yourself. (Tab left open on purpose.)', false);
            console.error('[Buyer-Msg] ' + label + ': send could not be confirmed for order ' + urlOrderId + '. Tab left open.');
        }
    }

    // ===================================================================
    // BUYER-MESSAGE PROBE (console diagnostic, sends nothing)
    // ===================================================================
    // Run altheastixMsgProbe() in the console on any /mesh/ord/details tab.
    // It walks the exact path the auto-message automation takes — open panel,
    // find composer, find textarea, find Send, insert a draft, watch the Send
    // button's disabled flag — and reports which stage fails. It NEVER clicks
    // Send, and it clears the box afterwards.
    //
    // Background (2026-08-28): eBay migrated the composer. The panel iframe is
    // pointed at /contact/sendmsg, which now 302s to /cnt/ViewMessage. On that
    // page the Send control is <button id="imageupload__send--button"
    // data-testid="message-send-button" aria-label="Send message"
    // title="Send message" type="button">Send message</button> — it repeats its
    // own label three times (which is what broke the v4.42 locator), and it is
    // `disabled` until eBay's
    // own (asynchronous, debounced) input handler runs. Confirmed by hand:
    // insertComposerText's synthetic events DO clear that flag, but only after
    // a delay, so anything reading `disabled` synchronously reads stale state.
    //
    // altheastixMsgProbe({ testClick: true }) additionally dispatches the real
    // click sequence with fetch/XHR/sendBeacon/submit stubbed out inside the
    // composer, to see whether eBay's handler even fires on a synthetic click.
    // The stubs record and BLOCK the outgoing request, so no message is sent —
    // but that is best-effort interception of someone else's code, so it is
    // opt-in and should be run on an order you would not mind messaging.
    async function altheastixMsgProbe(opts) {
        const options = Object.assign({ testClick: false, text: 'Altheastix probe draft — not sent.' }, opts || {});
        const steps = [];
        const note = (stage, ok, detail) => {
            steps.push({ stage: stage, ok: ok, detail: detail === undefined ? '' : detail });
            console.log(`[Altheastix][msgprobe] ${ok ? 'OK  ' : 'FAIL'} ${stage}${detail ? ' — ' + detail : ''}`);
        };
        const result = { steps: steps, sent: false, clickTested: false, networkAttempts: [] };

        if (!location.pathname.startsWith('/mesh/ord/details')) {
            note('page', false, 'not an order-details page — open one first');
            return result;
        }
        note('page', true, location.pathname);

        const doc = await openMessageBuyerPanel();
        if (!doc) { note('composer panel opens', false, 'panel never produced a reachable document'); return result; }
        let composerPath = '(unreadable)';
        try { composerPath = doc.location.pathname; } catch (e) {}
        note('composer panel opens', true, 'composer document at ' + composerPath);

        const ready = await waitForComposerReady();
        if (!ready) { note('composer ready', false, 'readyState/textarea never settled'); return result; }
        note('composer ready', true);

        const textarea = ready.textarea;
        note('textarea found', true, '#' + (textarea.id || '(no id)'));

        const btnBefore = findComposerSendButton(ready.doc);
        if (!btnBefore) {
            const all = Array.from(ready.doc.querySelectorAll('button, input[type="submit"]'));
            note('Send button found', false, all.length + ' candidate control(s), none matched the locator');
            console.table(all.slice(0, 40).map(b => ({
                tag: b.tagName, type: b.type, id: b.id,
                text: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30),
                aria: b.getAttribute('aria-label') || '', disabled: b.disabled
            })));
            return result;
        }
        note('Send button found', true, '#' + (btnBefore.id || '(no id)') +
            ' aria="' + (btnBefore.getAttribute('aria-label') || '') + '" disabled=' + btnBefore.disabled);

        insertComposerText(textarea, options.text);
        note('draft inserted', textarea.value.length > 0, textarea.value.length + ' chars in the box');

        // Watch the disabled flag rather than sampling it once — eBay's handler
        // is debounced, and a single synchronous read reports stale state.
        let enabledAfterMs = null;
        const watchStart = Date.now();
        while (Date.now() - watchStart < 8000) {
            const b = findComposerSendButton(ready.doc);
            if (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') { enabledAfterMs = Date.now() - watchStart; break; }
            await msgSleep(200);
        }
        if (enabledAfterMs === null) note('Send button enables', false, 'still disabled 8s after the draft went in');
        else note('Send button enables', true, 'took ' + enabledAfterMs + 'ms');

        if (options.testClick && enabledAfterMs !== null) {
            result.clickTested = true;
            const win = ready.doc.defaultView;
            const attempts = result.networkAttempts;
            const realFetch = win.fetch;
            const realSend = win.XMLHttpRequest && win.XMLHttpRequest.prototype.send;
            const realOpen = win.XMLHttpRequest && win.XMLHttpRequest.prototype.open;
            const realBeacon = win.navigator && win.navigator.sendBeacon;
            const blockSubmit = (e) => { e.preventDefault(); e.stopImmediatePropagation(); attempts.push({ kind: 'form submit (blocked)' }); };
            try {
                win.fetch = function (input) {
                    attempts.push({ kind: 'fetch (blocked)', url: String((input && input.url) || input).slice(0, 120) });
                    return Promise.reject(new Error('altheastix probe: blocked'));
                };
                if (realOpen) win.XMLHttpRequest.prototype.open = function (m, u) { this.__probeUrl = String(u).slice(0, 120); this.__probeMethod = m; return realOpen.apply(this, arguments); };
                if (realSend) win.XMLHttpRequest.prototype.send = function () { attempts.push({ kind: 'XHR (blocked)', url: this.__probeUrl || '', method: this.__probeMethod || '' }); throw new Error('altheastix probe: blocked'); };
                if (realBeacon) win.navigator.sendBeacon = function (u) { attempts.push({ kind: 'sendBeacon (blocked)', url: String(u).slice(0, 120) }); return false; };
                win.document.addEventListener('submit', blockSubmit, true);

                activateForeignControl(findComposerSendButton(ready.doc));
                await msgSleep(2500);
            } finally {
                try { win.fetch = realFetch; } catch (e) {}
                try { if (realOpen) win.XMLHttpRequest.prototype.open = realOpen; } catch (e) {}
                try { if (realSend) win.XMLHttpRequest.prototype.send = realSend; } catch (e) {}
                try { if (realBeacon) win.navigator.sendBeacon = realBeacon; } catch (e) {}
                try { win.document.removeEventListener('submit', blockSubmit, true); } catch (e) {}
            }
            if (attempts.length) {
                note('synthetic click reaches eBay', true, attempts.length + ' outgoing request(s) intercepted and blocked');
                console.table(attempts);
            } else {
                note('synthetic click reaches eBay', false,
                    'the click fired but eBay attempted no request — its handler ignores untrusted MouseEvents');
            }
        }

        // Leave the box exactly as we found it.
        try {
            textarea.focus({ preventScroll: true });
            textarea.setSelectionRange(0, textarea.value.length);
            const cleared = ready.doc.execCommand && ready.doc.execCommand('delete');
            if (!cleared || textarea.value.length) insertComposerText(textarea, '');
        } catch (e) { try { insertComposerText(textarea, ''); } catch (e2) {} }
        note('draft cleared', textarea.value.length === 0, textarea.value.length + ' chars left');

        console.table(steps);
        const firstFail = steps.find(s => !s.ok);
        console.log('[Altheastix][msgprobe] ' + (firstFail
            ? 'FIRST FAILING STAGE → ' + firstFail.stage + ' (' + firstFail.detail + ')'
            : 'every stage passed — if a real send still fails, the fault is in the post-click evidence check.'));
        return result;
    }
    try {
        unsafeWindow.altheastixMsgProbe = altheastixMsgProbe;
        unsafeWindow.altheastixSendLocatorTest = altheastixSendLocatorTest;
    } catch (e) {
        try {
            window.altheastixMsgProbe = altheastixMsgProbe;
            window.altheastixSendLocatorTest = altheastixSendLocatorTest;
        } catch (e2) {
            console.warn('[Altheastix][msgprobe] not reachable from the page console.');
        }
    }

    // --- eBay's order progress stepper ---
    // A POSITIVE read of what eBay itself says about an order, used where the
    // ship automation previously reasoned from an absence ("no Mark as shipped
    // button, therefore shipped") and so reported a slow page, a markup change
    // or a logged-out session as a successful shipment.
    //
    // The markup, per an order that has shipped:
    //   .progress-stepper__items
    //     .progress-stepper__item
    //       .progress-stepper__icon svg > title            → "complete" | "upcoming"
    //                                     use[href]        → #icon-stepper-confirmation-24
    //                                                      | #icon-stepper-upcoming-24
    //       .progress-stepper__text h4                     → step label
    //                               p                      → a date
    //
    // The middle step is RENAMED, not merely restyled, as the order progresses:
    //
    //   not shipped   "Buyer paid" Aug 23 · "Ship by" Aug 26 (upcoming) · "Delivery"
    //   shipped       "Buyer paid" Aug 23 · "Shipped"  Aug 23 (complete) · "Delivery"
    //
    // So matching the literal word "Shipped" finds nothing at all on an
    // unshipped order — the case this function exists to detect. Anchor on the
    // "ship" prefix instead and let the icon decide the state. Note the date
    // means different things either side of that line: a DUE date when the step
    // reads "Ship by", the actual ship date once it reads "Shipped".
    //
    // Returns { status: 'shipped' | 'not-shipped' | 'unknown', date, label }.
    // 'unknown' is a real answer, not a soft failure: it means the page was not
    // what we expected, and the caller must NOT treat it as success.
    function readOrderShippedStatus(doc) {
        const d = doc || document;
        try {
            const container = d.querySelector('.progress-stepper__items');
            if (!container) return { status: 'unknown', date: null, label: null };
            const step = Array.from(container.querySelectorAll('.progress-stepper__item'))
                .find(el => /^\s*ship/i.test(el.querySelector('.progress-stepper__text h4')?.textContent || ''));
            if (!step) return { status: 'unknown', date: null, label: null };
            const label = (step.querySelector('.progress-stepper__text h4')?.textContent || '').trim() || null;
            const date = (step.querySelector('.progress-stepper__text p')?.textContent || '').trim() || null;
            // Two independent signals, either sufficient. The <title> is the
            // clearer one but is human-readable text and so the likelier of the
            // two to be localised or reworded; the <use> href is structural.
            const titleText = (step.querySelector('.progress-stepper__icon svg title')?.textContent || '')
                .trim().toLowerCase();
            const useHref = step.querySelector('.progress-stepper__icon svg use')?.getAttribute('href') || '';
            // Neither signal readable — say so rather than guessing a direction.
            if (!titleText && !useHref) return { status: 'unknown', date: date, label: label };
            const isComplete = titleText === 'complete' || /confirmation/i.test(useHref);
            return { status: isComplete ? 'shipped' : 'not-shipped', date: date, label: label };
        } catch (e) {
            console.error('[Ship] Could not read the progress stepper:', e);
            return { status: 'unknown', date: null, label: null };
        }
    }

    // Realm-aware. Every element this script drives except the message composer
    // lives in the script's OWN document, where `new Event(...)` is built from
    // the same global the page uses. The composer does not: it sits inside
    // .ordui-m2m-panel__iframe, a separate document with its own globals, and a
    // userscript runs in Tampermonkey's sandbox on top of that. An Event
    // constructed here and dispatched there is a cross-realm object; Chrome
    // tends to shrug, Firefox's Xray wrappers do not, and the page framework on
    // the far side can simply not react. So build the event with the TARGET
    // window's constructor and take the value setter off the TARGET window's
    // prototype. Same-document callers are unaffected — for them the target
    // window IS this window.
    function setAndTriggerInputValue(element, value) {
        if (!element) return;
        const win = (element.ownerDocument && element.ownerDocument.defaultView) || window;
        let valueSetter = null;
        try {
            const proto = (element.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement : win.HTMLInputElement);
            if (proto) valueSetter = Object.getOwnPropertyDescriptor(proto.prototype, 'value').set;
        } catch (e) {}
        if (!valueSetter) {
            try { valueSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set; } catch (e) {}
        }
        if (valueSetter) valueSetter.call(element, value); else element.value = value;
        const Evt = win.Event || Event;
        element.dispatchEvent(new Evt('input', { bubbles: true }));
        element.dispatchEvent(new Evt('change', { bubbles: true }));
    }

    // Two accepted shapes:
    //   waitForElement(selector, timeout)
    //   waitForElement(selector, predicate, timeout)
    // The predicate form used to be silently broken: the function was passed
    // where the timeout was expected, Number(fn) is NaN, setTimeout treats that
    // as 0, and the call resolved null on the very next tick. Any caller
    // relying on it (the shipment-confirm fallback) never actually ran.
    function waitForElement(selector, arg2, arg3) {
        const predicate = typeof arg2 === 'function' ? arg2 : null;
        const timeout = typeof arg2 === 'number' ? arg2
                      : (typeof arg3 === 'number' ? arg3 : 10000);
        return new Promise(resolve => {
            const find = () => {
                if (!predicate) return document.querySelector(selector);
                // With a predicate, scan every match — the one we want is not
                // necessarily the first.
                const all = Array.from(document.querySelectorAll(selector));
                for (const el of all) {
                    let ok = false;
                    try { ok = !!predicate(el); } catch (e) { ok = false; }
                    if (ok) return el;
                }
                return null;
            };
            const interval = setInterval(() => {
                const element = find();
                if (element) {
                    clearInterval(interval);
                    clearTimeout(timer);
                    resolve(element);
                }
            }, 100);
            const timer = setTimeout(() => {
                clearInterval(interval);
                console.error(`[waitForElement] Timed out for selector: ${selector}`);
                resolve(null);
            }, timeout);
        });
    }

    function waitForElementInDoc(doc, selector, timeout = 10000) {
        return new Promise(resolve => {
            const interval = setInterval(() => {
                const element = doc.querySelector(selector);
                if (element) {
                    clearInterval(interval);
                    clearTimeout(timer);
                    resolve(element);
                }
            }, 100);
            const timer = setTimeout(() => {
                clearInterval(interval);
                console.error(`[waitForElementInDoc] Timed out for selector: ${selector}`);
                resolve(null);
            }, timeout);
        });
    }

    function waitForAllElements(selector, timeout = 10000) {
        return new Promise(resolve => {
            const interval = setInterval(() => {
                const elements = document.querySelectorAll(selector);
                if (elements.length > 0) {
                    clearInterval(interval);
                    clearTimeout(timer);
                    resolve(elements);
                }
            }, 100);
            const timer = setTimeout(() => {
                clearInterval(interval);
                resolve([]);
            }, timeout);
        });
    }

    // Normalizes a name token written in ALL CAPS (common in eBay buyer data) to a
    // natural title-cased form so messages read as if hand-written ("GEORGE" -> "George").
    // Tokens that already contain a lowercase letter are left untouched, preserving
    // intentional casing such as "McDonald".
    function humanizeName(name) {
        if (!name) return name;
        return String(name).replace(/\S+/g, (word) => {
            if (/[a-z]/.test(word)) return word;   // already has lowercase — leave as-is
            if (!/[A-Z]/.test(word)) return word;  // nothing to re-case
            return word.toLowerCase().replace(/(^|[\s'’\-])([a-z])/g, (m, sep, ch) => sep + ch.toUpperCase());
        });
    }

    // How many stickers one unit of a listing holds, read from its title and
    // variation: "2-pack", "9 sticker pack", "pack of 3", "2x", "x2", "4 Pack".
    // Only singular vs plural matters, so an unnumbered pack counts as 2.
    // A "Pack or Single" listing is decided by the chosen variation.
    function stickersPerUnit(title, details) {
        const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
        const num = t => WORDS[t] || parseInt(t, 10) || 1;
        const variation = String(details || '').toLowerCase().replace(/quantity:\s*\d+/g, ' ');
        if (/\bsingle\b/.test(variation)) return 1;
        const fromText = text => {
            let m = text.match(/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)[\s-]*(?:x[\s-]*)?(?:(?:premium|vinyl|quality|decal|sticker)\s+)*pack\b/);
            if (m) return Math.max(2, num(m[1]));
            if ((m = text.match(/\bpack of (\d+|two|three|four|five|six|seven|eight|nine|ten)\b/))) return Math.max(2, num(m[1]));
            if ((m = text.match(/\b(\d+)x\b(?!\s*\d)/)) && +m[1] > 1) return +m[1];
            if ((m = text.match(/(?:^|[\s(])x(\d+)\b/)) && +m[1] > 1) return +m[1];
            if ((m = text.match(/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:premium|quality|vinyl|decal|die-cut)\s+)*stickers\b/)) && num(m[1]) > 1) return num(m[1]);
            // Bare "pack" (F40 "Instagram Pack", H08 "7-in pack") is a pack;
            // F65 "hike trail pack" is one sticker (data/sku-sizes.json).
            if (/\bpack\b/.test(text.replace(/\btrail pack\b/g, ''))) return 2;
            return 1;
        };
        const v = fromText(variation);
        if (v > 1) return v;
        const t = String(title || '').toLowerCase();
        if (/\bpack or single\b|\bsingle or pack\b/.test(t)) return 1;
        return fromText(t);
    }

    function applyTemplate(template, data) {
        return template.replace(/\{([A-Z0-9_]+)\}/g, (m, key) => (key in data ? data[key] : m));
    }

    // --- ADDRESS INTEGRITY VALIDATION ---
    // Checks structural soundness of US and Canadian shipping addresses.
    // Returns an array of human-readable warning strings; empty array = no issues found.
    // All other international addresses are skipped — too many valid formats to lint reliably.
    function validateAddress(lines) {
        const warnings = [];
        if (!lines || lines.length === 0) {
            warnings.push('Address is empty');
            return warnings;
        }

        // Detect country
        const isCanadian = lines.some(l => /^canada$/i.test(l.trim()));

        // Skip non-US, non-Canadian destinations
        const otherInternationalPattern = /^(united kingdom|uk|australia|germany|france|japan|mexico|italy|spain|netherlands|sweden|norway|denmark|finland|new zealand|ireland|portugal|belgium|austria|switzerland|south korea|poland|israel|philippines|singapore|hong kong|taiwan|china|colombia|argentina|chile|peru|costa rica|brazil|india)$/i;
        if (!isCanadian && lines.some(l => otherInternationalPattern.test(l.trim()))) return warnings;

        // Rule 1: minimum line count (name + street + city/province/postal = 3 minimum)
        if (lines.length < 3) {
            warnings.push('Address looks incomplete — fewer than 3 lines');
            return warnings; // further checks would be noise
        }

        // Rule 2: name line should have at least two characters and not be purely numeric
        const nameLine = lines[0].trim();
        if (nameLine.length < 2) {
            warnings.push('Buyer name is missing or too short');
        } else if (/^\d+$/.test(nameLine)) {
            warnings.push('Buyer name line appears to be a number');
        }

        // Rule 3: street line (line index 1) should start with a digit OR be a PO Box
        const streetLine = lines[1].trim();
        const isPOBox = /^p\.?o\.?\s*box\b/i.test(streetLine);
        // Wisconsin and northern Illinois use grid numbers that start with a
        // direction letter: "W140S7748 Main St", "N52 W16632 Oak Ln" (v4.66).
        const isGridNumber = /^[NSEW]\d+\s?[NSEW]?\d*\b/i.test(streetLine);
        if (!isPOBox && !isGridNumber && !/^\d/.test(streetLine)) {
            warnings.push('Street line doesn\'t start with a house/building number');
        }

        // Rule 3b: any line after the name that is purely digits is a standalone street
        // number — almost always means eBay split the number from the street name,
        // producing a duplicate (e.g. "416577" on one line, "416577 flying bridge" on the next).
        const bareNumberLine = lines.slice(1).find(l => /^\d+$/.test(l.trim()));
        if (bareNumberLine) {
            warnings.push(`"${bareNumberLine.trim()}" is a number on its own line — street number may be duplicated`);
        }

        if (isCanadian) {
            // Rule 4 (CA): look for a "City Province A1A 1A1" line.
            // Canadian postal codes follow the pattern: letter-digit-letter space digit-letter-digit.
            const cszPattern = /^(.+?)\s+([A-Z]{2})\s+([A-Z]\d[A-Z]\s?\d[A-Z]\d)$/i;
            const cszLine = lines.find(l => cszPattern.test(l.trim()));

            if (!cszLine) {
                warnings.push('No city/province/postal code line found (expected: "City ON A1A 1A1")');
            } else {
                const match = cszLine.trim().match(cszPattern);
                if (match) {
                    // Rule 5 (CA): validate province/territory abbreviation
                    const VALID_CA_PROVINCES = new Set([
                        'AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT'
                    ]);
                    const province = match[2].toUpperCase();
                    if (!VALID_CA_PROVINCES.has(province)) {
                        warnings.push(`Unrecognized Canadian province/territory code: "${province}"`);
                    }
                }
            }
        } else {
            // Rule 4 (US): look for a "City ST 12345" line.
            // eBay omits the comma between city and state, so the comma is optional here.
            const cszPattern = /^(.+?)(?:,)?\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i;
            const cszLine = lines.find(l => cszPattern.test(l.trim()));

            if (!cszLine) {
                warnings.push('No city/state/ZIP line found (expected: "City ST 12345")');
            } else {
                const match = cszLine.trim().match(cszPattern);
                if (match) {
                    // Rule 5 (US): validate state/territory abbreviation
                    const VALID_US_STATES = new Set([
                        'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA',
                        'HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
                        'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
                        'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC',
                        'SD','TN','TX','UT','VT','VA','WA','WV','WI','WY',
                        'DC','PR','GU','VI','AS','MP','AA','AE','AP'
                    ]);
                    const stateCode = match[2].toUpperCase();
                    if (!VALID_US_STATES.has(stateCode)) {
                        warnings.push(`Unrecognized state/territory code: "${stateCode}"`);
                    }
                }
            }
        }

        return warnings;
    }
    // --- END ADDRESS INTEGRITY VALIDATION ---

    // --- UNIT-LINE NORMALISER (v4.63) ---
    // The three corrections Javier makes by hand, as a proposal he applies with
    // one click (the card's "Fix" link), never silently:
    //   1. a designator glued to its number:      "Apt98"            -> "Apt 98"
    //   2. the unit on the street line:            "12 Main St Apt 98" -> "12 Main St" / "Apt 98"
    //   3. the same unit or line typed twice:      "Apt 98" twice      -> once
    // When one of those applies, the unit is also written in one style ("apt 3b" -> "Apt. 3B",
    // v5.18). Nothing else is touched, and an address needing no fix is never re-cased,
    // so a correct address is never "fixed" into a different one. US and Canada
    // only, and only lines between the name and the City/State/ZIP line.
    const ADDR_UNIT_RE = /(^|[\s,])(apartment|apt|unit|suite|ste|building|bldg|floor|fl|room|rm|lot|space|spc|trlr)(\.?)(\s*)(#?)(\s*)(\d[\w-]*|[A-Za-z]\d*)(?![\w])/gi;
    const ADDR_HASH_RE = /(^|[\s,])#\s*(\d[\w-]*)(?![\w])/g;
    const ADDR_CSZ_RE = [
        /^(.+?)(?:,)?\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i,
        /^(.+?)\s+([A-Z]{2})\s+([A-Z]\d[A-Z]\s?\d[A-Z]\d)$/i
    ];
    const ADDR_UNIT_CANON = { apartment: 'apt', suite: 'ste', building: 'bldg', floor: 'fl', room: 'rm', space: 'spc' };
    // How a unit is written once Fix runs (v5.18, Javier: "apt 3b" -> "Apt. 3B"). Abbreviations get
    // a capital and a dot, whole words a capital only, and the unit number is upper-cased.
    const ADDR_UNIT_PRETTY = { apt: 'Apt.', ste: 'Ste.', bldg: 'Bldg.', fl: 'Fl.', rm: 'Rm.', spc: 'Spc.', trlr: 'Trlr.',
        apartment: 'Apartment', suite: 'Suite', building: 'Building', floor: 'Floor', room: 'Room', space: 'Space', unit: 'Unit', lot: 'Lot' };
    function addrEsc(s) {
        return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    }
    function normalizeAddressUnits(lines) {
        const changes = [];
        if (!Array.isArray(lines) || lines.length < 3) return { lines: lines || [], changes };
        const csz = lines.findIndex((l, i) => i > 0 && ADDR_CSZ_RE.some(re => re.test(l.trim())));
        if (csz < 2) return { lines, changes };

        const streets = [];   // { text, raw }
        const units = [];     // { text, key, value }
        const keyOf = (des, value) => `${ADDR_UNIT_CANON[des.toLowerCase()] || des.toLowerCase()}|${value.toUpperCase()}`;
        const sameLine = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
        const addUnit = (text, key, value, pretty) => {
            const dup = units.find(u => u.key === key || ((u.key.startsWith('#|') || key.startsWith('#|')) && u.value.toUpperCase() === value.toUpperCase()));
            if (dup) {
                // "#98" and "Apt 98" together: keep the one that says what it is.
                if (dup.key.startsWith('#|') && !key.startsWith('#|')) {
                    changes.push(`Removed duplicate "${dup.text}"`);
                    Object.assign(dup, { text, key, value, pretty });
                } else {
                    changes.push(`Removed duplicate "${text}"`);
                }
                return;
            }
            units.push({ text, key, value, pretty });
        };

        for (const raw of lines.slice(1, csz)) {
            const line = raw.replace(/\s+/g, ' ').trim();
            const found = [];
            let rest = line.replace(ADDR_UNIT_RE, (m, lead, des, dot, sp1, hash, sp2, value) => {
                // Keep what the buyer typed; only add the missing space after the designator.
                const glued = !sp1 && (hash || /^\d/.test(value));
                const text = `${des}${dot}${glued || sp1 ? ' ' : ''}${hash}${hash && sp2 ? ' ' : ''}${value}`;
                if (glued) changes.push(`"${des}${dot}${hash}${value}" → "${text}"`);
                const pretty = `${ADDR_UNIT_PRETTY[des.toLowerCase()] || des} ${hash}${value.toUpperCase()}`;
                found.push({ text, pretty, key: keyOf(des, value), value });
                return lead;
            });
            rest = rest.replace(ADDR_HASH_RE, (m, lead, value) => {
                found.push({ text: m.trim().replace(/^,\s*/, ''), pretty: `#${value.toUpperCase()}`, key: `#|${value.toUpperCase()}`, value });
                return lead;
            });
            rest = rest.replace(/[\s,]+$/, '').replace(/^[\s,]+/, '').replace(/\s{2,}/g, ' ');

            if (rest && found.length) found.forEach(u => changes.push(`Moved "${u.text}" to its own line`));
            if (rest) {
                // A bare number repeating a unit or a street number, or a whole line typed twice.
                const bare = /^\d+$/.test(rest);
                if (bare && (units.some(u => u.value === rest) || found.some(u => u.value === rest))) {
                    changes.push(`Removed "${rest}", which repeats the unit number`);
                } else if (bare && streets.some(st => st.text.split(' ')[0] === rest && st.text !== rest)) {
                    changes.push(`Removed "${rest}", which repeats the street number`);
                } else if (streets.some(st => sameLine(st.text) === sameLine(rest))) {
                    changes.push(`Removed duplicate line "${rest}"`);
                } else {
                    streets.push({ text: rest });
                }
            }
            found.forEach(u => addUnit(u.text, u.key, u.value, u.pretty));
        }
        // A bare number seen BEFORE its street line ("416577" then "416577 Flying Bridge").
        for (let i = streets.length - 1; i >= 0; i--) {
            const t = streets[i].text;
            if (/^\d+$/.test(t) && streets.some(st => st !== streets[i] && st.text.split(' ')[0] === t)) {
                changes.push(`Removed "${t}", which repeats the street number`);
                streets.splice(i, 1);
            }
        }
        if (!changes.length) return { lines, changes };
        // Capitalisation rides along with a real fix, never on its own: a correct "Apt 3" must not
        // turn every card into a fixable one.
        units.forEach(u => { if (u.pretty && u.pretty !== u.text) changes.push(`"${u.text}" → "${u.pretty}"`); });
        return {
            lines: [lines[0], ...streets.map(s => s.text), ...units.map(u => u.pretty || u.text), ...lines.slice(csz)],
            changes
        };
    }
    // --- END UNIT-LINE NORMALISER ---

    // --- CUSTOM ENVELOPE FEATURE ---
    // Parses a free-form address block into structured fields.
    // Handles name, street, apt/unit/suite/extra line, city+state+zip, and country.
    function parseAddressBlock(text) {
        const result = { name: '', street: '', line2: '', cityStateZip: '', country: '' };
        if (!text || !text.trim()) return result;

        // Split into non-empty lines, trimming each
        const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        if (lines.length === 0) return result;

        // Known country names / codes (common destinations)
        const countryPatterns = /^(united states|usa|us|canada|ca|mexico|mx|united kingdom|uk|australia|au|germany|de|france|fr|japan|jp|brazil|br|india|in|italy|it|spain|es|netherlands|nl|sweden|se|norway|no|denmark|dk|finland|fi|new zealand|nz|ireland|ie|portugal|pt|belgium|be|austria|at|switzerland|ch|south korea|kr|poland|pl|czech republic|cz|israel|il|puerto rico|pr|philippines|ph|singapore|sg|hong kong|hk|taiwan|tw|china|cn|colombia|co|argentina|ar|chile|cl|peru|pe|costa rica|cr)$/i;

        // City + State + ZIP pattern (US-style: "City, ST 12345" or "City, ST 12345-6789")
        const cityStateZipPattern = /^(.+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i;

        // Secondary address line indicators
        const line2Pattern = /^(apt\.?|apartment|unit|suite|ste\.?|bldg\.?|building|floor|fl\.?|room|rm\.?|lot|front\s*door|back\s*door|side\s*door|gate|door|c\/?o\b|attn:?)/i;

        // Detect which line is the city/state/zip
        let cszIndex = -1;
        for (let i = 0; i < lines.length; i++) {
            if (cityStateZipPattern.test(lines[i])) { cszIndex = i; break; }
        }

        // Detect country line (usually last)
        let countryIndex = -1;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (countryPatterns.test(lines[i])) { countryIndex = i; break; }
        }

        // If no city/state/zip pattern found, try a looser heuristic:
        // a line with a comma followed by 2-letter code (state/province) near the end
        if (cszIndex === -1) {
            const looseCSZ = /^(.+),\s*([A-Z]{2})\b/i;
            for (let i = lines.length - 1; i >= 1; i--) {
                if (i === countryIndex) continue;
                if (looseCSZ.test(lines[i])) { cszIndex = i; break; }
            }
        }

        // Assign fields based on detected landmarks
        // Line 0 is always the name
        result.name = lines[0] || '';

        if (cszIndex > 0) {
            // Everything between name and csz is address lines
            const addressLines = lines.slice(1, cszIndex);
            if (addressLines.length >= 2) {
                result.street = addressLines[0];
                result.line2 = addressLines.slice(1).join(', ');
            } else if (addressLines.length === 1) {
                result.street = addressLines[0];
            }
            result.cityStateZip = lines[cszIndex];
        } else {
            // No csz detected — assign by position heuristics
            if (lines.length >= 2) result.street = lines[1];
            if (lines.length >= 3) {
                // Check if line 2 looks like a secondary line
                const remaining = lines.slice(2, countryIndex > 0 ? countryIndex : undefined);
                if (remaining.length >= 2) {
                    // Check if first remaining is apt-like
                    if (line2Pattern.test(remaining[0])) {
                        result.line2 = remaining[0];
                        result.cityStateZip = remaining.slice(1).join(', ');
                    } else {
                        result.street = lines[1];
                        result.line2 = remaining[0];
                        result.cityStateZip = remaining.slice(1).join(', ');
                    }
                } else if (remaining.length === 1) {
                    if (line2Pattern.test(remaining[0])) {
                        result.line2 = remaining[0];
                    } else {
                        result.cityStateZip = remaining[0];
                    }
                }
            }
        }

        if (countryIndex > 0) {
            result.country = lines[countryIndex];
        }

        return result;
    }
    // --- END CUSTOM ENVELOPE FEATURE (utility) ---
})();
