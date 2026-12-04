import { asRecord, type CalldataMethod } from '../../abi.js';
import { knownCompare } from '../../expect.js';
import { bridgeShape } from '../shape.js';
import { startBridgeTokensViaAcrossV4ERC20Min } from './acrossV4Erc20Min.js';
import { startBridgeTokensViaAcrossV4NativeMin } from './acrossV4NativeMin.js';
import { acrossDataParam, applyAcrossData } from '../params.js';
import { lifiBridgeMethod } from '../method.js';

export const methods: CalldataMethod[] = [
  lifiBridgeMethod(
    'startBridgeTokensViaAcrossV4', '0xa1f1ce43', [acrossDataParam], false,
    (parsed, args) => applyAcrossData(
      parsed,
      args.acrossData,
      false,
      Boolean(asRecord(args.bridgeData).hasDestinationCall)
    )
  ),
  lifiBridgeMethod(
    'swapAndStartBridgeTokensViaAcrossV4', '0x1794958f', [acrossDataParam], true,
    (parsed, args) => applyAcrossData(
      parsed,
      args.acrossData,
      true,
      Boolean(asRecord(args.bridgeData).hasDestinationCall)
    )
  ),
  startBridgeTokensViaAcrossV4ERC20Min,
  startBridgeTokensViaAcrossV4NativeMin,
];

export const compare = knownCompare;

export const check = bridgeShape;
