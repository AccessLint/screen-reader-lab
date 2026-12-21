import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const reserved = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['2620:4f:8000::', 48],
  ['3fff::', 20],
]) {
  reserved.addSubnet(network, bits, isIP(network) === 4 ? 'ipv4' : 'ipv6');
}

function publicAddress({ address }) {
  if (isIP(address) === 4) {
    return !reserved.check(address, 'ipv4');
  }

  return (
    isIP(address) === 6 && /^[23][\da-f]{3}:/i.test(address) && !reserved.check(address, 'ipv6')
  );
}

export async function approvedPage(value, resolve = lookup) {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https:\/\/[a-z0-9.-]+(?:\/[A-Za-z0-9_./~-]*)?$/.test(value) ||
    value.split('/').some((part) => part === '.' || part === '..')
  ) {
    throw new Error('Invalid page.');
  }

  const url = new URL(value);
  const labels = url.hostname.split('.');
  if (
    isIP(url.hostname) ||
    url.hostname.length > 253 ||
    labels.length < 2 ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    /\.(?:test|invalid|example|localhost|local|localdomain|internal|arpa|lan|onion)$/.test(
      url.hostname,
    )
  ) {
    throw new Error('Public HTTPS hostname required.');
  }
  const addresses = await resolve(url.hostname, { all: true });
  if (!addresses.length || !addresses.every(publicAddress)) {
    throw new Error('Public addresses required.');
  }

  return url;
}

export function pageApproval(lease, resolve, initial) {
  let href = initial.href;
  let approvedCommand;
  return {
    hrefFor(commandId) {
      return commandId === approvedCommand ? href : undefined;
    },
    async check(destination, { signal, commandId, redirectedFrom }) {
      signal.throwIfAborted();
      if (commandId === undefined && redirectedFrom === undefined) {
        return destination === initial.href;
      }

      try {
        const page = await approvedPage(destination, resolve);
        signal.throwIfAborted();
        await lease.approveDestination(destination, signal, commandId);
        signal.throwIfAborted();
        href = page.href;
        approvedCommand = commandId;
        return true;
      } catch {
        signal.throwIfAborted();
        return false;
      }
    },
  };
}
