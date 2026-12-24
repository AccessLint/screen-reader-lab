import { readFileSync } from 'node:fs';
import { getDomain } from 'tldts';
import type { VoiceOverSessionOptions } from './session';

export function parseVoiceOverWebUrl(input: string) {
  if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(input) || /[\s\\\p{Cc}]/u.test(input)) {
    return;
  }
  const url = URL.parse(input);
  if (url && matchesVoiceOverDomains(url, ['*'])) {
    return url;
  }
}

export function validVoiceOverDomain(rule: string) {
  const host = rule.replace(/^\*\./, '').toLowerCase();

  return (
    host.length <= 253 &&
    host.includes('.') &&
    host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    !/\.(?:\d+|0x[a-f0-9]+)$/.test(host) &&
    !!getDomain(host, { allowPrivateDomains: true })
  );
}

export function matchesVoiceOverDomains(url: URL, domains: readonly string[]) {
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !url.hostname ||
    url.hostname.includes('*') ||
    url.port === '0'
  ) {
    return false;
  }

  if (domains.length === 1 && domains[0] === '*') {
    return true;
  }

  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.hostname.length > 253 ||
    !url.hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) {
    return false;
  }

  return domains.some((rule) =>
    rule.startsWith('*.')
      ? url.hostname.endsWith(rule.slice(1).toLowerCase())
      : url.hostname === rule.toLowerCase(),
  );
}

export class NavigationBlocked extends Error {
  constructor() {
    super('Navigation outside the approved sites was blocked.');
  }
}

function siteDestination(url: URL, domains?: readonly string[]) {
  if (url.protocol !== 'http:' || !domains || domains[0] === '*') {
    return url;
  }

  const upgraded = new URL(url);
  upgraded.protocol = 'https:';

  return upgraded;
}

function navigationGuard() {
  const bundle = readFileSync(require.resolve('tldts/dist/index.cjs.min.js'), 'utf8');

  return `
    const suffixes = {};
    (function (exports) {
      ${bundle}
    })(suffixes);
    const matches = (${matchesVoiceOverDomains.toString()});
    const destination = (${siteDestination.toString()});
    const state = { blocked: false, page: document };
    window[marker] = state;
    const check = (event, href, upgrade) => {
      const requested = URL.parse(href, document.baseURI);
      if (requested && ['http:', 'https:'].includes(requested.protocol) && !requested.username && !requested.password) {
        const url = destination(requested, domains);
        const site = suffixes.getDomain(url.hostname, { allowPrivateDomains: true }) ?? url.hostname;
        if (domains ? matches(url, domains) : site === domain) {
          if (url.href === requested.href) return;
          if (upgrade) return upgrade(url.href);
        }
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      state.blocked = true;
    };
    window.addEventListener('click', event => {
      const link = event.composedPath().find(node => node.matches?.('a[href], area[href]'));
      if (link) check(event, link.href, url => { link.href = url; });
    }, true);
    window.addEventListener('submit', event => {
      const button = event.submitter;
      if (button?.hasAttribute('formaction')) {
        check(event, button.formAction, url => { button.formAction = url; });
      } else {
        check(event, event.target.action, url => { event.target.action = url; });
      }
    }, true);
    window.navigation?.addEventListener('navigate', event => {
      check(event, event.destination.url, event.cancelable && !event.formData && (url => {
        event.preventDefault();
        event.stopImmediatePropagation();
        location.assign(url);
      }));
    });
  `;
}

function markPage(isolated: boolean, install = "return 'unmarked';") {
  return `
    const [expected, marker, domain, domains] = arguments;
    if (location.href !== expected) return 'changed';
    if (!window[marker]) {
      ${install}
    }
    ${
      isolated
        ? "if (window[marker].page !== document || !document.hasFocus()) return 'unfocused';"
        : 'if (document.title !== marker) document.title = marker;'
    }
    if (window[marker].blocked) {
      window[marker].blocked = false;
      return 'blocked';
    }
    return 'ready';
  `;
}

type Request = (
  method: string,
  path: string,
  signal?: AbortSignal,
  body?: object,
) => Promise<unknown>;

export function createPageNavigation(
  start: URL,
  marker: string,
  request: Request,
  policy: NonNullable<VoiceOverSessionOptions['navigation']>,
  isolated = false,
) {
  if (policy === 'same-site' || (typeof policy === 'object' && 'domains' in policy)) {
    return createSiteNavigation(
      start,
      marker,
      request,
      isolated,
      policy === 'same-site' ? undefined : policy.domains,
    );
  }

  const approve = policy === 'exact-url' ? undefined : policy.approve;
  let pinned = start.href;

  async function allowed(
    url: string,
    signal: AbortSignal,
    commandId?: string,
    redirectedFrom?: string,
  ) {
    signal.throwIfAborted();
    const result = await approve?.(url, { signal, commandId, redirectedFrom });
    signal.throwIfAborted();

    return result === true;
  }

  async function currentUrl(signal?: AbortSignal) {
    const location = await request('GET', '/url', signal);
    const url = typeof location === 'string' && parseVoiceOverWebUrl(location);
    if (!url) {
      throw new Error('Safari did not return a valid web URL.');
    }

    return url.href;
  }

  async function verify(signal?: AbortSignal, expected = pinned) {
    if ((await currentUrl(signal)) !== expected) {
      throw new Error('Safari navigated away from the configured VoiceOver test URL.');
    }
    const verified = await request('POST', '/execute/sync', signal, {
      script: isolated
        ? 'return location.href === arguments[0] && document.hasFocus() && window[arguments[1]]?.page === document;'
        : 'return document.title === arguments[1];',
      args: [expected, marker],
    });
    if (verified !== true) {
      if (isolated) {
        throw new Error('The original Safari document changed or lost focus.');
      }
      throw new Error('The original Safari automation window lost its VoiceOver marker.');
    }
  }

  async function pin(requested: string, signal: AbortSignal, commandId?: string) {
    const landing = await currentUrl(signal);
    if (
      landing !== new URL(requested).href &&
      !(await allowed(landing, signal, commandId, requested))
    ) {
      throw new Error('Safari redirected to an unapproved URL.');
    }

    const result = await request('POST', '/execute/sync', signal, {
      script: `
        if (location.href !== arguments[0]) return 'changed';
        ${isolated ? 'window[arguments[1]] = { page: document };' : 'document.title = arguments[1];'}
        return 'ready';
      `,
      args: [landing, marker],
    });
    if (result !== 'ready') {
      throw new Error('Safari changed pages during navigation.');
    }
    await verify(signal, landing);
    pinned = landing;
  }

  async function prepareNavigation(url: string, commandId: string, signal: AbortSignal) {
    if (!(await allowed(url, signal, commandId))) {
      throw new NavigationBlocked();
    }

    return {
      send: () => request('POST', '/url', undefined, { url }),
      confirm: () => pin(url, signal, commandId),
    };
  }

  return {
    get href() {
      return pinned;
    },
    async approveStart(signal: AbortSignal) {
      if (approve && !(await allowed(start.href, signal))) {
        throw new NavigationBlocked();
      }
    },
    identify: (signal: AbortSignal) => pin(start.href, signal),
    prepareNavigation: approve && prepareNavigation,
    verify,
    verifyPreview: verify,
  };
}

function createSiteNavigation(
  requested: URL,
  marker: string,
  request: Request,
  isolated: boolean,
  rules?: readonly string[],
) {
  const domains = rules && [...rules];
  const start = siteDestination(requested, domains);
  if (
    domains &&
    ((!(domains.length === 1 && domains[0] === '*') && !domains.every(validVoiceOverDomain)) ||
      !matchesVoiceOverDomains(start, domains))
  ) {
    throw new NavigationBlocked();
  }
  const domain = getDomain(start.hostname, { allowPrivateDomains: true }) ?? start.hostname;
  const install = markPage(isolated, navigationGuard());
  const check = markPage(isolated);
  let lastAllowed: string | undefined;

  function allowed(value: unknown): value is string {
    const url = typeof value === 'string' && URL.parse(value);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return false;
    }

    if (domains) {
      return matchesVoiceOverDomains(url, domains);
    }

    return (getDomain(url.hostname, { allowPrivateDomains: true }) ?? url.hostname) === domain;
  }

  const site = {
    async approveStart(signal: AbortSignal) {
      signal.throwIfAborted();
    },
    async identify(signal: AbortSignal) {
      await site.verify(signal);
    },
    async prepareNavigation(destination: string, _commandId: string, signal: AbortSignal) {
      const url = siteDestination(new URL(destination), domains).href;
      if (!allowed(url)) {
        throw new NavigationBlocked();
      }

      return {
        send: () => request('POST', '/url', undefined, { url }),
        confirm: () => site.verify(signal),
      };
    },
    get href() {
      return lastAllowed ?? start.href;
    },
    async verifyPreview(signal: AbortSignal) {
      const expected = lastAllowed;
      if (!expected || (await request('GET', '/url', signal)) !== expected) {
        throw new Error('Safari left the verified test page.');
      }
      const verified = await request('POST', '/execute/sync', signal, {
        script: `
          const [expected, marker] = arguments;
          const state = window[marker];
          return location.href === expected && state?.page === document && state.blocked === false
            && ${isolated ? 'document.hasFocus()' : 'document.title === marker'};
        `,
        args: [expected, marker],
      });
      if (verified !== true) {
        throw new Error('Could not verify the Safari page for preview.');
      }
    },
    async verify(signal?: AbortSignal) {
      let blocked = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await request('GET', '/url', signal);
        if (!allowed(current)) {
          if (!lastAllowed || blocked) {
            throw new NavigationBlocked();
          }

          await request('POST', '/back', signal, {});
          if ((await request('GET', '/url', signal)) !== lastAllowed) {
            await request('POST', '/url', signal, { url: lastAllowed });
          }
          blocked = true;
          continue;
        }

        const mark = (script: string) =>
          request('POST', '/execute/sync', signal, {
            script,
            args: [current, marker, domain, domains ?? null],
          });
        let result = await mark(blocked || current !== lastAllowed ? install : check);
        if (result === 'unmarked') {
          result = await mark(install);
        }

        if (result === 'changed') {
          continue;
        }

        if (result === 'unfocused') {
          throw new Error('The original Safari document changed or lost focus.');
        }

        if (result !== 'ready' && result !== 'blocked') {
          throw new Error('Could not verify the Safari automation page.');
        }
        lastAllowed = current;
        if (blocked || result === 'blocked') {
          throw new NavigationBlocked();
        }

        return;
      }
      if (blocked) {
        throw new NavigationBlocked();
      }
      throw new Error('Could not restore the Safari automation page.');
    },
  };

  return site;
}
