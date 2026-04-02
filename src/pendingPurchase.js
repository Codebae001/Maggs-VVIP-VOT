/** @type {Map<number, { planKey: string, at: number }>} */
const pending = new Map();

const TTL_MS = 20 * 60 * 1000;

function setPending(telegramId, planKey) {
  pending.set(telegramId, { planKey, at: Date.now() });
}

function takePending(telegramId) {
  const row = pending.get(telegramId);
  pending.delete(telegramId);
  if (!row) return null;
  if (Date.now() - row.at > TTL_MS) return null;
  return row.planKey;
}

function clearPending(telegramId) {
  pending.delete(telegramId);
}

module.exports = { setPending, takePending, clearPending };
