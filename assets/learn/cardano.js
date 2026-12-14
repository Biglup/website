'use strict';
/* Cardano part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /**
   * @typedef {{id: string, owner: string, deadline: number, value: number}} VestingOutput
   * A script output of 5 ada whose datum names the beneficiary and the deadline.
   */
  /**
   * @typedef {{input: string, action: string, signer: string, start: number, end: number, payee: string, value: number}} Claim
   * A transaction that tries to spend the vesting output. It is valid in the half-open interval
   * from start to end.
   */

  /** @type {VestingOutput} */
  const vest = {id: 'vest#0', owner: 'Bob', deadline: 100, value: 5};
  /** @type {Claim} */
  const goodClaim = {input: vest.id, action: 'Claim', signer: 'Bob', start: 100, end: 120, payee: 'Bob', value: 5};
  /** Two valid claims that differ only in where their validity interval ends. */
  const competingClaims = {A: goodClaim, B: {...goodClaim, end: 125}};
  /** Declared fee of a claim in ada, paid from a separate input. */
  const claimFee = 0.2;

  /**
   * Validate a claim the way the ledger does. Phase 1 checks that the input is unspent and that
   * the ledger time lies in the validity interval. Only then does phase 2 run the vesting rule:
   * redeemer, signer, deadline and payout, stopping at the first failure.
   * @param {VestingOutput|null} input The vesting output, or null once it is spent.
   * @param {Claim} tx
   * @param {number} now Ledger time.
   * @returns {{phase: number, valid: boolean, steps: Array<{key: string, pass: boolean}>}}
   */
  function checkClaim(input, tx, now) {
    const steps = [];
    /**
     * Record one check and pass its result on, so that a failure stops the checks after it.
     * @param {string} key
     * @param {boolean} pass
     * @returns {boolean}
     */
    function check(key, pass) {
      steps.push({key, pass});
      return pass;
    }
    const phase1 = check('input', input !== null && tx.input === input.id)
      && check('current', tx.start <= now && now < tx.end);
    if (!phase1) return {phase: 1, valid: false, steps};
    const valid = check('action', tx.action === 'Claim')
      && check('signer', tx.signer === input.owner)
      && check('deadline', tx.start >= input.deadline)
      && check('payout', tx.payee === input.owner && tx.value >= input.value);
    return {phase: 2, valid, steps};
  }

  /**
   * Submit a claim. The wallet submits only claims that pass, so a failed check is a free preview:
   * the output stays unspent and no fee is paid.
   * @param {VestingOutput|null} input
   * @param {Claim} tx
   * @param {number} now
   * @returns {{phase: number, valid: boolean, steps: Array<{key: string, pass: boolean}>,
   *   remaining: VestingOutput|null, paidFee: number}}
   */
  function submitClaim(input, tx, now) {
    const verdict = checkClaim(input, tx, now);
    return {...verdict, remaining: verdict.valid ? null : input, paidFee: verdict.valid ? claimFee : 0};
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {vest, goodClaim, competingClaims, checkClaim, submitClaim};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, say, trace, field} = window.BiglupLearn;

  /**
   * Validator widget: test a claim against the vesting rule, then race two claims for one output.
   * @param {Element} box
   */
  function validatorLab(box) {
    let raceInput = vest;
    const now = 110;
    const steps = {
      input: t('Input is unspent', '輸入尚未花費'), current: t('Ledger time lies in the interval', '帳本時間落在有效區間內'),
      action: t('Redeemer equals Claim', '贖回參數為 Claim'), signer: t('Bob signed', 'Bob 已簽署'),
      deadline: t('Interval starts at or after 100', '有效區間從 100 或更晚開始'),
      payout: t('Bob receives at least 5 ada', 'Bob 至少收到 5 ada')
    };
    /**
     * Name the outcome of a check in a few words.
     * @param {{phase: number, valid: boolean}} result
     * @returns {string}
     */
    function verdict(result) {
      if (result.valid) return t('pass', '通過');
      return result.phase === 1 ? t('phase 1 rejection', '第一階段遭拒') : t('script failure', '指令碼驗證失敗');
    }
    /**
     * Build the claim that the form describes.
     * @returns {Claim}
     */
    function read() {
      const [start, end] = field(box, 'interval').value.split(',').map(Number);
      return {...goodClaim, start, end, action: field(box, 'action').value,
        signer: field(box, 'signer').value, payee: field(box, 'payee').value};
    }
    /**
     * Check the claim in the form and list every step of the validation.
     * @param {boolean} compare True to also report the ledger's check of the same claim.
     */
    function evaluate(compare) {
      const tx = read();
      const local = checkClaim(vest, tx, now);
      trace(box, 'checks', Object.entries(steps).map(([key, label]) => {
        const step = local.steps.find(s => s.key === key);
        const state = !step ? t('Skipped', '略過') : step.pass ? t('Pass', '通過') : t('Failed', '失敗');
        return {text: state + ' · ' + label, kind: !step ? '' : step.pass ? 'success' : 'warn'};
      }));
      let message = t('Off-chain preview', '鏈下預演') + ' · ' + verdict(local) + t('. ', '。');
      if (compare) message += t('Ledger check on the same inputs', '同一組輸入的鏈上模擬') + ' · ' + verdict(checkClaim(vest, tx, now)) + t('. ', '。');
      message += t('Declared fee 0.2 ada. This check is free.', '明列手續費為 0.2 ada，本次檢查不收費。');
      say(box, 'verdict', message, local.valid ? 'success' : 'warn');
    }
    box.addEventListener('change', () => evaluate(false));
    action(box, 'submit', () => evaluate(true));
    /**
     * Submit one of the two competing claims against what is left of the output.
     * @param {string} name A or B.
     */
    function race(name) {
      const result = submitClaim(raceInput, competingClaims[name], now);
      raceInput = result.remaining;
      control(box, 'race' + name).disabled = true;
      say(box, 'race', name + ' · ' + (result.valid
        ? t('Accepted. Bob receives 5 ada. Fee 0.2 ada. vest#0 is now spent.', '成立。Bob 收到 5 ada，手續費 0.2 ada。vest#0 已被花費。')
        : t('Rejected before the script runs. vest#0 is spent. Fee 0 ada, collateral taken 0 ada.', '指令碼執行前即遭拒，vest#0 已花費。手續費與收取的抵押品皆為 0 ada。')),
        result.valid ? 'success' : 'warn');
    }
    action(box, 'raceA', () => race('A'));
    action(box, 'raceB', () => race('B'));
    action(box, 'reset', () => {
      raceInput = vest;
      for (const name of ['raceA', 'raceB']) control(box, name).disabled = false;
      say(box, 'race', t('Both claims are ready to spend vest#0.', '兩筆領款交易都已準備好花費 vest#0。'));
    });
    evaluate(false);
  }

  register('validator', validatorLab);
})();
