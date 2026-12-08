const choices = document.querySelector('.choices');
const buttons = [...choices.querySelectorAll('button')];
function showMethod(method) {
  for (const button of buttons) {
    const active = button.dataset.method === method;
    button.setAttribute('aria-pressed', String(active));
    const panel = document.getElementById(button.dataset.method);
    panel.hidden = !active;
    panel.querySelector('h4').hidden = true;
  }
}
choices.hidden = false;
showMethod('windows');
for (const button of buttons) {
  button.addEventListener('click', () => showMethod(button.dataset.method));
}
const reverse = document.getElementById('reverse');
reverse.hidden = false;
reverse.addEventListener('click', () => {
  const from = document.getElementById('from');
  const to = document.getElementById('to');
  [from.textContent, to.textContent] = [to.textContent, from.textContent];
  document.getElementById('direction').textContent = from.textContent + ' → computer → ' + to.textContent;
});
