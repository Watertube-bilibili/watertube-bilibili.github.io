function searchText(value) {
  return value.toLocaleLowerCase()
    .replace(/windows\s*10\s*\/\s*11/g, 'windows 10 windows 11')
    .replace(/win(?:dows)?\s*(?=\d)/g, 'windows ');
}

const groups = [...document.querySelectorAll('.group')].map(section => ({
  section,
  entries: [...section.querySelectorAll('.entry')].map(element => ({
    element,
    text: searchText(element.id + ' ' + element.textContent)
  }))
}));
const nav = document.querySelector('.index');
const allButton = document.querySelector('#all-projects');
const tabs = [...nav.querySelectorAll('a')];
const search = document.querySelector('#project-search');
const status = document.querySelector('#search-status');
let selectedGroup = '';

function render() {
  const terms = searchText(search.value).trim().split(/\s+/).filter(Boolean);
  let visibleCount = 0;
  for (const { section, entries } of groups) {
    const selected = !selectedGroup || selectedGroup === section.id;
    let matches = 0;
    for (const { element, text } of entries) {
      const visible = selected && terms.every(term => text.includes(term));
      element.hidden = !visible;
      if (visible) matches++;
    }
    section.hidden = matches === 0;
    section.querySelector('.section-count').textContent = matches + ' 项';
    visibleCount += matches;
  }
  for (const tab of tabs) {
    if (tab.hash.slice(1) === selectedGroup) tab.setAttribute('aria-current', 'true');
    else tab.removeAttribute('aria-current');
  }
  allButton.setAttribute('aria-pressed', String(!selectedGroup));
  status.hidden = terms.length === 0;
  status.textContent = visibleCount ? '找到 ' + visibleCount + ' 个项目' : '没有找到匹配的项目。';
}

function restoreLocation() {
  const destination = document.getElementById(location.hash.slice(1));
  const group = destination && destination.closest('.group');
  selectedGroup = group ? group.id : '';
  search.value = '';
  render();
  if (group) requestAnimationFrame(() => destination.scrollIntoView({ block: 'start' }));
}

function selectGroup(id) {
  if (selectedGroup !== id || location.hash !== (id ? '#' + id : '')) {
    const url = new URL(location.href);
    url.hash = id;
    history.pushState(null, '', url);
  }
  selectedGroup = id;
  render();
}

nav.addEventListener('click', event => {
  const tab = event.target.closest('a');
  if (!tab || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  selectGroup(tab.hash.slice(1));
});
allButton.addEventListener('click', () => selectGroup(''));
search.addEventListener('input', render);
window.addEventListener('hashchange', restoreLocation);
allButton.hidden = false;
document.querySelector('#project-search-box').hidden = false;
restoreLocation();
