import { MuxedAccount, StrKey } from '@stellar/stellar-sdk';

export function parseAddress(address: string) {
  if (typeof address !== 'string') throw new Error('Destination must be a Stellar address');
  if (StrKey.isValidEd25519PublicKey(address)) return { address, kind: 'regular' as const, underlying: address, muxedId: undefined };
  if (!StrKey.isValidMed25519PublicKey(address)) throw new Error('Unsupported or malformed destination; expected G or M address');
  const muxed = MuxedAccount.fromAddress(address, '0');
  return { address: muxed.accountId(), kind: 'muxed' as const, underlying: muxed.baseAccount().accountId(), muxedId: muxed.id() };
}
export function validateDestination(address: string, supportsMuxed: boolean) {
  const parsed = parseAddress(address);
  if (parsed.kind === 'muxed' && !supportsMuxed) throw new Error('Recipient does not support muxed attribution');
  return parsed;
}
