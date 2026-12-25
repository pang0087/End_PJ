const pageSize = 20;
function renderPagination(container, total, current, onChange) {
  const count = Math.ceil(total / pageSize);

  container.replaceChildren();
  if (count <= 1) return;

  function addButton(label, page) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-ghost';
    button.textContent = label;
    button.disabled = page < 1 || page > count;
    if (page === current) button.setAttribute('aria-current', 'page');
    button.onclick = () => {
      onChange(page);
    };
    container.append(button);
  }

  addButton('ก่อนหน้า', current - 1);
  let previous = 0;
  for (let page = 1; page <= count; page++) {
    if (page !== 1 && page !== count && Math.abs(page - current) > 2) continue;
    if (page > previous + 1) container.append('…');
    addButton(String(page), page);
    previous = page;
  }
  addButton('ถัดไป', current + 1);
}

