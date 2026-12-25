const overviewDate = document.getElementById('overview-date');
overviewDate.onchange = () => {
  overviewDate.value ||= state.selectedDate;
  selectedDateInput.value = overviewDate.value;
  selectedDateInput.dispatchEvent(new Event('change'));
};
document.getElementById('overview-roster').onclick = () => navigateTo('/staff/roster');

function renderOverview({ date, summary, workload }) {
  const coordinator = state.user.is_coordinator;
  document.getElementById('overview-scope').textContent = coordinator
    ? 'ทุกเคสในระบบ' : 'เคสของฉันและคิวรอจัดสรร';
  overviewDate.value = date;
  const risk = summary.risk_counts;
  const groups = [
    ['เสี่ยงมาก', risk.high, '#ff818e'],
    ['เสี่ยงปานกลาง', risk.medium, '#f6c362'],
    ['เสี่ยงน้อย', risk.low, '#48cda3']
  ];
  const total = groups.reduce((sum, group) => sum + group[1], 0);
  document.getElementById('risk-total').textContent = total;
  const legend = document.querySelector('.risk-legend');
  legend.replaceChildren();
  let angle = 0;
  const stops = [];
  for (const [label, count, color] of groups) {
    const percent = total ? 100 * count / total : 0;
    const item = document.createElement('li');
    const dot = document.createElement('span');
    dot.style.backgroundColor = color;
    const value = document.createElement('strong');
    value.textContent = count + ' (' + percent.toLocaleString('th-TH', { maximumFractionDigits: 1 }) + '%)';
    item.append(dot, label, value);
    legend.append(item);
    if (count) {
      const end = angle + percent;
      stops.push(color + ' ' + angle + '% ' + end + '%');
      angle = end;
    }
  }
  document.querySelector('.risk-ring').style.background = total
    ? 'conic-gradient(' + stops.join(', ') + ')' : '#e2e8f0';

  const daily = summary.daily;
  document.getElementById('overview-daily-total').textContent = daily.total + ' เคส';
  renderOverviewBars('daily-status', [
    ['รอจัดสรร', daily.pending],
    ['กำลังดูแล', daily.active],
    ['ปิดแล้ว', daily.closed],
    ['บันทึกผลแล้ว', daily.recorded]
  ], daily.total);

  const team = coordinator ? workload.filter(person => person.open_count > 0)
    .sort((a, b) => b.open_count - a.open_count).slice(0, 5) : [];
  renderOverviewBars('overview-workload', team.map(person => [
    person.display_name + (person.is_on_duty ? ' · เข้าเวร' : ' · ออกเวร'), person.open_count
  ]), team[0]?.open_count);
}

function renderOverviewBars(id, rows, maximum) {
  const list = document.getElementById(id);
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.textContent = 'ไม่มีเคสเปิดในทีม';
    list.append(empty);
  }
  for (const [label, value] of rows) {
    const item = document.createElement('li');
    const count = document.createElement('strong');
    count.textContent = value + ' เคส';
    const bar = document.createElement('meter');
    bar.max = maximum || 1;
    bar.value = value;
    bar.setAttribute('aria-label', label);
    item.append(label, count, bar);
    list.append(item);
  }
}
