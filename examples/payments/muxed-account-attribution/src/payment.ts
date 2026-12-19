import { Asset, Operation } from '@stellar/stellar-sdk';
import { AccountState, build } from '../../../_shared/execution';
import { parseUnits } from '../../../_shared/horizon';
import { validateDestination } from './address';

export function preparePayment(source: AccountState, destination: string, asset: Asset, amount: string, supportsMuxed: boolean, baseFee: bigint) {
  const parsed = validateDestination(destination, supportsMuxed);
  if (parseUnits(amount) <= 0n) throw new Error('Payment must be positive');
  return build(source, [Operation.payment({ destination: parsed.address, asset, amount })], baseFee);
}
