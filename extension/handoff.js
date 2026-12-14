const retry = document.getElementById('retry')
document.getElementById('settings').onclick = () => chrome.runtime.openOptionsPage()
async function run() {
  retry.hidden = true
  const title = document.querySelector('h1')
  const line = document.getElementById('status')
  try {
    const url = location.hash.slice(location.hash.indexOf('/') + 1)
    title.textContent = new URL(url).hostname
    line.textContent = 'Verifying the Mullvad exit before opening this page…'
    const result = await chrome.runtime.sendMessage({url})
    if (!result.open) throw Error(result.error)
    location.replace(url)
  } catch (e) {
    line.textContent = e.message || 'Could not open the VPN window.'
    retry.hidden = false
  }
}
retry.onclick = run
if (window.top === window) run()
