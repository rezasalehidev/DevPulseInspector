export const DEFAULT_RING_BUFFER_CAPACITY = 500;

export class RingBuffer<T> {
  private readonly capacity: number;
  private items: T[] = [];

  constructor(capacity = DEFAULT_RING_BUFFER_CAPACITY) {
    this.capacity = Math.max(1, capacity);
  }

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    if (this.items.length >= this.capacity) {
      this.items.shift();
    }
    this.items.push(item);
  }

  drain(): T[] {
    const drained = this.items;
    this.items = [];
    return drained;
  }

  toArray(): T[] {
    return [...this.items];
  }

  clear(): void {
    this.items = [];
  }
}
