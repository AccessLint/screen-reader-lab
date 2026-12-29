import { createServer } from 'node:http';
import { once } from 'node:events';

function render(announce) {
  return `<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>Order summary demo</title>
  <h1 id="summary" tabindex="-1" autofocus>Order summary</h1>
  <button id="details" type="button" aria-controls="panel">Show details</button>
  <p id="panel" hidden>One item</p>
  <div role="status" aria-atomic="true"></div>
  <script>
    const button = document.querySelector('button');
    const panel = document.querySelector('p');
    const report = event => fetch(event, { method:'POST' });
    button.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      button.textContent = panel.hidden ? 'Show details' : 'Hide details';
      report(panel.hidden ? 'closed' : 'opened');
      setTimeout(() => {
        if (!${announce}) return report('silent');
        document.querySelector('[role=status]').textContent = panel.hidden ? 'Details closed' : 'Details opened';
        report('updated');
      }, 350);
    });
    document.addEventListener('focusin', e => {
      if (e.target === button) report('focus');
    });
  </script>
</html>`;
}

export async function fixture(announce) {
  const page = render(announce);
  const events = [];
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/order/') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(page);
    } else if (
      req.method === 'POST' &&
      /^\/order\/(opened|closed|focus|updated|silent)$/.test(req.url)
    ) {
      events.push(req.url.slice(7));
      res.writeHead(204).end();
    } else {
      res.writeHead(404).end();
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return {
    events,
    url: 'http://127.0.0.1:' + server.address().port + '/order/',
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
