(function (root) {
  'use strict';
  const endpoint = 'https://little-updraft-analytics.kurt-meehan-pro.workers.dev/event';
  if (root.location?.origin !== 'https://kurtmeehanpro.github.io' ||
      !['/little-updraft/', '/little-updraft/index.html'].includes(root.location.pathname)) return;
  root.LittleUpdraftSend = event => root.fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify(event),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true
  });
})(globalThis);
