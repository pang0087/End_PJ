const roster = document.querySelector('.roster-table');
const rosterSearch = document.getElementById('roster-search');
const rosterFilter = document.getElementById('roster-filter');
const rosterAll = document.getElementById('roster-all');
const rosterBulk = document.querySelector('.roster-bulk');
const rosterFeedback = document.querySelector('.roster-feedback');
const selectedStaff = new Set();
let rosterBusy = false;

let rosterPage = 1;
const rosterPages = document.querySelector('.roster-pages');

function resetRoster() {
  rosterPage = 1;
  selectedStaff.clear();
  rosterSearch.value = '';
  rosterFilter.value = 'all';
  rosterFeedback.textContent = '';
}

function renderStaffRoster() {
  const staff = state.staffList;
  const coordinator = state.user.is_coordinator;
  const query = rosterSearch.value.trim().toLowerCase();
  const filtered = staff.filter(person =>
    (rosterFilter.value === 'all' || person.is_on_duty === (rosterFilter.value === 'on')) &&
    (person.display_name + ' @' + person.username).toLowerCase().includes(query)
  );
  rosterPage = Math.min(rosterPage, Math.max(1, Math.ceil(filtered.length / pageSize)));
  renderPagination(rosterPages, filtered.length, rosterPage, page => {
    rosterPage = page;
    selectedStaff.clear();
    renderStaffRoster();
    rosterPages.querySelector('[aria-current]').focus();
  });
  const start = (rosterPage - 1) * pageSize;
  const visible = filtered.slice(start, start + pageSize);
  const maximum = Math.max(1, ...staff.map(person => person.active_case_count));
  const body = roster.tBodies[0];
  body.replaceChildren();
  document.getElementById('roster-count').textContent =
    (visible.length ? (start + 1) + '–' + (start + visible.length) : '0') +
    ' จาก ' + filtered.length + ' คน · เข้าเวร ' + staff.filter(p => p.is_on_duty).length + ' คน';

  for (const person of visible) {
    const row = body.insertRow();
    const cell = (label, text) => {
      const td = row.insertCell();
      td.dataset.label = label;
      td.textContent = text;
      return td;
    };
    if (coordinator) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = selectedStaff.has(person.id);
      box.setAttribute('aria-label', 'เลือก ' + person.display_name);
      box.onchange = () => {
        if (box.checked) selectedStaff.add(person.id);
        else selectedStaff.delete(person.id);
        updateRosterSelection();
      };
      cell('เลือก', '').append(box);
    }
    const name = cell('เจ้าหน้าที่', person.display_name);
    const username = document.createElement('small');
    username.textContent = '@' + person.username;
    name.append(username);
    cell('บทบาท', person.is_coordinator ? 'ผู้ดูแล' : 'เจ้าหน้าที่');
    const workload = cell('เคสเปิด', person.active_case_count + ' เคส');
    const meter = document.createElement('meter');
    meter.max = maximum;
    meter.value = person.active_case_count;
    meter.setAttribute('aria-label', 'จำนวนเคสเปิดเทียบกับทีม');
    workload.append(meter);
    cell('วันนี้ / ปิดแล้ว', person.daily_case_count + ' / ' + (person.daily_closed_count ?? 0));
    const duty = cell('สถานะเวร', '');
    const status = person.is_on_duty ? 'เข้าเวร' : 'ออกเวร';
    if (!coordinator && person.id !== state.user.id) {
      duty.textContent = status;
      continue;
    }
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'สถานะเวรของ ' + person.display_name);
    select.add(new Option('เข้าเวร', 'on'));
    select.add(new Option('ออกเวร', 'off'));
    select.value = person.is_on_duty ? 'on' : 'off';
    select.disabled = rosterBusy;
    select.onchange = async () => {
      select.disabled = true;
      await toggleStaffDuty(person.id, select.value === 'on');
      if (select.isConnected) {
        select.value = person.is_on_duty ? 'on' : 'off';
        select.disabled = false;
      }
    };
    duty.append(select);
  }
  if (!visible.length) {
    const empty = body.insertRow().insertCell();
    empty.colSpan = coordinator ? 6 : 5;
    empty.textContent = 'ไม่พบเจ้าหน้าที่';
  }
  for (const id of selectedStaff) {
    if (!visible.some(person => person.id === id)) selectedStaff.delete(id);
  }
  rosterAll.onchange = () => {
    selectedStaff.clear();
    if (rosterAll.checked) visible.forEach(person => selectedStaff.add(person.id));
    renderStaffRoster();
  };
  rosterAll.disabled = !visible.length;
  updateRosterSelection();
}

function updateRosterSelection() {
  const count = selectedStaff.size;
  const total = roster.tBodies[0].querySelectorAll('input').length;
  rosterAll.checked = count > 0 && count === total;
  rosterAll.indeterminate = count > 0 && count < total;
  rosterBulk.classList.toggle('hidden', !state.user.is_coordinator || !count);
  document.getElementById('roster-selected').textContent = 'เลือก ' + count + ' คน';
}

rosterSearch.oninput = rosterFilter.onchange = () => {
  rosterPage = 1;
  selectedStaff.clear();
  renderStaffRoster();
};
rosterBulk.onclick = async event => {
  const button = event.target.closest('[data-duty]');
  if (!button || rosterBusy || !selectedStaff.size) return;
  const ids = [...selectedStaff];
  if (!confirm(button.textContent + ' ' + ids.length + ' คน?')) return;
  rosterBusy = true;
  rosterBulk.querySelectorAll('button').forEach(item => item.disabled = true);
  try {
    const result = await apiJson('/api/staff/bulk-duty', {
      method: 'PATCH',
      body: JSON.stringify({ ids, is_on_duty: button.dataset.duty === 'on' })
    });
    selectedStaff.clear();
    rosterFeedback.textContent = [result.message, result.warning].filter(Boolean).join(' · ');
    await refreshStaffDashboard();
  } catch (error) {
    rosterFeedback.textContent = error.message;
  } finally {
    rosterBusy = false;
    rosterBulk.querySelectorAll('button').forEach(item => item.disabled = false);
    if (state.user) renderStaffRoster();
  }
};
