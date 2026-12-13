# Biglup Labs website

A complete, dependency-free static website in US English and Taiwan Traditional Chinese. The checked-in HTML, CSS, JavaScript and artwork are the finished site: no framework, package manager, CDN, build step, analytics or external font requests.

## Preview

Open `index.html` directly in a browser. It redirects using the saved `biglup-lang` preference, then browser language and Taiwan timezone; the existing no-JavaScript redirect goes to Traditional Chinese. Open `en/index.html` or `zh-TW/index.html` to preview a language directly. All asset and page links are relative, so the same files work under a static host's subdirectory. The language switch preserves the current section. Localized 404 navigation returns to the continuous content page.

For an HTTP preview, run from this folder:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8000/`. This is an optional local preview; opening the files works without a server. The plain Python server does not automatically serve our 404 document for missing routes.

## Files and editing

- `index.html`: language redirect and fallback choice; `404.html`: bilingual missing-page fallback.
- `en/index.html`, `zh-TW/index.html`: one continuous content page per language, with hero, Open source, Services, Clients, Technologies, Internship, About and Contact. Each language also has `404.html`; there are six HTML documents total.
- `site-config.js`: the authoritative editable company details, release status and internship terms.
- `assets/styles.css`: responsive visual design and typography.
- `assets/site.js`: config hydration, keyboard-accessible menu and code tabs, active-section navigation, hash-preserving language switches, scroll reveals and canvas artwork.
- `assets/code/`: verbatim BIP39 excerpts and license/attribution files.
- `assets/signer/`: optimized copies of the owner’s Cardano SeedSigner screen captures and license.
- `assets/artifacts.json`: authoring provenance, source line ranges, localized captions/alt text and checksums. The renderer reads copied assets here; it does not require the original repositories.
- `assets/network-still.webp`: local static artwork for reduced motion and no JavaScript.
- `assets/biglup-logo.png`, `favicon.*`: derived from the supplied company logo.
- `scripts/`: optional local authoring and verification utilities. None run on the public site.

Changing facts live in `site-config.js`. The browser applies config values to marked elements; the HTML also contains the same values so the site works without JavaScript and search engines see complete content. After a config edit, refresh those committed HTML snapshots with:

```sh
python3 scripts/render-pages.py
python3 scripts/verify.py
```

This is a maintenance convenience, not a required build for serving or deploying the delivered files. Edit shared copy and page structures in `scripts/render-pages.py`, then run it; direct HTML edits are possible but will be replaced by the utility. The renderer and link checker use only Python's standard library. The site itself uses no Python.

## Owner confirmations before launch

**Confirm the mailbox still works before launch:** `team@biglup.io`. No test email has been sent.

Review these values in `site-config.js`:

- Company/legal name, Taipei location, the approved bilingual `address`, founder, registration number `90027698`, and registration date (October 27, 2022).
- Organization and founder GitHub URLs; current `cardanoCRelease` and `releaseNote`; ecosystem list.
- `publicUrl`: `https://biglup.io/`, including a trailing slash and any hosting subdirectory. It supplies sitemap URLs and the base for home links in the host’s 404 fallback.
- Internship `paid` (yes/no), `amount`, `currency` (`TWD`), `duration`, `hoursPerWeek`, and `nextIntake`. The undecided fields are explicitly `null`.
- Internship status (first intake opening), capacity (one or two), eligibility, format, working language, and both language versions of `terms`.

The six structured term fields are an owner checklist, not an automatic offer. Until confirmed, the published `internship.terms` explicitly says compensation, duration, weekly hours and intake are undecided and will be agreed individually in line with Taiwan labor law. When confirming terms, update the bilingual `terms` text and structured fields together, and set `confirmed` to `true` after review, then refresh the HTML. Use currency codes and month names; do not publish unconfirmed amounts or dates.

The authorized clients are Input Output (IOG) and Exodus, using only the descriptions supplied in Revision 2. Client details and technology lists are maintained in `site-config.js`. Only the approved street-level address is shown: “Section 4, Ren'ai Rd., Xinyi Dist., Taipei 11049, Taiwan” / “11049 台北市信義區仁愛路四段”. No building number, map embed, testimonials or unsupported audit claims are included. Research and proofs of concept are labeled accordingly, and cardano-c 2.0 is described as a release candidate.

## Design and behavior

The original logo uses green-tinted white (`#FCFFFB`) and charcoal. The design extends that subtle tint into a single pale celadon family on black. Original procedural filament geometry, sparse network edges and vertical sampling lines accompany the large translucent headline. No reference artwork was reused. Below the hero, full-width bands, library/code columns, signer galleries and compact lists vary the layout. Seven numbered section openings use h2 headings; nested content uses h3 headings and h4 card titles where needed. Technology groups render their configured items as chips. About includes location, the approved address, remote collaboration details and an original Taiwan SVG marking Taipei.

The canvas caches its dense filament geometry, caps device pixel ratio at 1.5 and animates lightweight layers with `requestAnimationFrame`. It pauses when off-screen, when the tab is hidden, or when its visible pause button is pressed. Reduced-motion preference selects the static still; no-JavaScript visitors also get the still and a fully expanded mobile navigation. Dark is the intentional theme for both OS preferences. Chinese uses native system fallbacks, including `Noto Sans CJK TC` when available.

The sticky navigation highlights the current section with `aria-current="true"` and updates the URL with `history.replaceState`, without adding scrolling history entries. Native anchors work without JavaScript; smooth scrolling turns off for reduced motion. The menu collapses at 1280 px and closes after a link is selected. Both language controls preserve the hash, including links to library subsections. A small back-to-top control returns to the hero. Below-fold images are lazy-loaded with explicit dimensions.

`python3 scripts/make-still.py` is an optional artwork-authoring tool using CairoSVG and Pillow, already available in the authoring environment. It is not needed for deployment or routine content edits. Keep its geometry in sync with `assets/site.js` if changing the artwork.

## Verification

```sh
python3 scripts/verify.py
python3 scripts/check-site.py
node --check assets/site.js
node --check site-config.js
node scripts/check-behavior.cjs
node scripts/check-code-tabs.cjs
node scripts/check-navigation.cjs
```

Both Python validators enforce exactly one content page per language, all eight section IDs, nested headings, approved address placement, the 404 recovery links, and also check artifact provenance and checksums, verbatim highlighted excerpts, accessible tab relationships, no-JavaScript defaults, localized screenshots and section numbering. The code-tab harness checks click/keyboard switching and root language routing. The link checker verifies local paths, anchor targets, language-switch round trips, config keys, language metadata, forbidden copy and local-only loading references. It never visits external links. The navigation harness covers active sections, hash and language synchronization, direct subsection links, Back/Forward events, menu closing, resize and file/history fallbacks. The behavioral harness covers menu actions, config hydration, pause/resume, visibility and reduced motion; it is not a substitute for a real browser.

Only a reviewer in a working browser environment should run `python3 scripts/screenshots.py`; do not attempt it in this sandbox. The screenshot script uses installed `google-chrome --headless --disable-gpu --screenshot` at 1440×900 and 390×844 for every page. Outputs and diagnostics go to `_screenshots/`. Use `--home-only --label iteration-1` and `--home-only --label iteration-2` for successive homepage reviews.

**Environment limitation:** Chrome currently aborts before loading a page because the execution sandbox denies a required socket operation. No browser screenshots or 60 fps measurement could be produced here. See `HANDOFF.md` and `_screenshots/browser-final.json`. Actual browser review at 360, 390, 768, 1024 and 1440 px, keyboard navigation, no-JavaScript and reduced-motion checks remain required before launch. The artwork preview PNGs and `home-composition-study.png` are design renders, not webpage screenshots or validation of the browser’s layout.

## Deploying later

Nothing has been deployed or pushed. Upload only the runtime files. Do not publish `_original/`, `_reference/`, `_screenshots/`, scripts, logs, the brief or handoff material. `robots.txt` is not an access-control mechanism.

For convenience, this optional packaging command copies the already-finished static files into `_publish/`:

```sh
python3 scripts/package.py
```

An allowlisted `biglup-static.zip` is also included; recreate it with `python3 scripts/package-site.py`. Both use `scripts/public-files.py` as the public-file allowlist. The folder utility recreates `_publish/`, removing stale pages; the ZIP is recreated with the same 27 files. Neither packaging utility compiles or deploys anything. The packages include the code excerpts, signer images and their licenses; authoring-only `assets/artifacts.json` is excluded. You can also copy the following by hand (excluding `assets/artifacts.json`): `index.html`, `404.html`, `en/`, `zh-TW/`, `assets/`, `site-config.js`, `favicon.ico`, `favicon.png`, `sitemap.xml`, `robots.txt`, `.nojekyll`.

### GitHub Pages

Put the contents of `_publish/` in the root of a dedicated Pages repository (or its configured `docs/` folder). Configure Pages to serve that branch and folder, without a framework build. `.nojekyll` is included. For `biglup.io`, configure the custom domain and DNS separately; a `CNAME` is intentionally not included. For a repository subpath or a different domain, edit `publicUrl` in `site-config.js` and run the optional HTML refresh utility before publishing. The root `404.html` is the host fallback; localized 404 files are also directly available. The root 404 is self-contained, so its styling also works at nested missing URLs. Its script derives the hosting base from `publicUrl` for home links on HTTP; direct file links remain relative. For no-JavaScript visitors at arbitrary nested missing URLs, configure the host to serve or redirect to the actual `/404.html` path (including any hosting base path).

### Cloudflare Pages

Create a static Pages deployment and upload the contents of `_publish/` using the host's static-file upload flow. No framework preset or build command is needed. The output directory is the folder containing `index.html`; include the root `404.html` for static missing-route handling. Configure the custom domain separately and verify its missing-route behavior. Do not add an SPA catch-all redirect.

Deployment instructions describe the static-file requirements; provider dashboard labels and external link availability were not checked because the brief prohibits outside-service calls.

## Revision 3 artifacts

The generator reads `assets/artifacts.json` and the copied excerpts in `assets/code/`. It emits the syntax highlighting directly into HTML. The lossless signer screens are in `assets/signer/`; the relationship diagram is inline SVG authored in `scripts/render-pages.py`. See `HANDOFF.md` for exact source paths and line ranges. No owner repository is required to regenerate or serve the site.

After editing components, run both existing Python validators and `node --check assets/site.js`. Both validators include `scripts/check-revision3.py` and `scripts/check-revision4.py`; use `node scripts/check-code-tabs.cjs` for tab keyboard behavior and language detection. Run `python3 scripts/package.py` and `python3 scripts/package-site.py` to refresh the local upload folder and ZIP. These package the new images, code excerpts and license notices without deploying anything.

BRIEF-4.md prohibits browser screenshots in this sandbox; none were attempted. Browser layout and visual acceptance remain for the reviewer.
