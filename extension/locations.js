// Mullvad names single-server profiles with a country and a city code.
const regions = new Intl.DisplayNames(['en'], { type:'region', fallback:'none' })
// Companion 0.5 introduced explicit version reporting and device counts.
function compatible(version) {
  return /^0\.\d+\.\d+$/.test(version) && Number(version.split('.')[1])>=5
}
function slotSummary(device, usage) {
  if (!device || usage?.device!==device || !Number.isInteger(usage.count) || usage.count<1 || !usage.checked) {
    return 'Mullvad devices · Check account to see usage out of 5'
  }
  const when = new Date(usage.checked).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'})
  return usage.count+' / 5 Mullvad devices · Checked '+when
}

function exitLabel(name) {
  if (name.startsWith('@')) return name.slice(1)
  const match = /^([a-z]{2})-[a-z]{3}-wg-/i.exec(name)
  const country = match && regions.of(match[1].toUpperCase())
  return country ? country + ' · ' + name : name
}
function exitOptions(names) {
  return names.map(name => new Option(exitLabel(name),name))
    .sort((a,b) => a.text.localeCompare(b.text))
}
