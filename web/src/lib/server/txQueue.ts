/**
 * In-process per-address Promise serialization queue.
 * Prevents local nonce races when multiple API requests sign from the same server wallet
 * (relayer, sandbox buyer, sandbox supplier, or desk agent) within the same Node process.
 */
const addressQueues = new Map<string, Promise<unknown>>();

export function enqueueForAddress<T>(address: string, task: () => Promise<T>): Promise<T> {
  const key = address.toLowerCase();
  const prev = addressQueues.get(key) ?? Promise.resolve();

  const next = prev
    .catch(() => {})
    .then(task);

  const tracked = next.finally(() => {
    if (addressQueues.get(key) === tracked) {
      addressQueues.delete(key);
    }
  });

  addressQueues.set(key, tracked);
  return next;
}
