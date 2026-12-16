const panel = document.querySelector('.auth .card');
const form = panel.querySelector('form');
const password = form.elements.password;
const submit = form.querySelector('button[name="method"]');

const register = form.getAttribute('action') === '/register';
const staffInfo = panel.querySelector('[data-staff-info]');

function selectionUrl(role, method) {
  return register ? `/register?role=${role}` : `/?role=${role}&method=${method}`;
}

function selectLogin(role, method) {
  form.elements.role.value = role;
  if (staffInfo) {
    form.hidden = role !== 'teacher';
    staffInfo.hidden = !form.hidden;
  }
  if (!register) {
    const byCode = method === 'code';
    password.disabled = byCode;
    password.closest('label').hidden = byCode;
    submit.value = method;
    submit.textContent = byCode ? 'Получить код' : 'Войти';
  }
  panel.querySelector('[role="alert"]')?.remove();

  for (const link of panel.querySelectorAll('.roles a')) {
    const targetRole = link.dataset.role || role;
    const targetMethod = link.dataset.method || method;
    link.href = selectionUrl(targetRole, targetMethod);
    if (targetRole === role && targetMethod === method) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  for (const link of panel.querySelectorAll('a.switch')) {
    link.search = '?role=' + role;
  }
  history.replaceState(null, '', selectionUrl(role, method));
}

panel.addEventListener('click', event => {
  const link = event.target.closest('.roles a');
  if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  selectLogin(link.dataset.role || form.elements.role.value, link.dataset.method || submit.value);
});
