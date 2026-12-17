const defaultSleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));


/**
 * Sends the waiting messages of one announcement, one block at a time. Used for
 * email and for SMS, so both behave the same way.
 *
 * A "block" is one request to the provider (one email with many bcc, or one SMS batch).
 * A problem with one block never stops the others, unless the account itself is the problem.
 *
 *   store.blocks()                       -> [{ batch, items: [{ id, address, name }] }]
 *   store.markSent(items, result)        -> remember they were sent
 *   store.markFailed(items, reason)      -> remember why they failed
 *   send(items, batch)                   -> sends one block. Returns { rejected?: [address],
 *                                           failures?: [{ address, error }], ref?, cost? }
 *   quota()                              -> how many may still be sent now (optional)
 *   isFatal(error) / isLimit(error)      -> is the account the problem / has a limit been reached
 *   describe(error)                      -> a sentence an administrator can act on
 *
 * Returns { sent, failed, stopped, note } where stopped is one of
 *   null (everything tried), "limit" (quota or limit reached, the rest stays pending),
 *   "account" (login, wallet or sender problem), "repeated" (two blocks failed in a row).
 */
export async function runDelivery({
  store,
  send,
  quota = null,
  isFatal = () => false,
  isLimit = () => false,
  describe = (error) => error.message,
  pauseMs = 0,
  sleep = defaultSleep,
  maxFailedInARow = 2,
}) {
  const summary = { sent: 0, failed: 0, stopped: null, note: '' };
  const blocks = await store.blocks();
  let failedInARow = 0;

  for (const block of blocks) {
    let items = block.items;
    let cutByLimit = false;

    if (quota) {
      const left = await quota();

      if (left <= 0) {
        summary.stopped = 'limit';
        summary.note = 'The daily sending limit has been reached. The rest will be sent automatically later.';
        break;
      }

      if (items.length > left) {
        items = items.slice(0, left); // the rest stays pending
        cutByLimit = true;
      }
    }

    try {
      const result = (await send(items, block.batch)) || {};
      const refused = new Set((result.rejected || []).map((address) => String(address).toLowerCase()));
      const failures = new Map((result.failures || []).map((failure) => [String(failure.address).toLowerCase(), failure.error]));

      const good = items.filter((item) => {
        const key = item.address.toLowerCase();

        return !refused.has(key) && !failures.has(key);
      });

      if (good.length > 0) await store.markSent(good, result);

      const refusedItems = items.filter((item) => refused.has(item.address.toLowerCase()));

      if (refusedItems.length > 0) await store.markFailed(refusedItems, 'The provider refused this address.');

      for (const item of items) {
        const reason = failures.get(item.address.toLowerCase());

        if (reason) await store.markFailed([item], reason);
      }

      summary.sent += good.length;
      summary.failed += items.length - good.length;
      failedInARow = good.length > 0 ? 0 : failedInARow + 1;
    } catch (error) {
      if (isLimit(error)) {
        summary.stopped = 'limit';
        summary.note = describe(error);
        break; // nothing was sent, so the block stays pending
      }

      await store.markFailed(items, describe(error));

      summary.failed += items.length;
      failedInARow += 1;

      if (isFatal(error)) {
        summary.stopped = 'account';
        summary.note = describe(error);
        break;
      }
    }

    if (cutByLimit) {
      summary.stopped = 'limit';
      summary.note = 'The daily sending limit has been reached. The rest will be sent automatically later.';
      break;
    }

    if (failedInARow >= maxFailedInARow) {
      summary.stopped = 'repeated';
      summary.note = 'Two blocks failed in a row, so sending was stopped. Check the error shown for each parent, then press Retry.';
      break;
    }

    if (pauseMs > 0) await sleep(pauseMs);
  }

  return summary;
}
