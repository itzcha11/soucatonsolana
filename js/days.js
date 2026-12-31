/* Days since the mayor took Sou in (16 December 2026), counted on Japan's calendar. */
(() => {
  const box = document.querySelector('[data-home]');
  const japanDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
  function update() {
    const days = Math.round((Date.parse(japanDate.format(new Date())) - Date.parse('2026-12-16')) / 86400000);
    box.querySelector('[data-days]').textContent = `${days} ${days === 1 ? 'day' : 'days'}`;
    box.hidden = false;
  }
  update();
  setInterval(update, 60000);
})();
