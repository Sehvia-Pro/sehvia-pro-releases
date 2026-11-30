/* Google Play edition: app updates are distributed by Google Play. */
(() => {
  'use strict';
  function install() {
    const pane = document.querySelector('#uxSettingsLicence');
    if (!pane || document.querySelector('#sehviaUpdateSettings')) return;
    const block = document.createElement('section');
    block.id = 'sehviaUpdateSettings';
    block.className = 'resultbox';
    block.innerHTML = '<h3>App-Updates</h3><p class="small">Installiert: <strong id="sehviaInstalledVersion"></strong></p><p>Updates für diese Android-Version werden über Google Play bereitgestellt. Die Update-Einstellungen finden Sie in Google Play.</p>';
    pane.append(block);
    document.querySelector('#sehviaInstalledVersion').textContent = window.SehViaInstalledVersion || '–';
  }
  window.SehViaAppUpdate = Object.freeze({check: async () => false});
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once:true});
  else install();
})();
