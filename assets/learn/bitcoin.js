'use strict';
/* Bitcoin part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /** Smallest P2WPKH output that the default relay policy forwards, in satoshis. */
  const dustLimit = 294;
  /** Extra fee rate that the simplified mempool asks of a replacement, in satoshis per virtual byte. */
  const incrementalRate = 1;

  /**
   * Approximate serialized size of one input of each common type. base counts the bytes hashed
   * into the txid and witness counts the witness bytes, assuming 72-byte ECDSA signatures,
   * 64-byte Schnorr signatures and compressed public keys.
   */
  const inputSizes = {
    'p2pkh': {base: 148, witness: 0},
    'p2sh-p2wpkh': {base: 64, witness: 108},
    'p2wpkh': {base: 41, witness: 108},
    'p2wsh-2of3': {base: 41, witness: 254},
    'p2tr': {base: 41, witness: 66}
  };
  /** Serialized size of one output of each common type, in bytes. */
  const outputSizes = {'p2pkh': 34, 'p2sh': 32, 'p2wpkh': 31, 'p2wsh': 43, 'p2tr': 43};

  /**
   * Turn a hexadecimal string into bytes.
   * @param {string} hex Spaces and line breaks are ignored.
   * @returns {number[]|null} The bytes, or null when the text is not whole bytes of hexadecimal.
   */
  function hexToBytes(hex) {
    const clean = String(hex).replace(/\s+/g, '').toLowerCase();
    if (!clean || clean.length % 2 || /[^0-9a-f]/.test(clean)) return null;
    return clean.match(/../g).map(pair => parseInt(pair, 16));
  }

  /**
   * Turn bytes into a lowercase hexadecimal string.
   * @param {number[]} bytes
   * @returns {string}
   */
  function bytesToHex(bytes) {
    return bytes.map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Read bytes as an unsigned little-endian integer.
   * @param {number[]} bytes At most six bytes are exact; values in this course stay below that.
   * @returns {number}
   */
  function littleEndian(bytes) {
    return bytes.reduce((sum, byte, index) => sum + byte * 256 ** index, 0);
  }

  /**
   * Name the standard template that an output script follows.
   * @param {string} hex The scriptPubKey.
   * @returns {string} p2pk, p2pkh, p2sh, p2wpkh, p2wsh, p2tr, nulldata or other.
   */
  function classifyScript(hex) {
    const templates = [['p2pkh', /^76a914[0-9a-f]{40}88ac$/], ['p2sh', /^a914[0-9a-f]{40}87$/], ['p2wpkh', /^0014[0-9a-f]{40}$/],
      ['p2wsh', /^0020[0-9a-f]{64}$/], ['p2tr', /^5120[0-9a-f]{64}$/], ['p2pk', /^(21[0-9a-f]{66}|41[0-9a-f]{130})ac$/], ['nulldata', /^6a/]];
    const found = templates.find(([, pattern]) => pattern.test(hex));
    return found ? found[0] : 'other';
  }

  /**
   * @typedef {{key: string, index: number, item: number, start: number, length: number, hex: string,
   *   value: (number|string), witness: boolean}} TxField
   * One field of a serialized transaction. index is the input or output it belongs to and item the
   * witness item, or -1. witness marks bytes that are left out of the txid.
   */

  /**
   * Split a serialized transaction into its fields and work out its sizes.
   * @param {string} hex The transaction in the legacy or the SegWit serialization.
   * @returns {{ok: boolean, reason: string, fields: TxField[], segwit: boolean, inputs: number, outputs: number,
   *   size: number, baseSize: number, weight: number, vsize: number, coinbase: boolean, outputTotal: number}}
   *   The reason is ok, hex, truncated, inputs or trailing; the other values are present when ok.
   */
  function decodeTransaction(hex) {
    const bytes = hexToBytes(hex);
    if (!bytes) return {ok: false, reason: 'hex'};
    const fields = [];
    let at = 0;
    /**
     * Take the next bytes as one field.
     * @param {string} key
     * @param {number} length
     * @param {number} [index]
     * @param {number} [item]
     * @returns {TxField}
     */
    function take(key, length, index = -1, item = -1) {
      if (at + length > bytes.length) throw new RangeError('truncated');
      const part = bytes.slice(at, at + length);
      const field = {key, index, item, start: at, length, hex: bytesToHex(part), value: littleEndian(part.slice(0, 6)), witness: false};
      fields.push(field);
      at += length;
      return field;
    }
    /**
     * Take a CompactSize count: one byte below 253, otherwise a marker byte and 2, 4 or 8 bytes.
     * @param {string} key
     * @param {number} [index]
     * @param {number} [item]
     * @returns {number}
     */
    function count(key, index = -1, item = -1) {
      if (at >= bytes.length) throw new RangeError('truncated');
      const first = bytes[at];
      const field = take(key, first < 253 ? 1 : first === 253 ? 3 : first === 254 ? 5 : 9, index, item);
      if (first >= 253) field.value = littleEndian(hexToBytes(field.hex).slice(1, 7));
      return field.value;
    }
    try {
      take('version', 4);
      const segwit = bytes[at] === 0 && bytes[at + 1] === 1;
      if (segwit) {
        take('marker', 1).witness = true;
        take('flag', 1).witness = true;
      }
      const inputs = count('input-count');
      if (!inputs) return {ok: false, reason: 'inputs'};
      for (let index = 0; index < inputs; index++) {
        const previous = take('prev-txid', 32, index);
        previous.value = bytesToHex(hexToBytes(previous.hex).reverse());
        take('prev-index', 4, index);
        take('script-sig', count('script-sig-length', index), index).value = '';
        take('sequence', 4, index);
      }
      const outputs = count('output-count');
      let outputTotal = 0;
      for (let index = 0; index < outputs; index++) {
        outputTotal += take('value', 8, index).value;
        const script = take('script-pubkey', count('script-pubkey-length', index), index);
        script.value = classifyScript(script.hex);
      }
      if (segwit) {
        for (let index = 0; index < inputs; index++) {
          const start = fields.length;
          const items = count('witness-count', index);
          for (let item = 0; item < items; item++) take('witness-item', count('witness-length', index, item), index, item).value = '';
          for (const field of fields.slice(start)) field.witness = true;
        }
      }
      take('locktime', 4);
      if (at !== bytes.length) return {ok: false, reason: 'trailing'};
      const size = bytes.length;
      const baseSize = size - fields.filter(field => field.witness).reduce((sum, field) => sum + field.length, 0);
      const first = fields.find(field => field.key === 'prev-txid'), spot = fields.find(field => field.key === 'prev-index');
      return {ok: true, reason: 'ok', fields, segwit, inputs, outputs, size, baseSize, weight: baseSize * 3 + size,
        vsize: Math.ceil((baseSize * 3 + size) / 4), coinbase: inputs === 1 && /^0+$/.test(first.hex) && spot.value === 0xffffffff, outputTotal};
    } catch (error) {
      if (error instanceof RangeError) return {ok: false, reason: 'truncated'};
      throw error;
    }
  }

  /**
   * Made-up bytes that look random and are the same on every run, as hexadecimal.
   * @param {number} seed
   * @param {number} length Number of bytes.
   * @returns {string}
   */
  function filler(seed, length) {
    let state = seed * 7919 + 1;
    const bytes = [];
    for (let index = 0; index < length; index++) {
      state = state * 48271 % 2147483647;
      bytes.push(Math.floor(state / 4096) % 256);
    }
    return bytesToHex(bytes);
  }

  /**
   * An integer as little-endian hexadecimal.
   * @param {number} value
   * @param {number} length Number of bytes.
   * @returns {string}
   */
  function little(value, length) {
    const bytes = [];
    for (let index = 0; index < length; index++) bytes.push(Math.floor(value / 256 ** index) % 256);
    return bytesToHex(bytes);
  }

  /**
   * A sample transaction with a real layout and made-up keys, hashes and signatures.
   * @param {string} kind segwit (one P2WPKH input, two outputs), legacy (one P2PKH input, two
   *   outputs) or coinbase (the first transaction of a block).
   * @returns {{hex: string, inputTotal: number}} inputTotal is the value of the spent outputs,
   *   which a node reads from its UTXO set and the transaction itself does not contain.
   */
  function sampleTransaction(kind) {
    const signature = '3045022100' + bytesToHex([0x80 | parseInt(filler(11, 1), 16)]) + filler(12, 31)
      + '0220' + bytesToHex([0x7f & parseInt(filler(13, 1), 16)]) + filler(14, 31) + '01';
    const publicKey = '02' + filler(15, 32);
    if (kind === 'legacy') {
      return {inputTotal: 50000, hex: '01000000' + '01' + filler(4, 32) + little(0, 4) + '6b' + '48' + signature + '21' + publicKey + 'ffffffff'
        + '02' + little(30000, 8) + '1976a914' + filler(5, 20) + '88ac' + little(17740, 8) + '1976a914' + filler(6, 20) + '88ac' + little(0, 4)};
    }
    if (kind === 'coinbase') {
      return {inputTotal: 0, hex: '02000000' + '0001' + '01' + '00'.repeat(32) + 'ffffffff' + '0d' + '03' + little(840000, 3) + '08' + filler(7, 8) + 'ffffffff'
        + '02' + little(332500000, 8) + '160014' + filler(9, 20) + little(0, 8) + '266a24aa21a9ed' + filler(8, 32)
        + '01' + '20' + '00'.repeat(32) + little(0, 4)};
    }
    return {inputTotal: 80000, hex: '02000000' + '0001' + '01' + filler(1, 32) + little(1, 4) + '00' + 'fdffffff'
      + '02' + little(50000, 8) + '160014' + filler(2, 20) + little(28590, 8) + '160014' + filler(3, 20)
      + '02' + '48' + signature + '21' + publicKey + little(840000, 4)};
  }

  /**
   * @typedef {{type: string, id: (string|undefined), value: (number|undefined)}} StackItem
   * A value on the simulated Script stack. The type is sig (a signature made with the key named
   * id), key (the public key named id), hash (the hash of the public key named id), num or empty.
   */

  /**
   * @typedef {{op: string, item: (StackItem|undefined), from: string}} ScriptOp
   * One step of a script: an opcode, or PUSH with the item it pushes. from is unlock or lock.
   */

  /**
   * The text shown for a stack item.
   * @param {StackItem} item
   * @returns {string}
   */
  function itemLabel(item) {
    if (item.type === 'sig') return 'sig(' + item.id + ')';
    if (item.type === 'key') return 'pubKey(' + item.id + ')';
    if (item.type === 'hash') return 'hash160(pubKey ' + item.id + ')';
    return item.type === 'num' ? String(item.value) : '<empty>';
  }

  /**
   * Whether Script reads a stack item as true. Only the empty value and zero are false here.
   * @param {StackItem} item
   * @returns {boolean}
   */
  function truthy(item) {
    return item.type !== 'empty' && !(item.type === 'num' && item.value === 0);
  }

  /**
   * Simulated signature check: a signature passes only against the public key it names.
   * @param {StackItem} signature
   * @param {StackItem} key
   * @returns {boolean}
   */
  function signatureMatches(signature, key) {
    return signature.type === 'sig' && key.type === 'key' && signature.id === key.id;
  }

  /**
   * Execute one step on a stack without changing it.
   * @param {StackItem[]} stack Bottom first.
   * @param {ScriptOp} step
   * @returns {{ok: boolean, code: string, stack: StackItem[]}} code says what happened: push, dup,
   *   hash, equal, checksig-true, checksig-false, multisig-true or multisig-false when ok, and
   *   underflow, not-equal, dummy or unknown when the script fails at this step.
   */
  function stepScript(stack, step) {
    const next = stack.slice();
    /**
     * The result of a step that ends the script as a failure.
     * @param {string} code
     * @returns {{ok: boolean, code: string, stack: StackItem[]}}
     */
    const fail = code => ({ok: false, code, stack});
    /**
     * The value that a check pushes: 1 for true, the empty value for false.
     * @param {boolean} pass
     * @returns {StackItem}
     */
    const flag = pass => pass ? {type: 'num', value: 1} : {type: 'empty'};
    if (step.op === 'PUSH') return {ok: true, code: 'push', stack: [...next, step.item]};
    if (step.op === 'OP_DUP') {
      if (!next.length) return fail('underflow');
      return {ok: true, code: 'dup', stack: [...next, next[next.length - 1]]};
    }
    if (step.op === 'OP_HASH160') {
      if (!next.length) return fail('underflow');
      const top = next.pop();
      return {ok: true, code: 'hash', stack: [...next, {type: 'hash', id: top.type === 'key' ? top.id : itemLabel(top)}]};
    }
    if (step.op === 'OP_EQUALVERIFY') {
      if (next.length < 2) return fail('underflow');
      const b = next.pop(), a = next.pop();
      return a.type === b.type && a.id === b.id && a.value === b.value ? {ok: true, code: 'equal', stack: next} : fail('not-equal');
    }
    if (step.op === 'OP_CHECKSIG') {
      if (next.length < 2) return fail('underflow');
      const key = next.pop(), signature = next.pop(), pass = signatureMatches(signature, key);
      return {ok: true, code: pass ? 'checksig-true' : 'checksig-false', stack: [...next, flag(pass)]};
    }
    if (step.op === 'OP_CHECKMULTISIG') {
      const keys = [], signatures = [];
      const total = next.length ? next.pop() : null;
      if (!total || total.type !== 'num' || next.length < total.value) return fail('underflow');
      for (let index = 0; index < total.value; index++) keys.unshift(next.pop());
      const needed = next.length ? next.pop() : null;
      if (!needed || needed.type !== 'num' || needed.value > total.value || next.length < needed.value) return fail('underflow');
      for (let index = 0; index < needed.value; index++) signatures.unshift(next.pop());
      if (!next.length) return fail('underflow');
      if (next.pop().type !== 'empty') return fail('dummy');
      let matched = 0;
      for (let index = 0; index < keys.length && matched < signatures.length; index++) {
        if (signatureMatches(signatures[matched], keys[index])) matched++;
      }
      const pass = matched === signatures.length;
      return {ok: true, code: pass ? 'multisig-true' : 'multisig-false', stack: [...next, flag(pass)]};
    }
    return fail('unknown');
  }

  /**
   * The unlocking and locking steps of one scenario of the Script stepper.
   * @param {string} name p2pkh-valid, p2pkh-wrong-key, p2pkh-wrong-signature, multisig-valid,
   *   multisig-one-signature, multisig-wrong-order, multisig-wrong-signature or multisig-no-dummy.
   * @returns {ScriptOp[]} An empty list for an unknown name.
   */
  function scriptScenario(name) {
    /**
     * A push step.
     * @param {string} from
     * @param {string} type
     * @param {(string|number)} [value] The key name, or the number of a num item.
     * @returns {ScriptOp}
     */
    const push = (from, type, value) => ({op: 'PUSH', from, item: type === 'num' ? {type, value} : type === 'empty' ? {type} : {type, id: value}});
    /**
     * An opcode step of the locking script.
     * @param {string} op
     * @returns {ScriptOp}
     */
    const lock = op => ({op, from: 'lock'});
    const p2pkh = [lock('OP_DUP'), lock('OP_HASH160'), push('lock', 'hash', 'A'), lock('OP_EQUALVERIFY'), lock('OP_CHECKSIG')];
    const multisig = [push('lock', 'num', 2), push('lock', 'key', 'A'), push('lock', 'key', 'B'), push('lock', 'key', 'C'),
      push('lock', 'num', 3), lock('OP_CHECKMULTISIG')];
    const unlocking = {
      'p2pkh-valid': [['sig', 'A'], ['key', 'A']],
      'p2pkh-wrong-key': [['sig', 'M'], ['key', 'M']],
      'p2pkh-wrong-signature': [['sig', 'M'], ['key', 'A']],
      'multisig-valid': [['empty'], ['sig', 'A'], ['sig', 'C']],
      'multisig-one-signature': [['empty'], ['sig', 'A']],
      'multisig-wrong-order': [['empty'], ['sig', 'C'], ['sig', 'A']],
      'multisig-wrong-signature': [['empty'], ['sig', 'A'], ['sig', 'M']],
      'multisig-no-dummy': [['sig', 'A'], ['sig', 'C']]
    };
    if (!Object.hasOwn(unlocking, name)) return [];
    return [...unlocking[name].map(([type, value]) => push('unlock', type, value)), ...(name.startsWith('p2pkh') ? p2pkh : multisig)];
  }

  /**
   * Run a script from an empty stack and record the stack after every step.
   * @param {ScriptOp[]} steps
   * @returns {{steps: Array<{ok: boolean, code: string, stack: StackItem[]}>, failedAt: number, valid: boolean, verdict: string}}
   *   Execution stops at the first failing step, whose position is failedAt (-1 when none fails).
   *   The verdict is valid, failed-step, false-top (the script ran but left a false value on top)
   *   or empty-stack.
   */
  function runScript(steps) {
    const done = [];
    let stack = [];
    for (const step of steps) {
      const result = stepScript(stack, step);
      done.push(result);
      if (!result.ok) return {steps: done, failedAt: done.length - 1, valid: false, verdict: 'failed-step'};
      stack = result.stack;
    }
    const verdict = !stack.length ? 'empty-stack' : truthy(stack[stack.length - 1]) ? 'valid' : 'false-top';
    return {steps: done, failedAt: -1, valid: verdict === 'valid', verdict};
  }

  /**
   * Estimate the weight of a transaction from the number of inputs and outputs of each type.
   * @param {Object<string, number>} inputs Count per input type: p2pkh, p2sh-p2wpkh, p2wpkh, p2wsh-2of3, p2tr.
   * @param {Object<string, number>} outputs Count per output type: p2pkh, p2sh, p2wpkh, p2wsh, p2tr.
   * @returns {{base: number, witness: number, size: number, weight: number, vsize: number, segwit: boolean}|null}
   *   Sizes in bytes, weight in weight units and vsize in virtual bytes; null when a count is not a
   *   whole number from 0 to 252, a type is unknown, or there is no input or no output.
   */
  function transactionWeight(inputs, outputs) {
    let base = 10, witness = 0, plain = 0, ins = 0, outs = 0;
    for (const [type, count] of Object.entries(inputs)) {
      if (!Object.hasOwn(inputSizes, type) || !Number.isInteger(count) || count < 0) return null;
      base += inputSizes[type].base * count;
      witness += inputSizes[type].witness * count;
      if (!inputSizes[type].witness) plain += count;
      ins += count;
    }
    for (const [type, count] of Object.entries(outputs)) {
      if (!Object.hasOwn(outputSizes, type) || !Number.isInteger(count) || count < 0) return null;
      base += outputSizes[type] * count;
      outs += count;
    }
    if (!ins || !outs || ins > 252 || outs > 252) return null;
    const segwit = witness > 0;
    if (segwit) witness += 2 + plain;
    const weight = base * 4 + witness;
    return {base, witness, size: base + witness, weight, vsize: Math.ceil(weight / 4), segwit};
  }

  /**
   * The fee of a transaction of a given size at a given rate, rounded up to a whole satoshi.
   * @param {number} vsize Virtual bytes.
   * @param {number} rate Satoshis per virtual byte.
   * @returns {number} The fee in satoshis, or NaN when either number is not positive.
   */
  function feeFor(vsize, rate) {
    return vsize > 0 && rate > 0 ? Math.ceil(vsize * rate) : NaN;
  }

  /**
   * The dust threshold of an output: the fee, at the dust relay rate, of creating it and later
   * spending it, as the default policy of the reference node counts it.
   * @param {string} type p2pkh, p2sh, p2wpkh, p2wsh or p2tr.
   * @param {number} [rate] Dust relay rate in satoshis per virtual byte.
   * @returns {number} Satoshis, or NaN for an unknown type.
   */
  function dustThreshold(type, rate = 3) {
    if (!Object.hasOwn(outputSizes, type)) return NaN;
    const spend = ['p2wpkh', 'p2wsh', 'p2tr'].includes(type) ? 67 : 148;
    return Math.round((outputSizes[type] + spend) * rate);
  }

  /**
   * @typedef {{id: string, owner: string, value: number, spent: boolean}} Coin
   * A confirmed P2WPKH output. The id is the creating transaction and the output index.
   */

  /**
   * @typedef {{id: string, inputs: string[], payee: string, amount: number, change: number, fee: number, vsize: number}} PendingTx
   * A transaction waiting in the simplified mempool.
   */

  /**
   * @typedef {{coins: Coin[], mempool: PendingTx[], height: number, count: number}} WalletState
   * The confirmed outputs, the unconfirmed transactions, the chain height and a transaction counter.
   */

  /**
   * @typedef {{reason: string, total: number, amount: number, change: number, fee: number, vsize: number}} PaymentPlan
   * A payment worked out from chosen inputs. The reason is valid, amount, rate, spent, owner, dust or funds.
   */

  /**
   * The starting state: five confirmed outputs that belong to Alice and an empty mempool.
   * @returns {WalletState}
   */
  function initialWallet() {
    return {
      coins: [80000, 45000, 20000, 6000, 1500].map((value, index) => ({id: 'a' + index + ':0', owner: 'Alice', value, spent: false})),
      mempool: [], height: 840000, count: 0
    };
  }

  /**
   * Work out a payment from chosen inputs without changing anything. Every input and output is
   * P2WPKH. Change below the dust limit is not created and is left to the fee instead.
   * @param {Coin[]} coins
   * @param {string[]} inputs Ids of the outputs to spend.
   * @param {number} amount Payment in satoshis.
   * @param {number} rate Target fee rate in satoshis per virtual byte.
   * @returns {PaymentPlan}
   */
  function planPayment(coins, inputs, amount, rate) {
    const chosen = inputs.map(id => coins.find(coin => coin.id === id));
    const total = chosen.reduce((sum, coin) => sum + (coin ? coin.value : 0), 0);
    const plan = {reason: 'valid', total, amount, change: 0, fee: 0, vsize: 0};
    /**
     * The plan with a reason that rejects it.
     * @param {string} reason
     * @returns {PaymentPlan}
     */
    const reject = reason => ({...plan, reason});
    if (!Number.isSafeInteger(amount) || amount <= 0) return reject('amount');
    if (!(rate > 0) || !Number.isFinite(rate)) return reject('rate');
    if (chosen.some(coin => !coin || coin.spent) || new Set(inputs).size !== inputs.length) return reject('spent');
    if (chosen.some(coin => coin.owner !== 'Alice')) return reject('owner');
    if (amount < dustLimit) return reject('dust');
    if (!chosen.length) return reject('funds');
    const withChange = transactionWeight({p2wpkh: chosen.length}, {p2wpkh: 2}).vsize;
    const change = total - amount - feeFor(withChange, rate);
    if (change >= dustLimit) return {...plan, change, fee: total - amount - change, vsize: withChange};
    const alone = transactionWeight({p2wpkh: chosen.length}, {p2wpkh: 1}).vsize;
    if (total - amount < feeFor(alone, rate)) return reject('funds');
    return {...plan, fee: total - amount, vsize: alone};
  }

  /**
   * Choose Alice's unspent outputs for a payment.
   * @param {Coin[]} coins
   * @param {number} amount
   * @param {number} rate
   * @param {string} strategy largest (largest first), smallest (smallest first) or exact (the
   *   combination that needs no change output and overpays least, falling back to largest first).
   * @param {string[]} [excluded] Ids that must not be chosen, such as outputs used by a waiting transaction.
   * @returns {string[]} Ids of the chosen outputs; they may not be enough to pay.
   */
  function selectCoins(coins, amount, rate, strategy, excluded = []) {
    const usable = coins.filter(coin => !coin.spent && coin.owner === 'Alice' && !excluded.includes(coin.id));
    if (strategy === 'exact') {
      let best = null;
      for (let mask = 1; mask < 2 ** usable.length; mask++) {
        const ids = usable.filter((coin, index) => Math.floor(mask / 2 ** index) % 2).map(coin => coin.id);
        const plan = planPayment(coins, ids, amount, rate);
        if (plan.reason !== 'valid' || plan.change) continue;
        const extra = plan.fee - feeFor(plan.vsize, rate);
        if (!best || extra < best.extra) best = {ids, extra};
      }
      if (best) return best.ids;
    }
    const ordered = usable.slice().sort((a, b) => strategy === 'smallest' ? a.value - b.value : b.value - a.value);
    const ids = [];
    for (const coin of ordered) {
      ids.push(coin.id);
      if (planPayment(coins, ids, amount, rate).reason === 'valid') break;
    }
    return ids;
  }

  /**
   * Offer a payment to the simplified mempool. A payment that shares an input with waiting
   * transactions is a replacement: it is accepted only when it pays a higher fee rate than each
   * of them and its fee exceeds their fees by its own size times the incremental rate.
   * @param {WalletState} state
   * @param {{inputs: string[], amount: number, rate: number, payee: string}} payment
   * @returns {{reason: string, state: WalletState, plan: PaymentPlan, replaced: PendingTx[], needed: number}}
   *   The reason is accepted, replaced, low-replacement or one of the rejections of planPayment.
   *   needed is the smallest fee that a replacement had to pay. A rejected payment returns the
   *   same state.
   */
  function submitPayment(state, payment) {
    const plan = planPayment(state.coins, payment.inputs, payment.amount, payment.rate);
    if (plan.reason !== 'valid') return {reason: plan.reason, state, plan, replaced: [], needed: 0};
    const replaced = state.mempool.filter(tx => tx.inputs.some(id => payment.inputs.includes(id)));
    const needed = replaced.length ? replaced.reduce((sum, tx) => sum + tx.fee, 0) + plan.vsize * incrementalRate : 0;
    if (replaced.some(tx => plan.fee / plan.vsize <= tx.fee / tx.vsize) || plan.fee < needed) {
      return {reason: 'low-replacement', state, plan, replaced, needed};
    }
    const tx = {id: 'tx' + (state.count + 1), inputs: payment.inputs.slice(), payee: payment.payee, amount: plan.amount,
      change: plan.change, fee: plan.fee, vsize: plan.vsize};
    const next = {...state, mempool: [...state.mempool.filter(other => !replaced.includes(other)), tx], count: state.count + 1};
    return {reason: replaced.length ? 'replaced' : 'accepted', state: next, plan, replaced, needed};
  }

  /**
   * Confirm every waiting transaction in a new block: its inputs become spent, and its payment
   * and change become new outputs.
   * @param {WalletState} state
   * @returns {WalletState} A new state one block higher.
   */
  function mineBlock(state) {
    const used = state.mempool.flatMap(tx => tx.inputs);
    const coins = state.coins.map(coin => used.includes(coin.id) ? {...coin, spent: true} : coin);
    for (const tx of state.mempool) {
      coins.push({id: tx.id + ':0', owner: tx.payee, value: tx.amount, spent: false});
      if (tx.change) coins.push({id: tx.id + ':1', owner: 'Alice', value: tx.change, spent: false});
    }
    return {...state, coins, mempool: [], height: state.height + 1};
  }

  /**
   * Which spending paths of a hashed timelock contract can be confirmed in the next block.
   * The claim path needs the preimage of the hash and the receiver's signature. The refund path
   * needs the payer's signature and a transaction locktime of at least the timeout, and a
   * transaction with locktime T can first be included in block T + 1.
   * @param {{tip: number, funded: number, timeout: number, secret: string, spent: (string|undefined)}} contract
   *   tip is the height of the newest block, funded the block that confirmed the contract output,
   *   secret what the receiver holds (correct, wrong or none) and spent the path that already
   *   spent the output, if any.
   * @returns {{claim: {valid: boolean, reason: string}, refund: {valid: boolean, reason: string, wait: number}, race: boolean}}
   *   Reasons: ok, unfunded, spent, no-preimage, wrong-preimage and locked. wait is the number of
   *   blocks still to be mined before the refund can be included in the next block.
   */
  function htlcPaths(contract) {
    const {tip, funded, timeout, secret, spent} = contract;
    const wait = Math.max(0, timeout - tip, funded - tip);
    /**
     * The same reason for both paths, when the output cannot be spent at all.
     * @param {string} reason
     * @returns {{claim: Object, refund: Object, race: boolean}}
     */
    const neither = reason => ({claim: {valid: false, reason}, refund: {valid: false, reason, wait}, race: false});
    if (spent) return neither('spent');
    if (tip < funded) return neither('unfunded');
    const claim = secret === 'correct' ? 'ok' : secret === 'wrong' ? 'wrong-preimage' : 'no-preimage';
    const refund = wait ? 'locked' : 'ok';
    return {claim: {valid: claim === 'ok', reason: claim}, refund: {valid: refund === 'ok', reason: refund, wait},
      race: claim === 'ok' && refund === 'ok'};
  }

  /**
   * Whether an input with a relative timelock measured in blocks can be confirmed in the next block.
   * An output confirmed in block C and spent with a delay of D can first be spent in block C + D.
   * @param {{tip: number, confirmed: number, delay: number}} lock
   * @returns {{valid: boolean, reason: string, earliest: number, wait: number}} The reason is ok,
   *   unconfirmed or locked. earliest is the first block that may include the spend and wait the
   *   number of blocks still to be mined before that block is the next one.
   */
  function relativeLock(lock) {
    const earliest = Math.max(lock.confirmed + lock.delay, lock.confirmed + 1);
    const wait = Math.max(0, earliest - 1 - lock.tip);
    if (lock.tip < lock.confirmed) return {valid: false, reason: 'unconfirmed', earliest, wait};
    return {valid: wait === 0, reason: wait ? 'locked' : 'ok', earliest, wait};
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {hexToBytes, bytesToHex, classifyScript, decodeTransaction, sampleTransaction, itemLabel, stepScript, scriptScenario,
      runScript, transactionWeight, feeFor, dustThreshold, initialWallet, planPayment, selectCoins, submitPayment, mineBlock, htlcPaths,
      relativeLock, inputSizes, outputSizes, dustLimit};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, output, say, trace, field} = window.BiglupLearn;

  /**
   * A whole number with thousands separators.
   * @param {number} value
   * @returns {string}
   */
  const grouped = value => Math.round(value).toLocaleString('en-US');

  /**
   * The name of a script template in the page language.
   * @param {string} kind A result of classifyScript.
   * @returns {string}
   */
  function templateName(kind) {
    return {
      'p2pk': 'P2PK', 'p2pkh': 'P2PKH', 'p2sh': 'P2SH', 'p2wpkh': 'P2WPKH', 'p2wsh': 'P2WSH', 'p2tr': 'P2TR',
      'nulldata': t('OP_RETURN data output', 'OP_RETURN 資料輸出'), 'other': t('no standard template', '不屬於標準範本')
    }[kind];
  }

  /**
   * Transaction decoder widget: walk through the fields of a serialized sample transaction and
   * see which bytes count towards the txid.
   * @param {Element} box
   */
  function decoderLab(box) {
    const sample = field(box, 'sample'), chooser = field(box, 'field'), view = field(box, 'view');
    let decoded = null, inputTotal = 0, current = 0;
    /**
     * The name of a field, with the input or output it belongs to.
     * @param {TxField} part
     * @returns {string}
     */
    function fieldName(part) {
      const names = {
        'version': t('version', '版本 version'), 'marker': t('SegWit marker', 'SegWit 標記 marker'), 'flag': t('SegWit flag', 'SegWit 旗標 flag'),
        'input-count': t('input count', '輸入數量'), 'prev-txid': t('previous txid', '前一筆交易的 txid'), 'prev-index': t('previous output index', '前一筆輸出的索引'),
        'script-sig-length': t('scriptSig length', 'scriptSig 長度'), 'script-sig': 'scriptSig', 'sequence': 'sequence',
        'output-count': t('output count', '輸出數量'), 'value': t('value', '金額 value'), 'script-pubkey-length': t('scriptPubKey length', 'scriptPubKey 長度'),
        'script-pubkey': 'scriptPubKey', 'witness-count': t('witness item count', '見證元素數量'), 'witness-length': t('witness item length', '見證元素長度'),
        'witness-item': t('witness item', '見證元素'), 'locktime': 'locktime'
      };
      const owner = part.key.startsWith('witness') || ['prev-txid', 'prev-index', 'script-sig-length', 'script-sig', 'sequence'].includes(part.key)
        ? t('input ', '輸入 ') + part.index + ' · ' : part.index >= 0 ? t('output ', '輸出 ') + part.index + ' · ' : '';
      return owner + names[part.key] + (part.item >= 0 ? ' ' + part.item : '');
    }
    /**
     * What a field means, with its decoded value.
     * @param {TxField} part
     * @returns {string}
     */
    function meaning(part) {
      const meanings = {
        'version': () => t('Value ' + part.value + ', little-endian. Version 2 or higher enables relative timelocks in sequence.', '數值 ' + part.value + '，小端序。版本 2 以上才會啟用 sequence 的相對時間鎖。'),
        'marker': () => t('A zero where the input count would be. Together with the flag it says that witness data follows the outputs.', '在原本放輸入數量的位置填 0，與旗標一起表示輸出之後還有見證資料。'),
        'flag': () => t('Must be 1 in the current format.', '目前的格式中必須為 1。'),
        'input-count': () => t(part.value + ' input(s), as a CompactSize number.', part.value + ' 筆輸入，以 CompactSize 編碼。'),
        'prev-txid': () => decoded.coinbase ? t('All zeros: a coinbase input spends no earlier output.', '全為 0：Coinbase 輸入不花費任何既有輸出。')
          : t('The transaction that created the output being spent. Stored reversed; shown the usual way it is ', '建立這筆被花費輸出的交易。儲存時位元組順序相反；一般顯示為 ') + part.value.slice(0, 16) + '…',
        'prev-index': () => decoded.coinbase ? t('0xffffffff, the other half of the null outpoint of a coinbase.', '0xffffffff，與全 0 的 txid 一起構成 Coinbase 的空輸出點。')
          : t('Output number ' + part.value + ' of that transaction. Txid and index together are the outpoint.', '該交易的第 ' + part.value + ' 筆輸出。txid 與索引合稱輸出點。'),
        'script-sig-length': () => t(part.value + ' byte(s) of unlocking script follow.', '接下來有 ' + part.value + ' 位元組的解鎖指令碼。'),
        'script-sig': () => decoded.coinbase ? t('Free-form in a coinbase, but it must begin with the block height: 03 then 840000 in little-endian.', 'Coinbase 的 scriptSig 內容自由，但開頭必須是區塊高度：03 之後是小端序的 840000。')
          : part.length ? t('The unlocking script: a 72-byte signature and a 33-byte public key, each behind its push length.', '解鎖指令碼：72 位元組的簽章與 33 位元組的公鑰，各自前面有推入長度。')
            : t('Empty: a native SegWit input keeps its signature in the witness.', '空的：原生 SegWit 輸入把簽章放在見證資料。'),
        'sequence': () => part.value === 0xffffffff
          ? t('0xffffffff: final. If every input says this, locktime is ignored.', '0xffffffff：最終值。所有輸入都是這個值時，locktime 會被忽略。')
          : t('0x' + part.value.toString(16) + ': below 0xffffffff, so locktime is enforced. A value below 0xfffffffe also signals that the sender may replace the transaction.',
            '0x' + part.value.toString(16) + '：低於 0xffffffff，因此 locktime 會生效。低於 0xfffffffe 時也表示發送者可能替換這筆交易。'),
        'output-count': () => t(part.value + ' output(s).', part.value + ' 筆輸出。'),
        'value': () => t(grouped(part.value) + ' satoshis as a 64-bit little-endian integer.', grouped(part.value) + ' 聰，64 位元小端序整數。'),
        'script-pubkey-length': () => t(part.value + ' byte(s) of locking script follow.', '接下來有 ' + part.value + ' 位元組的鎖定指令碼。'),
        'script-pubkey': () => t('The locking script. Template: ', '鎖定指令碼。範本：') + templateName(part.value) + t('.', '。'),
        'witness-count': () => t(part.value + ' witness item(s) for this input.', '這筆輸入有 ' + part.value + ' 個見證元素。'),
        'witness-length': () => t('The next witness item is ' + part.value + ' byte(s) long.', '下一個見證元素長 ' + part.value + ' 位元組。'),
        'witness-item': () => decoded.coinbase ? t('The witness reserved value of a coinbase: 32 zero bytes.', 'Coinbase 的見證保留值：32 個 0 位元組。')
          : part.length > 40 ? t('The signature (made up here), ending in the signature hash type 01.', '簽章（此處為虛構值），結尾的 01 是簽章雜湊類型。') : t('The public key (made up here).', '公鑰（此處為虛構值）。'),
        'locktime': () => part.value === 0 ? t('0: no lock.', '0：沒有鎖定。')
          : part.value < 500000000 ? t('Block height ' + grouped(part.value) + ': the transaction can first be included in the block after that height.', '區塊高度 ' + grouped(part.value) + '：交易最早可納入該高度之後的下一個區塊。')
            : t('A Unix time, compared with the median time of the last 11 blocks.', 'Unix 時間，與最近 11 個區塊的中位數時間比較。')
      };
      return meanings[part.key]();
    }
    /** Draw the bytes, mark the chosen field and describe it. */
    function draw() {
      const bytes = output(box, 'bytes');
      bytes.replaceChildren();
      decoded.fields.forEach((part, index) => {
        const span = document.createElement('span');
        span.textContent = part.hex || '∅';
        span.dataset.field = index;
        if (index === current) span.dataset.current = 'true';
        if (view.value === 'txid' ? part.witness : view.value === 'witness' && !part.witness) span.dataset.dim = 'true';
        bytes.append(span, ' ');
      });
      chooser.value = String(current);
      control(box, 'previous').disabled = current === 0;
      control(box, 'next').disabled = current === decoded.fields.length - 1;
      const part = decoded.fields[current];
      say(box, 'verdict', fieldName(part) + t(' · offset ', ' · 位移 ') + part.start + ' · ' + part.length + t(' byte(s). ', ' 位元組。') + meaning(part)
        + ' ' + (part.witness ? t('Not hashed into the txid; only the wtxid covers it.', '不計入 txid 的雜湊，只有 wtxid 涵蓋。') : t('Hashed into both the txid and the wtxid.', 'txid 與 wtxid 的雜湊都涵蓋。')));
      const fee = decoded.coinbase ? t('no fee: a coinbase creates new coins', '沒有手續費：Coinbase 會產生新幣')
        : t('fee ', '手續費 ') + grouped(inputTotal) + ' − ' + grouped(decoded.outputTotal) + ' = ' + grouped(inputTotal - decoded.outputTotal) + ' sat';
      say(box, 'sizes', t('Total ', '總長 ') + decoded.size + t(' bytes · without witness ', ' 位元組 · 不含見證 ') + decoded.baseSize + t(' bytes · weight ', ' 位元組 · 權重 ')
        + decoded.baseSize + ' × 3 + ' + decoded.size + ' = ' + decoded.weight + ' WU · ' + decoded.vsize + ' vB · ' + fee);
    }
    /** Decode the chosen sample and list its fields in the field chooser. */
    function load() {
      const chosen = sampleTransaction(sample.value);
      decoded = decodeTransaction(chosen.hex);
      inputTotal = chosen.inputTotal;
      current = 0;
      chooser.replaceChildren();
      decoded.fields.forEach((part, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = fieldName(part);
        chooser.append(option);
      });
      draw();
    }
    sample.addEventListener('change', load);
    view.addEventListener('change', draw);
    chooser.addEventListener('change', () => { current = Number(chooser.value); draw(); });
    output(box, 'bytes').addEventListener('click', event => {
      const span = event.target.closest('[data-field]');
      if (span) { current = Number(span.dataset.field); draw(); }
    });
    action(box, 'previous', () => { current = Math.max(0, current - 1); draw(); });
    action(box, 'next', () => { current = Math.min(decoded.fields.length - 1, current + 1); draw(); });
    load();
  }

  /**
   * Script stepper widget: run a P2PKH or a 2-of-3 multisig spend one step at a time and show the
   * stack and the step where a wrong key or signature makes the script fail.
   * @param {Element} box
   */
  function scriptLab(box) {
    const scenario = field(box, 'scenario');
    let steps = [], result = null, position = 0;
    /**
     * The text of a step as it appears in a script.
     * @param {ScriptOp} step
     * @returns {string}
     */
    function stepText(step) {
      const where = step.from === 'unlock' ? t('unlocking', '解鎖') : t('locking', '鎖定');
      const word = step.op !== 'PUSH' ? step.op : step.item.type === 'empty' ? 'OP_0' : step.item.type === 'num' ? 'OP_' + step.item.value
        : t('push ', '推入 ') + itemLabel(step.item);
      return where + ' · ' + word;
    }
    /**
     * What a step did, in words.
     * @param {string} code A code of stepScript.
     * @returns {string}
     */
    function explain(code) {
      return {
        'push': t('The value is pushed onto the stack.', '把這個值推入堆疊。'),
        'dup': t('The top item is copied, so one copy can be hashed and the other kept for the signature check.', '複製堆疊頂端的元素：一份用來計算雜湊，另一份留給簽章檢查。'),
        'hash': t('The top item is replaced by its hash (SHA-256, then RIPEMD-160).', '堆疊頂端的元素換成它的雜湊（先 SHA-256，再 RIPEMD-160）。'),
        'equal': t('The two top items are equal. Both are removed and the script goes on.', '最上面兩個元素相等，兩者都被移除，指令碼繼續執行。'),
        'not-equal': t('The two top items differ: the public key offered does not hash to the value in the output. The script fails here.', '最上面兩個元素不同：提供的公鑰雜湊後與輸出記載的值不符。指令碼在這一步失敗。'),
        'checksig-true': t('Simulated check: the signature was made with the private key of this public key, so 1 (true) is pushed.', '模擬檢查：簽章確實出自這把公鑰對應的私鑰，因此推入 1（真）。'),
        'checksig-false': t('Simulated check: the signature does not belong to this public key, so the empty value (false) is pushed.', '模擬檢查：簽章不屬於這把公鑰，因此推入空值（假）。'),
        'multisig-true': t('Simulated check: every signature matched a public key, in the order of the keys, so 1 (true) is pushed. The extra empty item below the signatures was consumed too.', '模擬檢查：每個簽章都依公鑰的順序配對成功，因此推入 1（真）。簽章下方多出的空值也一併被取走。'),
        'multisig-false': t('Simulated check: the signatures do not match two of the keys in key order, so the empty value (false) is pushed.', '模擬檢查：簽章無法依公鑰順序配對到兩把公鑰，因此推入空值（假）。'),
        'underflow': t('The opcode needs more items than the stack holds. The script fails here.', '這個操作碼需要的元素比堆疊上的多。指令碼在這一步失敗。'),
        'dummy': t('The extra item that OP_CHECKMULTISIG removes must be empty, and here it is not. The script fails here.', 'OP_CHECKMULTISIG 額外取走的那個元素必須是空值，這裡卻不是。指令碼在這一步失敗。'),
        'unknown': t('Unknown opcode.', '未知的操作碼。')
      }[code];
    }
    /** Show the program, the stack after the last executed step and what that step did. */
    function draw() {
      trace(box, 'program', steps.map((step, index) => ({
        text: stepText(step) + (index === position - 1 ? t('  (just executed)', '  （剛執行）') : ''),
        kind: index >= position ? '' : result.steps[index].ok ? 'success' : 'warn'
      })));
      const last = position ? result.steps[position - 1] : null;
      const items = last ? last.stack : [];
      const stack = output(box, 'stack');
      stack.replaceChildren();
      for (const item of items.slice().reverse()) {
        const cell = document.createElement('li');
        cell.textContent = itemLabel(item);
        stack.append(cell);
      }
      if (!items.length) {
        const cell = document.createElement('li');
        cell.textContent = t('(empty stack)', '（堆疊是空的）');
        cell.dataset.empty = 'true';
        stack.append(cell);
      }
      const ended = position === result.steps.length;
      control(box, 'step').disabled = ended;
      control(box, 'run').disabled = ended;
      say(box, 'progress', t('Step ', '步驟 ') + position + ' / ' + steps.length + t(' · stack depth ', ' · 堆疊深度 ') + items.length + t(' · the stack is listed top first', ' · 堆疊由上而下列出'));
      if (!last) {
        say(box, 'verdict', t('Press Step to run the first item of the unlocking script.', '按「執行一步」，從解鎖指令碼的第一項開始。'));
      } else if (!last.ok) {
        say(box, 'verdict', t('Step ', '步驟 ') + position + t(' fails. ', ' 失敗。') + explain(last.code) + t(' The spend is invalid.', ' 這筆花費無效。'), 'warn');
      } else if (!ended) {
        say(box, 'verdict', explain(last.code));
      } else if (result.valid) {
        say(box, 'verdict', explain(last.code) + t(' The script ended with a true value on top: the spend is valid.', ' 指令碼結束時堆疊頂端為真：這筆花費有效。'), 'success');
      } else {
        say(box, 'verdict', explain(last.code) + t(' The script ended with a false value on top: the spend is invalid.', ' 指令碼結束時堆疊頂端為假：這筆花費無效。'), 'warn');
      }
    }
    /** Load the chosen scenario and go back to the empty stack. */
    function load() {
      steps = scriptScenario(scenario.value);
      result = runScript(steps);
      position = 0;
      draw();
    }
    scenario.addEventListener('change', load);
    action(box, 'step', () => { position = Math.min(result.steps.length, position + 1); draw(); });
    action(box, 'run', () => { position = result.steps.length; draw(); });
    action(box, 'reset', load);
    load();
  }

  /**
   * Fee and weight calculator widget: count inputs and outputs by type and see the weight, the
   * virtual size and the fee at the chosen rate.
   * @param {Element} box
   */
  function feeLab(box) {
    const rate = field(box, 'rate');
    const defaults = {'in-p2wpkh': 1, 'out-p2wpkh': 2};
    /**
     * The counts entered for one side of the transaction.
     * @param {string} side in or out.
     * @param {Object<string, *>} sizes The types of that side.
     * @returns {Object<string, number>}
     */
    function counts(side, sizes) {
      return Object.fromEntries(Object.keys(sizes).map(type => [type, field(box, side + '-' + type).valueAsNumber]));
    }
    /**
     * The name of an input or output type as the form shows it, such as P2WSH 2-of-3.
     * @param {string} type A key of the size tables.
     * @returns {string}
     */
    const typeLabel = type => type.toUpperCase().replace('-2OF3', ' 2-of-3');
    /** Work out the sizes and the fee again. */
    function update() {
      const inputs = counts('in', inputSizes), outputs = counts('out', outputSizes);
      const sizes = transactionWeight(inputs, outputs);
      if (!sizes) {
        say(box, 'sizes', '-');
        trace(box, 'parts', []);
        say(box, 'verdict', t('Enter whole numbers, with at least one input and one output and at most 252 of each.', '請輸入整數，至少一筆輸入與一筆輸出，各不超過 252 筆。'), 'warn');
        return;
      }
      const fee = feeFor(sizes.vsize, rate.valueAsNumber);
      say(box, 'sizes', t('Non-witness ', '非見證 ') + sizes.base + ' B × 4 + ' + t('witness ', '見證 ') + sizes.witness + ' B = ' + grouped(sizes.weight) + ' WU · '
        + grouped(sizes.vsize) + ' vB · ' + t('serialized ', '序列化後 ') + grouped(sizes.size) + ' B · ' + t('fee ', '手續費 ') + grouped(fee) + ' sat');
      const lines = [{text: t('Fixed part: version, counts and locktime 10 B', '固定部分：版本、數量欄位與 locktime 10 B') + (sizes.segwit ? t(', plus 2 witness B for the SegWit marker and flag', '，另有 SegWit 標記與旗標 2 個見證 B') : '')}];
      for (const [type, count] of Object.entries(inputs)) {
        if (!count) continue;
        const one = (inputSizes[type].base * 4 + (inputSizes[type].witness || (sizes.segwit ? 1 : 0))) / 4;
        lines.push({text: count + ' × ' + t('input ', '輸入 ') + typeLabel(type) + t(': about ', '：約 ') + one + ' vB' + t(' each, ', '（每筆），') + t('together ', '合計 ')
          + grouped(feeFor(one * count, rate.valueAsNumber)) + ' sat'});
      }
      for (const [type, count] of Object.entries(outputs)) {
        if (!count) continue;
        lines.push({text: count + ' × ' + t('output ', '輸出 ') + typeLabel(type) + t(': ', '：') + outputSizes[type] + ' vB' + t(' each, dust below ', '（每筆），低於 ')
          + dustThreshold(type) + t(' sat', ' sat 視為粉塵')});
      }
      trace(box, 'parts', lines);
      say(box, 'verdict', sizes.segwit
        ? t('Witness bytes count once and all other bytes four times, so this transaction pays for ' + grouped(sizes.vsize) + ' vB although it is ' + grouped(sizes.size) + ' bytes long.',
          '見證位元組只算一倍，其他位元組算四倍，所以這筆交易雖然長 ' + grouped(sizes.size) + ' 位元組，卻只需支付 ' + grouped(sizes.vsize) + ' vB 的費用。')
        : t('No input has witness data, so every byte counts four times and the virtual size equals the size in bytes.', '沒有任何輸入帶見證資料，每個位元組都算四倍，虛擬大小就等於位元組數。'));
    }
    box.addEventListener('input', update);
    action(box, 'reset', () => {
      for (const input of box.querySelectorAll('input[type="number"]')) input.value = defaults[input.name] || 0;
      rate.value = 10;
      rate.dispatchEvent(new Event('input', {bubbles: true}));
    });
    update();
  }

  /**
   * Wallet widget: choose inputs, pay at a fee rate, watch the change and the dust rule, try to
   * spend the same inputs again, replace a waiting payment with a higher fee and mine a block.
   * @param {Element} box
   */
  function walletLab(box) {
    const amount = field(box, 'amount'), rate = field(box, 'rate'), strategy = field(box, 'strategy');
    let state = initialWallet(), inputs = [state.coins[0].id], last = null;
    /**
     * Whether an output is used by a transaction waiting in the mempool.
     * @param {string} id
     * @returns {boolean}
     */
    const reserved = id => state.mempool.some(tx => tx.inputs.includes(id));
    /**
     * Why a payment was refused, or that it can be sent.
     * @param {string} reason A reason of planPayment or submitPayment.
     * @param {number} needed The fee a replacement had to reach.
     * @returns {string}
     */
    function reasonText(reason, needed) {
      return {
        'valid': t('Ready to broadcast. The inputs cover the payment, the change and the fee.', '可以廣播。輸入足以支付款項、找零與手續費。'),
        'amount': t('Enter a positive whole number of satoshis.', '請輸入正整數的聰數。'),
        'rate': t('Choose a fee rate above zero.', '請選擇大於零的費率。'),
        'spent': t('Rejected by consensus rules: an input was already spent by a confirmed transaction, or is listed twice.', '依共識規則拒絕：某筆輸入已被已確認的交易花掉，或被重複列出。'),
        'owner': t('Alice cannot sign for an output that belongs to someone else.', 'Alice 無法為別人的輸出簽章。'),
        'dust': t('Relay policy: a payment below ' + dustLimit + ' sat is dust for this output type and is not forwarded.', '轉送政策：低於 ' + dustLimit + ' sat 的付款對這種輸出而言是粉塵，節點不會轉送。'),
        'funds': t('The chosen inputs do not cover the payment and the fee at this rate. Add an input or lower the rate.', '所選輸入不足以支付款項與此費率下的手續費。請加選輸入或降低費率。'),
        'low-replacement': t('Mempool policy rejects the conflicting transaction: it spends inputs of a waiting transaction without paying enough more. It needs a higher fee rate and a fee of at least ' + grouped(needed) + ' sat. Raise the fee rate and try again.',
          '記憶池政策拒絕這筆衝突交易：它花費了等待中交易的輸入，卻沒有多付足夠的手續費。它需要更高的費率，且手續費至少 ' + grouped(needed) + ' sat。請提高費率後再試。')
      }[reason];
    }
    /**
     * Show the amounts of a plan and a message.
     * @param {PaymentPlan} plan
     * @param {string} message
     * @param {string} [kind]
     */
    function show(plan, message, kind = '') {
      const sized = plan.vsize > 0;
      say(box, 'summary', t('Inputs ', '輸入 ') + grouped(plan.total) + ' sat · ' + t('payment ', '付款 ') + (plan.reason === 'amount' ? '-' : grouped(plan.amount)) + ' sat · '
        + t('change ', '找零 ') + (sized ? grouped(plan.change) : '-') + ' sat · ' + t('fee ', '手續費 ') + (sized ? grouped(plan.fee) : '-') + ' sat · '
        + (sized ? plan.vsize + ' vB · ' + (plan.fee / plan.vsize).toFixed(1) + ' sat/vB' : '- vB'));
      say(box, 'verdict', message, kind);
    }
    /** Preview the payment that the current controls describe. */
    function preview() {
      const plan = planPayment(state.coins, inputs, amount.valueAsNumber, rate.valueAsNumber);
      let message = reasonText(plan.reason, 0);
      if (plan.reason === 'valid' && !plan.change) {
        message = t('Ready to broadcast without a change output: after paying for a change output, less than the dust limit would remain, so the whole remainder is added to the fee.', '可以廣播，但不建立找零輸出：扣掉找零輸出本身的費用後，剩餘金額低於粉塵門檻，因此全數併入手續費。');
      }
      show(plan, message, plan.reason === 'valid' ? '' : 'warn');
    }
    /** List the outputs as checkboxes and the waiting transactions, and enable the buttons that apply. */
    function draw() {
      const list = output(box, 'coins');
      list.replaceChildren();
      for (const coin of state.coins) {
        const label = document.createElement('label'), check = document.createElement('input');
        check.type = 'checkbox';
        check.value = coin.id;
        check.checked = inputs.includes(coin.id);
        check.disabled = coin.spent || coin.owner !== 'Alice' || reserved(coin.id);
        const description = document.createElement(coin.spent ? 's' : 'span');
        description.textContent = coin.owner + ' · ' + grouped(coin.value) + ' sat · ' + coin.id
          + (coin.spent ? t(' · spent', ' · 已花費') : reserved(coin.id) ? t(' · used by a waiting transaction', ' · 已被等待中的交易使用') : '');
        label.append(check, description);
        list.append(label);
      }
      const waiting = state.mempool.map(tx => tx.id + ': ' + tx.inputs.join(' + ') + ' → ' + tx.payee + ' ' + grouped(tx.amount) + ' sat, '
        + t('fee ', '手續費 ') + grouped(tx.fee) + ' sat (' + (tx.fee / tx.vsize).toFixed(1) + ' sat/vB)');
      say(box, 'mempool', t('Block height ', '區塊高度 ') + grouped(state.height) + ' · ' + t('mempool: ', '記憶池：')
        + (waiting.length ? waiting.join(' · ') : t('empty', '空的')));
      control(box, 'bump').disabled = !last;
      control(box, 'double').disabled = !last;
      control(box, 'mine').disabled = !state.mempool.length;
    }
    /**
     * Offer a payment to the mempool and report the outcome.
     * @param {{inputs: string[], amount: number, rate: number, payee: string}} payment
     * @param {string} accepted The message when the payment enters the mempool.
     * @param {string} replaced The message when it replaces a waiting transaction.
     */
    function send(payment, accepted, replaced) {
      const result = submitPayment(state, payment);
      if (result.reason !== 'accepted' && result.reason !== 'replaced') {
        show(result.plan, reasonText(result.reason, result.needed), 'warn');
        return;
      }
      state = result.state;
      last = payment;
      inputs = [];
      draw();
      show(result.plan, result.reason === 'replaced' ? replaced : accepted, 'success');
    }
    const acceptedText = t('Accepted into the mempool, not yet confirmed. Mine a block to confirm it, or try the two buttons that reuse its inputs.', '已進入記憶池，但尚未確認。可以挖出一個區塊來確認，或試試另外兩個重複使用其輸入的按鈕。');
    output(box, 'coins').addEventListener('change', () => {
      inputs = [...box.querySelectorAll('[data-output="coins"] input:checked')].map(el => el.value);
      preview();
    });
    amount.addEventListener('input', preview);
    rate.addEventListener('input', preview);
    action(box, 'select', () => {
      inputs = selectCoins(state.coins, amount.valueAsNumber, rate.valueAsNumber, strategy.value, state.coins.filter(coin => reserved(coin.id)).map(coin => coin.id));
      draw();
      preview();
    });
    action(box, 'broadcast', () => send({inputs, amount: amount.valueAsNumber, rate: rate.valueAsNumber, payee: 'Bob'}, acceptedText, acceptedText));
    action(box, 'bump', () => send({...last, rate: rate.valueAsNumber}, acceptedText,
      t('Replaced: the same payment now pays a higher fee, taken from the change. The earlier version left the mempool.', '已替換：同一筆付款改付較高的手續費，差額來自找零。先前的版本已離開記憶池。')));
    action(box, 'double', () => send({...last, payee: 'Mallory', rate: rate.valueAsNumber}, acceptedText,
      t('Replaced: the higher-paying conflict pushed the earlier payment out of the mempool, and its payee would now receive nothing. This is why an unconfirmed payment is not final.', '已替換：手續費較高的衝突交易把先前的付款擠出記憶池，原本的收款人將收不到款。這就是未確認付款不算最終結果的原因。')));
    action(box, 'mine', () => {
      state = mineBlock(state);
      inputs = [];
      draw();
      say(box, 'verdict', t('Block mined. The waiting transactions are confirmed, their inputs are spent for good, and the new outputs can be chosen. Try the two reuse buttons again.',
        '已挖出區塊。等待中的交易獲得確認，其輸入從此視為已花費，新的輸出可以選用。再試一次那兩個重複使用輸入的按鈕。'), 'success');
    });
    action(box, 'reset', () => {
      state = initialWallet();
      inputs = [state.coins[0].id];
      last = null;
      amount.value = 50000;
      rate.value = 5;
      draw();
      rate.dispatchEvent(new Event('input', {bubbles: true}));
    });
    draw();
    preview();
  }

  /**
   * Timelock widget: move the chain tip and see which path of a hashed timelock contract, and
   * which relatively locked spend, could be confirmed in the next block.
   * @param {Element} box
   */
  function timelockLab(box) {
    const tip = field(box, 'tip'), timeout = field(box, 'timeout'), secret = field(box, 'secret'), delay = field(box, 'delay');
    const funded = 100;
    let spent = '';
    /** Work out every path again for the current controls. */
    function update() {
      const height = tip.valueAsNumber;
      const paths = htlcPaths({tip: height, funded, timeout: timeout.valueAsNumber, secret: secret.value, spent});
      const relative = relativeLock({tip: height, confirmed: funded, delay: delay.valueAsNumber});
      const waiting = t('not yet: the contract output is only confirmed in block ' + funded, '尚未開始：合約輸出要到區塊 ' + funded + ' 才確認');
      const gone = t('gone: the output has been spent', '已失效：輸出已被花掉');
      const claimText = {
        'ok': t('valid now: Bob shows the preimage and signs', '現在有效：Bob 出示原像並簽章'),
        'no-preimage': t('not available: Bob does not know the preimage', '無法使用：Bob 不知道原像'),
        'wrong-preimage': t('fails: the value Bob shows does not hash to H', '失敗：Bob 出示的值雜湊後不等於 H'),
        'unfunded': waiting, 'spent': gone
      }[paths.claim.reason];
      const refundText = {
        'ok': t('valid now: the next block satisfies locktime ' + timeout.value, '現在有效：下一個區塊已滿足 locktime ' + timeout.value),
        'locked': t('locked: ' + paths.refund.wait + ' more block(s) must be mined first', '鎖定中：還要再挖出 ' + paths.refund.wait + ' 個區塊'),
        'unfunded': waiting, 'spent': gone
      }[paths.refund.reason];
      trace(box, 'paths', [
        {text: t('Claim path (hash lock, Bob): ', '領取路徑（雜湊鎖，Bob）：') + claimText, kind: paths.claim.valid ? 'success' : paths.claim.reason === 'wrong-preimage' ? 'warn' : ''},
        {text: t('Refund path (absolute timelock, Alice): ', '退款路徑（絕對時間鎖，Alice）：') + refundText, kind: paths.refund.valid ? 'success' : ''}
      ]);
      say(box, 'heights', t('Newest block ', '最新區塊 ') + height + t(' · next block ', ' · 下一個區塊 ') + (height + 1) + t(' · contract confirmed in block ', ' · 合約確認於區塊 ') + funded
        + t(' · refund locktime ', ' · 退款 locktime ') + timeout.value + t(' (first possible block ', '（最早可納入區塊 ') + (timeout.valueAsNumber + 1) + t(')', '）'));
      control(box, 'claim').disabled = !paths.claim.valid;
      control(box, 'refund').disabled = !paths.refund.valid;
      if (spent) {
        say(box, 'verdict', spent === 'claim'
          ? t('Bob claimed the output. His transaction published the preimage on the chain, and the refund path no longer exists.', 'Bob 已領走這筆輸出。他的交易把原像公開在鏈上，退款路徑也不復存在。')
          : t('Alice took the refund. The output is spent, so the preimage can no longer claim it.', 'Alice 已取回退款。輸出已被花掉，原像再也無法用來領取。'), 'success');
      } else if (paths.race) {
        say(box, 'verdict', t('Both paths are valid at once. Whichever transaction is confirmed first wins, so Bob should have claimed before the timeout.', '兩條路徑同時有效，先被確認的交易勝出，所以 Bob 應該在期限前就領取。'), 'warn');
      } else if (paths.claim.valid) {
        say(box, 'verdict', t('Only Bob can spend now. Alice must wait for the timeout.', '現在只有 Bob 能花費，Alice 必須等到期限。'));
      } else if (paths.refund.valid) {
        say(box, 'verdict', t('Only Alice can spend now: the timeout has passed and Bob cannot produce the preimage.', '現在只有 Alice 能花費：期限已過，而 Bob 拿不出原像。'));
      } else {
        say(box, 'verdict', t('Nobody can spend in the next block. The funds wait in the output.', '下一個區塊中沒有人能花費，資金留在輸出裡等待。'));
      }
      const relativeText = {
        'ok': t('valid now: block ' + relative.earliest + ' or any later block may include the spend', '現在有效：區塊 ' + relative.earliest + ' 起即可納入這筆花費'),
        'locked': t('locked: first allowed in block ' + relative.earliest + ', so ' + relative.wait + ' more block(s) must be mined first', '鎖定中：最早可納入區塊 ' + relative.earliest + '，還要再挖出 ' + relative.wait + ' 個區塊'),
        'unconfirmed': t('not yet: the delay starts when the output is confirmed in block ' + funded, '尚未開始：延遲從輸出在區塊 ' + funded + ' 確認時起算')
      }[relative.reason];
      say(box, 'relative', t('Relative timelock of ' + delay.value + ' block(s) on an output confirmed in block ' + funded + ': ', '確認於區塊 ' + funded + ' 的輸出，相對時間鎖 ' + delay.value + ' 個區塊：') + relativeText,
        relative.valid ? 'success' : '');
    }
    box.addEventListener('input', update);
    action(box, 'claim', () => { spent = 'claim'; update(); });
    action(box, 'refund', () => { spent = 'refund'; update(); });
    action(box, 'reset', () => {
      spent = '';
      tip.value = 104;
      timeout.value = 120;
      delay.value = 10;
      secret.value = 'none';
      for (const slider of [tip, timeout, delay]) slider.dispatchEvent(new Event('input', {bubbles: true}));
    });
    update();
  }

  register('tx-decoder', decoderLab);
  register('script-stepper', scriptLab);
  register('fee-calculator', feeLab);
  register('wallet', walletLab);
  register('timelock', timelockLab);
})();
