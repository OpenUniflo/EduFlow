export class RecoverableWriteQueue {
  private tail: Promise<void> = Promise.resolve();
  private firstFailure: unknown;
  private hasFailure = false;
  private generation = 0;

  enqueue(write: () => Promise<unknown>) {
    this.schedule(write, true);
  }

  /** Ordered request with its own result. A queued cancellation returns undefined.
   * Its caller receives failures directly, so flush must not report them twice. */
  run<T>(write: () => Promise<T>): Promise<T | undefined> {
    return this.schedule(write, false);
  }

  private schedule<T>(write: () => Promise<T>, reportOnFlush: boolean) {
    const generation = this.generation;
    const attempt = this.tail.then(() => generation === this.generation ? write() : undefined);
    this.tail = attempt.then(
      () => undefined,
      (error) => {
        if (!reportOnFlush || generation !== this.generation) return;
        if (!this.hasFailure) {
          this.firstFailure = error;
          this.hasFailure = true;
        }
      }
    );
    return attempt;
  }

  async flush() {
    await this.tail;
    if (!this.hasFailure) return;

    const failure = this.firstFailure;
    this.firstFailure = undefined;
    this.hasFailure = false;
    throw failure;
  }

  cancel() {
    this.generation += 1;
    this.tail = Promise.resolve();
    this.firstFailure = undefined;
    this.hasFailure = false;
  }
}
