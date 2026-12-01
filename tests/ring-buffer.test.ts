import { describe, expect, it } from 'vitest';
import { RingBuffer } from '../src/core/ring-buffer';

describe('RingBuffer', () => {
  it('evicts oldest items when capacity is exceeded', () => {
    const buffer = new RingBuffer<number>(3);
    buffer.push(1);
    buffer.push(2);
    buffer.push(3);
    buffer.push(4);

    expect(buffer.size).toBe(3);
    expect(buffer.toArray()).toEqual([2, 3, 4]);
  });

  it('drains all items and clears the buffer', () => {
    const buffer = new RingBuffer<string>(5);
    buffer.push('a');
    buffer.push('b');

    expect(buffer.drain()).toEqual(['a', 'b']);
    expect(buffer.size).toBe(0);
    expect(buffer.toArray()).toEqual([]);
  });
});
