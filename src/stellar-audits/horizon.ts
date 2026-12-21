import { Horizon } from '@stellar/stellar-sdk';

export interface Network {
  endpoint: string;
  passphrase: string;
}

export async function connect(network: Network) {
  if (!network.passphrase.trim() || new URL(network.endpoint).protocol !== 'https:')
    throw Error('Provide an HTTPS Horizon endpoint and network');
  const server = new Horizon.Server(network.endpoint);
  if ((await server.root()).network_passphrase !== network.passphrase)
    throw Error('Network mismatch');
  return server;
}
