function createProfileLink(view, user, role) {
  const link = document.createElement('a');
  link.href = '/' + role + '/profile';
  link.className = 'profile-link';


  const panel = view.querySelector('.profile');
  const message = panel.querySelector('[role="status"]');
  const name = user.display_name || user.username;
  const icon = document.createElement('span');
  icon.className = 'profile-avatar';
  icon.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.className = 'profile-link-name';
  label.textContent = name;
  link.append(icon, label);
  link.title = name;
  link.setAttribute('aria-label', 'โปรไฟล์ของ ' + name);
  panel.querySelector('.profile-name').textContent = name;
  panel.querySelector('.profile-account').textContent = '@' + user.username + ' · ' +
    (role === 'staff' ? 'เจ้าหน้าที่' : 'ประชาชน');
  panel.querySelector('.profile-title').textContent = role === 'staff'
    ? 'เคสที่รับผิดชอบปัจจุบัน' : 'ประวัติการประเมินและเคส';
  panel.querySelector('.profile-contacts').hidden = role !== 'staff';
  panel.querySelectorAll('ul').forEach(list => list.replaceChildren());
  message.textContent = '';

  function refreshAvatar() {
    for (const avatar of [icon, panel.querySelector('.profile-avatar')]) {
      const image = new Image();
      image.alt = '';
      avatar.textContent = Array.from(name)[0].toUpperCase();
      image.onload = () => avatar.replaceChildren(image);
      image.src = '/api/profile/avatar?v=' + Date.now();
    }
  }
  refreshAvatar();
  const input = panel.querySelector('input');
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    input.disabled = true;
    message.textContent = 'กำลังบันทึกรูป…';
    try {
      if (file.size > 8 * 1024 * 1024) throw Error('รูปต้องมีขนาดไม่เกิน 8 MB');
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const size = Math.min(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, (bitmap.width - size) / 2,
        (bitmap.height - size) / 2, size, size, 0, 0, 256, 256);
      bitmap.close();
      const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (navigation?.profile !== link) return;
      const response = await fetch('/api/profile/avatar', {
        method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: image
      });
      if (!response.ok) throw Error('บันทึกรูปไม่สำเร็จ');
      if (navigation?.profile === link) {
        refreshAvatar();
        message.textContent = 'บันทึกรูปแล้ว';
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      input.disabled = false;
    }
  };
  return link;
}

async function loadProfile(link) {
  const panel = link.closest('[id$="-view"]').querySelector('.profile');
  const message = panel.querySelector('[role="status"]');
  message.textContent = 'กำลังโหลดประวัติ…';
  try {
    const response = await fetch('/api/profile');
    if (!response.ok) throw Error();
    const data = await response.json();
    if (navigation?.profile !== link) return;
    const render = (selector, rows) => {
      const list = panel.querySelector(selector);
      list.replaceChildren();
      for (const text of rows.length ? rows : ['ยังไม่มีรายการ']) {
        const item = document.createElement('li');
        item.textContent = text;
        list.append(item);
      }
    };
    render('.profile-cases', data.cases.map(row =>
      [row.case_date, row.case_code, row.risk_label, statusLabel(row.status)].filter(Boolean).join(' · ')
    ));
    render('.profile-contacts ul', data.contacts.map(row =>
      [row.contacted_at, row.case_code, row.outcome].join(' · ')
    ));
    message.textContent = '';
  } catch {
    message.textContent = 'โหลดประวัติไม่สำเร็จ กรุณาลองอีกครั้ง';
  }
}
