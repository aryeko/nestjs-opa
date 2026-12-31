import { describe, expect, it } from 'vitest';
import { outdatedFor } from '../src/changes.js';

describe('outdatedFor', () => {
  it('takes the last outdated answer, also after a right one', () => {
    const answers = [
      { sent: 1, allowed: true },
      { sent: 5, allowed: false },
      { sent: 90, allowed: true },
      { sent: 95, allowed: false },
    ];
    expect(outdatedFor(answers, false)).toBe(90);
  });

  it('is 0 when every answer was right, and ignores requests from before the change', () => {
    expect(
      outdatedFor(
        [
          { sent: -3, allowed: true },
          { sent: 2, allowed: false },
        ],
        false,
      ),
    ).toBe(0);
  });
});
