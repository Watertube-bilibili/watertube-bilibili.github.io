(function () {
  'use strict';
  var dialog = document.getElementById('edition-dialog');
  if (!dialog || window.watertubeIE) return;

  var key = 'watertube.home.hideNotice.v1';
  var checkbox = document.getElementById('hide-edition-notice');
  var opener = document.querySelector('[data-open-edition]');

  function closeNotice() {
    if (!dialog.hasAttribute('open')) return;
    var focused = dialog.contains(document.activeElement);
    dialog.removeAttribute('open');
    if (focused) document.querySelector('.editions summary').focus();
  }

  try { checkbox.checked = localStorage.getItem(key) === 'true'; }
  catch (error) { checkbox.checked = Boolean(history.state && history.state[key]); }

  // A non-modal notice keeps the navigation and file drop usable on first visit.
  if (!checkbox.checked) dialog.setAttribute('open', '');
  checkbox.addEventListener('change', function () {
    try { localStorage.setItem(key, String(checkbox.checked)); }
    catch (error) {
      var state = Object.assign({}, history.state);
      state[key] = checkbox.checked;
      history.replaceState(state, '');
    }
  });
  opener.addEventListener('click', function () {
    dialog.setAttribute('open', '');
    checkbox.focus();
  });
  dialog.querySelector('[data-enter-modern]').addEventListener('click', closeNotice);
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !document.querySelector('.editions[open]')) closeNotice();
  });
})();
