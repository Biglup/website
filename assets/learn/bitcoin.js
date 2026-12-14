'use strict';
/* Bitcoin part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /** Fixed fee of the simplified wallet, in satoshis. */
  const walletFee = 200;
  /** Smallest output the simplified wallet creates, in satoshis. */
  const outputMinimum = 300;

  /**
   * @typedef {{id: string, owner: string, value: number, spent: boolean}} Coin
   * A transaction output. The id is the creating transaction and the output index.
   */

  /**
   * The starting ledger: three unspent outputs that belong to Alice.
   * @returns {Coin[]}
   */
  function initialWallet() {
    return [6000, 3500, 2000].map((value, index) => ({
      id: 'a' + index + '#0', owner: 'Alice', value, spent: false
    }));
  }

  /**
   * Check a payment from Alice to Bob without changing the ledger.
   * @param {Coin[]} ledger
   * @param {string[]} inputs Ids of the outputs to spend.
   * @param {number} amount Payment in satoshis.
   * @returns {{reason: string, total: number, amount: number, change: number, fee: number}} The
   *   reason is valid, amount, spent, owner, funds or dust.
   */
  function checkPayment(ledger, inputs, amount) {
    const coins = inputs.map(id => ledger.find(coin => coin.id === id));
    const total = coins.reduce((sum, coin) => sum + (coin ? coin.value : 0), 0);
    const change = total - amount - walletFee;
    let reason = 'valid';
    if (!Number.isSafeInteger(amount) || amount <= 0) reason = 'amount';
    else if (coins.some(coin => !coin || coin.spent) || new Set(inputs).size !== inputs.length) reason = 'spent';
    else if (coins.some(coin => coin.owner !== 'Alice')) reason = 'owner';
    else if (change < 0) reason = 'funds';
    else if (amount < outputMinimum || (change > 0 && change < outputMinimum)) reason = 'dust';
    return {reason, total, amount, change, fee: walletFee};
  }

  /**
   * Choose Alice's unspent outputs in ledger order until the payment becomes valid.
   * @param {Coin[]} ledger
   * @param {number} amount
   * @returns {string[]} Ids of the chosen outputs.
   */
  function selectInputs(ledger, amount) {
    const inputs = [];
    for (const coin of ledger) {
      if (coin.spent || coin.owner !== 'Alice') continue;
      inputs.push(coin.id);
      if (checkPayment(ledger, inputs, amount).reason === 'valid') break;
    }
    return inputs;
  }

  /**
   * Apply a payment. A valid payment marks its inputs spent and adds Bob's output and, when there
   * is any, Alice's change. An invalid payment returns the same ledger.
   * @param {Coin[]} ledger
   * @param {string[]} inputs
   * @param {number} amount
   * @returns {{reason: string, total: number, amount: number, change: number, fee: number, ledger: Coin[]}}
   */
  function spend(ledger, inputs, amount) {
    const result = checkPayment(ledger, inputs, amount);
    if (result.reason !== 'valid') return {...result, ledger};
    const next = ledger.map(coin => inputs.includes(coin.id) ? {...coin, spent: true} : coin);
    const tx = 'p' + ledger.length;
    next.push({id: tx + '#0', owner: 'Bob', value: amount, spent: false});
    if (result.change) next.push({id: tx + '#1', owner: 'Alice', value: result.change, spent: false});
    return {...result, ledger: next};
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {initialWallet, checkPayment, selectInputs, spend};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, output, say, field} = window.BiglupLearn;

  /**
   * Wallet widget: pick inputs, pay Bob, see the change and fee, and try to spend an input twice.
   * @param {Element} box
   */
  function walletLab(box) {
    let ledger = initialWallet(), inputs = [ledger[0].id], last = null;
    const amount = field(box, 'amount');
    const reasons = {
      valid: t('Ready to spend. The inputs cover payment, change and fee.', '可送出交易。輸入足以支付款項、找零及手續費。'),
      amount: t('Enter a positive whole number of satoshis.', '請輸入正整數的聰數。'),
      spent: t('Rejected. An input has already been spent.', '交易遭拒，輸入已被花費。'),
      owner: t('Alice cannot authorize Bob’s output.', 'Alice 無權花費 Bob 的輸出。'),
      funds: t('Insufficient inputs. Select enough to cover the payment and fee.', '輸入不足，請選取足以支付款項與手續費的輸入。'),
      dust: t('Wallet policy rejects a payment or change output below 300 sat. Choose different inputs or adjust the amount.', '錢包依政策拒絕低於 300 sat 的付款或找零輸出。請改選輸入或調整金額。')
    };
    /**
     * Show the amounts of a payment and say whether it can be sent.
     * @param {{reason: string, total: number, amount: number, change: number, fee: number}} [result]
     *   A checked payment. Without one, the current selection is checked.
     * @param {string} [message] Replaces the explanation of the result.
     * @param {string} [kind] How the message reads: "warn", "success" or neutral.
     */
    function preview(result = checkPayment(ledger, inputs, amount.valueAsNumber), message = reasons[result.reason],
      kind = result.reason === 'valid' ? '' : 'warn') {
      const payment = Number.isSafeInteger(result.amount) && result.amount > 0 ? result.amount : '-';
      const change = Number.isSafeInteger(result.change) && result.change >= 0 ? result.change : '-';
      say(box, 'summary', t('Inputs', '輸入') + ' ' + result.total + ' sat · Bob ' + payment + ' sat · '
        + t('Alice change', 'Alice 找零') + ' ' + change + ' sat · ' + t('Fee', '手續費') + ' ' + result.fee + ' sat');
      say(box, 'verdict', message, kind);
    }
    /** List every output of the ledger as a checkbox. Spent outputs and Bob's outputs cannot be chosen. */
    function drawCoins() {
      const list = output(box, 'coins');
      list.replaceChildren();
      for (const coin of ledger) {
        const label = document.createElement('label');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.value = coin.id;
        check.checked = inputs.includes(coin.id);
        check.disabled = coin.spent || coin.owner !== 'Alice';
        const description = document.createElement(coin.spent ? 's' : 'span');
        description.textContent = coin.owner + ' · ' + coin.value + ' sat · ' + coin.id
          + (coin.spent ? t(' · spent', ' · 已花費') : '');
        label.append(check, description);
        list.append(label);
      }
      control(box, 'replay').disabled = !last;
    }
    output(box, 'coins').addEventListener('change', () => {
      inputs = [...box.querySelectorAll('input[type="checkbox"]:checked')].map(el => el.value);
      preview();
    });
    amount.addEventListener('input', () => preview());
    action(box, 'auto', () => { inputs = selectInputs(ledger, amount.valueAsNumber); drawCoins(); preview(); });
    action(box, 'submit', () => {
      const result = spend(ledger, inputs, amount.valueAsNumber);
      if (result.reason !== 'valid') { preview(result); return; }
      last = {inputs, amount: result.amount};
      ledger = result.ledger;
      inputs = [];
      drawCoins();
      preview(result, t('Payment accepted. The checked inputs were consumed. Choose new inputs for another payment.',
        '付款成立，所選輸入已消耗。請選取新的輸入，進行下一筆付款。'), 'success');
    });
    action(box, 'replay', () => preview(spend(ledger, last.inputs, last.amount)));
    action(box, 'reset', () => {
      ledger = initialWallet(); inputs = [ledger[0].id]; last = null; amount.value = 5000;
      drawCoins(); preview();
    });
    drawCoins(); preview();
  }

  register('wallet', walletLab);
})();
