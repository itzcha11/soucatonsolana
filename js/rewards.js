/* Total SOL paid to holders. Stays hidden unless the server has a complete, recent figure. */
(() => {
  const box = document.querySelector('[data-rewards]');
  const sol = n => n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  async function tick() {
    if (document.hidden) return;
    try {
      const res = await fetch('/api/rewards', { signal: AbortSignal.timeout(8000) });
      const data = await res.json();
      if (!data.ready) return;
      box.querySelector('[data-sol]').textContent = `${sol(data.sol)} SOL`;
      const fresh = Date.now() - data.updatedAt < 10 * 60000;
      const at = new Date(data.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      box.querySelector('small').textContent = `${data.payouts.toLocaleString('en-GB')} payouts, ${fresh ? 'updating live' : `last updated ${at}`}`;
      box.hidden = false;
    } catch { /* keep whatever is showing */ }
  }
  tick();
  setInterval(tick, 30000);
  document.addEventListener('visibilitychange', tick);
})();
