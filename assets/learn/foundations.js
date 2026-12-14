'use strict';
/* Foundations part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /**
   * Apply payments from one balance in the given order. A payment is accepted only while the
   * balance still covers it, so the order decides which of two conflicting payments settles.
   * @param {number} balance The payer's starting balance.
   * @param {Array<{to: string, amount: number}>} payments Payments in processing order.
   * @returns {Array<{to: string, amount: number, accepted: boolean, balance: number}>} One step
   *   per payment, with the balance left after it.
   */
  function settle(balance, payments) {
    return payments.map(payment => {
      const accepted = payment.amount <= balance;
      if (accepted) balance -= payment.amount;
      return {...payment, accepted, balance};
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = {settle};
  if (typeof document === 'undefined') return;

  const {register, t, action, say, trace} = window.BiglupLearn;

  /**
   * Ordering widget: process Alice's two payments of 5 in the order the reader chooses.
   * @param {Element} box
   */
  function orderingLab(box) {
    const payments = {bob: {to: 'Bob', amount: 5}, mei: {to: 'Mei', amount: 5}};
    /**
     * Process the two payments in the given order and show each step.
     * @param {string} first The payment processed first: bob or mei.
     * @param {string} second The payment processed after it.
     */
    function run(first, second) {
      const steps = settle(5, [payments[first], payments[second]]);
      trace(box, 'order', steps.map(step => ({
        text: (step.accepted ? t('Accepted', '成立') : t('Rejected', '遭拒')) + ' · '
          + t('Alice pays ' + step.to + ' ' + step.amount, 'Alice 付 ' + step.amount + ' 給 ' + step.to) + ' · '
          + t('Alice has ' + step.balance + ' left', 'Alice 剩 ' + step.balance),
        kind: step.accepted ? 'success' : 'warn'
      })));
      const winner = steps.find(step => step.accepted).to;
      say(box, 'verdict', t('Only the payment to ' + winner + ' settles. Both signatures were valid.',
        '只有付給 ' + winner + ' 的交易成立。兩個簽章都有效。'));
    }
    action(box, 'bob', () => run('bob', 'mei'));
    action(box, 'mei', () => run('mei', 'bob'));
    say(box, 'verdict', t('Alice has 5. Choose which payment is processed first.', 'Alice 有 5 單位。請選擇先處理哪一筆付款。'));
  }

  register('ordering', orderingLab);
})();
