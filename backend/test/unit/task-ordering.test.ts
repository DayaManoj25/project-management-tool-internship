import { MIN_GAP, POSITION_GAP, positionBetween } from '../../src/modules/tasks/task-ordering';

// UNIT test of the position math (pure function, no database).

describe('positionBetween', () => {
  it.each([
    ['empty column', null, null, POSITION_GAP],
    ['bottom of the column', 3000, null, 3000 + POSITION_GAP],
    ['top of the column', null, 1000, 1000 - POSITION_GAP],
    ['top, below zero is fine', null, 0, -POSITION_GAP],
    ['between two cards', 1000, 2000, 1500],
    ['between negative and positive', -1000, 0, -500],
  ])('%s', (_name, prev, next, expected) => {
    expect(positionBetween(prev, next)).toBe(expected);
  });

  it('returns null (= rebalance needed) when there is no room left', () => {
    expect(positionBetween(1000, 1000)).toBeNull(); // equal positions
    expect(positionBetween(1000, 1000 + MIN_GAP / 2)).toBeNull();
  });

  it('runs out of room after about 20 drops into the same gap', () => {
    // Always dropping right below the top card: the gap halves every time
    let next = 2000;
    let drops = 0;
    for (let p = positionBetween(1000, next); p !== null; p = positionBetween(1000, next)) {
      expect(p).toBeGreaterThan(1000);
      expect(p).toBeLessThan(next);
      next = p;
      drops++;
    }
    expect(drops).toBe(20); // 1000 / 2^20 < 0.001 -> then the column is rebalanced
  });
});
