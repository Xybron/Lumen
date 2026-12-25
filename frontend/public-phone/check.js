/* Runs before the page itself, in words that even an old browser understands, so that nobody sees an empty page.
   The page replaces what this writes. It asks for the same things in src/remote/lib/capable.ts. */
(function () {
  var place = document.getElementById('app');
  function say(title, text) {
    var box = document.createElement('div'), words = [title, text], i, line;
    box.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;padding:30vh 24px 0;text-align:center;font:16px/1.5 -apple-system,system-ui,Roboto,sans-serif;background:#111214;color:#f4f4f5';
    for (i = 0; i < 2; i++) {
      line = document.createElement(i ? 'p' : 'h1');
      line.style.cssText = i ? 'margin:8px auto 0;max-width:20em;color:#a1a4ab' : 'margin:0;font-size:20px;line-height:1.3';
      line.appendChild(document.createTextNode(words[i])); box.appendChild(line);
    }
    place.innerHTML = ''; place.appendChild(box);
  }
  if (!('noModule' in document.createElement('script')) || !Object.hasOwn || !window.WebSocket || !window.crypto || !window.crypto.subtle) {
    say('This browser can’t open the remote.', 'Open the link in Safari or Chrome, or update this phone.');
    return;
  }
  // On a weak network a file can go missing. The page is there once Vue has marked its place.
  window.addEventListener('error', function (event) {
    var file = event.target && event.target.tagName;
    if ((file === 'SCRIPT' || file === 'LINK') && !place.hasAttribute('data-v-app')) say('This page didn’t load completely.', 'Reload it to try again.');
  }, true);
})();
