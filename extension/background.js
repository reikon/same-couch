const PLEX_HOME_URL = 'https://app.plex.tv/';

chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.id) {
    try {
      await chrome.tabs.sendMessage(tab.id, {
        source: 'same-couch',
        type: 'same-couch:action-click',
      });
      return;
    } catch {
      // Active tab does not have Same Couch injected; open Plex.
    }
  }
  chrome.tabs.create({ url: PLEX_HOME_URL });
});
