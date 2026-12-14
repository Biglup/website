'use strict';
/* Learn course runtime: the widget registry and its helpers, the check yourself block, reading
   marks, the course menu and keyboard access to wide diagrams. Part scripts (assets/learn/<part>.js) load after this
   file and register their widgets through window.BiglupLearn. No dependencies and no network requests. */
(() => {
  const progressKey = 'biglup-learn-progress';

  /**
   * Create a widget registry. A widget is a setup function that wires up one element marked
   * with data-widget="<name>". A mounted element gets the class "ready", which swaps its static
   * example for its controls.
   * @returns {{register: function(string, function(Element): void): void, names: function(): string[],
   *   mount: function(ParentNode, function(string, Error): void=): number}}
   */
  function createRegistry() {
    const widgets = new Map();
    return {
      /**
       * Add a widget under a name that is not taken yet.
       * @param {string} name The data-widget value.
       * @param {function(Element): void} setup
       */
      register(name, setup) {
        if (typeof setup !== 'function') throw new TypeError('Widget "' + name + '" needs a setup function');
        if (widgets.has(name)) throw new Error('Widget "' + name + '" is already registered');
        widgets.set(name, setup);
      },
      /**
       * The registered names, in registration order.
       * @returns {string[]}
       */
      names: () => [...widgets.keys()],
      /**
       * Set up every registered widget found under a root that is not running yet. A widget
       * whose setup throws keeps its static example.
       * @param {ParentNode} root
       * @param {function(string, Error): void} [report] Called with the name and error of a failed setup.
       * @returns {number} The number of widgets mounted.
       */
      mount(root, report = () => {}) {
        let mounted = 0;
        for (const box of root.querySelectorAll('[data-widget]')) {
          const setup = widgets.get(box.dataset.widget);
          if (!setup || box.classList.contains('ready')) continue;
          try {
            setup(box);
            box.classList.add('ready');
            mounted++;
          } catch (error) {
            report(box.dataset.widget, error);
          }
        }
        return mounted;
      }
    };
  }

  /**
   * Score a check yourself block.
   * @param {Array<boolean|null>} answers One entry per question: true when the chosen option is
   *   correct, false when it is wrong, null when nothing is chosen yet.
   * @returns {{total: number, answered: number, correct: number}}
   */
  function scoreAnswers(answers) {
    return {
      total: answers.length,
      answered: answers.filter(answer => answer !== null).length,
      correct: answers.filter(answer => answer === true).length
    };
  }

  /**
   * Read the stored reading marks. Anything that is not a list of known chapter slugs is dropped.
   * @param {string|null} raw The stored value.
   * @param {string[]} known The chapter slugs of the course, in order.
   * @returns {string[]} The chapters marked as read, in course order.
   */
  function parseProgress(raw, known) {
    let stored = [];
    try { stored = JSON.parse(raw || '[]'); } catch (_) { stored = []; }
    if (!Array.isArray(stored)) return [];
    return known.filter(slug => stored.includes(slug));
  }

  /**
   * Mark a chapter as read, or remove its mark.
   * @param {string[]} read The chapters marked as read.
   * @param {string} slug The chapter to toggle.
   * @returns {string[]} A new list.
   */
  function toggleProgress(read, slug) {
    return read.includes(slug) ? read.filter(item => item !== slug) : [...read, slug];
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {createRegistry, scoreAnswers, parseProgress, toggleProgress};
  }
  if (typeof document === 'undefined') return;

  /**
   * Pick the string for the page language.
   * @param {string} en
   * @param {string} zh
   * @returns {string}
   */
  const t = (en, zh) => document.documentElement.lang === 'en' ? en : zh;

  /**
   * Find a widget button by its data-action, for example to disable it.
   * @param {Element} box The widget element.
   * @param {string} name
   * @returns {HTMLButtonElement}
   */
  const control = (box, name) => box.querySelector('[data-action="' + name + '"]');

  /**
   * Run a handler when the widget button with the given data-action is pressed.
   * @param {Element} box The widget element.
   * @param {string} name
   * @param {function(): void} handler
   */
  function action(box, name, handler) {
    control(box, name).addEventListener('click', handler);
  }

  /**
   * Find the element a widget writes to by its data-output name: a status line, a readout, a
   * trace or an empty container.
   * @param {Element} box
   * @param {string} name
   * @returns {HTMLElement}
   */
  const output = (box, name) => box.querySelector('[data-output="' + name + '"]');

  /**
   * Write a message to a status line or a readout.
   * @param {Element} box
   * @param {string} name The data-output name.
   * @param {string} message
   * @param {string} [kind] "warn" for a rejection or failure, "success" for an acceptance.
   */
  function say(box, name, message, kind = '') {
    const line = output(box, name);
    line.textContent = message;
    if (kind) line.dataset.kind = kind; else delete line.dataset.kind;
  }

  /**
   * Replace the steps of a trace list.
   * @param {Element} box
   * @param {string} name The data-output name.
   * @param {Array<{text: string, kind: (string|undefined)}>} steps The kind is "warn", "success" or absent.
   */
  function trace(box, name, steps) {
    const list = output(box, name);
    list.replaceChildren();
    for (const step of steps) {
      const item = document.createElement('li');
      item.textContent = step.text;
      if (step.kind) item.dataset.kind = step.kind;
      list.append(item);
    }
  }

  /**
   * Set the text of an element inside a widget.
   * @param {Element} box
   * @param {string} selector
   * @param {string} message
   */
  function text(box, selector, message) {
    box.querySelector(selector).textContent = message;
  }

  /**
   * Find a form control inside a widget by its name.
   * @param {Element} box
   * @param {string} name
   * @returns {HTMLInputElement|HTMLSelectElement}
   */
  const field = (box, name) => box.querySelector('[name="' + name + '"]');

  const registry = createRegistry();
  window.BiglupLearn = {register: registry.register, t, action, control, output, say, trace, text, field};

  /**
   * Check yourself block: show the explanation of the chosen option and keep a score in page memory.
   * @param {Element} box
   */
  function checkBlock(box) {
    const questions = [...box.querySelectorAll('fieldset')];
    /** Show how many questions are answered and how many of those answers are correct. */
    function score() {
      const result = scoreAnswers(questions.map(question => {
        const chosen = question.querySelector('input:checked');
        return chosen ? chosen.dataset.correct === '1' : null;
      }));
      text(box, '[data-score]', t('Score', '得分') + ' ' + result.correct + ' / ' + result.total + ' · '
        + t('Answered', '已作答') + ' ' + result.answered + ' / ' + result.total);
    }
    box.addEventListener('change', event => {
      const question = event.target.closest('fieldset');
      text(question, '[data-feedback]', question.querySelector('[data-answer="' + event.target.value + '"]').textContent);
      score();
    });
    score();
  }
  registry.register('check', checkBlock);

  /** Reading marks: kept in localStorage under one key, shown on chapter links, cleared by the reset button. */
  function readingMarks() {
    const links = [...document.querySelectorAll('a[data-chapter]')];
    const known = [...new Set(links.map(link => link.dataset.chapter))];
    const panel = document.querySelector('[data-progress]');
    const article = document.querySelector('article[data-chapter]');
    const button = document.querySelector('[data-action="mark-read"]');
    if (!panel || !known.length) return;
    let read;
    try { read = parseProgress(localStorage.getItem(progressKey), known); } catch (_) { return; }
    /** Store the reading marks, or forget them all when storage is not available. */
    function save() {
      try {
        if (read.length) localStorage.setItem(progressKey, JSON.stringify(read));
        else localStorage.removeItem(progressKey);
      } catch (_) { read = []; }
    }
    /** Show the reading marks on the chapter links, the count and the two buttons. */
    function draw() {
      for (const link of links) {
        const done = read.includes(link.dataset.chapter);
        const note = link.querySelector('.read-note');
        link.classList.toggle('read', done);
        if (note) note.remove();
        if (done) {
          const added = document.createElement('span');
          added.className = 'read-note visually-hidden';
          added.textContent = t(' (read)', '（已讀）');
          link.append(added);
        }
      }
      text(panel, '[data-progress-count]', t(read.length + ' of ' + known.length + ' chapters read', '已讀 ' + read.length + ' / ' + known.length + ' 章'));
      panel.querySelector('[data-action="reset-progress"]').disabled = !read.length;
      if (button && article) button.setAttribute('aria-pressed', String(read.includes(article.dataset.chapter)));
    }
    action(panel, 'reset-progress', () => { read = []; save(); draw(); });
    if (button && article) {
      button.addEventListener('click', () => { read = toggleProgress(read, article.dataset.chapter); save(); draw(); });
      button.hidden = false;
    }
    panel.hidden = false;
    draw();
  }

  /** Course menu: the chapter list collapses behind a button on narrow screens. */
  function courseMenu() {
    const button = document.querySelector('.course-menu-button'), nav = document.querySelector('.course-nav');
    if (!button || !nav) return;
    /**
     * Open or close the chapter list.
     * @param {boolean} open
     */
    const setOpen = open => { nav.classList.toggle('open', open); button.setAttribute('aria-expanded', String(open)); };
    button.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); button.focus(); }
    });
  }

  /** Range sliders: keep the number shown beside a slider's label equal to its value. */
  function sliderValues() {
    document.addEventListener('input', event => {
      if (event.target.type !== 'range') return;
      const shown = event.target.closest('label').querySelector('[data-value]');
      if (shown) shown.textContent = event.target.value;
    });
  }

  /**
   * Wide diagrams scroll sideways. The pages mark every scroll box that can overflow on a phone
   * as reachable by keyboard; here the mark follows whether the box overflows right now.
   */
  function wideDiagrams() {
    /** Make the scroll boxes that overflow focusable and named, and the others not. */
    const update = () => document.querySelectorAll('.diagram-scroll').forEach(scroller => {
      if (scroller.scrollWidth > scroller.clientWidth) {
        scroller.tabIndex = 0;
        scroller.setAttribute('role', 'group');
        scroller.setAttribute('aria-label', scroller.parentElement.querySelector('figcaption').textContent);
      } else {
        for (const name of ['tabindex', 'role', 'aria-label']) scroller.removeAttribute(name);
      }
    });
    addEventListener('resize', update, {passive: true});
    update();
  }

  document.addEventListener('DOMContentLoaded', () => {
    registry.mount(document, (name, error) => console.error('Widget "' + name + '" could not start', error));
    readingMarks();
    courseMenu();
    sliderValues();
    wideDiagrams();
  });
})();
