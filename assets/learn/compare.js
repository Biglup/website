'use strict';
/* Compare part: pure model functions and widgets. Loaded after core.js. */
(() => {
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

  if (typeof module !== 'undefined' && module.exports) module.exports = {stepStage};
  if (typeof document === 'undefined') return;

  const {register, action, control, say} = window.BiglupLearn;

  /**
   * Payment walkthrough: show one stage of the three-chain example at a time.
   * @param {Element} box
   */
  function paymentLab(box) {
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

  register('payment', paymentLab);
})();
