# Biglup Labs website

A dependency-free static website in US English and Taiwan Traditional Chinese. The checked-in HTML, CSS, JavaScript and images are the finished site: no framework, package manager, CDN, web fonts, analytics or external requests at load.

## Preview

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/`. The root `index.html` redirects using the saved `biglup-lang` preference, then the browser language and the Taiwan time zone; without JavaScript it goes to Traditional Chinese. `en/index.html` and `zh-TW/index.html` can be opened directly.

## Files

- `index.html`: language redirect and chooser. `404.html`: self-contained host fallback (inline CSS).
- `en/index.html`, `zh-TW/index.html`: one page per language. Sections: Open source, Services, Clients, Technologies, Grants, Internship, About, Contact. Each language also has a `404.html`.
- `en/learn/`, `zh-TW/learn/`: the Learn course. `index.html` is the syllabus, each chapter is one page with the same name in both languages, and `glossary.html` and `reading.html` are shared pages.
- `site-config.js`: company facts in both languages (address, registration, clients, technologies, grants, internship details). The pages do not load it; it is the input for the renderer.
- `assets/styles.css`: layout and typography. One spacing scale (8 to 128 px), one type scale, a 12-column grid.
- `assets/site.js`: mobile menu, code tabs, active-section highlighting, hash-preserving language switch, language memory and the hero canvas animation (paused off-screen, on request and for reduced motion).
- `assets/learn.css`, `assets/learn/core.js`, `assets/learn/<part>.js`: course styles, the course runtime (widget registry, check questions, reading marks kept in local storage under `biglup-learn-progress`) and the simulators of each course part.
- `assets/code/`: verbatim excerpts from the send-lovelace examples in cardano-c, cometa.py and cometa.js, with license and notice.
- `assets/signer/`: screen captures from Cardano SeedSigner, with license.
- `assets/artifacts.json`: source paths, line ranges and checksums for the excerpts and screen captures.
- `assets/network-still.webp`: still image for reduced motion and no JavaScript.

## Editing

Change facts in `site-config.js`; page copy lives in the renderer next to its translation, so both languages change together. Then regenerate and check:

```sh
python3 scripts/render-pages.py
python3 scripts/check-site.py
```

The authoring scripts are kept outside the public repository (`scripts/` is ignored).
