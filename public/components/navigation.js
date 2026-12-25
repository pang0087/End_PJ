const pageLabels = {
  staff: ['ภาพรวม', 'งานของฉัน', 'จ่ายเคส', 'ภาระงาน', 'รายการเคส', 'บันทึกตรวจสอบ'],
  citizen: ['ประเมินความเสี่ยง', 'ประวัติเคส']
};

let navigation;
let requestedPage;

function resetNavigation() {
  requestedPage = navigation ? null : location.pathname;
  navigation = null;
  if (!['/', '/login'].includes(location.pathname)) history.replaceState(null, '', '/login');
}

function activateNavigation(user) {
  const role = user.role === 'staff' ? 'staff' : 'citizen';
  const view = document.getElementById(role + '-view');
  const pages = [...view.querySelectorAll('[data-page]')];
  const logout = document.getElementById(role + '-logout-btn');
  view.querySelector('nav.rc-navigation')?.remove();
  const nav = document.createElement('nav');
  nav.className = 'rc-navigation';
  nav.setAttribute('aria-label', 'เมนูหลัก');
  const brand = document.createElement('a');
  brand.href = pages[0].dataset.page;
  brand.textContent = 'MHCI';
  brand.setAttribute('aria-label', 'Mental Health Check-in');
  const menu = document.createElement('button');
  menu.textContent = 'เมนู';
  menu.setAttribute('aria-expanded', 'false');
  const links = document.createElement('div');
  menu.onclick = () => menu.setAttribute('aria-expanded', String(links.classList.toggle('open')));
  document.addEventListener('click', event => {
    if (links.classList.contains('open') && !nav.contains(event.target)) menu.click();
  });
  pages.forEach((page, index) => {
    if (page.dataset.page.endsWith("/profile")) return;
    if (page.dataset.page === '/staff/audit' && !user.is_coordinator) return;
    const link = document.createElement('a');
    link.href = page.dataset.page;
    link.textContent = pageLabels[role][index];
    links.append(link);
  });
  const profile = createProfileLink(view, user, role);
  nav.append(brand, menu, links, profile, logout);
  view.querySelector('.topbar').before(nav);
  nav.onclick = event => {
    const link = event.target.closest('a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateTo(link.pathname);
  };
  nav.onkeydown = event => {
    if (event.key === 'Escape' && links.classList.contains('open')) {
      menu.click();
      menu.focus();
    }
  };
  navigation = { pages, links, menu, profile };
  navigateTo(requestedPage || location.pathname, true);
  requestedPage = null;
}

function navigateTo(path, replace = false) {
  if (!navigation) return;
  const { pages, links, menu, profile } = navigation;
  const destinations = [...links.children, profile];
  if (!destinations.some(link => link.pathname === path)) path = destinations[0].pathname;
  if (location.pathname !== path) {
    if (replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
  }
  links.classList.remove('open');
  menu.setAttribute('aria-expanded', 'false');
  for (const link of destinations) {
    if (link.pathname === path) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const page of pages) page.hidden = page.dataset.page !== path;
  if (path === profile.pathname) loadProfile(profile);
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => {
  if (navigation) navigateTo(location.pathname, true);
  else resetNavigation();
});
