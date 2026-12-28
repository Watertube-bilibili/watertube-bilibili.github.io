try {
  if (localStorage.getItem('web-zip.theme') === 'dark') {
    document.documentElement.dataset.theme = 'dark'
  }
} catch { /* System storage is optional. */ }
