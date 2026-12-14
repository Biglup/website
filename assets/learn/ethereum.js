'use strict';
/* Ethereum and EVM part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /** Base fee of the account simulator's block, in gwei per gas. */
  const basePrice = 2;
  /** Priority fee every transaction of the account simulator offers, in gwei per gas. */
  const tipPrice = 1;
  /** Gas that every transaction pays before any code runs. */
  const intrinsicGas = 21000;
  /** The most gas a single transaction may use on mainnet since the Fusaka upgrade. */
  const transactionGasCap = 16777216;
  /** The most gas one run of the stepper may be given. */
  const stepperGasCap = 100000;
  /** The number of values a 256-bit EVM word can hold. Arithmetic wraps around at this size. */
  const wordSize = 1n << 256n;

  /**
   * What each message of the account simulator needs: the gas it uses when it runs to the end,
   * the value it carries in gwei, and whether the contract reverts it.
   */
  const operations = {
    transfer: {gas: 21000, value: 50000},
    increment: {gas: 30000, value: 0},
    reset: {gas: 24000, value: 0, reverts: true},
    set: {gas: 30000, value: 0},
    double: {gas: 30000, value: 0}
  };

  /**
   * @typedef {{Alice: {balance: number, nonce: number}, Bob: {balance: number, nonce: number}, counter: number}} Accounts
   * Two externally owned accounts with balances in gwei, and the value the counter contract keeps in storage.
   */

  /**
   * The starting state of the account simulator.
   * @returns {Accounts}
   */
  function initialAccounts() {
    return {Alice: {balance: 1000000, nonce: 0}, Bob: {balance: 200000, nonce: 0}, counter: 1};
  }

  /**
   * Apply one transaction to the accounts. A nonce that is not the sender's next nonce, a gas
   * limit below the intrinsic 21,000 and a balance that cannot cover the gas limit plus the value
   * make the transaction invalid: it cannot be included and costs nothing. A transaction that is
   * included always uses its nonce and pays for the gas it used. A revert gives back the unused
   * gas, running out of gas uses the whole limit, and both undo every other change.
   * @param {Accounts} state
   * @param {{sender: string, operation: string, nonce: number, limit: number}} transaction The
   *   operation is transfer (50,000 gwei to the other person), increment, reset (always reverts),
   *   set (store 3) or double.
   * @returns {{state: Accounts, reason: string, gasUsed: number, fee: number, burned: number, tip: number}}
   *   The reason is nonceLow, nonceHigh, intrinsic, balance, outOfGas, reverted or executed.
   */
  function execute(state, {sender, operation, nonce, limit}) {
    const account = state[sender], spec = operations[operation];
    if (!account || !spec) throw new Error('Unknown sender or operation');
    /** The result of a transaction that cannot be included. */
    const reject = reason => ({state, reason, gasUsed: 0, fee: 0, burned: 0, tip: 0});
    if (nonce > account.nonce) return reject('nonceHigh');
    if (nonce !== account.nonce) return reject('nonceLow');
    if (!Number.isSafeInteger(limit) || limit < intrinsicGas) return reject('intrinsic');
    const price = basePrice + tipPrice;
    if (limit * price + spec.value > account.balance) return reject('balance');
    const gasUsed = Math.min(spec.gas, limit);
    const fee = gasUsed * price;
    const next = {...state, [sender]: {nonce: nonce + 1, balance: account.balance - fee}};
    /** The result of an included transaction, with its fee split into the burned part and the tip. */
    const settle = reason => ({state: next, reason, gasUsed, fee, burned: gasUsed * basePrice, tip: gasUsed * tipPrice});
    if (spec.gas > limit) return settle('outOfGas');
    if (spec.reverts) return settle('reverted');
    if (operation === 'transfer') {
      const recipient = sender === 'Alice' ? 'Bob' : 'Alice';
      next[sender].balance -= spec.value;
      next[recipient] = {...state[recipient], balance: state[recipient].balance + spec.value};
    } else if (operation === 'increment') next.counter++;
    else if (operation === 'set') next.counter = 3;
    else next.counter *= 2;
    return settle('executed');
  }

  /**
   * Run Alice's "store 3" and Bob's "double" from a fresh state, in either order. The two calls
   * come from different senders, so their nonces do not fix an order between them.
   * @param {boolean} reversed True to run Bob's call first.
   * @returns {Array<{sender: string, counter: number}>} The counter after each call.
   */
  function pendingCalls(reversed) {
    const calls = [{sender: 'Alice', operation: 'set'}, {sender: 'Bob', operation: 'double'}];
    if (reversed) calls.reverse();
    let state = initialAccounts();
    return calls.map(call => {
      state = execute(state, {...call, nonce: 0, limit: 30000}).state;
      return {sender: call.sender, counter: state.counter};
    });
  }

  /**
   * The base fee of the next block under the EIP-1559 rule. A parent block that used exactly its
   * gas target keeps the fee. Above the target the fee rises, below it the fee falls, by at most
   * one eighth per block. Divisions round down, and a rise is at least 1 wei.
   * @param {bigint} baseFee The base fee of the parent block, in wei per gas.
   * @param {number|bigint} gasUsed The gas the parent block used.
   * @param {number|bigint} gasTarget The gas target of the parent block, half of its gas limit.
   * @returns {bigint} The base fee of the next block, in wei per gas.
   */
  function nextBaseFee(baseFee, gasUsed, gasTarget) {
    const used = BigInt(gasUsed), target = BigInt(gasTarget);
    if (used === target) return baseFee;
    if (used > target) {
      const rise = baseFee * (used - target) / target / 8n;
      return baseFee + (rise > 1n ? rise : 1n);
    }
    return baseFee - baseFee * (target - used) / target / 8n;
  }

  /**
   * The base fee of a run of blocks. Each entry of fullness is the share of the gas limit that
   * one block uses, and it decides the base fee of the block after it.
   * @param {bigint} baseFee The base fee of the first block, in wei per gas.
   * @param {number} gasLimit The gas limit of every block, an even number. The target is half of it.
   * @param {number[]} fullness Percent of the gas limit used by each block, 0 to 100.
   * @returns {Array<{baseFee: bigint, gasUsed: (number|null)}>} One entry per block, and a last
   *   entry with the base fee of the block that follows them, whose use is not known.
   */
  function trackBaseFee(baseFee, gasLimit, fullness) {
    const blocks = [];
    let fee = baseFee;
    for (const percent of fullness) {
      const gasUsed = Math.round(gasLimit * percent / 100);
      blocks.push({baseFee: fee, gasUsed});
      fee = nextBaseFee(fee, gasUsed, gasLimit / 2);
    }
    return [...blocks, {baseFee: fee, gasUsed: null}];
  }

  /**
   * What an EIP-1559 transaction pays in a block with a given base fee. All prices are in wei
   * per gas. The sender pays the base fee, which is burned, plus a priority fee that is the
   * smaller of the offered priority fee and the room left under the fee cap.
   * @param {{baseFee: bigint, maxFee: bigint, maxPriorityFee: bigint, gasUsed: number}} transaction
   * @returns {{status: string, priorityFee: bigint, price: bigint, total: bigint, burned: bigint, tip: bigint, unused: bigint}}
   *   The status is capBelowTip (an invalid transaction), belowBaseFee (it cannot be included in
   *   this block) or included. Amounts are in wei and are zero unless the status is included;
   *   unused is the part of the fee cap that is not charged.
   */
  function feeBreakdown({baseFee, maxFee, maxPriorityFee, gasUsed}) {
    /** The result of a transaction that pays nothing in this block. */
    const none = status => ({status, priorityFee: 0n, price: 0n, total: 0n, burned: 0n, tip: 0n, unused: 0n});
    if (maxFee < maxPriorityFee) return none('capBelowTip');
    if (maxFee < baseFee) return none('belowBaseFee');
    const room = maxFee - baseFee, gas = BigInt(gasUsed);
    const priorityFee = maxPriorityFee < room ? maxPriorityFee : room;
    const price = baseFee + priorityFee;
    return {status: 'included', priorityFee, price, total: gas * price, burned: gas * baseFee, tip: gas * priorityFee, unused: gas * (maxFee - price)};
  }

  /**
   * A gas amount typed into a form, when it can be used.
   * @param {number} value The number in the field, NaN when the field is blank.
   * @param {number} least The smallest amount accepted.
   * @param {number} most The largest amount accepted.
   * @returns {number|null} The amount, or null when it is not a whole number from least to most.
   */
  function gasAmount(value, least, most) {
    return Number.isInteger(value) && value >= least && value <= most ? value : null;
  }

  /**
   * Convert an amount typed in gwei to wei.
   * @param {number} amount Gwei, possibly with decimals.
   * @returns {bigint|null} Wei, or null when the amount is not a number from 0 to 1,000,000.
   */
  function gweiToWei(amount) {
    return Number.isFinite(amount) && amount >= 0 && amount <= 1000000 ? BigInt(Math.round(amount * 1e9)) : null;
  }

  /**
   * Write a whole number of small units as a decimal number of large units, for example wei as
   * gwei (9 decimals) or as ether (18 decimals). The result is rounded to the given number of
   * places, trailing zeros are dropped and thousands are separated by commas.
   * @param {bigint} value A non-negative amount in the small unit.
   * @param {number} decimals How many decimal places separate the two units.
   * @param {number} places Places to keep, from 1 to decimals.
   * @returns {string}
   */
  function formatUnits(value, decimals, places) {
    const scale = 10n ** BigInt(decimals - places);
    const digits = ((value + scale / 2n) / scale).toString().padStart(places + 1, '0');
    const whole = digits.slice(0, -places).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const fraction = digits.slice(-places).replace(/0+$/, '');
    return fraction ? whole + '.' + fraction : whole;
  }

  /**
   * The instructions the stepper understands: name, fixed gas cost and the number of stack items
   * each one takes. MSTORE, SLOAD and SSTORE add a cost that depends on the state.
   */
  const instructions = {
    0x00: {name: 'STOP', gas: 0, takes: 0},
    0x01: {name: 'ADD', gas: 3, takes: 2},
    0x03: {name: 'SUB', gas: 3, takes: 2},
    0x52: {name: 'MSTORE', gas: 3, takes: 2},
    0x54: {name: 'SLOAD', gas: 0, takes: 1},
    0x55: {name: 'SSTORE', gas: 0, takes: 2},
    0x57: {name: 'JUMPI', gas: 10, takes: 2},
    0x5b: {name: 'JUMPDEST', gas: 1, takes: 0},
    0x60: {name: 'PUSH1', gas: 3, takes: 0},
    0x80: {name: 'DUP1', gas: 3, takes: 1},
    0x90: {name: 'SWAP1', gas: 3, takes: 2}
  };

  /**
   * The hand-assembled programs of the stepper, as bytecode in hexadecimal, with the storage the
   * contract holds before the first run.
   */
  const programs = {
    add: {code: '600260030160005500', storage: {}},
    increment: {code: '60005460010160005500', storage: {0: 7n}},
    loop: {code: '60035b6001900380600257602a60005200', storage: {}},
    once: {code: '600054600b57602a6000555b00', storage: {}}
  };

  /**
   * Split a string of hexadecimal digits into bytes.
   * @param {string} hex An even number of digits, without a prefix.
   * @returns {number[]}
   */
  function parseHex(hex) {
    return (hex.match(/../g) || []).map(pair => parseInt(pair, 16));
  }

  /**
   * List the instructions of a program. PUSH1 takes the byte after it as its argument, so the
   * program counter of the next instruction moves by two.
   * @param {number[]} code
   * @returns {Array<{pc: number, bytes: number[], name: string, argument: (number|null)}>} An
   *   unknown byte is listed as INVALID.
   */
  function disassemble(code) {
    const listing = [];
    for (let pc = 0; pc < code.length;) {
      const spec = instructions[code[pc]], size = spec && spec.name === 'PUSH1' ? 2 : 1;
      listing.push({pc, bytes: code.slice(pc, pc + size), name: spec ? spec.name : 'INVALID', argument: size === 2 ? code[pc + 1] || 0 : null});
      pc += size;
    }
    return listing;
  }

  /**
   * The gas that memory of a given size has cost in total: 3 per 32-byte word plus a part that
   * grows with the square of the number of words.
   * @param {number} bytes
   * @returns {number}
   */
  function memoryCost(bytes) {
    const words = Math.ceil(bytes / 32);
    return 3 * words + Math.floor(words * words / 512);
  }

  /**
   * @typedef {{code: number[], pc: number, stack: bigint[], memory: number[], storage: Object<string, bigint>,
   *   committed: Object<string, bigint>, warm: string[], gasLimit: number, gasLeft: number, status: string,
   *   last: ({pc: number, name: string, argument: (number|null), gas: number}|null)}} Machine
   * One call frame of the stepper. The top of the stack is the last item. Storage maps a slot
   * number to a non-zero value, committed is the storage before the run, and warm lists the
   * slots this run has touched. The status is running, stopped, outOfGas, badJump,
   * stackUnderflow or invalid.
   */

  /**
   * A machine ready to run a program from its first byte.
   * @param {number[]} code
   * @param {number} gasLimit Gas available to the run.
   * @param {Object<string, bigint>} storage The contract storage before the run.
   * @returns {Machine}
   */
  function createMachine(code, gasLimit, storage) {
    return {code, pc: 0, stack: [], memory: [], storage: {...storage}, committed: {...storage}, warm: [], gasLimit, gasLeft: gasLimit, status: 'running', last: null};
  }

  /**
   * The gas the next instruction costs in the current state. Reading a storage slot costs 2,100
   * the first time in a run and 100 after that. A write pays the same 2,100 for a slot not
   * touched before, then 20,000 to fill an empty slot, 2,900 to change a filled one, and 100
   * when it stores the value already there or changes a slot this run has already changed.
   * @param {Machine} machine A machine whose stack holds the items the instruction takes.
   * @param {string} name The instruction.
   * @returns {number} Infinity when the memory asked for can never be paid.
   */
  function stepCost(machine, name) {
    const top = machine.stack[machine.stack.length - 1], second = machine.stack[machine.stack.length - 2];
    const fixed = Object.values(instructions).find(spec => spec.name === name).gas;
    if (name === 'MSTORE') {
      if (top > 0xffffffffn) return Infinity;
      return fixed + Math.max(0, memoryCost(Number(top) + 32) - memoryCost(machine.memory.length));
    }
    if (name !== 'SLOAD' && name !== 'SSTORE') return fixed;
    const slot = top.toString(), access = machine.warm.includes(slot) ? 0 : 2100;
    if (name === 'SLOAD') return access || 100;
    const current = machine.storage[slot] || 0n, original = machine.committed[slot] || 0n;
    if (second === current || current !== original) return access + 100;
    return access + (original === 0n ? 20000 : 2900);
  }

  /**
   * The program counters a jump may land on: every JUMPDEST byte that is not the argument of a PUSH1.
   * @param {number[]} code
   * @returns {number[]}
   */
  function jumpDestinations(code) {
    return disassemble(code).filter(line => line.name === 'JUMPDEST').map(line => line.pc);
  }

  /**
   * Execute one instruction and return the machine that results. The given machine is left as
   * it is. Running past the end of the code stops the run. A failure (not enough gas, a jump to
   * a byte that is not a JUMPDEST, too few stack items, an unknown instruction) uses all the gas
   * that is left and puts the storage back as it was before the run.
   * @param {Machine} machine
   * @returns {Machine} The same machine when it is no longer running.
   */
  function step(machine) {
    if (machine.status !== 'running') return machine;
    const {code, pc} = machine;
    const spec = pc < code.length ? instructions[code[pc]] : instructions[0x00];
    const name = spec ? spec.name : 'INVALID', argument = name === 'PUSH1' ? code[pc + 1] || 0 : null;
    /** The machine after a failure of the given kind. */
    const fail = status => ({...machine, storage: {...machine.committed}, gasLeft: 0, status, last: {pc, name, argument, gas: machine.gasLeft}});
    if (!spec) return fail('invalid');
    if (machine.stack.length < spec.takes) return fail('stackUnderflow');
    const gas = stepCost(machine, name);
    if (gas > machine.gasLeft) return fail('outOfGas');
    const stack = machine.stack.slice(), memory = machine.memory.slice(), storage = {...machine.storage}, warm = machine.warm.slice();
    let next = pc + 1, status = 'running';
    if (name === 'STOP') { next = pc; status = 'stopped'; }
    else if (name === 'ADD') stack.push((stack.pop() + stack.pop()) % wordSize);
    else if (name === 'SUB') stack.push((stack.pop() - stack.pop() + wordSize) % wordSize);
    else if (name === 'PUSH1') { stack.push(BigInt(argument)); next = pc + 2; }
    else if (name === 'DUP1') stack.push(stack[stack.length - 1]);
    else if (name === 'SWAP1') stack.push(stack.pop(), stack.pop());
    else if (name === 'JUMPI') {
      const target = stack.pop(), condition = stack.pop();
      if (condition !== 0n) {
        if (target > 0xffffffffn || !jumpDestinations(code).includes(Number(target))) return fail('badJump');
        next = Number(target);
      }
    } else if (name === 'MSTORE') {
      const offset = Number(stack.pop()), value = stack.pop();
      while (memory.length < Math.ceil((offset + 32) / 32) * 32) memory.push(0);
      for (let i = 0; i < 32; i++) memory[offset + i] = Number(value >> BigInt(8 * (31 - i)) & 0xffn);
    } else if (name === 'SLOAD' || name === 'SSTORE') {
      const slot = stack.pop().toString();
      if (!warm.includes(slot)) warm.push(slot);
      if (name === 'SLOAD') stack.push(storage[slot] || 0n);
      else {
        const value = stack.pop();
        if (value === 0n) delete storage[slot]; else storage[slot] = value;
      }
    }
    return {...machine, pc: next, stack, memory, storage, warm, gasLeft: machine.gasLeft - gas, status, last: {pc, name, argument, gas}};
  }

  /**
   * Run a machine until it stops or fails.
   * @param {Machine} machine
   * @param {number} [most] The largest number of steps to take, so that a program that loops for ever still returns.
   * @returns {Machine[]} The machine after each step.
   */
  function run(machine, most = 1000) {
    const states = [];
    for (let current = machine; current.status === 'running' && states.length < most;) {
      current = step(current);
      states.push(current);
    }
    return states;
  }

  /**
   * @typedef {{balances: Object<string, number>, allowances: Object<string, Object<string, number>>}} Token
   * The two mappings of an ERC-20 token: units held by each address, and for each owner the
   * amount every spender may still move.
   */

  /**
   * The starting state of the token sandbox: Alice holds 200 units and nobody has an allowance.
   * @returns {Token}
   */
  function initialToken() {
    return {balances: {Alice: 200, Bob: 0, Carol: 0}, allowances: {}};
  }

  /**
   * The amount a spender may still move out of an owner's balance.
   * @param {Token} token
   * @param {string} owner
   * @param {string} spender
   * @returns {number}
   */
  function allowanceOf(token, owner, spender) {
    return (token.allowances[owner] || {})[spender] || 0;
  }

  /**
   * Apply one call to the token. transfer moves the caller's own units. approve replaces the
   * allowance the caller gives to a spender, whatever it was before. transferFrom moves units
   * out of another address and takes them off the caller's allowance. A call that fails reverts:
   * the token is returned unchanged.
   * @param {Token} token
   * @param {{caller: string, method: string, from: (string|undefined), to: (string|undefined), spender: (string|undefined), amount: number}} call
   *   The method is transfer (to, amount), approve (spender, amount) or transferFrom (from, to, amount).
   * @returns {{token: Token, ok: boolean, reason: string}} The reason is done, amount (not a whole
   *   number from zero up), allowance or balance.
   */
  function tokenCall(token, {caller, method, from, to, spender, amount}) {
    /** The result of a call that reverts. */
    const revert = reason => ({token, ok: false, reason});
    if (!['transfer', 'approve', 'transferFrom'].includes(method)) throw new Error('Unknown token method');
    if (!Number.isSafeInteger(amount) || amount < 0) return revert('amount');
    const allowances = {...token.allowances};
    if (method === 'approve') {
      allowances[caller] = {...allowances[caller], [spender]: amount};
      return {token: {...token, allowances}, ok: true, reason: 'done'};
    }
    const owner = method === 'transferFrom' ? from : caller;
    if (method === 'transferFrom') {
      if (allowanceOf(token, owner, caller) < amount) return revert('allowance');
      allowances[owner] = {...allowances[owner], [caller]: allowanceOf(token, owner, caller) - amount};
    }
    if ((token.balances[owner] || 0) < amount) return revert('balance');
    const balances = {...token.balances, [owner]: token.balances[owner] - amount};
    balances[to] = (balances[to] || 0) + amount;
    return {token: {balances, allowances}, ok: true, reason: 'done'};
  }

  /**
   * The approval race. Bob may spend 100 of Alice's units and Alice sends approve(Bob, 50) to
   * lower that. Bob answers with transferFrom for the old 100. When his transaction is ordered
   * first he spends the old allowance and then the new one as well.
   * @param {boolean} frontRun True when Bob's transfer is ordered before Alice's new approval.
   * @returns {{steps: Array<{caller: string, method: string, amount: number, ok: boolean, allowance: number, taken: number}>, taken: number}}
   *   Each step with the allowance and the units Bob holds after it, and the units Bob ends with.
   */
  function approvalRace(frontRun) {
    let token = tokenCall(initialToken(), {caller: 'Alice', method: 'approve', spender: 'Bob', amount: 100}).token;
    const lower = {caller: 'Alice', method: 'approve', spender: 'Bob', amount: 50};
    /** Bob's call that moves an amount from Alice to himself. */
    const spend = amount => ({caller: 'Bob', method: 'transferFrom', from: 'Alice', to: 'Bob', amount});
    const calls = frontRun ? [spend(100), lower, spend(50)] : [lower, spend(100), spend(50)];
    const steps = calls.map(call => {
      const result = tokenCall(token, call);
      token = result.token;
      return {caller: call.caller, method: call.method, amount: call.amount, ok: result.ok, allowance: allowanceOf(token, 'Alice', 'Bob'), taken: token.balances.Bob};
    });
    return {steps, taken: token.balances.Bob};
  }

  /**
   * Play an attack on a vault that pays out deposits. The attacking contract deposits its stake
   * and asks for it back, and whenever it receives ether it calls withdraw again while the vault
   * still holds at least one stake. The vulnerable vault clears the recorded balance after it
   * sends, so every nested call sees the old balance. The fixed vault clears it first, so the
   * nested call fails its check and the whole transaction reverts.
   * @param {{version: string, others: number, stake: number}} setup The version is vulnerable or
   *   fixed. others is the ether other users deposited and stake the attacker's deposit, both
   *   whole numbers of ether, the stake above zero.
   * @returns {{steps: Array<{kind: string, depth: number, vault: number, attacker: number, recorded: number}>,
   *   reverted: boolean, vault: number, attacker: number, recorded: number}} Each step with the
   *   ether in the vault, the ether the attacker holds and the attacker's recorded balance after
   *   it. The kinds are deposit, send, reenter, stop, clear, refuse and revert. The last three
   *   fields are the state once the transaction is over.
   */
  function reentrancyAttack({version, others, stake}) {
    if (version !== 'vulnerable' && version !== 'fixed') throw new Error('Unknown vault version');
    if (![others, stake].every(Number.isSafeInteger) || others < 0 || stake < 1) throw new Error('Deposits must be whole numbers');
    const start = {vault: others, attacker: stake, recorded: 0};
    let {vault, attacker, recorded} = start, depth = 0;
    const steps = [];
    /** Record a step with the balances as they are now. */
    const note = kind => steps.push({kind, depth, vault, attacker, recorded});
    vault += stake; attacker -= stake; recorded = stake;
    note('deposit');
    for (;;) {
      depth++;
      if (recorded === 0) {
        note('refuse');
        ({vault, attacker, recorded} = start);
        depth = 0;
        note('revert');
        return {steps, reverted: true, vault, attacker, recorded};
      }
      const amount = recorded;
      if (version === 'fixed') recorded = 0;
      vault -= amount; attacker += amount;
      note('send');
      if (vault < amount) { note('stop'); break; }
      note('reenter');
    }
    for (; version === 'vulnerable' && depth > 0; depth--) {
      recorded = 0;
      note('clear');
    }
    return {steps, reverted: false, vault, attacker, recorded};
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {intrinsicGas, transactionGasCap, stepperGasCap, initialAccounts, execute, pendingCalls, nextBaseFee, trackBaseFee, feeBreakdown, gasAmount, gweiToWei, formatUnits,
      programs, parseHex, disassemble, memoryCost, createMachine, stepCost, jumpDestinations, step, run,
      initialToken, allowanceOf, tokenCall, approvalRace, reentrancyAttack};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, output, say, trace, field} = window.BiglupLearn;

  /**
   * A whole number with thousands separated by commas.
   * @param {number} value
   * @returns {string}
   */
  const count = value => value.toLocaleString('en-US');

  /**
   * A value as hexadecimal with an even number of digits.
   * @param {number|bigint} value
   * @returns {string}
   */
  function hex(value) {
    const digits = value.toString(16);
    return '0x' + (digits.length % 2 ? '0' : '') + digits;
  }

  /**
   * Replace the content of a container with a small table. The first cell of a row is its
   * header. A cell given as {text, kind} is marked, for example as changed or as current.
   * @param {HTMLElement} holder
   * @param {string} caption
   * @param {string[]} head
   * @param {Array<Array<string|{text: string, kind: string}>>} rows
   */
  function drawTable(holder, caption, head, rows) {
    const table = document.createElement('table');
    table.createCaption().textContent = caption;
    const top = table.createTHead().insertRow();
    for (const label of head) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      top.append(cell);
    }
    const body = table.createTBody();
    for (const cells of rows) {
      const row = body.insertRow();
      cells.forEach((value, index) => {
        const cell = document.createElement(index ? 'td' : 'th');
        if (!index) cell.scope = 'row';
        cell.textContent = typeof value === 'string' ? value : value.text;
        if (typeof value !== 'string' && value.kind) cell.dataset.kind = value.kind;
        row.append(cell);
      });
    }
    holder.replaceChildren(table);
  }

  /**
   * A table cell for the value after a change, marked when it differs from the value before.
   * @param {string} before
   * @param {string} after
   * @returns {string|{text: string, kind: string}}
   */
  const changed = (before, after) => before === after ? after : {text: after, kind: 'changed'};

  /**
   * Accounts widget: send transactions from Alice or Bob, follow the checks each one passes and
   * the state it leaves, then reorder two pending calls.
   * @param {Element} box
   */
  function accountLab(box) {
    let state = initialAccounts(), reversed = false;
    const sender = field(box, 'sender'), nonce = field(box, 'nonce'), gas = field(box, 'gas'), operation = field(box, 'operation');
    const price = basePrice + tipPrice;
    /**
     * Show the accounts and the counter on both sides of a transaction.
     * @param {Accounts} before
     * @param {Accounts} after
     */
    function show(before, after) {
      const rows = [];
      for (const name of ['Alice', 'Bob']) {
        rows.push([name + ' · ' + t('balance', '餘額'), count(before[name].balance) + ' gwei', changed(count(before[name].balance) + ' gwei', count(after[name].balance) + ' gwei')]);
        rows.push([name + ' · ' + t('nonce', '交易序號'), String(before[name].nonce), changed(String(before[name].nonce), String(after[name].nonce))]);
      }
      rows.push([t('Counter · stored value', '計數器 · 儲存值'), String(before.counter), changed(String(before.counter), String(after.counter))]);
      drawTable(output(box, 'state'), t('World state before and after the transaction', '交易前後的世界狀態'),
        [t('State', '狀態'), t('Before', '交易前'), t('After', '交易後')], rows);
    }
    /**
     * List the checks a transaction went through, in the order a node applies them.
     * @param {{sender: string, operation: string, nonce: number, limit: number}} transaction
     * @param {Accounts} before
     * @param {{reason: string, gasUsed: number, fee: number, burned: number, tip: number}} result
     */
    function explain(transaction, before, result) {
      const account = before[transaction.sender], spec = operations[transaction.operation];
      const reserve = transaction.limit * price + spec.value;
      const checks = [
        {reasons: ['nonceLow', 'nonceHigh'], text: t('Nonce: the transaction says ' + transaction.nonce + ', the account is at ' + account.nonce + '.', '交易序號：交易填 ' + transaction.nonce + '，帳戶目前為 ' + account.nonce + '。')},
        {reasons: ['intrinsic'], text: t('Intrinsic gas: the limit ' + count(transaction.limit) + ' must be at least 21,000.', '固有 gas：上限 ' + count(transaction.limit) + ' 至少要有 21,000。')},
        {reasons: ['balance'], text: t('Balance: the sender must hold limit × ' + price + ' gwei + value = ' + count(reserve) + ' gwei and holds ' + count(account.balance) + '.',
          '餘額：發送者須持有「上限 × ' + price + ' gwei + 金額」= ' + count(reserve) + ' gwei，目前持有 ' + count(account.balance) + '。')}
      ];
      const failedAt = checks.findIndex(check => check.reasons.includes(result.reason));
      const steps = checks.slice(0, failedAt < 0 ? checks.length : failedAt + 1)
        .map((check, index) => ({text: check.text + ' ' + (index === failedAt ? t('Failed.', '未通過。') : t('Passed.', '通過。')), kind: index === failedAt ? 'warn' : 'success'}));
      if (failedAt < 0) {
        const outcome = {
          executed: t('Execution: finished with ' + count(result.gasUsed) + ' gas.', '執行：完成，耗用 ' + count(result.gasUsed) + ' gas。'),
          reverted: t('Execution: the contract reverted after ' + count(result.gasUsed) + ' gas. Its changes are undone.', '執行：呼叫在耗用 ' + count(result.gasUsed) + ' gas 後被合約還原，其變更全部撤銷。'),
          outOfGas: t('Execution: out of gas at the limit of ' + count(result.gasUsed) + '. Its changes are undone.', '執行：在上限 ' + count(result.gasUsed) + ' 處耗盡 gas，其變更全部撤銷。')
        }[result.reason];
        steps.push({text: outcome, kind: result.reason === 'executed' ? 'success' : 'warn'});
        steps.push({text: t('Fee: ' + count(result.gasUsed) + ' × ' + price + ' = ' + count(result.fee) + ' gwei, of which ' + count(result.burned) + ' is burned and ' + count(result.tip) + ' goes to the fee recipient of the block. Gas not used: ' + count(transaction.limit - result.gasUsed) + ', never charged.',
          '手續費：' + count(result.gasUsed) + ' × ' + price + ' = ' + count(result.fee) + ' gwei，其中 ' + count(result.burned) + ' 銷毀，' + count(result.tip) + ' 歸區塊的手續費收款位址。未用的 gas：' + count(transaction.limit - result.gasUsed) + '，不收費。'), kind: 'success'});
      }
      trace(box, 'checks', steps);
    }
    /** Show the counter after each of the two pending calls, in the chosen order. */
    function order() {
      const steps = pendingCalls(reversed).map(item => item.sender + (item.sender === 'Alice' ? ' set(3)' : ' double()') + ' → ' + item.counter);
      say(box, 'order', t('Counter starts at 1. ', '計數器初值為 1。') + steps.join(t(', then ', '，接著 ')) + t('.', '。'));
    }
    /** Return the accounts, the form and the pending calls to their starting state. */
    function reset() {
      state = initialAccounts(); sender.value = 'Alice'; nonce.value = 0; gas.value = 50000; operation.value = 'transfer';
      show(state, state);
      trace(box, 'checks', []);
      say(box, 'verdict', t('Ready. Alice and Bob are both at nonce 0.', '就緒。Alice 與 Bob 的交易序號都是 0。'));
      reversed = false; order();
    }
    const verdicts = {
      nonceLow: t('Invalid: this nonce was already used. The transaction can never be included, and nothing is charged.', '無效：這個交易序號已經用過，交易永遠無法納入區塊，也不會收費。'),
      nonceHigh: t('Not includable yet: there is a nonce gap. A node may keep the transaction waiting, but no block can include it before the missing nonces. Nothing is charged.', '暫時無法納入：交易序號出現缺口。節點可以先保留這筆交易，但在缺少的序號補上之前，任何區塊都不能納入它。不會收費。'),
      intrinsic: t('Invalid: the gas limit does not cover the 21,000 gas every transaction pays before execution. Nothing is charged.', '無效：gas 上限不足以支付每筆交易在執行前都要付的 21,000 gas。不會收費。'),
      balance: t('Invalid: the balance cannot cover the gas limit at the fee cap plus the value. Nothing is charged.', '無效：餘額不足以支付以費率上限計算的 gas 上限加上轉帳金額。不會收費。'),
      outOfGas: t('Included, but it ran out of gas. The sender used the nonce and paid for the whole limit. Nothing else changed.', '已納入區塊，但 gas 耗盡。發送者用掉這個交易序號，並支付整個上限的費用，其他狀態都沒有改變。'),
      reverted: t('Included, but the contract reverted: reset() accepts only the owner. The sender used the nonce and paid for the gas used up to the revert.', '已納入區塊，但呼叫被合約還原：reset() 只接受擁有者呼叫。發送者用掉這個交易序號，並支付還原前所耗用的 gas。'),
      executed: t('Included and executed.', '已納入區塊並執行完成。')
    };
    action(box, 'submit', () => {
      if (!Number.isInteger(nonce.valueAsNumber) || !Number.isInteger(gas.valueAsNumber)) {
        show(state, state);
        trace(box, 'checks', []);
        say(box, 'verdict', t('Enter whole numbers for the nonce and the gas limit.', '請在交易序號與 gas 上限填入整數。'), 'warn');
        return;
      }
      const transaction = {sender: sender.value, operation: operation.value, nonce: nonce.valueAsNumber, limit: gas.valueAsNumber};
      const result = execute(state, transaction);
      show(state, result.state);
      explain(transaction, state, result);
      state = result.state;
      nonce.value = state[sender.value].nonce;
      say(box, 'verdict', verdicts[result.reason], result.reason === 'executed' ? 'success' : 'warn');
    });
    sender.addEventListener('change', () => { nonce.value = state[sender.value].nonce; });
    action(box, 'reset', reset);
    action(box, 'reorder', () => { reversed = !reversed; order(); });
    reset();
  }

  /**
   * Fee market widget: set how full five blocks are, follow the base fee from block to block and
   * see what a transaction with a fee cap and a priority fee pays in each of them.
   * @param {Element} box
   */
  function feeMarketLab(box) {
    const gasLimit = 30000000, defaults = [100, 100, 100, 50, 0];
    const sliders = defaults.map((_, index) => field(box, 'block' + (index + 1)));
    /**
     * A price in wei per gas, shown in gwei.
     * @param {bigint} wei
     * @returns {string}
     */
    const price = wei => formatUnits(wei, 9, 4) + ' gwei';
    /**
     * An amount in wei, shown in ether.
     * @param {bigint} wei
     * @returns {string}
     */
    const ether = wei => formatUnits(wei, 18, 9) + ' ETH';
    /**
     * Clear the results and say what is wrong with the numbers in the form.
     * @param {string} message
     */
    function refuse(message) {
      trace(box, 'blocks', []);
      say(box, 'payment', '-');
      say(box, 'verdict', message, 'warn');
    }
    /** Work out the base fees and the payment again from the controls. */
    function update() {
      const [baseFee, maxFee, maxPriorityFee] = ['base', 'cap', 'tip'].map(name => gweiToWei(field(box, name).valueAsNumber));
      const gasUsed = gasAmount(field(box, 'used').valueAsNumber, intrinsicGas, transactionGasCap);
      if (baseFee === null || maxFee === null || maxPriorityFee === null || gasUsed === null) {
        refuse(t('Enter prices from 0 to 1,000,000 gwei and a gas amount from 21,000 to 16,777,216, the most one transaction may use.', '請輸入 0 到 1,000,000 gwei 的價格，以及 21,000 到 16,777,216（單筆交易的上限）的 gas 數量。'));
        return;
      }
      if (maxFee < maxPriorityFee) {
        refuse(t('Invalid transaction: the fee cap must be at least the priority fee.', '交易無效：費率上限不得低於優先費。'));
        return;
      }
      const blocks = trackBaseFee(baseFee, gasLimit, sliders.map(slider => slider.valueAsNumber));
      let first = null;
      trace(box, 'blocks', blocks.map((block, index) => {
        const paid = feeBreakdown({baseFee: block.baseFee, maxFee, maxPriorityFee, gasUsed});
        const fits = paid.status === 'included';
        if (fits && !first) first = {number: index + 1, paid};
        const use = block.gasUsed === null ? t('use unknown', '用量未知') : t(sliders[index].value + '% full', '使用 ' + sliders[index].value + '%');
        return {text: t('Block ', '區塊 ') + (index + 1) + ' · ' + use + ' · ' + t('base fee ', '基本費 ') + price(block.baseFee) + ' · '
          + (fits ? t('the transaction fits and would pay ' + price(paid.price) + ' per gas', '交易可納入，每單位 gas 需付 ' + price(paid.price))
            : t('the fee cap is below the base fee, the transaction waits', '費率上限低於基本費，交易只能等待')) + t('.', '。'), kind: fits ? 'success' : 'warn'};
      }));
      if (!first) {
        say(box, 'payment', '-');
        say(box, 'verdict', t('The fee cap stays below the base fee in all six blocks. The transaction is valid but keeps waiting, and it costs nothing while it waits.', '在這六個區塊中，費率上限始終低於基本費。交易有效但只能繼續等待，等待期間不會收費。'), 'warn');
        return;
      }
      const {paid, number} = first;
      say(box, 'payment', t('In block ', '在區塊 ') + number + t(': ', '：') + count(gasUsed) + ' gas × ' + price(paid.price) + ' = ' + ether(paid.total)
        + ' · ' + t('burned ', '銷毀 ') + ether(paid.burned) + ' · ' + t('to the fee recipient ', '歸手續費收款位址 ') + ether(paid.tip)
        + ' · ' + t('under the cap and never charged ', '低於上限而不收取 ') + ether(paid.unused));
      say(box, 'verdict', paid.priorityFee < maxPriorityFee
        ? t('Block ' + number + ' is the first block whose base fee is within the cap. The cap leaves only ' + price(paid.priorityFee) + ' per gas as priority fee, less than the amount offered.',
          '區塊 ' + number + ' 是第一個基本費不超過上限的區塊。扣掉基本費後，上限只剩每單位 gas ' + price(paid.priorityFee) + ' 可作為優先費，低於原本開出的金額。')
        : t('Block ' + number + ' is the first block whose base fee is within the cap. The sender pays the base fee plus the full priority fee, not the cap.',
          '區塊 ' + number + ' 是第一個基本費不超過上限的區塊。發送者付的是基本費加上全額優先費，而不是上限。'), 'success');
    }
    /**
     * Set how full each block is and work everything out again.
     * @param {number[]} values Percent of the gas limit for each block.
     */
    function fill(values) {
      sliders.forEach((slider, index) => {
        slider.value = values[index];
        slider.dispatchEvent(new Event('input', {bubbles: true}));
      });
    }
    box.addEventListener('input', update);
    action(box, 'full', () => fill(defaults.map(() => 100)));
    action(box, 'empty', () => fill(defaults.map(() => 0)));
    action(box, 'reset', () => {
      field(box, 'base').value = 20; field(box, 'cap').value = 30; field(box, 'tip').value = 2; field(box, 'used').value = 21000;
      fill(defaults);
    });
    update();
  }

  /**
   * EVM stepper widget: run a short program one instruction at a time and show the stack, the
   * memory, the storage and the gas after every step.
   * @param {Element} box
   */
  function stepperLab(box) {
    const choice = field(box, 'program'), limit = field(box, 'gas');
    let machine, history, storage, refused;
    /**
     * An instruction as written in a listing.
     * @param {{name: string, argument: (number|null)}} line
     * @returns {string}
     */
    const written = line => line.name + (line.argument === null ? '' : ' ' + hex(line.argument));
    /**
     * A storage mapping as text.
     * @param {Object<string, bigint>} slots
     * @returns {string}
     */
    const listed = slots => Object.keys(slots).length ? Object.entries(slots).map(([slot, value]) => t('slot ', '儲存槽 ') + slot + ' = ' + value).join(', ') : t('empty', '空');
    /** Show the program with the next instruction marked, and the state of the machine. */
    function draw() {
      const running = machine.status === 'running';
      drawTable(output(box, 'program'), t('Program', '程式'), ['pc', t('Bytes', '位元組'), t('Instruction', '指令')],
        disassemble(machine.code).map(line => {
          const kind = running && line.pc === machine.pc ? 'current' : '';
          return [{text: hex(line.pc), kind}, {text: line.bytes.map(byte => byte.toString(16).padStart(2, '0')).join(' '), kind},
            {text: written(line) + (kind ? ' ← ' + t('next', '下一步') : ''), kind}];
        }));
      say(box, 'stack', t('Stack, top first: ', '堆疊（頂端在前）：') + (machine.stack.length ? machine.stack.slice().reverse().join(', ') : t('empty', '空')));
      const words = [];
      for (let at = 0; at < machine.memory.length; at += 32) words.push(hex(at) + ': ' + machine.memory.slice(at, at + 32).map(byte => byte.toString(16).padStart(2, '0')).join(''));
      say(box, 'memory', t('Memory: ', '記憶體：') + (words.length ? words.join(' · ') : t('empty', '空')));
      say(box, 'storage', t('Storage: ', '儲存空間：') + listed(machine.storage) + ' · ' + t('before this run: ', '本次執行前：') + listed(machine.committed));
      say(box, 'gas', t('Gas used ', '已用 gas ') + count(machine.gasLimit - machine.gasLeft) + ' · ' + t('gas left ', '剩餘 gas ') + count(machine.gasLeft));
      trace(box, 'steps', history);
      control(box, 'step').disabled = control(box, 'run').disabled = !running || refused;
      control(box, 'again').disabled = machine.status !== 'stopped';
    }
    /** Say what the last step did, or how the run ended. */
    function report() {
      const last = machine.last, used = count(machine.gasLimit - machine.gasLeft);
      if (refused) {
        say(box, 'verdict', t('Enter a whole amount of gas from 0 to 100,000. The program cannot run until then.', '請輸入 0 到 100,000 的整數 gas 數量，否則程式無法執行。'), 'warn');
        return;
      }
      if (!last) {
        say(box, 'verdict', t('Ready. Press Step to execute the instruction marked as next.', '就緒。按「單步執行」來執行標示為下一步的指令。'));
        return;
      }
      const ended = {
        running: written(last) + t(' cost ', ' 花費 ') + count(last.gas) + ' gas' + t('.', '。'),
        stopped: t('STOP: the run ends normally. It used ' + used + ' gas and its storage writes are kept.', 'STOP：執行正常結束，共耗用 ' + used + ' gas，儲存空間的寫入予以保留。'),
        outOfGas: t('Out of gas at ' + last.name + ': the step needs more gas than is left. All gas is used up and the storage is back to what it was before the run.', '執行 ' + last.name + ' 時 gas 耗盡：這一步需要的 gas 超過剩餘量。所有 gas 都被用掉，儲存空間回到執行前的內容。'),
        badJump: t('Invalid jump: the destination is not a JUMPDEST. All gas is used up and the storage is back to what it was before the run.', '無效跳躍：目的地不是 JUMPDEST。所有 gas 都被用掉，儲存空間回到執行前的內容。'),
        stackUnderflow: t('Stack underflow: the instruction needs more items than the stack holds. All gas is used up.', '堆疊下溢：指令需要的元素比堆疊裡的還多。所有 gas 都被用掉。'),
        invalid: t('Unknown instruction. All gas is used up.', '未知的指令。所有 gas 都被用掉。')
      };
      say(box, 'verdict', ended[machine.status], machine.status === 'running' ? '' : machine.status === 'stopped' ? 'success' : 'warn');
    }
    /**
     * Load the chosen program with a storage and the gas limit of the form. A gas amount that
     * cannot be used loads the program with no gas and keeps it from running.
     * @param {Object<string, bigint>} initial The contract storage before the run.
     */
    function load(initial) {
      const gas = gasAmount(limit.valueAsNumber, 0, stepperGasCap);
      storage = initial;
      refused = gas === null;
      machine = createMachine(parseHex(programs[choice.value].code), refused ? 0 : gas, storage);
      history = [];
      draw();
      report();
    }
    /** Execute one instruction and add it to the history. */
    function advance() {
      machine = step(machine);
      const failed = !['running', 'stopped'].includes(machine.status);
      history.push({text: hex(machine.last.pc) + ' ' + written(machine.last) + ' · ' + count(machine.last.gas) + ' gas · '
        + t('stack ', '堆疊 ') + '[' + machine.stack.slice().reverse().join(', ') + ']' + (failed ? ' · ' + t('failed', '失敗') : ''), kind: failed ? 'warn' : 'success'});
    }
    action(box, 'step', () => { advance(); draw(); report(); });
    action(box, 'run', () => { while (machine.status === 'running' && history.length < 1000) advance(); draw(); report(); });
    action(box, 'again', () => load(machine.storage));
    action(box, 'reset', () => load(programs[choice.value].storage));
    choice.addEventListener('change', () => load(programs[choice.value].storage));
    limit.addEventListener('change', () => load(storage));
    load(programs[choice.value].storage);
  }

  /**
   * Allowance widget: call transfer, approve and transferFrom on a token and see its two
   * mappings before and after each call, then replay the approval race in both orders.
   * @param {Element} box
   */
  function allowanceLab(box) {
    let token, log, frontRun = false;
    const calls = {
      approve: amount => ({caller: 'Alice', method: 'approve', spender: 'Bob', amount}),
      pull: amount => ({caller: 'Bob', method: 'transferFrom', from: 'Alice', to: 'Carol', amount}),
      keep: amount => ({caller: 'Bob', method: 'transferFrom', from: 'Alice', to: 'Bob', amount}),
      transfer: amount => ({caller: 'Alice', method: 'transfer', to: 'Carol', amount}),
      steal: amount => ({caller: 'Carol', method: 'transferFrom', from: 'Alice', to: 'Carol', amount})
    };
    /**
     * A call as it would be written in code, with its caller.
     * @param {{caller: string, method: string, from: (string|undefined), to: (string|undefined), spender: (string|undefined), amount: number}} call
     * @returns {string}
     */
    const written = call => call.caller + ': ' + call.method + '(' + [call.from, call.to, call.spender, call.amount].filter(part => part !== undefined).join(', ') + ')';
    /**
     * Show the balances and the allowance on both sides of a call.
     * @param {Token} before
     * @param {Token} after
     */
    function show(before, after) {
      const rows = ['Alice', 'Bob', 'Carol'].map(name => ['balanceOf(' + name + ')', String(before.balances[name]), changed(String(before.balances[name]), String(after.balances[name]))]);
      rows.push(['allowance(Alice, Bob)', String(allowanceOf(before, 'Alice', 'Bob')), changed(String(allowanceOf(before, 'Alice', 'Bob')), String(allowanceOf(after, 'Alice', 'Bob')))]);
      drawTable(output(box, 'token'), t('Token state before and after the call', '呼叫前後的代幣狀態'), [t('Mapping entry', '對應表紀錄'), t('Before', '呼叫前'), t('After', '呼叫後')], rows);
    }
    /** Show the approval race in the chosen order. */
    function race() {
      const result = approvalRace(frontRun);
      trace(box, 'race', result.steps.map(item => ({
        text: item.caller + ': ' + item.method + '(' + item.amount + ') · ' + (item.ok ? t('succeeds', '成功') : t('reverts', '被還原'))
          + ' · ' + t('allowance ', '授權額度 ') + item.allowance + ' · ' + t('Bob holds ', 'Bob 持有 ') + item.taken,
        kind: item.ok ? 'success' : 'warn'})));
      say(box, 'raced', frontRun
        ? t('Bob’s transfer ran first: he spent the old 100 and then the new 50, 150 in total. Alice meant to allow 50.', 'Bob 的轉帳排在前面：他先花掉舊的 100，再花掉新的 50，總共 150。Alice 原本只想授權 50。')
        : t('Alice’s approval ran first: Bob’s transfer of 100 reverts and he can take at most 50.', 'Alice 的授權排在前面：Bob 轉走 100 的交易被還原，他最多只能拿到 50。'), frontRun ? 'warn' : 'success');
    }
    /** Return the token and the log to their starting state. */
    function reset() {
      token = initialToken(); log = [];
      show(token, token);
      trace(box, 'calls', log);
      say(box, 'verdict', t('Ready. Alice holds 200 units and has approved nobody.', '就緒。Alice 持有 200 單位，尚未授權任何人。'));
      frontRun = false; race();
    }
    const reasons = {
      done: t('The call succeeded.', '呼叫成功。'),
      amount: t('Enter a whole amount from zero up.', '請輸入零以上的整數數量。'),
      allowance: t('Reverted: the caller’s allowance from Alice is smaller than the amount. Nothing changed.', '已還原：呼叫者從 Alice 取得的授權額度小於這個數量，狀態沒有改變。'),
      balance: t('Reverted: the balance being spent is smaller than the amount. Nothing changed, the allowance included.', '已還原：被花費的餘額小於這個數量。狀態沒有改變，授權額度也維持原值。')
    };
    action(box, 'send', () => {
      const call = calls[field(box, 'call').value](field(box, 'amount').valueAsNumber);
      const result = tokenCall(token, call);
      show(token, result.token);
      token = result.token;
      if (result.reason !== 'amount') log.push({text: written(call) + ' · ' + (result.ok ? t('succeeds', '成功') : t('reverts', '被還原')), kind: result.ok ? 'success' : 'warn'});
      trace(box, 'calls', log);
      say(box, 'verdict', reasons[result.reason], result.ok ? 'success' : 'warn');
    });
    action(box, 'reset', reset);
    action(box, 'reorder', () => { frontRun = !frontRun; race(); });
    reset();
  }

  /**
   * Reentrancy widget: run the same attack against the vulnerable and the fixed vault and list
   * the balances after every call.
   * @param {Element} box
   */
  function reentrancyLab(box) {
    /**
     * An amount of ether with its unit.
     * @param {number} value
     * @returns {string}
     */
    const eth = value => value + ' ETH';
    /** Play the attack with the chosen vault and deposits. */
    function play() {
      const version = box.querySelector('[name="version"]:checked').value;
      const others = field(box, 'others').valueAsNumber, stake = field(box, 'stake').valueAsNumber;
      if (![others, stake].every(Number.isInteger) || others < 0 || others > 20 || stake < 1 || stake > 5) {
        trace(box, 'calls', []);
        output(box, 'result').replaceChildren();
        say(box, 'verdict', t('Enter 0 to 20 ETH for the other users and 1 to 5 ETH for the attacker.', '其他使用者請輸入 0 到 20 ETH，攻擊者請輸入 1 到 5 ETH。'), 'warn');
        return;
      }
      const result = reentrancyAttack({version, others, stake});
      const fixed = version === 'fixed';
      const kinds = {
        deposit: () => t('attack() deposits ' + eth(stake) + ' into the vault.', 'attack() 將 ' + eth(stake) + ' 存入金庫。'),
        send: item => t('withdraw() at depth ' + item.depth + ' sends ' + eth(stake) + ' to the attacker, ' + (fixed ? 'after' : 'before') + ' clearing the recorded balance.',
          '第 ' + item.depth + ' 層的 withdraw() 將 ' + eth(stake) + ' 送給攻擊者，' + (fixed ? '送出前已先將帳面餘額歸零。' : '此時帳面餘額尚未歸零。')),
        reenter: () => t('The attacker’s receive() runs and calls withdraw() again.', '攻擊者的 receive() 開始執行，再次呼叫 withdraw()。'),
        stop: () => t('The vault holds less than ' + eth(stake) + ', so receive() does not call again.', '金庫持有的金額已少於 ' + eth(stake) + '，receive() 不再呼叫。'),
        clear: item => t('withdraw() at depth ' + item.depth + ' resumes and sets the recorded balance to 0.', '第 ' + item.depth + ' 層的 withdraw() 繼續執行，將帳面餘額設為 0。'),
        refuse: item => t('withdraw() at depth ' + item.depth + ' finds a recorded balance of 0 and its require fails.', '第 ' + item.depth + ' 層的 withdraw() 發現帳面餘額為 0，require 檢查失敗。'),
        revert: () => t('The failure travels up through every call, and the whole transaction reverts, the deposit included.', '失敗沿著每一層呼叫往上傳，整筆交易被還原，連存款也一併撤銷。')
      };
      trace(box, 'calls', result.steps.map(item => ({
        text: kinds[item.kind](item) + ' ' + t('Vault ', '金庫 ') + eth(item.vault) + ' · ' + t('attacker ', '攻擊者 ') + eth(item.attacker) + ' · ' + t('recorded ', '帳面餘額 ') + eth(item.recorded),
        kind: ['refuse', 'revert'].includes(item.kind) ? 'warn' : 'success'})));
      drawTable(output(box, 'result'), t('Before and after the attack transaction', '攻擊交易前後'), [t('State', '狀態'), t('Before', '交易前'), t('After', '交易後')], [
        [t('Ether in the vault', '金庫持有的 ether'), eth(others), changed(eth(others), eth(result.vault))],
        [t('Ether the attacker holds', '攻擊者持有的 ether'), eth(stake), changed(eth(stake), eth(result.attacker))],
        [t('Owed to other users', '應付其他使用者'), eth(others), eth(others)]]);
      if (result.reverted) say(box, 'verdict', t('The attack reverted. The vault still holds the ' + eth(others) + ' it owes, and the attacker only paid for gas.', '攻擊交易已被還原。金庫仍持有應付的 ' + eth(others) + '，攻擊者只付出了 gas 費用。'), 'success');
      else if (result.attacker > stake) say(box, 'verdict', t('The attacker deposited ' + eth(stake) + ' and left with ' + eth(result.attacker) + '. The vault owes ' + eth(others) + ' and holds ' + eth(result.vault) + '.',
        '攻擊者存入 ' + eth(stake) + '，卻帶走 ' + eth(result.attacker) + '。金庫應付 ' + eth(others) + '，實際只剩 ' + eth(result.vault) + '。'), 'warn');
      else say(box, 'verdict', t('Nothing to take: the other users deposited less than one stake, so the attacker only got the deposit back.', '無利可圖：其他使用者存入的金額不足一份存款，攻擊者只拿回自己的存款。'));
    }
    action(box, 'run', play);
    box.addEventListener('change', play);
    play();
  }

  register('accounts', accountLab);
  register('fee-market', feeMarketLab);
  register('evm-stepper', stepperLab);
  register('allowance', allowanceLab);
  register('reentrancy', reentrancyLab);
})();
