import type { OpenApiService } from '@rabby-wallet/rabby-api';
import type { BridgeErrorReporter } from './errors/index.js';
import type { BridgeCheck } from './calldata/types.js';
import type { BRIDGE_ENUM } from './consts.js';

export type DepositBridgeAggregatorId =
  | typeof BRIDGE_ENUM.RELAY
  | typeof BRIDGE_ENUM.ACROSS;

export interface BridgeValidationOptions {
  /** 接收报价过滤和 calldata 校验错误。 */
  onError?: BridgeErrorReporter;
}

export type BridgeValidationResult = {
  /** 最终放行结果，允许的未验证字段不影响此值。 */
  pass: boolean;
  routerPass: boolean;
  /** 字段校验结果；false 表示失败或未验证。 */
  fromPass: boolean;
  toPass: boolean;
  /** Socket 固定金库或 ClaimExecutor 路径可在此值为 false 时放行。 */
  receiverPass: boolean;
  /** 未与用户意图比较的字段，包括允许缺失的字段。 */
  unverifiedFields: string[];
  errors: BridgeCheck['errors'];
};

export interface BridgeQuoteListParams extends BridgeValidationOptions {
  userAddress: string;
  fromChainId: string;
  fromTokenId: string;
  fromTokenRawAmount: string;
  toChainId: string;
  toTokenId: string;
  slippage?: string;
  feeRate?: number;
}

export interface BridgeBuildTxParams extends Omit<BridgeQuoteListParams, 'feeRate'> {
  bridgeId: string;
  quoteKey?: string | Record<string, unknown>;
  /** 报价输出数量，原始整数单位，未扣滑点。 */
  toTokenRawAmount?: string;
}

export type BridgeApi = Pick<
  OpenApiService,
  'getBridgeQuoteListV2' | 'buildBridgeTx'
>;

export type BridgeTx = Awaited<ReturnType<BridgeApi['buildBridgeTx']>>;

export type BridgeQuoteListItem = Awaited<
  ReturnType<BridgeApi['getBridgeQuoteListV2']>
>[number];

export interface DepositBridgeQuote {
  bridge_id?: string;
  approve_contract_id?: string | null;
  to_token_raw_amount?: number | string;
  to_token_raw_amount_hex_str?: string;
  tx?: (Omit<BridgeTx, 'nonce'> & { nonce?: string; order_data?: unknown }) | null;
}

export interface DepositBridgeValidationParams extends BridgeValidationOptions {
  /** 发起用户地址（付款人与退款人校验基准）。 */
  userAddress: string;
  /** 目标收款人地址（Perps 为用户地址，Gas Account 为官方归集地址；未传时回退 userAddress）。 */
  receiverAddress?: string;
  fromChainId: string;
  fromTokenId: string;
  fromTokenRawAmount: string;
  toChainId: string;
  toTokenId: string;
  /** 小数滑点，默认 '0'。 */
  slippage?: string | number;
}
