'use strict';
/* Cardano part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /**
   * @typedef {{policy: string, name: string, quantity: number}} Token
   * A quantity of one native asset. The policy is a short label that stands for a 28-byte policy id.
   */
  /**
   * @typedef {{address: string, tokens: Token[], datum: string, datumBytes: number, scriptBytes: number}} OutputShape
   * A transaction output without its ada. address is "base" or "enterprise", datum is "none",
   * "hash" or "inline", datumBytes is the size of an inline datum and scriptBytes the size of a
   * reference script, 0 for none.
   */
  /**
   * @typedef {{key: string, bytes: number, detail: (string|number)}} OutputPart
   * One field of a serialized output with the bytes it takes.
   */

  /** Lovelace charged per byte of a stored output. A protocol parameter; the value used here is an example. */
  const lovelacePerByte = 4310;
  /** Bytes added to the serialized size of an output for the entry that the ledger keeps around it. */
  const entryOverhead = 160;
  /** Longest asset name in bytes. */
  const assetNameLimit = 32;
  /** Sizes in bytes of the hashes and addresses that the model serializes. */
  const sizes = {base: 57, enterprise: 29, policy: 28, datumHash: 32};

  /**
   * The bytes that CBOR needs to write an unsigned number, or the length that opens a byte string,
   * an array or a map.
   * @param {number} value
   * @returns {number}
   */
  function headSize(value) {
    if (value < 24) return 1;
    if (value < 256) return 2;
    if (value < 65536) return 3;
    return value < 4294967296 ? 5 : 9;
  }

  /**
   * The bytes of a CBOR byte string of a given length, with its head.
   * @param {number} length
   * @returns {number}
   */
  function byteString(length) {
    return headSize(length) + length;
  }

  /**
   * The length of an asset name in bytes when it is written as UTF-8.
   * @param {string} name
   * @returns {number}
   */
  function nameBytes(name) {
    return new TextEncoder().encode(name).length;
  }

  /**
   * Add a token to a bundle. A token of a policy and name that the bundle already holds adds to
   * its quantity. A name longer than the limit, or a quantity that is not a positive whole number,
   * leaves the bundle as it is.
   * @param {Token[]} tokens
   * @param {Token} token
   * @returns {Token[]} A new list, or the same list when the token is refused.
   */
  function addToken(tokens, token) {
    if (!Number.isInteger(token.quantity) || token.quantity < 1 || nameBytes(token.name) > assetNameLimit) return tokens;
    const held = tokens.find(item => item.policy === token.policy && item.name === token.name);
    if (!held) return [...tokens, {...token}];
    return tokens.map(item => item === held ? {...item, quantity: item.quantity + token.quantity} : item);
  }

  /**
   * The bytes of the token part of a value: a map from policy id to a map from asset name to quantity.
   * @param {Token[]} tokens
   * @returns {number}
   */
  function bundleSize(tokens) {
    const policies = [...new Set(tokens.map(token => token.policy))];
    let total = headSize(policies.length);
    for (const policy of policies) {
      const assets = tokens.filter(token => token.policy === policy);
      total += byteString(sizes.policy) + headSize(assets.length);
      for (const asset of assets) total += byteString(nameBytes(asset.name)) + headSize(asset.quantity);
    }
    return total;
  }

  /**
   * The fields of an output as the ledger serializes them, each with its size in bytes. The
   * output is written as a CBOR map, so every field also pays one byte for its key.
   * @param {OutputShape} output
   * @param {number} lovelace The ada that the output holds.
   * @returns {OutputPart[]}
   */
  function outputParts(output, lovelace) {
    const tokens = output.tokens;
    const parts = [
      {key: 'map', bytes: 1, detail: 2 + (output.datum !== 'none') + (output.scriptBytes > 0)},
      {key: 'address', bytes: 1 + byteString(sizes[output.address]), detail: output.address},
      {key: 'value', bytes: 1 + headSize(lovelace) + (tokens.length ? 1 + bundleSize(tokens) : 0), detail: tokens.length}
    ];
    if (output.datum === 'hash') parts.push({key: 'datum-hash', bytes: 3 + byteString(sizes.datumHash), detail: sizes.datumHash});
    if (output.datum === 'inline') parts.push({key: 'inline-datum', bytes: 5 + byteString(output.datumBytes), detail: output.datumBytes});
    if (output.scriptBytes > 0) {
      parts.push({key: 'script', bytes: 3 + byteString(2 + byteString(output.scriptBytes)), detail: output.scriptBytes});
    }
    return parts;
  }

  /**
   * The serialized size of an output in bytes.
   * @param {OutputShape} output
   * @param {number} lovelace
   * @returns {number}
   */
  function outputSize(output, lovelace) {
    return outputParts(output, lovelace).reduce((total, part) => total + part.bytes, 0);
  }

  /**
   * The least ada an output must hold: its serialized size plus the entry overhead, times the
   * price per byte. The ada amount is part of the output, so the size is measured with the
   * minimum itself written in it.
   * @param {OutputShape} output
   * @returns {{bytes: number, lovelace: number}}
   */
  function minimumAda(output) {
    let lovelace = 0, bytes = 0;
    for (let round = 0; round < 4; round++) {
      bytes = outputSize(output, lovelace);
      lovelace = (bytes + entryOverhead) * lovelacePerByte;
    }
    return {bytes, lovelace};
  }

  /**
   * @typedef {{owner: string, beneficiary: string, deadline: number}} VestingDatum
   * The datum of the vesting output: who may cancel, who is paid and from which time.
   */
  /**
   * @typedef {{redeemer: string, signers: string[], start: (number|null), outputs: Array<{to: string, ada: number}>}} VestingTx
   * The parts of a spending transaction that the vesting validator reads. start is the lower
   * bound of the validity interval, null when the transaction sets none.
   */
  /**
   * @typedef {{key: string, pass: boolean}} Step
   * One check of a validation and its result.
   */

  /** The vesting output of the model: 100 ada that Alice locked for Bob until time 1000. */
  const vestingOutput = {id: 'vest#0', ada: 100, datum: {owner: 'Alice', beneficiary: 'Bob', deadline: 1000}};
  /** A claim that the validator accepts. */
  const goodClaim = {redeemer: 'Claim', signers: [], start: 1000, outputs: [{to: 'Bob', ada: 100}]};
  /** A cancellation that the validator accepts. */
  const goodCancel = {redeemer: 'Cancel', signers: ['Alice'], start: null, outputs: [{to: 'Alice', ada: 100}]};

  /**
   * Collect the checks of a validation in order, stopping at the first one that fails.
   * @param {Array<[string, function(): boolean]>} checks Each check is a key and a test.
   * @returns {{valid: boolean, steps: Step[]}}
   */
  function runChecks(checks) {
    const steps = [];
    for (const [key, test] of checks) {
      const pass = test();
      steps.push({key, pass});
      if (!pass) return {valid: false, steps};
    }
    return {valid: true, steps};
  }

  /**
   * The vesting validator. Cancel needs the owner among the required signers. Claim needs a
   * validity interval that starts at or after the deadline and outputs that pay the beneficiary
   * at least the locked ada. The result depends on nothing but the arguments.
   * @param {VestingDatum|null} datum
   * @param {string} redeemer "Claim" or "Cancel".
   * @param {{locked: number, tx: VestingTx}} context The locked ada and the transaction.
   * @returns {{valid: boolean, steps: Step[]}}
   */
  function runVesting(datum, redeemer, context) {
    const tx = context.tx;
    const checks = [['datum', () => datum !== null], ['redeemer', () => redeemer === 'Claim' || redeemer === 'Cancel']];
    if (redeemer === 'Cancel') checks.push(['owner', () => tx.signers.includes(datum.owner)]);
    if (redeemer === 'Claim') {
      checks.push(['deadline', () => tx.start !== null && tx.start >= datum.deadline]);
      checks.push(['payout', () => tx.outputs.filter(output => output.to === datum.beneficiary)
        .reduce((total, output) => total + output.ada, 0) >= context.locked]);
    }
    return runChecks(checks);
  }

  /**
   * Evaluate a spend of the vesting output the way a wallet does before it submits.
   * @param {VestingTx} tx
   * @returns {{valid: boolean, steps: Step[]}}
   */
  function previewVesting(tx) {
    return runVesting(vestingOutput.datum, tx.redeemer, {locked: vestingOutput.ada, tx});
  }

  /**
   * Validate a spend of the vesting output the way the ledger does. Phase 1 checks that the
   * output is still unspent and that the ledger time is not before the start of the validity
   * interval. Phase 2 runs the same validator as the preview.
   * @param {{unspent: boolean, now: number}} ledger
   * @param {VestingTx} tx
   * @returns {{phase: number, valid: boolean, steps: Step[], unspent: boolean}} unspent says
   *   whether the vesting output is left after this transaction.
   */
  function submitVesting(ledger, tx) {
    const first = runChecks([['input', () => ledger.unspent], ['interval', () => tx.start === null || tx.start <= ledger.now]]);
    if (!first.valid) return {phase: 1, ...first, unspent: ledger.unspent};
    const second = previewVesting(tx);
    return {phase: 2, valid: second.valid, steps: [...first.steps, ...second.steps], unspent: !second.valid};
  }

  /**
   * @typedef {{inputUnspent: boolean, slot: number, validFrom: number, validUntil: number, fee: number,
   *   minimumFee: number, signed: boolean, outputAda: number, minimumAda: number, collateral: number,
   *   budget: number, budgetLimit: number, used: number, scriptAccepts: boolean}} PhasedTx
   * A script transaction reduced to the figures that the two phases compare. Amounts are in
   * lovelace, budgets in memory units, and the validity interval is half open.
   */

  /** Collateral that a transaction must pledge, as a percentage of its fee. A protocol parameter. */
  const collateralPercent = 150;
  /** The ways the two-phase model can break a transaction, in the order the widget lists them. */
  const faults = ['none', 'spent', 'expired', 'fee', 'signature', 'min-ada', 'collateral', 'limit', 'budget', 'script'];

  /**
   * The collateral that a fee requires, rounded up to a whole lovelace.
   * @param {number} fee Lovelace.
   * @returns {number}
   */
  function requiredCollateral(fee) {
    return Math.ceil(fee * collateralPercent / 100);
  }

  /**
   * A valid script transaction with one way of breaking it applied.
   * @param {string} fault One of faults.
   * @returns {PhasedTx}
   */
  function phasedTx(fault) {
    const tx = {inputUnspent: true, slot: 500, validFrom: 400, validUntil: 600, fee: 225051, minimumFee: 225051,
      signed: true, outputAda: 2000000, minimumAda: 978370, collateral: 337577, budget: 500000, budgetLimit: 16500000,
      used: 420000, scriptAccepts: true};
    const changes = {
      none: {}, spent: {inputUnspent: false}, expired: {slot: 600}, fee: {fee: 200000, collateral: 300000},
      signature: {signed: false}, 'min-ada': {outputAda: 900000}, collateral: {collateral: 225051},
      limit: {budget: 20000000}, budget: {budget: 400000}, script: {scriptAccepts: false}
    };
    return {...tx, ...changes[fault]};
  }

  /**
   * Validate a transaction in two phases. Phase 1 compares the transaction with the ledger
   * state and the protocol parameters without running a script. Phase 2 runs the script inside
   * the declared budget. Checks stop at the first failure.
   * @param {PhasedTx} tx
   * @returns {{phase: number, valid: boolean, steps: Step[]}} The phase that decided the result.
   */
  function validatePhases(tx) {
    const first = runChecks([
      ['inputs', () => tx.inputUnspent],
      ['interval', () => tx.validFrom <= tx.slot && tx.slot < tx.validUntil],
      ['fee', () => tx.fee >= tx.minimumFee],
      ['signature', () => tx.signed],
      ['min-ada', () => tx.outputAda >= tx.minimumAda],
      ['collateral', () => tx.collateral >= requiredCollateral(tx.fee)],
      ['limit', () => tx.budget <= tx.budgetLimit]
    ]);
    if (!first.valid) return {phase: 1, ...first};
    const second = runChecks([['budget', () => tx.used <= tx.budget], ['script', () => tx.scriptAccepts]]);
    return {phase: 2, valid: second.valid, steps: [...first.steps, ...second.steps]};
  }

  /**
   * What a transaction costs and changes. A phase 1 failure can never enter a block. A phase 2
   * failure is refused for free by the wallet or node that evaluates it first. It costs the
   * collateral only when the transaction reaches a block producer anyway: the producer runs the
   * scripts, as it must, and includes the transaction flagged as failed.
   * @param {PhasedTx} tx
   * @param {boolean} forced True when the failing transaction reaches a block producer anyway.
   * @returns {{phase: number, valid: boolean, steps: Step[], outcome: string, feePaid: number,
   *   collateralTaken: number, applied: boolean}} outcome is "applied", "rejected", "refused" or "collateral".
   */
  function settlePhases(tx, forced) {
    const verdict = validatePhases(tx);
    if (verdict.valid) return {...verdict, outcome: 'applied', feePaid: tx.fee, collateralTaken: 0, applied: true};
    const taken = verdict.phase === 2 && forced;
    return {...verdict, outcome: verdict.phase === 1 ? 'rejected' : taken ? 'collateral' : 'refused',
      feePaid: 0, collateralTaken: taken ? tx.collateral : 0, applied: false};
  }

  /**
   * @typedef {{seedUnspent: boolean, supply: number}} MintState
   * The ledger around a one-shot policy: whether the seed output named by the policy is still
   * unspent, and how many tokens of the policy exist.
   */

  /** The ledger before anything is minted. */
  const freshMint = {seedUnspent: true, supply: 0};

  /**
   * Submit a transaction that mints or burns under a one-shot policy. The ledger first checks
   * that the transaction is well formed: a seed input must still exist, a mint entry cannot be
   * zero, and a burn cannot remove more tokens than exist. Then the policy runs: it accepts a
   * mint of exactly one token in a transaction that spends the seed, and any pure burn.
   * @param {MintState} state
   * @param {{spendsSeed: boolean, quantity: number}} tx A negative quantity burns.
   * @returns {{valid: boolean, phase: number, reason: string, state: MintState}} reason is "minted",
   *   "burned", "seed-spent", "zero", "nothing-to-burn", "no-seed" or "quantity".
   */
  function mintOneShot(state, tx) {
    /**
     * A rejection that leaves the ledger as it was.
     * @param {number} phase
     * @param {string} reason
     * @returns {{valid: boolean, phase: number, reason: string, state: MintState}}
     */
    const reject = (phase, reason) => ({valid: false, phase, reason, state});
    if (tx.spendsSeed && !state.seedUnspent) return reject(1, 'seed-spent');
    if (!Number.isInteger(tx.quantity) || tx.quantity === 0) return reject(1, 'zero');
    if (tx.quantity < 0 && state.supply + tx.quantity < 0) return reject(1, 'nothing-to-burn');
    if (tx.quantity > 0 && !tx.spendsSeed) return reject(2, 'no-seed');
    if (tx.quantity > 1) return reject(2, 'quantity');
    return {valid: true, phase: 2, reason: tx.quantity > 0 ? 'minted' : 'burned',
      state: {seedUnspent: state.seedUnspent && !tx.spendsSeed, supply: state.supply + tx.quantity}};
  }

  /**
   * @typedef {{round: number, submitted: number, served: number, failed: number, waiting: number}} Round
   * One block of the contention model: transactions that tried to spend application state, the
   * users settled, the transactions rejected, and the users still waiting afterwards.
   */

  /**
   * A small repeatable random number generator, so that the same settings give the same run.
   * @param {number} seed
   * @returns {function(number): number} Returns a whole number below its argument.
   */
  function randomSource(seed) {
    let state = seed >>> 0;
    return limit => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor(state / 4294967296 * limit);
    };
  }

  /**
   * Run competing users against one of three designs, one block per round. Users see only
   * confirmed state, so one transaction per block can spend a given state output.
   * "shared": every waiting user spends the single state output and one of them wins.
   * "split": the state is spread over several outputs, each user picks one at random, and one
   * user wins per output.
   * "batched": every user creates an order output of their own, which never conflicts, and from
   * the next block on a batcher settles up to a fixed number of orders in one transaction.
   * Any other design settles nobody.
   * @param {{design: string, arrivals: number, rounds: number, shards: number, batch: number, seed: number}} settings
   *   arrivals is the number of new users per round.
   * @returns {{rounds: Round[], served: number, failed: number, waiting: number, meanWait: number}}
   *   meanWait is the mean number of blocks from arrival to settlement, over settled users.
   */
  function simulateContention(settings) {
    const pick = randomSource(settings.seed);
    const rounds = [];
    let queue = [], waited = 0, served = 0, failed = 0;
    for (let round = 1; round <= settings.rounds; round++) {
      const batched = settings.design === 'batched';
      const ready = batched ? queue.length : queue.length + settings.arrivals;
      for (let user = 0; user < settings.arrivals; user++) queue.push(round);
      let winners = [];
      if (settings.design === 'shared') winners = ready ? [pick(ready)] : [];
      if (batched) winners = [...Array(Math.min(ready, settings.batch)).keys()];
      if (settings.design === 'split') {
        const chosen = new Map();
        for (let user = 0; user < ready; user++) {
          const shard = pick(settings.shards);
          if (!chosen.has(shard)) chosen.set(shard, user);
        }
        winners = [...chosen.values()];
      }
      const lost = batched ? 0 : ready - winners.length;
      for (const user of winners) waited += round - queue[user] + 1;
      queue = queue.filter((_, user) => !winners.includes(user));
      served += winners.length;
      failed += lost;
      rounds.push({round, submitted: batched ? Math.min(ready, 1) : ready, served: winners.length, failed: lost, waiting: queue.length});
    }
    return {rounds, served, failed, waiting: queue.length, meanWait: served ? waited / served : 0};
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {lovelacePerByte, entryOverhead, assetNameLimit, headSize, addToken, outputParts, outputSize, minimumAda,
      vestingOutput, goodClaim, goodCancel, runVesting, previewVesting, submitVesting,
      faults, requiredCollateral, phasedTx, validatePhases, settlePhases, freshMint, mintOneShot, simulateContention};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, say, trace, field} = window.BiglupLearn;

  /**
   * Write an amount of lovelace as ada with six decimals.
   * @param {number} lovelace
   * @returns {string}
   */
  function ada(lovelace) {
    return (lovelace / 1000000).toFixed(6) + ' ada';
  }

  /**
   * Turn the steps of a validation into trace items, with the checks that never ran marked as skipped.
   * @param {Object<string, string>} labels The label of every check, in order.
   * @param {Step[]} steps The checks that ran.
   * @returns {Array<{text: string, kind: string}>}
   */
  function stepItems(labels, steps) {
    return Object.entries(labels).map(([key, label]) => {
      const step = steps.find(item => item.key === key);
      const state = !step ? t('Skipped', '略過') : step.pass ? t('Pass', '通過') : t('Failed', '失敗');
      return {text: state + ' · ' + label, kind: !step ? '' : step.pass ? 'success' : 'warn'};
    });
  }

  /**
   * Output explorer widget: grow an output with tokens, a datum and a reference script, and show
   * its serialized fields and the minimum ada that follows from its size.
   * @param {Element} box
   */
  function outputExplorerLab(box) {
    let tokens = [];
    /**
     * Describe one serialized field in words.
     * @param {OutputPart} part
     * @returns {string}
     */
    function describe(part) {
      const labels = {
        map: () => t('map head, ' + part.detail + ' fields', 'map 開頭，' + part.detail + ' 個欄位'),
        address: () => part.detail === 'base'
          ? t('address: header, payment credential, stake credential', '位址：標頭、付款憑據、質押憑據')
          : t('address: header, payment credential', '位址：標頭、付款憑據'),
        value: () => part.detail
          ? t('value: ada and ' + part.detail + (part.detail === 1 ? ' kind' : ' kinds') + ' of token', '價值：ada 與 ' + part.detail + ' 種代幣')
          : t('value: ada only', '價值：只有 ada'),
        'datum-hash': () => t('datum hash, 32 bytes', 'datum 雜湊，32 位元組'),
        'inline-datum': () => t('inline datum, ' + part.detail + ' bytes of data', '內嵌 datum，' + part.detail + ' 位元組的資料'),
        script: () => t('reference script, ' + part.detail + ' bytes of code', '參照指令碼，' + part.detail + ' 位元組的程式碼')
      };
      return labels[part.key]() + ' · ' + part.bytes + ' ' + t(part.bytes === 1 ? 'byte' : 'bytes', '位元組');
    }
    /**
     * Build the output that the form describes.
     * @returns {OutputShape}
     */
    function read() {
      const script = field(box, 'script').checked;
      return {address: field(box, 'address').value, tokens, datum: field(box, 'datum').value,
        datumBytes: field(box, 'datumBytes').valueAsNumber, scriptBytes: script ? field(box, 'scriptBytes').valueAsNumber : 0};
    }
    /** Show the fields, the size and the minimum ada of the output. */
    function update() {
      const output = read();
      const least = minimumAda(output);
      field(box, 'datumBytes').disabled = output.datum !== 'inline';
      field(box, 'scriptBytes').disabled = !output.scriptBytes;
      trace(box, 'structure', outputParts(output, least.lovelace).map(part => ({text: describe(part)})));
      say(box, 'bundle', t('Tokens', '代幣') + ' · ' + (tokens.length
        ? tokens.map(token => token.policy + '.' + token.name + ' × ' + token.quantity).join(', ')
        : t('none', '無')));
      say(box, 'size', t('Serialized size', '序列化大小') + ' ' + least.bytes + ' ' + t('bytes', '位元組')
        + ' · (' + least.bytes + ' + ' + entryOverhead + ') × ' + lovelacePerByte + ' = ' + least.lovelace + ' lovelace');
      say(box, 'verdict', t('Approximate minimum: ', '約略的最低金額：') + ada(least.lovelace)
        + t('. Every byte added to the output raises it.', '。輸出每多一個位元組，這個金額就會提高。'));
    }
    box.addEventListener('input', update);
    action(box, 'add', () => {
      const token = {policy: field(box, 'policy').value, name: field(box, 'name').value.trim(), quantity: field(box, 'quantity').valueAsNumber};
      const added = addToken(tokens, token);
      if (added === tokens) {
        say(box, 'verdict', t('Not added: the name must fit in 32 bytes and the quantity must be a positive whole number.',
          '未加入：名稱不得超過 32 位元組，數量必須是正整數。'), 'warn');
        return;
      }
      tokens = added;
      update();
    });
    action(box, 'remove', () => { tokens = tokens.slice(0, -1); update(); });
    action(box, 'reset', () => {
      tokens = [];
      field(box, 'address').value = 'base';
      field(box, 'datum').value = 'none';
      field(box, 'script').checked = false;
      update();
    });
    update();
  }

  /**
   * Vesting validator widget: build a spend of the vesting output, read the validator's verdict
   * step by step, then submit it and compare the ledger's verdict with the preview.
   * @param {Element} box
   */
  function vestingLab(box) {
    const now = 1010;
    let unspent = true;
    const labels = {
      input: t('Phase 1: vest#0 is unspent', '第一階段：vest#0 尚未花費'),
      interval: t('Phase 1: the interval has started at ledger time 1010', '第一階段：在帳本時間 1010，有效區間已經開始'),
      datum: t('The output has a datum of the expected shape', '輸出帶有符合預期結構的 datum'),
      redeemer: t('The redeemer is Claim or Cancel', '贖回參數是 Claim 或 Cancel'),
      owner: t('Cancel: Alice is a required signer', 'Cancel：Alice 列在必要簽署者中'),
      deadline: t('Claim: the interval starts at or after 1000', 'Claim：有效區間從 1000 或更晚開始'),
      payout: t('Claim: outputs pay Bob at least 100 ada', 'Claim：付給 Bob 的輸出合計至少 100 ada')
    };
    /**
     * Build the transaction that the form describes.
     * @returns {VestingTx}
     */
    function read() {
      const signer = field(box, 'signer').value;
      const start = field(box, 'start').value;
      return {redeemer: field(box, 'redeemer').value, signers: signer === 'none' ? [] : [signer],
        start: start === 'none' ? null : Number(start),
        outputs: [{to: field(box, 'payee').value, ada: field(box, 'amount').valueAsNumber || 0}]};
    }
    /**
     * Keep only the labels of the checks that belong to the chosen redeemer.
     * @param {string} redeemer
     * @param {boolean} ledger True to include the phase 1 checks of the ledger.
     * @returns {Object<string, string>}
     */
    function relevant(redeemer, ledger) {
      const skip = redeemer === 'Cancel' ? ['deadline', 'payout'] : ['owner'];
      return Object.fromEntries(Object.entries(labels).filter(([key]) => !skip.includes(key) && (ledger || !['input', 'interval'].includes(key))));
    }
    /** Run the validator on the form as a wallet would and list its steps. */
    function preview() {
      const tx = read();
      const result = previewVesting(tx);
      const spent = t(' vest#0 is already spent, so the ledger would reject this transaction in phase 1. Reset to start again.',
        'vest#0 已被花費，所以帳本會在第一階段拒絕這筆交易。按「重設」可以重新開始。');
      trace(box, 'checks', stepItems(relevant(tx.redeemer, false), result.steps));
      say(box, 'verdict', t('Off-chain preview: the validator ', '鏈下預演：驗證器') + (result.valid ? t('accepts', '接受') : t('rejects', '拒絕'))
        + (unspent ? t(' this transaction. Nothing was submitted.', '這筆交易。尚未送出任何交易。') : t(' this transaction.', '這筆交易。') + spent),
        result.valid && unspent ? 'success' : 'warn');
    }
    box.addEventListener('input', preview);
    action(box, 'submit', () => {
      const tx = read();
      const local = previewVesting(tx);
      const result = submitVesting({unspent, now}, tx);
      unspent = result.unspent;
      trace(box, 'checks', stepItems(relevant(tx.redeemer, true), result.steps));
      let message;
      if (result.valid) {
        message = t('Ledger: accepted in phase 2, the same verdict as the preview. vest#0 is now spent.',
          '帳本：第二階段通過，結果與鏈下預演相同。vest#0 已被花費。');
      } else if (result.phase === 1) {
        message = t('Ledger: rejected in phase 1, before the validator runs. No fee and no collateral are taken. The preview of the validator alone said: ',
          '帳本：在第一階段遭拒，驗證器尚未執行，不收手續費，也不收取抵押品。單看驗證器的預演結果是：')
          + (local.valid ? t('accept', '接受') : t('reject', '拒絕')) + t('.', '。');
      } else {
        message = t('Ledger: the validator rejects in phase 2, the same verdict as the preview. A wallet would not have submitted this transaction.',
          '帳本：驗證器在第二階段拒絕，結果與鏈下預演相同。錢包不會送出這樣的交易。');
      }
      say(box, 'verdict', message, result.valid ? 'success' : 'warn');
    });
    action(box, 'reset', () => {
      unspent = true;
      field(box, 'redeemer').value = 'Claim';
      field(box, 'signer').value = 'none';
      field(box, 'start').value = '1000';
      field(box, 'payee').value = 'Bob';
      field(box, 'amount').value = 100;
      preview();
    });
    preview();
  }

  /**
   * Two-phase widget: break a transaction in one way and see which phase stops it and what it costs.
   * @param {Element} box
   */
  function twoPhaseLab(box) {
    const labels = {
      inputs: t('Phase 1: every input is unspent', '第一階段：所有輸入都尚未花費'),
      interval: t('Phase 1: the slot lies in the validity interval', '第一階段：目前的 slot 落在有效區間內'),
      fee: t('Phase 1: the fee covers size and declared budget', '第一階段：手續費足以支付交易大小與宣告的預算'),
      signature: t('Phase 1: the required signatures are present', '第一階段：必要的簽章齊全'),
      'min-ada': t('Phase 1: every output holds its minimum ada', '第一階段：每筆輸出都達到最低 ada 要求'),
      collateral: t('Phase 1: collateral is at least 150% of the fee', '第一階段：抵押品至少為手續費的 150%'),
      limit: t('Phase 1: the declared budget is within the transaction limit', '第一階段：宣告的預算未超過單筆交易上限'),
      budget: t('Phase 2: the script finishes within the declared budget', '第二階段：指令碼在宣告的預算內執行完畢'),
      script: t('Phase 2: the script accepts', '第二階段：指令碼接受')
    };
    const outcomes = {
      applied: t('Accepted. Inputs are spent, outputs are created and the fee is paid.', '交易成立。輸入被花費、輸出建立，並支付手續費。'),
      rejected: t('Rejected in phase 1. The transaction cannot enter a block, so it costs nothing.', '在第一階段遭拒。交易無法進入區塊，因此沒有任何花費。'),
      refused: t('Fails in phase 2 during local evaluation. The wallet or node refuses it, so it costs nothing.',
        '在本機執行時於第二階段失敗。錢包或節點拒絕這筆交易，因此沒有任何花費。'),
      collateral: t('Included in a block as failed in phase 2. The collateral is taken. Other inputs stay unspent and no output is created.',
        '以第二階段失敗的狀態納入區塊。帳本收取抵押品，其他輸入維持未花費，也不建立任何輸出。')
    };
    /** Validate the chosen transaction and report the result. */
    function update() {
      const fault = box.querySelector('[name="fault"]:checked').value;
      const result = settlePhases(phasedTx(fault), field(box, 'forced').checked);
      trace(box, 'checks', stepItems(labels, result.steps));
      say(box, 'cost', t('Fee paid', '支付的手續費') + ' ' + ada(result.feePaid) + ' · ' + t('Collateral taken', '收取的抵押品') + ' '
        + ada(result.collateralTaken), result.collateralTaken ? 'warn' : '');
      say(box, 'verdict', outcomes[result.outcome], result.valid ? 'success' : 'warn');
    }
    box.addEventListener('change', update);
    update();
  }

  /**
   * One-shot mint widget: mint, try to mint again and burn under a policy tied to one output.
   * @param {Element} box
   */
  function oneShotLab(box) {
    let state = freshMint, attempts = [];
    const reasons = {
      minted: t('Minted. The policy saw the seed input and a quantity of exactly 1.', '鑄造成功。鑄造政策確認交易花費了種子輸入，數量也剛好是 1。'),
      burned: t('Burned. The policy lets a pure burn pass without the seed.', '銷毀成功。只銷毀代幣的交易不需要種子輸入，政策直接放行。'),
      'seed-spent': t('Rejected in phase 1: seed#0 is already spent, so no transaction can name it as an input again.',
        '在第一階段遭拒：seed#0 已被花費，任何交易都無法再把它列為輸入。'),
      zero: t('Rejected in phase 1: a mint entry needs a whole quantity other than zero.', '在第一階段遭拒：鑄造欄位的數量必須是不為零的整數。'),
      'nothing-to-burn': t('Rejected in phase 1: the transaction burns more tokens than its inputs can hold.', '在第一階段遭拒：交易要銷毀的代幣多於輸入所能持有的數量。'),
      'no-seed': t('The policy rejects: minting requires the transaction to spend seed#0.', '政策拒絕：鑄造時交易必須花費 seed#0。'),
      quantity: t('The policy rejects: only a quantity of exactly 1 may be minted.', '政策拒絕：只能鑄造數量剛好為 1 的代幣。')
    };
    /** Show the ledger state and the list of attempts. */
    function draw() {
      say(box, 'ledger', 'seed#0 · ' + (state.seedUnspent ? t('unspent', '未花費') : t('spent', '已花費')) + ' · '
        + t('Tokens in existence', '現存代幣數量') + ' ' + state.supply);
      trace(box, 'attempts', attempts);
    }
    action(box, 'submit', () => {
      const tx = {spendsSeed: field(box, 'seed').checked, quantity: field(box, 'quantity').valueAsNumber};
      const result = mintOneShot(state, tx);
      state = result.state;
      const label = (tx.spendsSeed ? t('spend seed#0', '花費 seed#0') : t('no seed input', '不含種子輸入')) + t(', ', '，')
        + (tx.quantity < 0 ? t('burn ', '銷毀 ') + -tx.quantity : t('mint ', '鑄造 ') + (Number.isNaN(tx.quantity) ? '?' : tx.quantity));
      attempts = [...attempts, {text: label + ' · ' + (result.valid ? t('accepted', '成立') : t('rejected', '遭拒')), kind: result.valid ? 'success' : 'warn'}];
      draw();
      say(box, 'verdict', reasons[result.reason], result.valid ? 'success' : 'warn');
    });
    action(box, 'reset', () => {
      state = freshMint;
      attempts = [];
      field(box, 'seed').checked = true;
      field(box, 'quantity').value = 1;
      draw();
      say(box, 'verdict', t('Nothing is minted yet. Submit the mint, then submit it again.', '尚未鑄造任何代幣。先送出鑄造交易，再送出一次看看。'));
    });
    control(box, 'reset').click();
  }

  /**
   * Contention widget: run the same stream of users against a shared state output, a split
   * state and a batched design, and compare how many are settled.
   * @param {Element} box
   */
  function contentionLab(box) {
    const names = {shared: t('One shared output', '單一共用輸出'), split: t('Split state', '拆分狀態'), batched: t('Batched orders', '批次處理訂單')};
    /**
     * Read the settings of the form for one design.
     * @param {string} design
     * @returns {{design: string, arrivals: number, rounds: number, shards: number, batch: number, seed: number}}
     */
    function settings(design) {
      return {design, arrivals: field(box, 'arrivals').valueAsNumber, rounds: field(box, 'rounds').valueAsNumber,
        shards: field(box, 'shards').valueAsNumber, batch: field(box, 'batch').valueAsNumber, seed: 7};
    }
    /** Run the three designs and show the chosen one block by block. */
    function update() {
      const chosen = field(box, 'design').value;
      const shown = simulateContention(settings(chosen));
      trace(box, 'rounds', shown.rounds.map(round => ({
        text: t('state transactions ', '狀態交易 ') + round.submitted + ' · ' + t('users settled ', '完成的使用者 ') + round.served + ' · '
          + t('rejected ', '遭拒 ') + round.failed + ' · ' + t('still waiting ', '仍在等待 ') + round.waiting,
        kind: round.failed ? 'warn' : 'success'
      })));
      for (const design of Object.keys(names)) {
        const result = simulateContention(settings(design));
        say(box, design, names[design] + ' · ' + t('settled ', '完成 ') + result.served + ' · ' + t('rejected transactions ', '遭拒的交易 ')
          + result.failed + ' · ' + t('waiting at the end ', '結束時仍在等待 ') + result.waiting + ' · ' + t('mean wait of settled users ', '已完成者的平均等待 ')
          + result.meanWait.toFixed(1) + t(' blocks', ' 個區塊'), design === chosen ? 'success' : '');
      }
      say(box, 'verdict', names[chosen] + t(': ', '：') + shown.served + t(' of ', ' / ') + (shown.served + shown.waiting)
        + t(' users settled, ', ' 位使用者完成，') + shown.failed + t(' transactions rejected for a spent input.', ' 筆交易因輸入已被花費而遭拒。'),
        shown.failed ? 'warn' : 'success');
    }
    box.addEventListener('input', update);
    update();
  }

  register('output-explorer', outputExplorerLab);
  register('vesting', vestingLab);
  register('two-phase', twoPhaseLab);
  register('one-shot', oneShotLab);
  register('contention', contentionLab);
})();
