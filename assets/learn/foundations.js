'use strict';
/* Foundations part: pure model functions and widgets. Loaded after core.js. */
(() => {
  /**
   * Start a race between conflicting transactions. Each transaction is handed to one node. A node
   * keeps the first transaction it receives and refuses a later one that conflicts with it.
   * @param {number} count The number of nodes.
   * @param {Array<{id: string, node: number}>} sends The transactions in the order they are sent,
   *   each with the node that receives it first.
   * @returns {Array<{first: (string|null), refused: (string|null)}>} One entry per node.
   */
  function startRace(count, sends) {
    const nodes = Array.from({length: count}, () => ({first: null, refused: null}));
    for (const send of sends) {
      const node = nodes[send.node];
      if (node.first === null) node.first = send.id;
      else if (node.first !== send.id) node.refused = send.id;
    }
    return nodes;
  }

  /**
   * Let every node relay the transaction it holds to its neighbors, one hop. A node relays only
   * the transaction it accepted, never one it refused. A node that is offered two transactions in
   * the same hop keeps the one whose name sorts first.
   * @param {Array<{first: (string|null), refused: (string|null)}>} nodes
   * @param {Array<number[]>} links Pairs of node positions that are connected.
   * @returns {Array<{first: (string|null), refused: (string|null)}>} The nodes after the hop.
   */
  function spread(nodes, links) {
    return nodes.map((node, index) => {
      const offers = [...new Set(links.filter(link => link.includes(index))
        .map(link => nodes[link[0] === index ? link[1] : link[0]].first)
        .filter(offer => offer !== null))].sort();
      const first = node.first === null ? (offers[0] || null) : node.first;
      const refused = node.refused || offers.find(offer => offer !== first) || null;
      return {first, refused};
    });
  }

  /**
   * Whether another hop would leave every node as it is.
   * @param {Array<{first: (string|null), refused: (string|null)}>} nodes
   * @param {Array<number[]>} links
   * @returns {boolean}
   */
  function raceSettled(nodes, links) {
    return JSON.stringify(spread(nodes, links)) === JSON.stringify(nodes);
  }

  /**
   * Let one node produce the next block from the transaction it holds. Every node then drops a
   * conflicting transaction from its mempool.
   * @param {Array<{first: (string|null), refused: (string|null)}>} nodes
   * @param {number} producer The position of the node that produces the block.
   * @returns {{winner: (string|null), evictions: number}} The confirmed transaction, or null when
   *   the producer held none, and the number of nodes that had to drop the other transaction.
   */
  function confirmRace(nodes, producer) {
    const winner = nodes[producer].first;
    return {winner, evictions: winner === null ? 0 : nodes.filter(node => node.first !== null && node.first !== winner).length};
  }

  /**
   * Links that join nodes in a row: each node is connected to the next one.
   * @param {number} count
   * @returns {Array<number[]>}
   */
  function rowLinks(count) {
    return Array.from({length: Math.max(0, count - 1)}, (_, index) => [index, index + 1]);
  }

  /**
   * Fractional bits of the roots of the first primes, the constants that SHA-256 is defined with.
   * @param {number} count How many primes to use.
   * @param {number} root 2 for square roots, 3 for cube roots.
   * @returns {number[]} One 32-bit word per prime.
   */
  function rootConstants(count, root) {
    const words = [];
    for (let candidate = 2; words.length < count; candidate++) {
      let prime = true;
      for (let divisor = 2; divisor * divisor <= candidate; divisor++) if (candidate % divisor === 0) prime = false;
      if (prime) words.push(Math.floor((Math.pow(candidate, 1 / root) % 1) * 4294967296));
    }
    return words;
  }

  const INITIAL = rootConstants(8, 2), ROUND = rootConstants(64, 3);

  /**
   * SHA-256 of a byte string, as specified in FIPS 180-4.
   * @param {Uint8Array} bytes
   * @returns {Uint8Array} The 32-byte digest.
   */
  function sha256(bytes) {
    const padded = new Uint8Array(((bytes.length + 8 >> 6) + 1) << 6);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
    view.setUint32(padded.length - 4, bytes.length * 8 >>> 0);
    /**
     * Rotate a 32-bit word to the right.
     * @param {number} word
     * @param {number} bits
     * @returns {number}
     */
    const rotate = (word, bits) => word >>> bits | word << 32 - bits;
    const state = INITIAL.slice(), w = new Array(64);
    for (let offset = 0; offset < padded.length; offset += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + 4 * i);
      for (let i = 16; i < 64; i++) {
        const s0 = rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ w[i - 15] >>> 3;
        const s1 = rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ w[i - 2] >>> 10;
        w[i] = w[i - 16] + s0 + w[i - 7] + s1 | 0;
      }
      let [a, b, c, d, e, f, g, h] = state;
      for (let i = 0; i < 64; i++) {
        const t1 = h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + (e & f ^ ~e & g) + ROUND[i] + w[i] | 0;
        const t2 = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
        h = g; g = f; f = e; e = d + t1 | 0; d = c; c = b; b = a; a = t1 + t2 | 0;
      }
      [a, b, c, d, e, f, g, h].forEach((word, i) => { state[i] = state[i] + word | 0; });
    }
    const digest = new Uint8Array(32), out = new DataView(digest.buffer);
    state.forEach((word, i) => out.setUint32(4 * i, word >>> 0));
    return digest;
  }

  /**
   * Bytes as lowercase hexadecimal digits.
   * @param {Uint8Array} bytes
   * @returns {string}
   */
  function toHex(bytes) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  /**
   * The bytes written as hexadecimal digits.
   * @param {string} hex An even number of hexadecimal digits.
   * @returns {Uint8Array}
   */
  function fromHex(hex) {
    return Uint8Array.from(hex.match(/../g) || [], pair => parseInt(pair, 16));
  }

  /**
   * Compare two digests bit by bit.
   * @param {string} first A digest in hexadecimal.
   * @param {string} second A digest of the same length.
   * @returns {boolean[]} One entry per bit, true where the two digests differ. Empty when the
   *   lengths are not equal.
   */
  function differingBits(first, second) {
    if (first.length !== second.length) return [];
    const a = fromHex(first), b = fromHex(second), bits = [];
    a.forEach((byte, i) => { for (let bit = 7; bit >= 0; bit--) bits.push(((byte ^ b[i]) >> bit & 1) === 1); });
    return bits;
  }

  /**
   * The SHA-256 digest of a text, encoded as UTF-8.
   * @param {string} text
   * @returns {string} 64 hexadecimal digits.
   */
  function leafHash(text) {
    return toHex(sha256(new TextEncoder().encode(text)));
  }

  /**
   * The hash of two child hashes: SHA-256 of the left bytes followed by the right bytes.
   * @param {string} left
   * @param {string} right
   * @returns {string}
   */
  function parentHash(left, right) {
    return toHex(sha256(fromHex(left + right)));
  }

  /**
   * Build a Merkle tree over leaf hashes. A level with an odd number of hashes pairs its last
   * hash with itself.
   * @param {string[]} leaves The leaf hashes, in order.
   * @returns {string[][]} The levels from the leaves up; the last level holds only the root.
   *   Empty when there are no leaves.
   */
  function merkleLevels(leaves) {
    if (!leaves.length) return [];
    const levels = [leaves.slice()];
    while (levels[levels.length - 1].length > 1) {
      const below = levels[levels.length - 1], level = [];
      for (let i = 0; i < below.length; i += 2) level.push(parentHash(below[i], below[Math.min(i + 1, below.length - 1)]));
      levels.push(level);
    }
    return levels;
  }

  /**
   * The inclusion proof of one leaf: the sibling hash at every level below the root.
   * @param {string[][]} levels A tree from merkleLevels.
   * @param {number} index The position of the leaf.
   * @returns {Array<{hash: string, left: boolean, level: number, index: number}>} The siblings
   *   from the bottom up. left says that the sibling is the left child of its pair.
   */
  function merkleProof(levels, index) {
    const proof = [];
    for (let level = 0; level < levels.length - 1; level++) {
      const sibling = Math.min(index ^ 1, levels[level].length - 1);
      proof.push({hash: levels[level][sibling], left: (index & 1) === 1, level, index: sibling});
      index >>= 1;
    }
    return proof;
  }

  /**
   * Recompute a root from a leaf hash and its inclusion proof.
   * @param {string} leaf
   * @param {Array<{hash: string, left: boolean}>} proof
   * @returns {string} The root that the proof leads to.
   */
  function rootFromProof(leaf, proof) {
    return proof.reduce((hash, step) => step.left ? parentHash(step.hash, hash) : parentHash(hash, step.hash), leaf);
  }

  /**
   * The positions at which two trees of the same shape hold different hashes.
   * @param {string[][]} before
   * @param {string[][]} after
   * @returns {Array<number[]>} Pairs of level and position.
   */
  function changedHashes(before, after) {
    const changed = [];
    after.forEach((level, depth) => level.forEach((hash, index) => { if (before[depth][index] !== hash) changed.push([depth, index]); }));
    return changed;
  }

  /**
   * The blocks from the first known block up to a tip.
   * @param {Object<string, {parent: (string|null), txs: Array}>} blocks Every block by its name.
   * @param {string} tip
   * @returns {string[]} Block names, oldest first.
   */
  function chainTo(blocks, tip) {
    const chain = [];
    for (let id = tip; id; id = blocks[id].parent) chain.unshift(id);
    return chain;
  }

  /**
   * Choose the tip of the longest chain among the blocks a node has received. Every block counts
   * as the same amount of work, and a tie keeps the tip the node already follows.
   * @param {Object<string, {parent: (string|null), txs: Array}>} blocks
   * @param {string[]} known The blocks received so far.
   * @param {string} current The tip followed so far.
   * @returns {string}
   */
  function bestTip(blocks, known, current) {
    return known.reduce((best, id) => chainTo(blocks, id).length > chainTo(blocks, best).length ? id : best, current);
  }

  /**
   * Move a node from one tip to another. Blocks that leave the chain give their transactions
   * back; a transaction returns to the mempool unless the new chain confirms it or confirms
   * another transaction that spends one of the same outputs.
   * @param {Object<string, {parent: (string|null), txs: Array<{id: string, spends: string[]}>}>} blocks
   * @param {string} from The tip followed so far.
   * @param {string} to The new tip.
   * @param {Array<{id: string, spends: string[]}>} mempool The unconfirmed transactions held so far.
   * @returns {{disconnected: string[], connected: string[], returned: string[], dropped: string[],
   *   confirmed: string[], mempool: Array<{id: string, spends: string[]}>}} Block names, the names of
   *   the transactions that returned to the mempool, were dropped as conflicts or were confirmed by
   *   the connected blocks, and the mempool afterwards.
   */
  function reorganize(blocks, from, to, mempool) {
    const old = chainTo(blocks, from), next = chainTo(blocks, to);
    let shared = 0;
    while (shared < old.length && old[shared] === next[shared]) shared++;
    const disconnected = old.slice(shared).reverse(), connected = next.slice(shared);
    const confirmed = connected.flatMap(id => blocks[id].txs);
    const names = new Set(confirmed.map(tx => tx.id)), spent = new Set(confirmed.flatMap(tx => tx.spends));
    const released = old.slice(shared).flatMap(id => blocks[id].txs);
    const returned = [], dropped = [], kept = [];
    for (const tx of [...released, ...mempool]) {
      if (names.has(tx.id)) continue;
      if (tx.spends.some(spend => spent.has(spend))) dropped.push(tx.id);
      else {
        kept.push(tx);
        if (released.includes(tx)) returned.push(tx.id);
      }
    }
    return {disconnected, connected, returned, dropped, confirmed: confirmed.map(tx => tx.id), mempool: kept};
  }

  /**
   * Let a node receive one block: store it, choose the best tip again and reorganize when the tip
   * changes.
   * @param {Object<string, {parent: (string|null), txs: Array<{id: string, spends: string[]}>}>} blocks
   * @param {{known: string[], tip: string, mempool: Array<{id: string, spends: string[]}>}} state
   * @param {string} id The block received.
   * @returns {{known: string[], tip: string, mempool: Array, change: (Object|null)}} The new state.
   *   change is the result of reorganize, or null when the tip stayed where it was.
   */
  function receiveBlock(blocks, state, id) {
    const known = [...state.known, id], tip = bestTip(blocks, known, state.tip);
    if (tip === state.tip) return {known, tip, mempool: state.mempool, change: null};
    const change = reorganize(blocks, state.tip, tip, state.mempool);
    return {known, tip, mempool: change.mempool, change};
  }

  /**
   * Whether a payment amount is acceptable: both ledgers count in whole units and a payment moves
   * at least one.
   * @param {number} amount
   * @returns {boolean}
   */
  function wholeAmount(amount) {
    return Number.isInteger(amount) && amount >= 1;
  }

  /**
   * Build a payment on an output ledger: spend the payer's outputs in order until they cover the
   * amount and the fee, pay the recipient and return the rest as change.
   * @param {Array<{id: string, owner: string, value: number}>} outputs The unspent outputs.
   * @param {{id: string, from: string, to: string, amount: number, fee: number}} payment
   * @returns {{inputs: string[], created: Array<{id: string, owner: string, value: number}>}|null}
   *   The transaction, or null when the amount is not a whole number of at least 1 or the payer's
   *   outputs do not cover it.
   */
  function buildSpend(outputs, payment) {
    const need = payment.amount + payment.fee, inputs = [];
    let total = 0;
    if (!wholeAmount(payment.amount)) return null;
    for (const entry of outputs) {
      if (total >= need) break;
      if (entry.owner !== payment.from) continue;
      inputs.push(entry.id);
      total += entry.value;
    }
    if (total < need) return null;
    const created = [{id: payment.id + '#0', owner: payment.to, value: payment.amount}];
    if (total > need) created.push({id: payment.id + '#1', owner: payment.from, value: total - need});
    return {inputs, created};
  }

  /**
   * Apply a transaction to an output ledger. Every input must still be unspent.
   * @param {Array<{id: string, owner: string, value: number}>} outputs The unspent outputs.
   * @param {{inputs: string[], created: Array<{id: string, owner: string, value: number}>}} tx
   * @returns {{accepted: boolean, missing: string[], outputs: Array}} missing names the inputs
   *   that are not in the set. A rejected transaction leaves the set as it was.
   */
  function applySpend(outputs, tx) {
    const missing = tx.inputs.filter(id => !outputs.some(entry => entry.id === id));
    if (missing.length) return {accepted: false, missing, outputs};
    return {accepted: true, missing, outputs: [...outputs.filter(entry => !tx.inputs.includes(entry.id)), ...tx.created]};
  }

  /**
   * Apply a transfer to an account ledger. The transaction must carry the sender's current nonce,
   * the amount must be a whole number of at least 1 and the sender's balance must cover the amount
   * and the fee.
   * @param {Object<string, {balance: number, nonce: number}>} accounts
   * @param {{from: string, to: string, amount: number, fee: number, nonce: number}} tx
   * @returns {{accepted: boolean, reason: string, accounts: Object}} reason is "nonce", "amount",
   *   "balance" or empty. A rejected transfer leaves the accounts as they were.
   */
  function applyTransfer(accounts, tx) {
    const sender = accounts[tx.from], receiver = accounts[tx.to] || {balance: 0, nonce: 0};
    if (tx.nonce !== sender.nonce) return {accepted: false, reason: 'nonce', accounts};
    if (!wholeAmount(tx.amount)) return {accepted: false, reason: 'amount', accounts};
    if (sender.balance < tx.amount + tx.fee) return {accepted: false, reason: 'balance', accounts};
    return {accepted: true, reason: '', accounts: {...accounts,
      [tx.from]: {balance: sender.balance - tx.amount - tx.fee, nonce: sender.nonce + 1},
      [tx.to]: {...receiver, balance: receiver.balance + tx.amount}}};
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {startRace, spread, raceSettled, confirmRace, rowLinks, sha256, toHex, fromHex, differingBits, leafHash, parentHash,
      merkleLevels, merkleProof, rootFromProof, changedHashes, chainTo, bestTip, reorganize, receiveBlock, wholeAmount, buildSpend, applySpend, applyTransfer};
  }
  if (typeof document === 'undefined') return;

  const {register, t, action, control, field, output, say, trace} = window.BiglupLearn;

  /**
   * Create an element with a class and a text.
   * @param {string} tag
   * @param {string} name The class name, or an empty string.
   * @param {string} [content]
   * @returns {HTMLElement}
   */
  function make(tag, name, content = '') {
    const element = document.createElement(tag);
    if (name) element.className = name;
    element.textContent = content;
    return element;
  }

  /**
   * Double spend race widget: two conflicting payments start at different nodes, spread hop by
   * hop, and one node then produces the block that settles the conflict.
   * @param {Element} box
   */
  function doubleSpendLab(box) {
    const count = 5, links = rowLinks(count);
    const payee = {A: 'Bob', B: 'Mei'};
    let nodes, hops, result;
    /**
     * Describe a transaction by its name and payee.
     * @param {string} id A or B.
     * @returns {string}
     */
    const name = id => t('transaction ' + id + ' (pays ' + payee[id] + ')', '交易 ' + id + '（付給 ' + payee[id] + '）');
    /**
     * Count the nodes whose mempool holds a transaction.
     * @param {string} id A or B.
     * @returns {number}
     */
    const holders = id => nodes.filter(node => node.first === id).length;
    /** Show what every node holds and which buttons can still be used. */
    function draw() {
      const list = make('ol', 'nodes');
      nodes.forEach((node, index) => {
        const card = make('li', '');
        card.append(make('strong', '', t('Node ', '節點 ') + (index + 1)));
        if (result) {
          card.append(make('span', '', t('Block confirms ', '區塊確認 ') + result.winner));
          if (node.first && node.first !== result.winner) card.append(make('span', 'gone', t('drops ', '移除 ') + node.first));
        } else {
          card.append(make('span', '', node.first ? t('Mempool: ', '記憶池：') + node.first : t('Mempool: empty', '記憶池：空')));
          if (node.refused) card.append(make('span', 'gone', t('refused ', '拒絕 ') + node.refused));
        }
        list.append(card);
      });
      output(box, 'nodes').replaceChildren(list);
      control(box, 'hop').disabled = Boolean(result) || raceSettled(nodes, links);
      control(box, 'block').disabled = Boolean(result);
    }
    /** Send both transactions again from the chosen nodes. */
    function restart() {
      nodes = startRace(count, [{id: 'A', node: Number(field(box, 'origin-a').value)}, {id: 'B', node: Number(field(box, 'origin-b').value)}]);
      hops = 0;
      result = null;
      draw();
      say(box, 'verdict', nodes.some(node => node.first === 'B')
        ? t('Both transactions are signed correctly and spend the same 5 units. Each has reached one node. Spread them, or produce a block now.',
          '兩筆交易的簽章都正確，花的是同一筆 5 單位。目前各有一個節點收到。可以讓交易繼續傳播，也可以現在就產生區塊。')
        : t('Both transactions were sent to the same node. It accepted A, which arrived first, and refused B, so B will never spread.',
          '兩筆交易都送到同一個節點。它接受了先到的 A，拒絕了 B，因此 B 不會再傳播出去。'));
    }
    action(box, 'hop', () => {
      nodes = spread(nodes, links);
      hops++;
      draw();
      say(box, 'verdict', t('After hop ' + hops + ': ' + holders('A') + ' nodes hold A and ' + holders('B') + ' hold B. ',
        '第 ' + hops + ' 次轉送後：' + holders('A') + ' 個節點持有 A，' + holders('B') + ' 個持有 B。')
        + (!raceSettled(nodes, links) ? ''
          : holders('A') && holders('B') ? t('Nothing more will spread: the nodes disagree until a block decides.', '交易不會再傳播：在區塊做出決定前，各節點的看法並不一致。')
            : t('Every node holds the same transaction. The other one was refused where it arrived and never spread.', '所有節點持有的都是同一筆交易。另一筆在抵達的節點就被拒絕，沒有傳播出去。')));
    });
    action(box, 'block', () => {
      const producer = Number(field(box, 'producer').value), outcome = confirmRace(nodes, producer);
      if (outcome.winner === null) {
        say(box, 'verdict', t('Node ' + (producer + 1) + ' has not received either transaction yet, so its block contains neither. The race goes on.',
          '節點 ' + (producer + 1) + ' 還沒收到任何一筆交易，它產生的區塊兩筆都不包含。競爭繼續。'), 'warn');
        return;
      }
      result = outcome;
      draw();
      const loser = result.winner === 'A' ? 'B' : 'A';
      say(box, 'verdict', t('Node ' + (producer + 1) + ' produced the block with ' + name(result.winner) + '. Every node now treats that output as spent, so ' + name(loser) + ' is invalid everywhere. '
        + result.evictions + ' of 5 nodes had to drop the transaction they saw first.',
        '節點 ' + (producer + 1) + ' 產生的區塊包含' + name(result.winner) + '。所有節點都把那筆輸出視為已花費，' + name(loser) + '在任何節點都不再有效。5 個節點中有 '
        + result.evictions + ' 個必須移除自己先收到的交易。'), 'success');
    });
    action(box, 'reset', restart);
    for (const origin of ['origin-a', 'origin-b']) field(box, origin).addEventListener('change', restart);
    restart();
  }

  /**
   * Hash avalanche widget: hash two messages with the SHA-256 of the Web Crypto API and count the
   * bits in which the digests differ.
   * @param {Element} box
   */
  function avalancheLab(box) {
    if (!(window.crypto && window.crypto.subtle && window.TextEncoder)) throw new Error('Web Crypto is not available');
    const first = field(box, 'first'), second = field(box, 'second');
    let run = 0;
    /**
     * Hash a text with the browser's SHA-256.
     * @param {string} message
     * @returns {Promise<string>} The digest in hexadecimal.
     */
    const digest = message => window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(message)).then(buffer => toHex(new Uint8Array(buffer)));
    /** Hash both messages again and show the digests and their difference. */
    function update() {
      const current = ++run;
      Promise.all([digest(first.value), digest(second.value)]).then(([a, b]) => {
        if (current !== run) return;
        const bits = differingBits(a, b), differ = bits.filter(Boolean).length;
        say(box, 'digest-a', 'A  ' + a);
        say(box, 'digest-b', 'B  ' + b);
        const grid = make('div', 'bits');
        grid.setAttribute('aria-hidden', 'true');
        for (const bit of bits) grid.append(make('i', bit ? 'on' : ''));
        output(box, 'bits').replaceChildren(grid);
        if (first.value === second.value) say(box, 'verdict', t('The messages are identical, so the digests are identical: 0 of 256 bits differ.', '兩則訊息完全相同，摘要也完全相同：256 個位元中有 0 個不同。'));
        else say(box, 'verdict', t(differ + ' of 256 bits differ (' + Math.round(differ / 2.56) + '%). Two unrelated digests differ in about half of their bits.',
          '256 個位元中有 ' + differ + ' 個不同（' + Math.round(differ / 2.56) + '%）。兩個毫無關聯的摘要大約會有一半的位元不同。'));
      });
    }
    box.addEventListener('input', update);
    action(box, 'reset', () => {
      first.value = first.defaultValue;
      second.value = second.defaultValue;
      update();
    });
    update();
  }

  /**
   * Merkle tree widget: eight leaves, one of which the reader edits. Shows which hashes change
   * and which sibling hashes prove the chosen leaf.
   * @param {Element} box
   */
  function merkleLab(box) {
    const leaf = field(box, 'leaf'), content = field(box, 'content');
    const original = ['Alice pays Bob 5', 'Bob pays Mei 2', 'Mei pays Chen 1', 'Chen pays Alice 3', 'Alice pays Lin 4', 'Lin pays Bob 6', 'Bob pays Wu 1', 'Wu pays Mei 2'];
    const start = merkleLevels(original.map(leafHash));
    let texts = original.slice();
    /** Draw the tree for the current leaves and explain the proof of the chosen leaf. */
    function draw() {
      const index = Number(leaf.value), levels = merkleLevels(texts.map(leafHash));
      const proof = merkleProof(levels, index), changed = changedHashes(start, levels);
      const tree = make('div', 'merkle');
      tree.setAttribute('aria-hidden', 'true');
      for (let depth = levels.length - 1; depth >= 0; depth--) {
        const row = make('div', 'merkle-row');
        levels[depth].forEach((hash, position) => {
          const moved = changed.some(([d, p]) => d === depth && p === position);
          const cell = make('span', '', hash.slice(0, 4) + (moved ? '*' : ''));
          if (position === index >> depth) cell.dataset.mark = 'path';
          if (proof.some(step => step.level === depth && step.index === position)) cell.dataset.mark = 'proof';
          row.append(cell);
        });
        tree.append(row);
      }
      const labels = make('div', 'merkle-row labels');
      texts.forEach((_, position) => labels.append(make('span', '', 'T' + (position + 1))));
      tree.append(labels);
      output(box, 'tree').replaceChildren(tree);
      say(box, 'root', t('Root  ', '根雜湊  ') + levels[levels.length - 1][0]);
      trace(box, 'proof', proof.map((step, depth) => ({
        text: t('Level ' + (depth + 1) + ' from the bottom: sibling ' + step.hash.slice(0, 8) + '… goes on the ' + (step.left ? 'left' : 'right'),
          '由下往上第 ' + (depth + 1) + ' 層：兄弟雜湊 ' + step.hash.slice(0, 8) + '… 放在' + (step.left ? '左邊' : '右邊'))
      })));
      const rebuilt = rootFromProof(levels[0][index], proof) === levels[levels.length - 1][0];
      say(box, 'verdict', (changed.length
        ? t(changed.length + ' of 15 hashes changed since the start: each edited leaf and every hash above it, up to the root. ',
          '與一開始相比，15 個雜湊中有 ' + changed.length + ' 個改變：被修改的葉節點，以及從它往上直到根的每個雜湊。')
        : t('No hash has changed yet. Edit the text of a transaction. ', '目前沒有任何雜湊改變。請修改某筆交易的文字。'))
        + t('Hashing T' + (index + 1) + ' with its ' + proof.length + ' siblings ' + (rebuilt ? 'reproduces the root, so the proof holds.' : 'does not reproduce the root.'),
          '把 T' + (index + 1) + ' 與 ' + proof.length + ' 個兄弟雜湊依序雜湊，' + (rebuilt ? '可以重新得到根雜湊，證明成立。' : '無法得到根雜湊。')), rebuilt ? 'success' : 'warn');
    }
    leaf.addEventListener('change', () => { content.value = texts[Number(leaf.value)]; draw(); });
    content.addEventListener('input', () => { texts[Number(leaf.value)] = content.value; draw(); });
    action(box, 'reset', () => {
      texts = original.slice();
      content.value = texts[Number(leaf.value)];
      draw();
    });
    content.value = texts[Number(leaf.value)];
    draw();
  }

  /**
   * Reorganization widget: a node receives blocks one at a time, some of them on a competing
   * branch, and the reader follows the active chain and the mempool.
   * @param {Element} box
   */
  function reorgLab(box) {
    const t1 = {id: 't1', spends: ['a#0']}, t2 = {id: 't2', spends: ['c#0']}, t3 = {id: 't3', spends: ['e#0']}, t2x = {id: 't2x', spends: ['c#0']};
    const blocks = {
      '100': {parent: null, txs: []},
      '101a': {parent: '100', txs: [t1, t2]},
      '101b': {parent: '100', txs: [t3]},
      '102b': {parent: '101b', txs: [t2x]},
      '103b': {parent: '102b', txs: [t1]}
    };
    const arrivals = ['101a', '101b', '102b', '103b'];
    let history;
    /**
     * Write a chain as its blocks with the transactions each one confirms.
     * @param {string[]} chain Block names, oldest first.
     * @returns {string}
     */
    const show = chain => chain.map(id => id + ' [' + (blocks[id].txs.map(tx => tx.id).join(', ') || '…') + ']').join(' ← ');
    /**
     * Explain what the last received block did to the node.
     * @param {{tip: string, change: (Object|null)}} state
     * @param {string} id The block received.
     * @returns {{text: string, kind: string}}
     */
    function explain(state, id) {
      const change = state.change;
      if (!change) {
        return {text: t('Block ' + id + ' competes with the tip at the same height. The node keeps the chain it saw first and stores ' + id + ' as a side branch. Nothing leaves or enters the mempool.',
          '區塊 ' + id + ' 與目前的鏈頂高度相同，互相競爭。節點保留先看到的鏈，把 ' + id + ' 存為分支。記憶池沒有任何變動。'), kind: ''};
      }
      if (!change.disconnected.length) {
        return {text: t('Block ' + id + ' extends the active chain and confirms ' + change.confirmed.join(', ') + '.', '區塊 ' + id + ' 接在主鏈之後，確認了 ' + change.confirmed.join('、') + '。'), kind: 'success'};
      }
      return {text: t('Reorganization: the branch ending in ' + id + ' is now longer. The node disconnects ' + change.disconnected.join(', ') + ' and connects ' + change.connected.join(', ') + '. '
        + 'Returned to the mempool: ' + (change.returned.join(', ') || 'none') + '. Dropped for good, because the new chain spends the same output in another transaction: ' + (change.dropped.join(', ') || 'none') + '.',
        '鏈重組：以 ' + id + ' 結尾的分支現在比較長。節點斷開 ' + change.disconnected.join('、') + '，接上 ' + change.connected.join('、') + '。'
        + '回到記憶池：' + (change.returned.join('、') || '無') + '。因為新的鏈已用另一筆交易花掉同一筆輸出而永久移除：' + (change.dropped.join('、') || '無') + '。'), kind: 'warn'};
    }
    /** Show the chains, the mempool and the log for the current step. */
    function draw() {
      const state = history[history.length - 1], active = chainTo(blocks, state.tip);
      const side = state.known.filter(id => !active.includes(id) && !state.known.some(other => blocks[other].parent === id));
      say(box, 'active', t('Active chain  ', '主鏈  ') + show(active));
      say(box, 'side', t('Side branch  ', '分支  ') + (side.length ? side.map(id => show(chainTo(blocks, id).filter(block => !active.includes(block)))).join(' | ') : t('none', '無')));
      say(box, 'mempool', t('Mempool  ', '記憶池  ') + (state.mempool.map(tx => tx.id).join(', ') || t('empty', '空')));
      trace(box, 'events', history.slice(1).map(entry => entry.note));
      control(box, 'next').disabled = history.length > arrivals.length;
      control(box, 'back').disabled = history.length === 1;
      if (history.length === 1) say(box, 'verdict', t('The node follows block 100. Its mempool holds t1, t2 and t3. Receive the next block.', '節點目前跟隨區塊 100，記憶池裡有 t1、t2 與 t3。請接收下一個區塊。'));
      else say(box, 'verdict', state.note.text, state.note.kind);
    }
    /** Go back to the node that has only seen block 100. */
    function restart() {
      history = [{known: ['100'], tip: '100', mempool: [t1, t2, t3], change: null}];
      draw();
    }
    action(box, 'next', () => {
      const id = arrivals[history.length - 1], state = receiveBlock(blocks, history[history.length - 1], id);
      history.push({...state, note: explain(state, id)});
      draw();
    });
    action(box, 'back', () => { history.pop(); draw(); });
    action(box, 'reset', restart);
    restart();
  }

  /**
   * Two ledgers widget: the same payments from Alice to Bob on an output ledger and on an account
   * ledger, with a button that submits the last transaction a second time.
   * @param {Element} box
   */
  function twoLedgersLab(box) {
    const fee = 1;
    let outputs, accounts, last, sent;
    /** Show the unspent outputs and the accounts. */
    function draw() {
      say(box, 'outputs', outputs.map(entry => entry.id + ' · ' + entry.owner + ' · ' + entry.value).join('\n'));
      say(box, 'accounts', Object.keys(accounts).map(owner => owner + ' · ' + t('balance ', '餘額 ') + accounts[owner].balance + t(' · nonce ', ' · 交易序號 ') + accounts[owner].nonce).join('\n'));
      control(box, 'replay').disabled = !last;
    }
    /** Start again with Alice holding 10 units on both ledgers. */
    function restart() {
      outputs = [{id: 'g#0', owner: 'Alice', value: 6}, {id: 'g#1', owner: 'Alice', value: 4}];
      accounts = {Alice: {balance: 10, nonce: 0}, Bob: {balance: 0, nonce: 0}};
      last = null;
      sent = 0;
      draw();
      trace(box, 'log', []);
      say(box, 'verdict', t('Alice holds 10 units on both ledgers: two outputs of 6 and 4, or one balance of 10. Every payment costs a fee of 1.',
        'Alice 在兩種帳本上都有 10 單位：兩筆輸出 6 與 4，或是一個 10 的餘額。每筆付款的手續費是 1。'));
    }
    action(box, 'pay', () => {
      const amount = field(box, 'amount').valueAsNumber;
      const spend = buildSpend(outputs, {id: 'tx' + (sent + 1), from: 'Alice', to: 'Bob', amount, fee});
      const transfer = {from: 'Alice', to: 'Bob', amount, fee, nonce: accounts.Alice.nonce};
      const moved = applyTransfer(accounts, transfer);
      if (!spend || !moved.accepted) {
        trace(box, 'log', []);
        if (moved.reason === 'amount') say(box, 'verdict', t('Not sent: enter a whole amount of at least 1.', '未送出：請輸入至少為 1 的整數金額。'), 'warn');
        else say(box, 'verdict', t('Rejected on both ledgers: Alice cannot cover ' + amount + ' plus the fee of ' + fee + '.', '兩種帳本都拒絕：Alice 的資金不足以支付 ' + amount + ' 加上手續費 ' + fee + '。'), 'warn');
        return;
      }
      sent++;
      outputs = applySpend(outputs, spend).outputs;
      accounts = moved.accounts;
      last = {spend, transfer};
      draw();
      trace(box, 'log', [
        {text: t('Output ledger: spent ' + spend.inputs.join(' and ') + ', created ' + spend.created.map(entry => entry.id + ' (' + entry.owner + ' ' + entry.value + ')').join(' and ') + '.',
          '輸出帳本：花掉 ' + spend.inputs.join(' 與 ') + '，建立 ' + spend.created.map(entry => entry.id + '（' + entry.owner + ' ' + entry.value + '）').join('與 ') + '。'), kind: 'success'},
        {text: t('Account ledger: nonce ' + transfer.nonce + ' matched, Alice minus ' + (amount + fee) + ', Bob plus ' + amount + ', Alice’s nonce is now ' + accounts.Alice.nonce + '.',
          '帳戶帳本：交易序號 ' + transfer.nonce + ' 相符，Alice 減少 ' + (amount + fee) + '，Bob 增加 ' + amount + '，Alice 的交易序號變成 ' + accounts.Alice.nonce + '。'), kind: 'success'}]);
      say(box, 'verdict', t('Accepted on both ledgers. The output ledger replaced whole outputs; the account ledger edited two balances in place.',
        '兩種帳本都接受。輸出帳本以新的輸出取代整筆舊輸出，帳戶帳本則直接修改兩個餘額。'), 'success');
    });
    action(box, 'replay', () => {
      const again = applySpend(outputs, last.spend), repeat = applyTransfer(accounts, last.transfer);
      trace(box, 'log', [
        {text: t('Output ledger: rejected, ' + again.missing.join(' and ') + ' no longer in the unspent set.', '輸出帳本：拒絕，' + again.missing.join(' 與 ') + ' 已不在未花費輸出的集合中。'), kind: 'warn'},
        {text: t('Account ledger: rejected, the transaction carries nonce ' + last.transfer.nonce + ' but the account is at ' + accounts.Alice.nonce + '.',
          '帳戶帳本：拒絕，交易帶的交易序號是 ' + last.transfer.nonce + '，但帳戶目前是 ' + accounts.Alice.nonce + '。'), kind: repeat.accepted ? 'success' : 'warn'}]);
      say(box, 'verdict', t('The same signed bytes are refused on both ledgers, for different reasons: a spent input on one, a used nonce on the other.',
        '同一份已簽署的交易被兩種帳本拒絕，理由卻不同：一邊是輸入已被花費，另一邊是交易序號已經用過。'), 'warn');
    });
    action(box, 'reset', restart);
    restart();
  }

  register('double-spend', doubleSpendLab);
  register('avalanche', avalancheLab);
  register('merkle', merkleLab);
  register('reorg', reorgLab);
  register('two-ledgers', twoLedgersLab);
})();
