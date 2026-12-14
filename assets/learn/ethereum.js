'use strict';
/* Ethereum and EVM part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /** Base fee of the simplified block, in gwei per gas. */
  const basePrice = 2;
  /** Priority tip every example transaction offers, in gwei per gas. */
  const tipPrice = 1;

  /**
   * @typedef {{Alice: {balance: number, nonce: number}, Bob: {balance: number, nonce: number}, counter: number}} Accounts
   * Two externally owned accounts with balances in gwei, and the counter contract's stored value.
   */

  /**
   * The starting state.
   * @returns {Accounts}
   */
  function initialAccounts() {
    return {Alice: {balance: 1000000, nonce: 0}, Bob: {balance: 200000, nonce: 0}, counter: 1};
  }

  /**
   * Apply one transaction. A wrong nonce, a gas limit below the intrinsic 21,000 or a balance that
   * cannot cover the gas limit and value is rejected before execution and costs nothing. A call
   * that runs out of gas keeps the nonce and fee changes and reverts everything else.
   * @param {Accounts} state
   * @param {{sender: string, operation: string, nonce: number, limit: number}} transaction The
   *   operation is transfer (5 gwei to the other account) or a counter call: call, set or double.
   * @returns {{state: Accounts, reason: string, gasUsed: number, fee: number}} The reason is
   *   nonce, intrinsic, balance, outOfGas or executed.
   */
  function execute(state, {sender, operation, nonce, limit}) {
    const account = state[sender];
    const reject = reason => ({state, reason, gasUsed: 0, fee: 0});
    if (nonce !== account.nonce) return reject('nonce');
    if (!Number.isSafeInteger(limit) || limit < 21000) return reject('intrinsic');
    const transfer = operation === 'transfer';
    const value = transfer ? 5 : 0;
    const price = basePrice + tipPrice;
    if (limit * price + value > account.balance) return reject('balance');
    const required = transfer ? 21000 : 45000;
    const gasUsed = Math.min(required, limit);
    const fee = gasUsed * price;
    const next = {...state, [sender]: {nonce: nonce + 1, balance: account.balance - fee}};
    if (required > limit) return {state: next, reason: 'outOfGas', gasUsed, fee};
    if (transfer) {
      const recipient = sender === 'Alice' ? 'Bob' : 'Alice';
      next[sender].balance -= value;
      next[recipient] = {...state[recipient], balance: state[recipient].balance + value};
    } else if (operation === 'call') next.counter++;
    else if (operation === 'set') next.counter = 3;
    else if (operation === 'double') next.counter *= 2;
    else throw new Error('Unknown contract operation');
    return {state: next, reason: 'executed', gasUsed, fee};
  }

  /**
   * Run Alice's "set to 3" and Bob's "double" from a fresh state, in either order.
   * @param {boolean} reversed True to run Bob's call first.
   * @returns {Array<{sender: string, counter: number}>} The counter after each call.
   */
  function pendingCalls(reversed) {
    const calls = [{sender: 'Alice', operation: 'set'}, {sender: 'Bob', operation: 'double'}];
    if (reversed) calls.reverse();
    let state = initialAccounts();
    return calls.map(call => {
      state = execute(state, {...call, nonce: 0, limit: 45000}).state;
      return {sender: call.sender, counter: state.counter};
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {initialAccounts, execute, pendingCalls};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, say, field} = window.BiglupLearn;

  /**
   * Accounts widget: apply Alice's transactions to the state, then reorder two pending calls.
   * @param {Element} box
   */
  function accountLab(box) {
    let state = initialAccounts(), reversed = false;
    const nonce = field(box, 'nonce'), gas = field(box, 'gas'), op = field(box, 'operation');
    /**
     * Describe the balances, nonces and counter of a state on one line.
     * @param {Accounts} s
     * @returns {string}
     */
    function snapshot(s) {
      return ['Alice', 'Bob'].map(name => name + ' ' + s[name].balance + ' gwei (nonce ' + s[name].nonce + ')')
        .join(' · ') + ' · ' + t('counter', '計數器') + ' ' + s.counter;
    }
    /**
     * Show the state on both sides of a transaction.
     * @param {Accounts} before
     * @param {Accounts} after
     */
    function show(before, after) {
      say(box, 'before', t('Before · ', '執行前 · ') + snapshot(before));
      say(box, 'after', t('After · ', '執行後 · ') + snapshot(after));
    }
    /** Show the counter after each of the two pending calls, in the chosen order. */
    function order() {
      const steps = pendingCalls(reversed).map(step => step.sender + ' → ' + step.counter);
      say(box, 'order', t('Counter starts at 1. ', '計數器初值為 1。') + steps.join(', '));
    }
    /** Return the accounts, the form and the pending calls to their starting state. */
    function reset() {
      state = initialAccounts(); nonce.value = 0; gas.value = 50000; op.value = 'transfer';
      show(state, state);
      say(box, 'verdict', t('Ready for Alice’s first transaction.', '可執行 Alice 的第一筆交易。'));
      reversed = false; order();
    }
    const reasons = {
      nonce: t('Rejected before execution. The nonce must match Alice’s next nonce.', '序號必須符合 Alice 的下一個序號，交易在執行前遭拒。'),
      intrinsic: t('Rejected before execution. This transaction needs at least 21,000 gas to start.', '這筆交易至少需要 21,000 gas 才能開始，在執行前遭拒。'),
      balance: t('Rejected before execution. The balance must cover value plus gas limit × fee cap.', '餘額必須涵蓋付款及 gas 上限乘以費率上限，交易在執行前遭拒。'),
      outOfGas: t('Out of gas. The counter write reverted. Alice used the nonce and paid for the full limit.', 'Gas 耗盡，計數器的寫入已撤銷。Alice 用掉該序號並支付整個上限的費用。'),
      executed: t('Transaction included.', '交易已納入區塊。')
    };
    action(box, 'submit', () => {
      const result = execute(state, {sender: 'Alice', nonce: nonce.valueAsNumber, limit: gas.valueAsNumber, operation: op.value});
      show(state, result.state);
      state = result.state;
      nonce.value = state.Alice.nonce;
      say(box, 'verdict', reasons[result.reason] + ' ' + t('Gas used', '耗用 gas') + ' ' + result.gasUsed
        + ' · ' + t('Fee', '手續費') + ' ' + result.fee + ' gwei' + t('.', '。'), result.reason === 'executed' ? 'success' : 'warn');
    });
    action(box, 'reset', reset);
    action(box, 'reorder', () => { reversed = !reversed; order(); });
    reset();
  }

  register('accounts', accountLab);
})();
