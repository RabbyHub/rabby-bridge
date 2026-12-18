import { asArray, asBigint, asRecord, asString, decodeCall, decodeParameters, type AbiParam, type AbiValue } from '../abi.js';
import { calldataDiagnostics } from '../diagnostics.js';
import { accountFromBytes32, isZeroWord, readSelector } from '../hex.js';
import { ALLOWANCE_HOLDER, readSettlerSwap } from '../destinationSwap.js';
import { isNative, NATIVE_TOKEN, WRAPPED_NATIVE_TOKENS } from '../protocols.js';
import type { ParsedBridgeCall } from '../types.js';
import { swapDataArrayParam } from './swapData.js';

// Base ReceiverOIF constructor binds these two contracts. No RPC or mutable
// caller-supplied identity is used; see evidence/base-lifi-oif-verification.json.
const BASE_OIF = '0xe6ee2a573047598b2452a879f2188b31d0442dbf';
const BASE_EXECUTOR = '0x4dac9d1769b9b304cb04741dcdeb2fc14abdf110';
const BASE_OUTPUT_SETTLER = '0x75220b7600c300005038432a0000f308e0000068';

export const LIFI_RECEIVER_ACROSS_V4 = '0x33b255b5db44a78c34381f89f1a454bc0ef49871';

// Sourcify-verified ReceiverAcrossV4 (0x33b255b5...) immutable EXECUTOR() per chain.
const LIFI_ACROSS_V4_EXECUTORS: Record<string, string> = {
  1: '0x2dfadab8266483bed9fd9a292ce56596a2d1378d',
  10: '0xbfa69cde0191c59758e483a76a07939c53c177ab',
  56: '0x2dfadab8266483bed9fd9a292ce56596a2d1378d',
  137: '0x2dfadab8266483bed9fd9a292ce56596a2d1378d',
  8453: BASE_EXECUTOR,
  42161: '0x2dfadab8266483bed9fd9a292ce56596a2d1378d',
};

// Sourcify-verified TokenWrapper deployments whose wrappedToken() matches WRAPPED_NATIVE_TOKENS.
const LIFI_TOKEN_WRAPPERS: Record<string, string> = {
  1: '0x5c57cf61e473ae865e733a3a23fbb7618b4621f6',
  10: '0x6a300c0974212d8074f7ff20c6859623d8b7bce6',
  56: '0x5215e9fd223bc909083fbdb2860213873046e45d',
  137: '0x5215e9fd223bc909083fbdb2860213873046e45d',
  8453: '0x5215e9fd223bc909083fbdb2860213873046e45d',
  42161: '0x5215e9fd223bc909083fbdb2860213873046e45d',
};

const acrossV4MessageParams: AbiParam[] = [
  { name: 'transactionId', kind: 'bytes', size: 32 },
  swapDataArrayParam,
  { name: 'receiver', kind: 'address' },
];

const resolveLifiExecutorSwap = (
  chainId: bigint | undefined,
  bridgeOutputToken: string | undefined,
  bridgeOutputAmount: bigint | undefined,
  swap: { [key: string]: AbiValue },
  executor: string,
  receiver: string,
  allowTokenWrapper: boolean
): Partial<ParsedBridgeCall> | undefined => {
  if (!bridgeOutputToken || bridgeOutputAmount === undefined || bridgeOutputAmount <= 0n) return undefined;
  const input = asString(swap.sendingAssetId), amount = asBigint(swap.fromAmount);
  const output = asString(swap.receivingAssetId), callTo = asString(swap.callTo), approval = asString(swap.approveTo);
  if (input !== bridgeOutputToken || isNative(input) || amount <= 0n || amount > bridgeOutputAmount) return undefined;
  const callData = asString(swap.callData);
  if (callTo === input && approval === executor && output === input && readSelector(callData) === '0xa9059cbb') {
    const transfer = decodeCall([{ name: 'to', kind: 'address' }, { name: 'amount', kind: 'uint' }], callData);
    if (asString(transfer.to) !== receiver || asBigint(transfer.amount) !== amount) return undefined;
    // Executor sends any remaining input to the same receiver after this transfer.
    return { receiver, outputToken: input, minOutputAmount: bridgeOutputAmount };
  }
  const chainKey = chainId?.toString() ?? '';
  const wrapper = allowTokenWrapper ? LIFI_TOKEN_WRAPPERS[chainKey] : undefined;
  const wrapped = allowTokenWrapper ? WRAPPED_NATIVE_TOKENS[chainKey] : undefined;
  if (wrapper && wrapped && callTo === wrapper && approval === wrapper &&
      input === wrapped && output === NATIVE_TOKEN && callData === '0x3ccfd60b') {
    // TokenWrapper.withdraw() unwraps Executor's entire wrapped balance 1:1 to native and returns it to Executor.
    return { receiver, outputToken: NATIVE_TOKEN, minOutputAmount: bridgeOutputAmount };
  }
  if (callTo !== ALLOWANCE_HOLDER || approval !== ALLOWANCE_HOLDER) return undefined;
  const result = readSettlerSwap(callData, chainId, executor);
  if (!result || result.inputToken !== input || result.inputAmount !== amount || result.outputToken !== output) return undefined;
  return { receiver, outputToken: output, minOutputAmount: result.minOutputAmount };
};

export const readLifiDestination = (
  parsed: ParsedBridgeCall, data: { [key: string]: AbiValue }
): Partial<ParsedBridgeCall> | undefined => {
  const receiver = accountFromBytes32(asString(data.recipient));
  if (parsed.destinationChainId !== 8453n ||
      accountFromBytes32(asString(data.dstCallReceiver)) !== BASE_OIF ||
      accountFromBytes32(asString(data.outputSettler)) !== BASE_OUTPUT_SETTLER ||
      asString(data.depositAndRefundAddress) !== receiver) return undefined;
  const swaps = asArray(data.dstCallSwapData);
  // No generic call is trusted merely because ReceiverOIF/Executor will forward it.
  if (swaps.length !== 1) return undefined;
  return resolveLifiExecutorSwap(
    parsed.destinationChainId,
    parsed.outputToken,
    parsed.minOutputAmount,
    asRecord(swaps[0]),
    BASE_EXECUTOR,
    receiver,
    false
  );
};

export const readLifiAcrossV4Message = (parsed: ParsedBridgeCall, message: string): ParsedBridgeCall => {
  const executor = LIFI_ACROSS_V4_EXECUTORS[parsed.destinationChainId?.toString() ?? ''];
  if (!executor) return parsed;
  const args = decodeParameters(acrossV4MessageParams, message);
  const swaps = asArray(args.swapData);
  const receiver = asString(args.receiver);
  parsed.diagnostics = {
    ...parsed.diagnostics,
    destinationCallCount: swaps.length,
    destinationSelectors: [...new Set(
      swaps
        .map((item) => calldataDiagnostics(asRecord(item).callData).selector)
        .filter((selector): selector is string => Boolean(selector))
    )].slice(0, 16),
  };
  // No generic swapData call is trusted merely because ReceiverAcrossV4/Executor forwards it.
  if (isZeroWord(receiver) || swaps.length !== 1) return parsed;
  const resolved = resolveLifiExecutorSwap(
    parsed.destinationChainId,
    parsed.bridgeOutputToken,
    parsed.bridgeOutputAmount,
    asRecord(swaps[0]),
    executor,
    receiver,
    true
  );
  if (resolved) {
    parsed.receiver = resolved.receiver;
    // ReceiverAcrossV4 catches Executor reverts and transfers bridgeOutputToken to the
    // same receiver; only claim outputToken/minOutputAmount when both outcomes match.
    if (resolved.outputToken === parsed.bridgeOutputToken &&
        resolved.minOutputAmount !== undefined &&
        parsed.bridgeOutputAmount !== undefined) {
      parsed.outputToken = resolved.outputToken;
      parsed.minOutputAmount = resolved.minOutputAmount < parsed.bridgeOutputAmount
        ? resolved.minOutputAmount
        : parsed.bridgeOutputAmount;
    }
  }
  return parsed;
};
