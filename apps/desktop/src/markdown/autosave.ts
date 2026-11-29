/** One FIFO queue per document. A failed write never poisons later saves. */
export class SerialSaveQueue {
  private tail: Promise<void> = Promise.resolve();
  enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}
