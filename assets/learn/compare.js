'use strict';
/* Compare part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /** Fees of the example timelock used across the part: satoshis, gas, gwei per gas and lovelace. */
  const BITCOIN_FEE = 1120, CLAIM_GAS = 30000, REVERT_GAS = 21400, GAS_PRICE = 11, CARDANO_FEE = 200000, COLLATERAL = 300000;

  /** The example claim transactions as a block explorer totals them. Amounts are in satoshis, gwei per gas and lovelace. */
  const EXAMPLES = {
    bitcoin: {inputs: [1000000], outputs: [998880], baseBytes: 82, witnessBytes: 118},
    ethereum: {gasUsed: CLAIM_GAS, gasLimit: 45000, baseFee: 10, priorityFee: 1},
    cardano: {inputs: [100000000, 5000000], outputs: [104800000], fee: CARDANO_FEE}
  };

  /** Every field of the three example explorer pages, with the place its value comes from. */
  const EXPLORER_FIELDS = {
    bitcoin: [['id', 'explorer'], ['status', 'chain'], ['input', 'chain'], ['output', 'tx'], ['fee', 'explorer'], ['locktime', 'tx'], ['witness', 'tx'], ['size', 'explorer']],
    ethereum: [['id', 'explorer'], ['status', 'chain'], ['from', 'explorer'], ['to', 'tx'], ['value', 'tx'], ['data', 'tx'], ['internal', 'explorer'], ['gas', 'chain'], ['fee', 'explorer'], ['logs', 'chain']],
    cardano: [['id', 'explorer'], ['status', 'chain'], ['input', 'chain'], ['output', 'tx'], ['fee', 'tx'], ['validity', 'tx'], ['signers', 'tx'], ['script', 'tx'], ['datum', 'chain'], ['collateral', 'tx']]
  };

  /**
   * Move through a fixed sequence of stages without leaving it.
   * @param {number} index The current stage, counted from 0.
   * @param {number} delta Steps to move; negative goes back.
   * @param {number} count The number of stages.
   * @returns {{index: number, first: boolean, last: boolean}} The new stage and whether it is an end.
   */
  function stepStage(index, delta, count) {
    const next = Math.min(Math.max(index + delta, 0), count - 1);
    return {index: next, first: next === 0, last: next === count - 1};
  }

  /**
   * Run named checks in order and stop at the first that fails.
   * @param {Array<[string, boolean]>} checks Each check is its name and whether it passes.
   * @returns {{steps: Array<{key: string, pass: boolean}>, stoppedBy: (string|null)}} The checks that ran and the one that failed.
   */
  function runChecks(checks) {
    const steps = [];
    for (const [key, pass] of checks) {
      steps.push({key, pass});
      if (!pass) return {steps, stoppedBy: key};
    }
    return {steps, stoppedBy: null};
  }

  /**
   * Judge one attempt to claim the example timelock on one chain.
   *
   * Time is one number on every chain: the height of the newest block on Bitcoin, the timestamp
   * of the next block on Ethereum, the current slot on Cardano. The fee is in satoshis, gwei or
   * lovelace. On Bitcoin and Cardano a refused claim never enters a block; on Ethereum it is
   * included and pays for the gas it used.
   * @param {string} chain "bitcoin", "ethereum" or "cardano".
   * @param {{now: number, deadline: number, signer: string, declared: string}} attempt The signer
   *   is "bob" or anyone else. declared is "deadline" when the transaction carries the deadline
   *   as its locktime or as the start of its validity interval, and "now" when it carries the
   *   time of the claim. Ethereum transactions carry no time, so declared is ignored there.
   * @returns {{steps: Array<{key: string, pass: boolean}>, stoppedBy: (string|null), accepted: boolean,
   *   included: boolean, fee: number, atRisk: number}} atRisk is the collateral that a Cardano
   *   script failure would cost if a block producer included the transaction anyway.
   */
  function claimOutcome(chain, attempt) {
    const {now, deadline, signer} = attempt;
    const written = attempt.declared === 'now' ? now : deadline;
    const byBob = signer === 'bob';
    if (chain === 'bitcoin') {
      const run = runChecks([['final', now >= written], ['locktime', written >= deadline], ['signature', byBob]]);
      const accepted = run.stoppedBy === null;
      return {...run, accepted, included: accepted, fee: accepted ? BITCOIN_FEE : 0, atRisk: 0};
    }
    if (chain === 'ethereum') {
      const run = runChecks([['valid', true], ['sender', byBob], ['time', now >= deadline]]);
      const accepted = run.stoppedBy === null;
      return {...run, accepted, included: true, fee: (accepted ? CLAIM_GAS : REVERT_GAS) * GAS_PRICE, atRisk: 0};
    }
    if (chain === 'cardano') {
      const run = runChecks([['interval', now >= written], ['signer', byBob], ['lower', written >= deadline]]);
      const accepted = run.stoppedBy === null;
      const script = run.stoppedBy === 'signer' || run.stoppedBy === 'lower';
      return {...run, accepted, included: accepted, fee: accepted ? CARDANO_FEE : 0, atRisk: script ? COLLATERAL : 0};
    }
    throw new RangeError('Unknown chain "' + chain + '"');
  }

  /**
   * Write a whole number of gwei as ether, exactly and without trailing zeros.
   * @param {number} gwei
   * @returns {string} For example "0.00033" for 330,000 gwei.
   */
  function formatEther(gwei) {
    const digits = String(Math.round(gwei)).padStart(10, '0');
    const fraction = digits.slice(-9).replace(/0+$/, '');
    return digits.slice(0, -9) + (fraction ? '.' + fraction : '');
  }

  /**
   * Several users trade against the same piece of state in one block, under three designs.
   *
   * Every filled trade moves the price by a fixed step, and every user refuses a price that has
   * moved by more than a tolerance from the quoted one. "account" executes all trades in block
   * order, and a trade past the tolerance reverts and still pays for its gas. "shared" keeps the
   * state in one output, which only one transaction can spend. "batched" lets every user place
   * an order of their own, and a batcher settles the orders together one block later.
   * @param {number} users The number of users, zero or more.
   * @param {number} step The price move per filled trade, in percent, above zero.
   * @param {number} tolerance The largest price move a user accepts, in percent, zero or more.
   * @returns {Object<string, {settled: number, paidForFailure: number, rejectedFree: number, waiting: number, delay: number}>}
   *   For each design: the trades settled, the trades that failed and paid, the transactions
   *   rejected at no cost, the users who have to act again, and the blocks until settlement.
   */
  function sharedState(users, step, tolerance) {
    if (!(users >= 0) || !(step > 0) || !(tolerance >= 0)) throw new RangeError('users and tolerance must not be negative and step must be positive');
    const fills = Math.min(users, Math.floor(tolerance / step + 1e-9) + 1);
    const first = Math.min(users, 1);
    return {
      account: {settled: fills, paidForFailure: users - fills, rejectedFree: 0, waiting: 0, delay: 0},
      shared: {settled: first, paidForFailure: 0, rejectedFree: users - first, waiting: users - first, delay: 0},
      batched: {settled: fills, paidForFailure: 0, rejectedFree: 0, waiting: users - fills, delay: 1}
    };
  }

  /**
   * Add up a list of amounts.
   * @param {number[]} amounts
   * @returns {number}
   */
  const sum = amounts => amounts.reduce((total, amount) => total + amount, 0);

  /**
   * The figures a Bitcoin explorer derives for a transaction, none of which the transaction states.
   * @param {{inputs: number[], outputs: number[], baseBytes: number, witnessBytes: number}} tx
   *   Input and output values in satoshis, the bytes outside the witness and the witness bytes.
   * @returns {{fee: number, weight: number, vsize: number, feeRate: number}} The fee in satoshis
   *   and the fee rate in satoshis per virtual byte.
   */
  function bitcoinTotals(tx) {
    const fee = sum(tx.inputs) - sum(tx.outputs);
    const weight = 4 * tx.baseBytes + tx.witnessBytes;
    const vsize = Math.ceil(weight / 4);
    return {fee, weight, vsize, feeRate: fee / vsize};
  }

  /**
   * The fee of an executed Ethereum transaction, split the way an explorer shows it.
   * @param {{gasUsed: number, baseFee: number, priorityFee: number}} tx Prices in gwei per gas.
   * @returns {{fee: number, burned: number, tip: number}} All in gwei.
   */
  function ethereumTotals(tx) {
    const burned = tx.gasUsed * tx.baseFee, tip = tx.gasUsed * tx.priorityFee;
    return {fee: burned + tip, burned, tip};
  }

  /**
   * The balance check of a Cardano transaction without minting, withdrawals or deposits.
   * @param {{inputs: number[], outputs: number[], fee: number}} tx All in lovelace.
   * @returns {{consumed: number, produced: number, balanced: boolean}} Balanced when the inputs
   *   equal the outputs plus the fee exactly.
   */
  function cardanoTotals(tx) {
    const consumed = sum(tx.inputs), produced = sum(tx.outputs) + tx.fee;
    return {consumed, produced, balanced: consumed === produced};
  }

  /**
   * The fields of one of the example explorer pages, each with the place its value comes from.
   * @param {string} chain "bitcoin", "ethereum" or "cardano".
   * @returns {Array<{key: string, source: string}>} The source is "tx" for a value in the signed
   *   transaction, "chain" for one recorded elsewhere on the chain, and "explorer" for one that
   *   the explorer computes.
   */
  function explorerFields(chain) {
    if (!EXPLORER_FIELDS[chain]) throw new RangeError('Unknown chain "' + chain + '"');
    return EXPLORER_FIELDS[chain].map(([key, source]) => ({key, source}));
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {EXAMPLES, stepStage, claimOutcome, formatEther, sharedState, bitcoinTotals, ethereumTotals, cardanoTotals, explorerFields};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, field, say, trace} = window.BiglupLearn;

  /**
   * Format a whole number with thousands separators.
   * @param {number} value
   * @returns {string}
   */
  const group = value => value.toLocaleString('en-US');

  /**
   * Contract walkthrough: show one step of the three-chain example at a time.
   * @param {Element} box
   */
  function walkthroughLab(box) {
    const panels = [...box.querySelectorAll('[data-stage]')];
    let index = 0;
    /**
     * Show the stage a number of steps away and disable the button that would leave the sequence.
     * @param {number} delta Steps to move; negative goes back.
     */
    function move(delta) {
      const stage = stepStage(index, delta, panels.length);
      index = stage.index;
      panels.forEach((panel, i) => { panel.hidden = i !== index; });
      control(box, 'previous').disabled = stage.first;
      control(box, 'next').disabled = stage.last;
      say(box, 'stage', panels[index].querySelector('h4').textContent);
    }
    action(box, 'previous', () => move(-1));
    action(box, 'next', () => move(1));
    move(0);
  }

  /**
   * Claim lab: one claim attempt judged by Bitcoin, Ethereum and Cardano side by side.
   * @param {Element} box
   */
  function claimLab(box) {
    const now = field(box, 'now'), signer = field(box, 'signer'), declared = field(box, 'declared');
    const deadline = 100;
    /**
     * The text of one check, for the attempt being shown.
     * @param {string} chain
     * @param {string} key The name of the check.
     * @param {number} written The time written in the transaction.
     * @returns {string}
     */
    function describe(chain, key, written) {
      const texts = {
        bitcoin: {
          final: t('Ledger rule: has the newest block, ' + now.value + ', reached the locktime ' + written + '?', '帳本規則：最新區塊 ' + now.value + ' 是否已達到 locktime ' + written + '？'),
          locktime: t('Script: is the locktime ' + written + ' at least the number in the script, 100?', '指令碼：locktime ' + written + ' 是否不低於指令碼中的數字 100？'),
          signature: t('Script: does OP_CHECKSIG find a signature for Bob’s key?', '指令碼：OP_CHECKSIG 是否找到對應 Bob 金鑰的簽章？')
        },
        ethereum: {
          valid: t('Protocol: are the signature, the nonce and the balance in order, so that the transaction is included?', '協定：簽章、交易序號與餘額是否都沒問題，讓交易得以納入區塊？'),
          sender: t('Code: is msg.sender the beneficiary?', '程式碼：msg.sender 是否為受益人？'),
          time: t('Code: is block.timestamp ' + now.value + ' at least the release time 100?', '程式碼：block.timestamp ' + now.value + ' 是否不早於放行時間 100？')
        },
        cardano: {
          interval: t('Phase 1: is the slot ' + now.value + ' inside an interval that starts at ' + written + '?', '第一階段：時段 ' + now.value + ' 是否落在從 ' + written + ' 開始的區間內？'),
          signer: t('Validator: is Bob’s key hash among the required signers?', '驗證器：Bob 的金鑰雜湊是否列在必要簽署者中？'),
          lower: t('Validator: does the interval, starting at ' + written + ', start at or after the deadline 100?', '驗證器：從 ' + written + ' 開始的區間，起點是否不早於到期時間 100？')
        }
      };
      return texts[chain][key];
    }
    /**
     * One line that says how the attempt ended on a chain and what it cost.
     * @param {string} chain
     * @param {ReturnType<typeof claimOutcome>} result
     * @returns {string}
     */
    function summary(chain, result) {
      if (chain === 'bitcoin') {
        if (result.accepted) return t('Accepted. Bob receives 998,880 sat and pays a fee of ' + group(result.fee) + ' sat.', '接受。Bob 收到 998,880 sat，支付手續費 ' + group(result.fee) + ' sat。');
        if (result.stoppedBy === 'final') return t('Not final yet. Nodes do not relay or mine it. Nothing is paid, and the same transaction can be sent later.', '尚未到可納入區塊的時間，節點不轉送也不打包。不用付費，同一筆交易之後還能送出。');
        return t('Invalid. It can never enter a block, and nothing is paid.', '無效。這筆交易永遠無法進入區塊，不用付費。');
      }
      if (chain === 'ethereum') {
        if (result.accepted) return t('Success. Bob receives 1 ETH and pays ' + formatEther(result.fee) + ' ETH for gas.', '成功。Bob 收到 1 ETH，支付 ' + formatEther(result.fee) + ' ETH 的 gas 費用。');
        return t('Included and reverted. No funds move, the nonce is used and the sender pays ' + formatEther(result.fee) + ' ETH for gas.', '被納入區塊後還原。資金沒有移動，交易序號被用掉，發送者支付 ' + formatEther(result.fee) + ' ETH 的 gas 費用。');
      }
      if (result.accepted) return t('Accepted. Bob receives one output of 104.8 ada, and the fee is ' + result.fee / 1e6 + ' ada.', '接受。Bob 收到一筆 104.8 ada 的輸出，手續費為 ' + result.fee / 1e6 + ' ada。');
      if (result.atRisk) {
        return t('The validator rejects. The wallet sees this when it evaluates the transaction and does not submit it. Nothing is paid. Collateral of ' + result.atRisk / 1e6 + ' ada would be lost only if a block producer included the transaction anyway.',
          '驗證器拒絕。錢包試算交易時就會發現，因此不會送出。不用付費。只有在區塊產生者硬是把這筆交易納入區塊時，才會損失 ' + result.atRisk / 1e6 + ' ada 的抵押品。');
      }
      return t('Rejected in phase 1: the interval has not started. Nothing is paid, and the same transaction can be sent later.', '在第一階段被拒絕：有效區間尚未開始。不用付費，同一筆交易之後還能送出。');
    }
    /** Judge the attempt on the three chains and show the checks, the outcome and the cost of each. */
    function update() {
      const attempt = {now: now.valueAsNumber, deadline, signer: signer.value, declared: declared.value};
      const written = attempt.declared === 'now' ? attempt.now : deadline;
      const headline = [];
      for (const [chain, name] of [['bitcoin', 'Bitcoin'], ['ethereum', 'Ethereum'], ['cardano', 'Cardano']]) {
        const result = claimOutcome(chain, attempt);
        trace(box, chain + '-steps', result.steps.map(step => ({
          text: describe(chain, step.key, written) + ' ' + (step.pass ? t('Yes.', '是。') : t('No.', '否。')),
          kind: step.pass ? 'success' : 'warn'
        })));
        say(box, chain, summary(chain, result), result.accepted ? 'success' : 'warn');
        headline.push(name + t(': ', '：') + (result.accepted ? t('accepted', '接受') : result.fee ? t('failed and paid', '失敗且付費') : t('refused at no cost', '遭拒但不用付費')));
      }
      say(box, 'verdict', headline.join(' · '));
    }
    box.addEventListener('input', update);
    action(box, 'reset', () => {
      now.value = 96;
      signer.value = 'bob';
      declared.value = 'deadline';
      now.dispatchEvent(new Event('input', {bubbles: true}));
    });
    update();
  }

  /**
   * Shared state lab: the same burst of trades under an account model, one shared output and batched orders.
   * @param {Element} box
   */
  function sharedStateLab(box) {
    const users = field(box, 'users'), step = field(box, 'step'), tolerance = field(box, 'tolerance');
    /** Work the three designs out again and describe each result. */
    function update() {
      const {account, shared, batched} = sharedState(users.valueAsNumber, step.valueAsNumber, tolerance.valueAsNumber);
      say(box, 'account', t('Filled in this block: ' + account.settled + '. Reverted because the price moved past their limit: ' + account.paidForFailure + (account.paidForFailure ? ', and each of those still pays for gas.' : '.'),
        '本區塊成交：' + account.settled + ' 筆。因價格超出限制而還原：' + account.paidForFailure + (account.paidForFailure ? ' 筆，而且每一筆仍要支付 gas。' : ' 筆。')), account.paidForFailure ? 'warn' : 'success');
      say(box, 'shared', t('Filled in this block: ' + shared.settled + '. Rejected because the output was already spent: ' + shared.rejectedFree + '. They cost nothing, and their senders must build and sign again.',
        '本區塊成交：' + shared.settled + ' 筆。因輸出已被花費而遭拒：' + shared.rejectedFree + ' 筆。這些交易不用付費，但發送者必須重新組交易並簽署。'), shared.rejectedFree ? 'warn' : 'success');
      say(box, 'batched', t('Filled in this block: 0, but every order is placed without conflict. Filled by the batcher one block later: ' + batched.settled + '. Left open because the price passed their limit: ' + batched.waiting + ', at no cost beyond placing the order.',
        '本區塊成交：0 筆，但每張訂單都順利建立，互不衝突。一個區塊後由批次處理者成交：' + batched.settled + ' 張。因價格超出限制而維持未成交：' + batched.waiting + ' 張，除了建立訂單之外沒有其他費用。'), batched.waiting ? 'warn' : 'success');
      say(box, 'verdict', t('Paid for a failure: ' + account.paidForFailure + ' on the account model, 0 on the other two. Have to act again: 0, ' + shared.waiting + ' and ' + batched.waiting + '.',
        '為失敗付費：帳戶模型 ' + account.paidForFailure + ' 筆，另外兩種為 0。必須再次操作的人數：依序為 0、' + shared.waiting + '、' + batched.waiting + '。'));
    }
    box.addEventListener('input', update);
    action(box, 'reset', () => {
      users.value = 5;
      step.value = 1;
      tolerance.value = 2;
      for (const slider of [users, step, tolerance]) slider.dispatchEvent(new Event('input', {bubbles: true}));
    });
    update();
  }

  /**
   * The label, the value shown and the explanation of every field of the example explorer pages.
   * @returns {Object<string, Object<string, {label: string, value: string, note: string}>>}
   */
  function explorerTexts() {
    const btc = bitcoinTotals(EXAMPLES.bitcoin), eth = ethereumTotals(EXAMPLES.ethereum), ada = cardanoTotals(EXAMPLES.cardano);
    return {
      bitcoin: {
        id: {label: t('Transaction ID', '交易識別碼'), value: 'c1a5…e7f2',
          note: t('The txid is a hash of the transaction without its witness. It is not stored in the transaction: every node computes it.', 'txid 是交易去除見證資料後的雜湊。交易裡不會存放它，每個節點都自行計算。')},
        status: {label: t('Status', '狀態'), value: t('Block 900,001 · 6 confirmations', '區塊 900,001 · 6 個確認'),
          note: t('The block that includes the transaction and the number of blocks since. Both change if the chain is reorganized, and the count grows with every block.', '納入這筆交易的區塊，以及之後累積的區塊數。鏈重組時兩者都會改變，確認數則隨每個新區塊增加。')},
        input: {label: t('Input', '輸入'), value: 'lock#0 · 1,000,000 sat · bc1q…7k2d',
          note: t('The transaction holds only the outpoint. The amount and the address come from the earlier transaction that created the output.', '交易裡只有輸出點。金額與位址來自先前建立這筆輸出的交易。')},
        output: {label: t('Output', '輸出'), value: 'bc1q…m4zs · 998,880 sat',
          note: t('The amount and the locking script are in the transaction. The address is the explorer’s encoding of that script.', '金額與鎖定指令碼都在交易裡。位址是區塊瀏覽器把該指令碼編碼後的顯示方式。')},
        fee: {label: t('Fee', '手續費'), value: group(btc.fee) + ' sat · ' + btc.feeRate + ' sat/vB',
          note: t('Computed as inputs minus outputs: 1,000,000 − 998,880. The transaction has no fee field.', '以輸入減輸出算出：1,000,000 − 998,880。交易沒有手續費欄位。')},
        locktime: {label: 'Locktime', value: '900,000',
          note: t('A field of the transaction. The script compared it with its own number, and the ledger kept the transaction out of every block up to and including 900,000.', '交易的欄位。指令碼把它與自己的數字比較，帳本則讓這筆交易無法進入區塊 900,000 以及更早的任何區塊。')},
        witness: {label: t('Witness', '見證資料'), value: t('signature · 900000 OP_CLTV OP_DROP <key> OP_CHECKSIG', '簽章 · 900000 OP_CLTV OP_DROP <key> OP_CHECKSIG'),
          note: t('Carried by the transaction, outside the bytes hashed into the txid. This is where the hidden script first becomes public. The explorer decodes its bytes into opcode names.', '由交易攜帶，但不在計入 txid 雜湊的位元組之內。原本隱藏的指令碼在這裡首次公開，區塊瀏覽器會把位元組解碼成運算碼名稱。')},
        size: {label: t('Size', '大小'), value: (EXAMPLES.bitcoin.baseBytes + EXAMPLES.bitcoin.witnessBytes) + ' B · ' + btc.weight + ' WU · ' + btc.vsize + ' vB',
          note: t('Counted from the serialized bytes: 82 × 4 + 118 weight units, divided by four and rounded up.', '由序列化後的位元組算出：82 × 4 + 118 個權重單位，除以四後無條件進位。')}
      },
      ethereum: {
        id: {label: t('Transaction hash', '交易雜湊'), value: '0x7b3e…91aa',
          note: t('The hash of the signed transaction, computed by every node.', '已簽署交易的雜湊，由每個節點自行計算。')},
        status: {label: t('Status', '狀態'), value: t('Success · block finalized', '成功 · 區塊已達最終性'),
          note: t('The status comes from the receipt, which records how execution ended. A reverted call would show as failed, and would still be in a block.', '狀態來自收據，收據記錄執行如何結束。被還原的呼叫會顯示為失敗，但仍在區塊中。')},
        from: {label: 'From', value: 'Bob · 0x3f1c…a2b9',
          note: t('The transaction has no sender field. The address is recovered from the signature.', '交易沒有發送者欄位，位址是從簽章復原出來的。')},
        to: {label: 'To', value: 'TimeLock · 0x9d04…c7e1',
          note: t('A field of the transaction: the account whose code runs. The name beside it is a label that the explorer adds.', '交易的欄位：程式碼被執行的帳戶。旁邊的名稱是區塊瀏覽器加上的標籤。')},
        value: {label: 'Value', value: '0 ETH',
          note: t('The ether that the transaction itself sends, here none. The 1 ETH that Bob receives is not in this field.', '交易本身送出的 ether，這裡是零。Bob 收到的 1 ETH 不在這個欄位。')},
        data: {label: t('Input data', '輸入資料'), value: '0x86d1a69f → release()',
          note: t('Four bytes of calldata. The explorer can show the function name only if it knows the interface of the contract.', '4 位元組的呼叫資料。區塊瀏覽器必須知道合約的介面，才能顯示函式名稱。')},
        internal: {label: t('Internal transfer', '內部轉帳'), value: 'TimeLock → Bob · 1 ETH',
          note: t('The payment made by the contract during execution. No block stores it: the explorer runs the transaction again and records the calls.', '合約在執行過程中付出的款項。區塊不會存放這筆紀錄：區塊瀏覽器重新執行交易並記下各次呼叫。')},
        gas: {label: t('Gas used', '已用 gas'), value: group(EXAMPLES.ethereum.gasUsed) + ' / ' + group(EXAMPLES.ethereum.gasLimit),
          note: t('The gas used is in the receipt, and the limit is a field of the transaction. The unused ' + group(EXAMPLES.ethereum.gasLimit - EXAMPLES.ethereum.gasUsed) + ' gas was never charged.', '已用 gas 在收據中，上限則是交易的欄位。未使用的 ' + group(EXAMPLES.ethereum.gasLimit - EXAMPLES.ethereum.gasUsed) + ' gas 不會收費。')},
        fee: {label: t('Fee', '手續費'), value: formatEther(eth.fee) + ' ETH · ' + t('burned', '銷毀') + ' ' + formatEther(eth.burned) + ' ETH',
          note: t('Computed as gas used times the price paid: 30,000 × (10 + 1) gwei. The base fee part, 30,000 × 10 gwei, is burned.', '以已用 gas 乘以實付單價算出：30,000 × (10 + 1) gwei。其中基本費的部分，也就是 30,000 × 10 gwei，會被銷毀。')},
        logs: {label: t('Logs', '事件日誌'), value: 'Released(to = Bob, amount = 1 ETH)',
          note: t('Emitted by the contract and stored in the receipt. This is how a wallet learns of the payment without tracing the call.', '由合約發出並存放在收據中。錢包不必追蹤呼叫過程，就能藉此得知這筆付款。')}
      },
      cardano: {
        id: {label: t('Transaction hash', '交易雜湊'), value: 'f09c…2d41',
          note: t('The hash of the transaction body, computed by every node. Signatures are outside it.', '交易主體的雜湊，由每個節點自行計算。簽章不在其中。')},
        status: {label: t('Status', '狀態'), value: t('Epoch, slot and block · 12 confirmations', '時期、時段與區塊 · 12 個確認'),
          note: t('Where the chain placed the transaction. The explorer also converts the slot into a calendar time.', '區塊鏈把這筆交易放在哪裡。區塊瀏覽器還會把時段換算成日曆時間。')},
        input: {label: t('Inputs', '輸入'), value: 'lock#0 · 100 ada · addr1w…  |  fee#0 · 5 ada · addr1q…',
          note: t('The body lists only references. Addresses and amounts, ' + ada.consumed / 1e6 + ' ada in all, come from the outputs being spent.', '交易主體只列出引用。位址與金額（合計 ' + ada.consumed / 1e6 + ' ada）來自被花費的輸出。')},
        output: {label: t('Output', '輸出'), value: 'addr1q… · 104.8 ada',
          note: t('Address, value and any datum are written in the body.', '位址、價值與 datum（若有）都寫在交易主體中。')},
        fee: {label: t('Fee', '手續費'), value: EXAMPLES.cardano.fee / 1e6 + ' ada',
          note: t('A field of the body. The ledger checked that 100 + 5 = 104.8 + 0.2 exactly.', '交易主體的欄位。帳本檢查過 100 + 5 = 104.8 + 0.2 完全相等。')},
        validity: {label: t('Valid from', '有效起點'), value: t('the slot of the deadline', '到期時間所在的時段'),
          note: t('The lower end of the validity interval, a field of the body. The validator compared it with the deadline in the datum.', '有效區間的下限，交易主體的欄位。驗證器把它與 datum 中的到期時間比較。')},
        signers: {label: t('Required signers', '必要簽署者'), value: t('key hash of Bob', 'Bob 的金鑰雜湊'),
          note: t('A field of the body that the validator read. The matching signature is in the witness set.', '交易主體的欄位，驗證器會讀取它。對應的簽章在見證集合中。')},
        script: {label: t('Script and redeemer', '指令碼與贖回參數'), value: 'time_lock · 275 B · mem 36,229 · steps 12,281,855',
          note: t('The validator and its redeemer, with the declared execution budget, are in the witness set. The budget shown is an illustrative figure.', '驗證器、贖回參數以及宣告的執行預算都在見證集合中。這裡顯示的預算是示意數字。')},
        datum: {label: 'Datum', value: t('Bob’s key hash · 1,800,000,000,000', 'Bob 的金鑰雜湊 · 1,800,000,000,000'),
          note: t('Not in this transaction. It is the inline datum of lock#0, written by Alice when she locked the funds.', '不在這筆交易裡。它是 lock#0 的內嵌 datum，由 Alice 鎖定資金時寫入。')},
        collateral: {label: t('Collateral', '抵押品'), value: t('col#0 · not taken', 'col#0 · 未被收取'),
          note: t('Named in the body in case the script failed inside a block. The script passed, so it was left untouched.', '寫在交易主體中，以備指令碼在區塊內失敗時使用。指令碼通過了，所以沒有動用。')}
      }
    };
  }

  /**
   * Explorer reader: walk through the fields of an illustrative explorer page and say where each value comes from.
   * @param {Element} box
   */
  function explorerLab(box) {
    const chain = field(box, 'chain'), chosen = field(box, 'field');
    const texts = explorerTexts();
    const sources = {
      tx: t('in the signed transaction', '在已簽署的交易中'),
      chain: t('on the chain, outside this transaction', '在鏈上，但不在這筆交易中'),
      explorer: t('computed by the explorer', '由區塊瀏覽器計算')
    };
    /** Show the page with the chosen field marked, where its value comes from and what to make of it. */
    function show() {
      const items = explorerFields(chain.value);
      const index = Math.max(0, items.findIndex(item => item.key === chosen.value));
      const text = texts[chain.value][items[index].key];
      trace(box, 'page', items.map((item, i) => ({
        text: texts[chain.value][item.key].label + ': ' + texts[chain.value][item.key].value,
        kind: i === index ? 'success' : ''
      })));
      say(box, 'source', text.label + ' · ' + t('where the value comes from: ', '這個值的來源：') + sources[items[index].source]);
      say(box, 'verdict', text.note);
      control(box, 'previous').disabled = index === 0;
      control(box, 'next').disabled = index === items.length - 1;
    }
    /** List the fields of the chosen chain in the field menu and show the first. */
    function fill() {
      chosen.replaceChildren(...explorerFields(chain.value).map(item => {
        const entry = document.createElement('option');
        entry.value = item.key;
        entry.textContent = texts[chain.value][item.key].label;
        return entry;
      }));
      show();
    }
    /**
     * Choose the field a number of places away in the list.
     * @param {number} delta
     */
    function move(delta) {
      chosen.selectedIndex = stepStage(chosen.selectedIndex, delta, chosen.options.length).index;
      show();
    }
    chain.addEventListener('change', fill);
    chosen.addEventListener('change', show);
    action(box, 'previous', () => move(-1));
    action(box, 'next', () => move(1));
    fill();
  }

  register('walkthrough', walkthroughLab);
  register('claim', claimLab);
  register('shared-state', sharedStateLab);
  register('explorer', explorerLab);
})();
