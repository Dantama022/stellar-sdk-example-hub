# Soroban WASM Dominator Tree Analysis

## Overview
This tool analyzes the control-flow structure of Soroban WASM contracts by constructing control-flow graphs and calculating dominator relationships without executing the contract.

## Dominance Model
Dominance relationships reveal which basic blocks must be executed before reaching another block. The analysis identifies:

- **Immediate dominators**: The single block that dominates another without being dominated by any other block
- **Dominator depth**: Hierarchical distance from entry block
- **Loop headers**: Blocks that dominate loop bodies
- **Unreachable code**: Blocks with no control-flow paths

## Analysis Features
- **Control-flow graph construction**: Identifies basic blocks and control-flow edges
- **Dominator calculation**: Uses Lengauer-Tarjan algorithm for efficient computation
- **Metrics collection**: Tracks depth, coverage, and structural properties
- **Comparison mode**: Detects changes between WASM artifacts
- **Output formats**: JSON for programmatic use, DOT for visualization

## Limitations
- Does not handle dynamic control flow (e.g., indirect calls)
- Assumes static analysis of compiled WASM
- May produce false positives for complex control flow patterns

## WASM Semantic Fingerprints

The offline `wasm-fingerprint` command reports SHA-256 fingerprints for a
Soroban WASM artifact without instantiating or executing it:

```sh
npx ts-node src/wasm-fingerprint.ts contract.wasm
npx ts-node src/wasm-fingerprint.ts old.wasm new.wasm --json
```

The raw binary fingerprint hashes every input byte. The semantic module
fingerprint hashes the normalized WebAssembly module structure. The component
fingerprints separately cover:

- Types: function parameter and result types, in type-index order.
- Imports/exports: import names, kinds and descriptors in import order; exports
  and the start function.
- Code: defined function type references, locals and decoded instructions,
  including their immediates.
- Memory/table: imported and defined resource types, limits and element types.
- Globals: value type, mutability and initializer expressions.
- Data/element: segment mode, target, offset expression, element references and
  data bytes.
- Semantic custom sections: unknown custom sections are retained as opaque
  name-and-payload records. They are reported as `customSections` when changed.

Custom sections named `name`, `producers`, `sourceMappingURL`,
`external_debug_info`, `build_id`, or beginning with `.debug_` are classified as
non-semantic metadata and omitted from the semantic module fingerprint. Their
changes are tracked separately. Other custom sections are conservatively
treated as semantic because a toolchain or loader may interpret them.

Comparison reports `identical` for equal binaries, `metadata-only` when only
classified non-semantic custom metadata differs, `binary-only` when normalized
semantics match despite another byte-level encoding difference, and `semantic`
when one or more component fingerprints change. For semantic changes, the
report names the changed components. JSON mode returns all fingerprints and
the comparison report in a machine-readable object.

Normalization uses `@webassemblyjs/wasm-parser`: source locations, parser
metadata and textual numeric spellings are excluded, while decoded numeric
values normalize equivalent LEB128 encodings. Function/type/import/resource
index order and data/element segment order are retained where indices or
instantiation order can affect behavior. This is a structural fingerprint, not
a proof of behavioral equivalence: instruction sequences are not optimized or
proven equivalent, floating-point NaN payloads may be canonicalized by the
parser, and unsupported WebAssembly proposals or instructions are rejected.
The repository currently includes the following runnable examples:

1. **`01-create-account`**: Keypair generation and Testnet funding through Friendbot.
2. **`02-payment`**: Building, signing, and submitting simple native XLM payments.
3. **`03-create-trustline`**: Setting up trustlines to receive non-native assets.
4. **`04-multisig`**: Multi-signature setup, changing thresholds, and gathering signatures.
5. **`05-soroban-invoke`**: Simulating and invoking smart contract methods.
6. **`07-claimable-balances`**: Creating a claimable balance and claiming it with predicates.
7. **`08-liquidity-pools`**: Liquidity pool identification, trustline setup, deposit, and withdrawal.
8. **`09-fee-bump`**: Wrapping a signed transaction in a sponsor-paid fee-bump transaction.
9. **`10-soroban-events`**: Subscribing to and decoding Soroban contract event streams.
10. **`11-sponsored-reserves`**: Demonstrating the sponsorship lifecycle with sponsored reserves and verification.
11. **`12-asset-issuance`**: Issuing a custom asset and locking the issuer account weight to zero.
12. **`13-soroban-deploy`**: Uploading and deploying a Soroban WASM smart contract.
13. **`14-time-locked-escrow`**: Demonstrating a transaction that is valid only within a defined time window.
14. **`15-account-merge`**: Merging an account into a destination account to recover its minimum reserve.
15. **`16-batched-operations`**: Bundling multiple payment operations into one atomic transaction.
16. **`17-offline-signing`**: Building unsigned transaction XDR, signing it offline, and verifying it.
17. **`18-soroban-errors`**: Intentionally triggering and parsing Soroban RPC and simulation errors.
18. **`189-soroban-transaction-polling`**: Polling Soroban transaction status with bounded exponential backoff, retries, timeout, and cancellation.
19. **`19-horizon-streaming`**: Subscribing to live Horizon Testnet payment events through Server-Sent Events.
20. **`20-sep10-authentication`**: SEP-10 challenge generation, signing, verification, and JWT issuance.
21. **`21-sep24-deposit-withdrawal`**: Running SEP-24 interactive deposit and withdrawal against a Testnet anchor.
22. **`22-advanced-multisig`**: Managing weighted signers, threshold tiers, signer rotation, and insufficient-signature failures.
23. **`22-manage-buy-offer`**: Creating, modifying, and deleting buy offers on the Stellar SDEX with `manageBuyOffer`.
24. **`23-soroban-upgrade`**: Deploying a Soroban contract, uploading upgraded WASM, executing an upgrade, and verifying persisted state.
25. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
26. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
27. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
28. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
29. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
30. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
31. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
32. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
33. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
34. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
35. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
36. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
37. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
38. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
39. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
40. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
41. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
42. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
43. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
44. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
45. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
46. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
47. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
48. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
49. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
50. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
51. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
52. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
53. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
54. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
55. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
56. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
57. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
58. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
59. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
60. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
61. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
62. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
63. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
64. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
65. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
66. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
67. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
68. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
69. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
70. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
71. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
72. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
73. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
74. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
75. **`148-result-code-decoder`**: Retrieving a transaction from Horizon and decoding transaction and operation result codes into categorized diagnostics, explanations, and troubleshooting suggestions.
76. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
77. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
78. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
79. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
80. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
81. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
82. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
83. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
84. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
85. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
86. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
87. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
88. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
89. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
90. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
91. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
92. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
93. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
94. **`62-payment-history`**: Retrieving recent account payment records, identifying incoming and outgoing transfers, and displaying amounts, assets, counterparties, ledgers, timestamps, and transaction hashes.
95. **`63-asset-discovery`**: Browsing Horizon asset records, filtering by asset code, distinguishing issuers, and displaying holder, balance, claimable-balance, liquidity-pool, and contract statistics.
96. **`64-liquidity-pool-inspection`**: Browsing available liquidity pools or inspecting a pool ID, including reserve assets, balances, pool shares, fees, and participating accounts.
97. **`65-offer-book-inspection`**: Inspecting active Stellar offers with selling and buying asset filters, seller details, prices, amounts, ledger references, and market summary statistics.
98. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
99. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
100. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
101. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signer hints, and XDR serialization round-trips.
102. **`150-mixed-operation-transaction`**: Building and inspecting one atomic transaction containing payment, Manage Data, and bump-sequence operations with operation-specific sources.
103. **`151-fee-bump-wrapping`**: Wrapping a base64 transaction envelope in a fee-bump, validating preserved inner fields and signatures, and inspecting the outer envelope.
104. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
105. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
106. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
107. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
108. **`100-authorization-entry-inspection`**: Decoding a `SorobanAuthorizationEntry` — distinguishing source-account from address credentials, walking the invocation tree including sub-invocations, decoding arguments, and reading the nonce and signature expiration ledger.
109. **`101-simulation-result-analysis`**: Interpreting every part of a `simulateTransaction` response — classifying success, error and restore-required outcomes, reading the resource budget and ledger footprint, decoding the return value, and decoding diagnostic events.
110. **`181-soroban-footprint-comparison`**: Comparing Soroban ledger footprints across multiple invocation variants, distinguishing read-only from read-write entries, spotting shared and divergent keys, flagging access-mode changes, and identifying the invocation with the smaller footprint.
111. **`102-contract-storage-inspection`**: Probing contract storage keys across persistent and temporary durability, displaying raw `ScVal` XDR alongside decoded values, and handling missing keys and decoding failures without aborting the sweep.
112. **`103-storage-ttl-management`**: Reading a storage entry's `liveUntilLedgerSeq`, classifying how much life it has left, and building, simulating and submitting an `ExtendFootprintTTL` transaction — plus when to restore an archived entry instead.
113. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
114. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
115. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
116. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
117. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
118. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
119. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
120. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
121. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
122. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
123. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
124. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
125. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
126. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
127. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
128. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
129. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
130. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
131. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
132. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
133. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
134. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
135. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
136. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
137. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
138. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
139. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
140. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
141. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
142. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
143. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
144. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
145. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
146. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
147. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
148. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
149. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
150. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
151. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
152. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
153. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
154. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
155. **`190-soroban-transaction-event-monitor`**: Monitoring a submitted Soroban transaction by polling for its terminal state, extracting and decoding emitted contract events and diagnostic events, grouping them by contract and event type, and preserving raw XDR alongside decoded values.
156. **`191-soroban-contract-deployment-inspection`**: Inspecting a deployed Soroban contract by verifying its existence on the network, retrieving instance and code ledger entries, extracting TTL, last-modified ledger, and code hash, classifying the contract as active, expiring soon, or expired, and producing a read-only deployment verification report.
157. **`192-soroban-contract-code-inspection`**: Inspecting Soroban contract code metadata, extracting the deployed code identifier, retrieving TTL and ledger information, and optionally comparing a supplied WASM hash against the on-chain code identifier.
158. **`244-wasm-memory` / `wasm-memory`**: Offline WebAssembly memory and table analysis for Soroban contract artifacts, including imported and locally defined resources, limits, aggregate statistics, and artifact comparisons.
159. **`245-wasm-custom-sections` / `wasm-custom-sections`**: Offline custom-section inspection with deterministic payload hashes, grouped metadata, total custom-section size, largest-section reporting, and artifact comparisons.
160. **`246-wasm-globals` / `wasm-globals`**: Offline global definition analysis covering imported and locally defined globals, value types, mutability, initialization expressions, aggregate statistics, and artifact comparisons.
161. **`247-wasm-instructions` / `wasm-instructions`**: Offline code-section instruction statistics covering function body sizes, instruction frequencies, category summaries, largest functions, and artifact comparisons.
162. **`280-wasm-side-effects` / `wasm-side-effects`**: Offline WASM function side-effect analysis classifying every function as `pure`, `read-only`, `state-mutating`, `externally-dependent`, `effectful`, or `unknown` using conservative static rules, with transitive propagation through the call graph, per-function evidence, JSON/CSV/DOT output, and two-artifact comparison mode.
162. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
163. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
164. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
165. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
166. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
167. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
168. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
169. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
170. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
171. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
172. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
173. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
174. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
175. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
176. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
177. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
178. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
179. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
180. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
181. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
182. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
183. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
184. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
185. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
186. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
187. **`140-account-reserve-analysis`**: Inspecting an account's total XLM balance, reserve requirements, subentries, liabilities, sponsorship relationships, and estimated spendable XLM.
188. **`141-sequence-number-management`**: Retrieving on-ledger sequence numbers, allocating sequences locally for multiple pending transactions, detecting stale sequences, and refreshing from Horizon.
189. **`142-batch-transaction-construction`**: Constructing, inspecting, and optionally submitting a batch of independent transactions from one account with correctly ordered sequential sequence numbers.
190. **`143-transaction-time-bounds`**: Constructing transactions with time bounds, evaluating validity status (not-yet-valid, valid, expired), observing txTOO_EARLY and txTOO_LATE rejections, and detecting invalid ranges.
191. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
192. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
193. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
194. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signatures, signer hints, and XDR serialization round-trips.
195. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
196. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
197. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
198. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
199. **`82-transaction-time-bounds`**: Building, simulating, signing, and submitting a Soroban contract invocation with custom time bounds, demonstrating expired and invalid time-bounds handling, and explaining best practices for choosing validity windows.
200. **`80-offline-transaction-workflow`**: Building an unsigned transaction, serializing it to XDR, signing it in a simulated offline (air-gapped) environment, gracefully handling corrupted XDR, and reconstructing and submitting the signed transaction.
201. **`104-contract-restoration`**: Detecting archived Soroban contract ledger entries, building and simulating a `RestoreFootprint` transaction, submitting restoration when required, and verifying the contract becomes accessible again — with guidance on TTL extension versus restoration.
202. **`106-scval-serialization`**: Converting JavaScript values to Soroban ScVal objects and back with reusable helpers, displaying raw XDR, and explaining common serialization pitfalls.
203. **`105-contract-event-decoding`**: Retrieving Soroban contract events and decoding indexed topics and data payloads into human-readable values, with raw base64 XDR shown alongside decoded output.
204. **`107-contract-spec-introspection`**: Retrieving on-chain WASM, parsing Soroban ScSpec metadata, and displaying functions, arguments, return types, user-defined types, and documentation with dynamic function selection.
205. **`108-dynamic-contract-invocation`**: Discovering contract methods from runtime ScSpec metadata, encoding JavaScript arguments into the required `ScVal` types, simulating a dynamically constructed invocation, and decoding its return value.
206. **`109-soroban-transaction-preparation`**: Building and simulating a Soroban invocation, extracting resource limits, fees, footprint and authorization data, applying the simulation result, and inspecting the prepared unsigned transaction XDR.
207. **`110-soroban-transaction-submission`**: Preparing, signing and submitting a Soroban transaction, polling pending status until a terminal result, and displaying the hash, ledger, return value, resource allocation, fees and events.
208. **`111-soroban-transaction-error-diagnosis`**: Retrieving failed Soroban transactions, decoding transaction and diagnostic XDR, identifying failed invocations, classifying failure categories, and displaying actionable troubleshooting guidance.
209. **`188-soroban-transaction-inspection`**: Querying a Soroban transaction by hash, classifying its status, decoding the result/return value and diagnostics, and producing a structured read-only inspection report with polling and JSON output support.
210. **`81-transaction-preflight`**: Running the full Soroban preflight workflow — simulating an invocation, extracting the footprint/authorization/resource-fee data, assembling, signing, submitting, and confirming the final transaction.
211. **`83-multi-contract-transaction`**: Composing a single orchestrator contract invocation that touches multiple downstream contracts, simulating and submitting it, and explaining atomicity and execution order across contracts within one Soroban host invocation.
212. **`93-trustline-management`**: Creating, inspecting, updating, and removing asset trustlines — demonstrating changeTrust operations, trust limit configuration, authorization status inspection, and the 0.5 XLM reserve cost of each subentry.
213. **`92-account-payment-stream`**: Subscribing to a Horizon account payment stream, displaying incoming and outgoing payments in real time, handling stream errors with automatic reconnection, and explaining when streaming should be preferred over polling.
214. **`126-claimable-balance-management`**: Discovering, inspecting, filtering, and claiming eligible Stellar claimable balances end-to-end.
215. **`128-account-authorization-flags`**: Inspecting and managing issuer authorization flags, with both allowTrust and setTrustLineFlags authorization workflows.
216. **`130-sponsored-reserve-management`**: Sponsoring a trustline and a data entry, inspecting reserve responsibility, and revoking one entry's sponsorship.
217. **`131-path-payment-route-inspection`**: Discovering and ranking strict-receive path payment routes without submitting a payment.
218. **`139-account-offer-inspection`**: Inspect an account's open SDEX offers, grouped by trading pair with summary statistics.
219. **`138-account-merge-preflight`**: Inspect a Stellar account to determine merge readiness and identify blocking ledger states.
220. **`132-fee-bump-inspection`**: Decode and inspect fee-bump and normal transaction envelopes offline.
221. **`136-transaction-fee-estimation`**: Estimate minimum transaction fees using Horizon network fee statistics across operation sizes.
222. **`120-transaction-lifecycle-monitor`**: Monitor a Horizon transaction until confirmation, failure, timeout, or temporary rate limiting, with ledger, fee, operation-count, and result information.
223. **`121-account-history-pagination`**: Traverse an account's Horizon operation history page by page with configurable page size, record limits, operation filtering, cursor-safe traversal, and duplicate prevention.
224. **`122-order-book-inspection`**: Inspect a Stellar trading pair's bids, asks, best prices, spread, midpoint, configurable depth, and summarized liquidity.
225. **`123-trade-history-analysis`**: Retrieve historical trades for a Stellar pair, filter by time, and calculate high, low, average price, traded volume, and trade count.
226. **`124-liquidity-pool-inspection`**: Retrieve and analyze an existing Stellar liquidity pool, its reserves, shares, and fees.
227. **`125-liquidity-pool-simulation`**: Simulate deposit and withdrawal operations on a liquidity pool to estimate share and asset changes.
228. **`127-trustline-management`**: Inspect, create, update, and remove asset trustlines for a Stellar account.
229. **`129-asset-clawback`**: Verify clawback configurations and simulate/execute asset recovery operations.
230. **`133-transaction-signature-verification`**: Decode a Stellar transaction envelope, extract signer hints, and cryptographically verify signatures against candidate public keys offline.
231. **`134-multisignature-threshold-inspection`**: Inspect an account's multisignature configuration (signers, weights, thresholds) and determine if a given transaction holds sufficient authorization.
232. **`135-transaction-preflight-validation`**: Run local and network-dependent preflight validation checks (sequence, fees, time bounds, signatures) on a transaction envelope prior to submission.
233. **`137-dynamic-fee-selection`**: Query Horizon fee statistics and dynamically calculate a transaction fee based on strategies like median, high priority, or custom multipliers, with safety caps.
234. **`157-horizon-pagination`**: Reusable pagination across Horizon transactions, operations, and payments with duplicate prevention, early termination, timeouts, and metrics.
235. **`158-resilient-horizon-streaming`**: Resilient Horizon streaming with cursor resume, duplicate/malformed event handling, exponential backoff reconnects, and stream statistics.
236. **`159-horizon-stream-filtering`**: Client-side AND/OR filtering pipeline for Horizon operation streams covering account, asset, operation type, success status, and amount ranges.
237. **`160-horizon-retry-rate-limit`**: Retry wrapper for transient Horizon failures and 429 rate limits with Retry-After parsing, exponential backoff, and request diagnostics.
238. **`177-soroban-event-decoding`**: Retrieve, filter, decode, and display Soroban contract events with topic and payload decoding, supporting configurable ledger ranges and event-type filtering.
239. **`178-soroban-contract-storage`**: Inspect Soroban contract storage entries across instance, persistent, and temporary durability tiers with decoded keys, values, and TTL information.
240. **`179-soroban-footprint-inspection`**: Extract and analyze the Soroban ledger footprint from a transaction simulation or envelope, distinguishing read-only from read-write entries and detecting duplicates.
241. **`180-soroban-resource-analysis`**: Analyze Soroban resource usage from simulation results with CPU instructions, memory, ledger read/write metrics, utilization percentages, and near-limit detection.
242. **`193-soroban-contract-interface`**: Inspecting deployed Soroban contract interfaces, exported functions, argument/return types, user-defined structs/enums/unions, and generating example call signatures.
243. **`194-soroban-contract-client-generator`**: Generating strongly typed TypeScript contract client wrappers, type definitions, method signatures, and ScVal conversion helpers from a Soroban contract specification.
244. **`195-soroban-interface-compatibility`**: Comparing two Soroban contract specifications to detect additions, removals, parameter/type changes, and classify breaking vs compatible modifications.
245. **`196-soroban-authorization-preparation`**: Preparing, inspecting, decoding, and round-trip verifying Soroban authorization entries and invocation trees without requesting secret keys or signing.
246. **`173-transaction-fee-estimation`**: Retrieving network fee information and comparing economy, standard, and priority fee strategies including fee-bump fees.
247. **`174-transaction-preflight-validation`**: Validating transaction structure, fee, sequence number, time bounds, and memo before signing, without ever submitting.
248. **`175-transaction-result-analysis`**: Decoding transaction and operation result codes into a structured diagnostic report with remediation hints.
249. **`176-soroban-contract-invocation`**: Preparing a Soroban contract invocation transaction with encoded ScVal arguments, envelope XDR, and transaction hash.
250. **`197-state-lifecycle`**: Offline Soroban contract-data entry lifecycle analysis: compare two or more ordered state snapshots, match entries by stable ledger-key identifiers, detect first-observed, persisting, modified, removed, and reappearing entries, track value, durability, lastModifiedLedgerSeq, and TTL changes, distinguish TTL increases and decreases, filter by contract ID, durability, or lifecycle transition type, and output JSON or human-readable reports.

251. **`116-soroban-token-contract`**: Inspect Soroban token metadata, balances, allowances, and optional total supply; construct and simulate a token transfer; and decode returned `ScVal` values.
252. **`117-soroban-auth-tree`**: Simulate Soroban authorization requirements and display readable root and nested invocation trees with signer, contract, function, argument, and signature information.
253. **`118-ledger-footprint-analysis`**: Simulate and compare Soroban ledger footprints, distinguish read-only and read-write entries, decode ledger keys, identify storage types, and display raw XDR.
254. **`119-soroban-resource-fee-analysis`**: Simulate and compare Soroban CPU, memory, ledger I/O, transaction resource limits, resource fees, inclusion fees, and total estimated transaction cost.
255. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences.
256. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema.
257. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema.
258. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline.

- **`217-state-summary`**: Summarize captured Soroban contract state offline, including entry types, durability, ScVal types, TTL statistics, ledger ranges, and decode warnings.
- **`218-state-key`**: Query captured Soroban contract state by encoded or decoded key and inspect decoded value, durability, TTL, and optional raw XDR.
- **`219-state-search`**: Search decoded Soroban state values recursively across strings, symbols, addresses, integers, booleans, bytes, vectors, and maps.
- **`220-state-types`**: Analyze top-level and nested Soroban ScVal type usage, percentages, maximum nesting depth, and undecodable values.

259. **`209-watch-events`**: Periodically monitors Soroban RPC for new contract events, decodes them in real-time, and avoids duplicate processing across polling cycles.
260. **`210-replay-events`**: Retrieves, decodes, and exports a chronological stream of Soroban events over a specific ledger range with JSON export support.
261. **`211-event-analytics`**: Analyzes historical Soroban event datasets to calculate aggregate usage statistics, top topics, and participating contract distributions.
262. **`212-event-validate`**: Verifies historical Soroban event payloads and structures against a provided schema, detailing missing fields, unexpected fields, and type mismatches.
263. **`224-state-deps`**: Offline state-dependency analysis tool that extracts observable references from a Soroban snapshot and builds an in-memory dependency graph.
264. **`201-scval`**: Interactive `ScVal` playground for encoding JSON to ScVal XDR and decoding base64 XDR back to human-readable JSON formats.
265. **`202-scval-validate`**: Validation checker verifying primitive and composite inputs structurally match an expected Soroban ScVal contract schema.
266. **`203-contract-args`**: Contract argument schema inspector to list callable functions, types, and generate example payload JSONs without modifying ledger state.
267. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences.
268. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema.
269. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema.
270. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline.
271. **`204-contract-template`**: Resolves a contract function's expected parameters and generates a reusable TypeScript invocation template and JSON argument placeholders.
272. **`205-build-args`**: Validates supplied JSON arguments against an expected interface and encodes them into the `ScVal[]` array required for invocation.
273. **`206-decode-return`**: Decodes a base64-encoded `ScVal` return value from a simulation or transaction result into human-readable JavaScript objects.
274. **`207-decode-event`**: Parses raw Soroban event JSON, independently decoding its indexed topics and event data payload into readable formats.

Analyze Soroban contract-data entry lifecycle across two ordered snapshots:

```bash
npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Analyze across three or more snapshots and emit JSON:

```bash
npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json snapshot-003.json
JSON_OUTPUT=true npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json snapshot-003.json
```

Filter by contract ID, durability, or lifecycle transition type:

```bash
CONTRACT_ID_FILTER=CCONTRACTID... DURABILITY_FILTER=persistent TRANSITION_FILTER=modified \
  npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Enable snapshot ordering validation (requires `ledger` metadata in each snapshot file):

```bash
VALIDATE_SNAPSHOT_ORDER=true npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Each snapshot file is a JSON array of entry objects, or an object with an optional `ledger` field and an `entries` array:

```json
{
  "ledger": 12500,
  "entries": [
    {
      "ledgerKey": "AAAAAA==",
      "contractId": "CCONTRACT...",
      "durability": "persistent",
      "lastModifiedLedgerSeq": 12345,
      "liveUntilLedgerSeq": 12999,
      "valueXdr": "AAAAB...",
      "valueDecoded": "counter=42"
    }
  ]
}
```

The analysis is completely offline. It matches entries across snapshots using stable `ledgerKey` identifiers and reports first-observed, persisting, modified, removed, and reappearing entries together with TTL increases, decreases, and unchanged TTLs. Raw `valueXdr` is preserved for all value changes. Partially decoded entries do not terminate the analysis. Results are deterministic for identical input snapshots.

## Account security examples

[459–462 · Account posture, recovery, incident response and evidence](examples/account-security.md)
runs offline with synthetic account and history fixtures.

## Offline WASM and State Analysis

Inspect a contract WASM binary's section sizes, percentages, and resource aggregates; optionally compare section growth:

```bash
stellar-api-inspector wasm-footprint contract.wasm
stellar-api-inspector wasm-footprint old.wasm new.wasm --json
```

Compare imported and exported interfaces, or list dependencies grouped by importing module. Both commands read the binaries offline and do not execute them:

```bash
stellar-api-inspector wasm-compat old.wasm new.wasm --json
stellar-api-inspector wasm-deps contract.wasm
stellar-api-inspector wasm-deps old.wasm new.wasm --json
```

Inspect standard WASM `producers` custom-section metadata and correlate it with basic module structure. The command runs fully offline, reads bytes and section metadata only, and never executes contract instructions:

```bash
stellar-api-inspector wasm-provenance contract.wasm
stellar-api-inspector wasm-provenance old.wasm new.wasm --json
```

The normalized report preserves producer order and records each producer field, name, version, and inferred category (language, compiler, linker, binary tool, or other). JSON output also includes the raw producer-section payload as base64. Comparison reports additions, removals, version/category changes, unchanged fingerprints, and whether the available metadata supports calling the producer chains materially different.

Producer metadata is optional and producer-reported; it may be absent, malformed, or omit build steps. Category inference is heuristic, and a missing language or compiler record is not inferred from other fields. A matching fingerprint means the parsed producer records match in order, not that the complete build environments or generated modules are identical. The report also includes the WASM version, function/import/export counts, code-section byte size, and custom-section names.

The `wasm-features` command scans module sections, types, imports, resource declarations, data and element segments, and decoded instructions to report bulk memory, reference types, table instructions and multiplicity, memory64, shared and multiple memories, SIMD, atomics, exception constructs, typed function references, indirect calls, tail calls, memory initialization, and element initialization. It records section/function locations, occurrence counts, and the number and indices of distinct functions using each feature. Comparison mode reports introduced and removed features, changed occurrence counts, and functions newly or no longer using each feature. Use `--json` for the normalized profile and comparison data:

```bash
stellar-api-inspector wasm-features contract.wasm
stellar-api-inspector wasm-features old.wasm new.wasm --json
# Alternatively: npx ts-node src/wasm-features.ts contract.wasm --json
```

Analysis is offline and never instantiates or executes WASM. A detected feature is not a statement about runtime support. Features with no observed evidence are `not-detected` only when relevant metadata was decoded; unknown sections or undecodable instructions can make the affected result `could-not-be-determined`. Unknown instruction encodings stop scanning only the remainder of their function, and make otherwise-unobserved instruction-derived features indeterminate. Custom sections are listed but treated as opaque. This profile is limited to recognized section layouts and instruction immediate encodings; it is not a validator or a complete implementation of every WebAssembly proposal.

Build an offline state transition matrix from two or more ordered snapshot files. Optional filters select a contract, transition type, or minimum frequency:

```bash
stellar-api-inspector state-transitions snapshot-001.json snapshot-002.json snapshot-003.json
stellar-api-inspector state-transitions snapshot-001.json snapshot-002.json --contract CCONTRACT... --type reappeared --min-frequency 2 --json
```

## Installation

Ensure you have [Node.js](https://nodejs.org/) version 18.0.0 or later installed.

Clone the repository and install its dependencies:

```bash
git clone https://github.com/your-org/stellar-sdk-example-hub.git
cd stellar-sdk-example-hub
npm install
```

## Running Examples

[Stellar audits 455–458](examples/transactions/stellar-audits.md) demonstrates fee bumps,
operation results, proposed signer changes and policy drift in one offline walkthrough.

The repository includes a central runner for selecting and executing examples.

### Interactive Mode

Run the interactive runner:

```bash
npm run dev
```

Select an example with the arrow keys, provide any requested parameters, and confirm execution.

The transaction-detail inspection example prompts for a transaction hash. Leaving the prompt blank causes it to inspect the latest transaction returned by the connected Horizon server.

### Direct Run

Run a specific example by passing its catalog name:

```bash
npm run run-example 01-create-account
```

Audit account signer weights and threshold feasibility without signing or submitting a transaction:

```bash
npm run run-example -- 260-signer-recovery-readiness-audit <account-id>
```

The report checks configured signer-weight totals against low, medium, and high thresholds. It
cannot verify that signing keys are available or controlled, so threshold feasibility is not a
guarantee that the account can be recovered.

Preflight a Soroban contract upgrade (WASM validation, contract-specific entry point and authorizer, simulation; never submitted):

```bash
CONTRACT_ID=C... REPLACEMENT_WASM=./target/new.wasm SOURCE_ACCOUNT=G... npm run run-example -- 264-contract-upgrade-preflight
```

See [examples/soroban/contract-upgrade-preflight.md](examples/soroban/contract-upgrade-preflight.md).

Analyze current fee conditions and prepare an unsigned payment transaction without submitting it:

```bash
npm run run-example -- 259-transaction-fee-bid-analysis
```

Configure the fee strategy, operation count, and total-fee ceiling with `FEE_STRATEGY`,
`OPERATION_COUNT`, and `MAX_TOTAL_FEE`. Fee statistics are compared with Horizon's latest ledger;
stale statistics or estimates above the configured ceiling are rejected. Submission is disabled by
default. To opt in, set `SUBMIT_TRANSACTION=true` and provide the source account's `SECRET_KEY`.

Poll a Soroban transaction until it succeeds or fails:

```bash
npm run run-example -- 189-soroban-transaction-polling <transaction-hash>
```

Set `SOROBAN_RPC_URL`, `TRANSACTION_HASH`, and optionally `POLL_INTERVAL_MS`, `POLL_BACKOFF_MULTIPLIER`, `POLL_MAX_INTERVAL_MS`, `POLL_TIMEOUT_MS`, `POLL_RPC_RETRIES`, or `JSON_OUTPUT=true` to configure the workflow.

Run the account-threshold configuration example:

```bash
npm run run-example 39-account-thresholds
```

Run the sponsored reserve inspection example:

```bash
npm run run-example 41-sponsored-reserve-inspection
```

Run the account sequence-number management example:

```bash
npm run run-example 42-account-sequence-numbers
```

Inspect the latest transaction returned by Horizon:

```bash
npm run run-example 46-transaction-detail-inspection
```

Inspect Horizon effects for the latest transaction:

```bash
npm run run-example 45-horizon-effects
```

Decode transaction and operation result codes for a transaction hash:

```bash
npm run run-example -- 148-result-code-decoder <transaction-hash>
```

Print the same diagnostic report as JSON:

```bash
npm run run-example -- 148-result-code-decoder <transaction-hash> --json
```

The hash can also be supplied through `TRANSACTION_HASH`, the Horizon endpoint through `HORIZON_URL`, and JSON output through `JSON_OUTPUT=true`. Unknown result codes remain visible in the report with a generic explanation and protocol-documentation guidance.

Build and inspect a mixed-operation transaction in dry-run mode:

```bash
npm run run-example -- 150-mixed-operation-transaction <source-account>
```

The example loads the source account from Horizon, validates the serialized envelope locally, and does not submit it. Use `--json` for structured output. `SOURCE_ACCOUNT`, `HORIZON_URL`, `DRY_RUN`, and `JSON_OUTPUT` can also configure the run; submission is intentionally disabled because the generated operation-specific accounts are demonstration identities.

Wrap and validate a base64 inner transaction envelope as a fee bump:

```bash
npm run run-example -- 151-fee-bump-wrapping <inner-envelope-xdr> <fee-source-account> 500 --json
```

The example loads the fee-source account from Horizon, compares the inner source, sequence, operations, memo, time bounds, hash, and signatures before and after wrapping, and keeps submission disabled. Set `INNER_ENVELOPE_XDR`, `FEE_SOURCE_ACCOUNT`, `FEE_BUMP_BASE_FEE`, `HORIZON_URL`, and `JSON_OUTPUT` instead of passing arguments. Set `FEE_SOURCE_SECRET` only when demonstrating outer fee-bump signing; the secret is never printed.

Run account data entry management (create, update, remove):

```bash
npm run run-example 47-account-data-entries
```

Inspect decoded account data entries and Manage Data state:

```bash
npm run run-example 89-account-data-inspection
```

Query and inspect claimable balances with claimant-based Horizon filtering:

```bash
npm run run-example 88-claimable-balance-inspection
```

Run asset authorization flag and trustline authorization workflow:

```bash
npm run run-example 48-asset-authorization-flags
```

Inspect claimable balances and claimant predicates:

```bash
npm run run-example 49-claimable-balance-inspection
```

Inspect account data entries and decoded base64 values:

```bash
npm run run-example 89-account-data-inspection
```

Query and inspect claimable balances with claimant-based Horizon filtering:

```bash
npm run run-example 88-claimable-balance-inspection
```

Inspect every effect produced by a closed ledger:

```bash
npm run run-example 66-ledger-effects
```

Inspect a specific ledger and raise the result limit by passing them as additional command-line arguments:

```bash
npm run run-example -- 66-ledger-effects <ledger-sequence> 100
```

The same values can be supplied through the `LEDGER_SEQUENCE` and `EFFECT_LIMIT` environment variables, and the Horizon endpoint through `HORIZON_URL` (defaulting to `https://horizon-testnet.stellar.org`). Leaving the ledger sequence blank inspects the latest closed ledger, so the example runs without any setup.

This example is read-only. It prints the ledger header (close time, transaction counts, operation count), then every effect with its type, affected account, and ledger sequence, followed by a breakdown grouped by effect type and by category (account balances, trustlines, DEX activity, claimable balances, liquidity pools, sponsorship, smart contracts) and summary statistics: distinct effect types, accounts touched, operations and transactions involved, and effects per operation.

Effect records do not carry a ledger field of their own. The ledger sequence, the transaction's position within that ledger, and the operation's position within that transaction are all decoded from the effect ID, which is the operation's TOID (`ledgerSequence << 32 | transactionOrder << 12 | operationIndex`) followed by the effect index.

Ledger effects differ from transaction effects and account effects in scope, not in record shape. Ledger effects cover every transaction in one closed ledger — a complete, bounded slice of history that will never change. Transaction effects (`45-horizon-effects`) cover one submission across its operations, which is what you want after submitting. Account effects cover one participant across all of history, spanning many ledgers and growing as the account stays active. The same `account_credited` record, with the same ID, can be returned by all three endpoints.

Invalid ledger sequences are rejected before any request is made, and a ledger that Horizon does not have — not yet closed, never ingested, or pruned — is reported with the latest available sequence rather than as an opaque 404. A ledger that closed with no transactions, or whose transactions all failed, is reported as an empty result with an explanation rather than as an error.

Inspect the events emitted by a Soroban smart contract:

```bash
npm run run-example 67-soroban-contract-events
```

Query a specific contract, ledger range, and result limit by passing them as additional command-line arguments:

```bash
npm run run-example -- 67-soroban-contract-events <contract-id> <start-ledger> <end-ledger> 25
```

The same values can be supplied through the `CONTRACT_ID`, `START_LEDGER`, `END_LEDGER`, `EVENT_LIMIT`, and `EVENT_TYPE` environment variables, and the RPC endpoint through `SOROBAN_RPC_URL` (defaulting to `https://soroban-testnet.stellar.org`). Leaving the contract ID blank makes the example discover a recently active contract on the connected network, so it runs without any setup. Leaving the ledger range blank scans roughly the last 24 hours of ledgers.

This example is read-only. For each event it prints the emitting contract, the ledger sequence and close time, the transaction hash, every indexed topic with its XDR type (`scvSymbol`, `scvAddress`, `scvI128`, …), and the decoded data payload. It also aggregates the results by event name and event type, and flags events emitted by a sub-call that later failed.

Contract events are **not** Horizon events. Horizon operations and effects are derived from protocol-defined changes to classic ledger state and are retained for the instance's full history; Soroban contract events are application-defined values the contract author chose to publish, live in transaction meta rather than ledger state, and are retained by Soroban RPC only for a rolling window (commonly around 24 hours). Because of that window, activity older than the retention period cannot be recovered by widening the ledger range — long-term event history has to be ingested as it happens. Queries that predate the window are narrowed automatically, and a contract with no events in range is reported as an empty result rather than an error.

To generate events of your own, deploy a contract with `13-soroban-deploy` and invoke it with `05-soroban-invoke`, then pass the resulting contract ID to this example. Example `10-soroban-events` covers the same RPC method in a shorter, minimal form.
Discover an asset issuer and trustline/holder counts:

```bash
npm run run-example 50-asset-issuer-discovery
```

Look up a specific issued asset by code and issuer:

```bash
npm run run-example -- 50-asset-issuer-discovery <asset-code> <issuer-account-id>
```

An issued asset is uniquely identified by `asset_code` + `asset_issuer` — the code alone is not unique. Leaving both blank makes the example discover a recently indexed asset on the connected network. Unknown or unindexed assets are reported as an empty result rather than a crash.

Reconstruct a simple native XLM balance history from recent effects:

```bash
npm run run-example 52-account-balance-history
```

Inspect balance history for a specific account with a custom effect window:

```bash
npm run run-example -- 52-account-balance-history <account-id> 50
```

This example reconstructs chronological native XLM balance changes from `account_credited`, `account_debited`, and `account_created` effects. It is educational rather than a production ledger: history outside the retrieved window is inferred, and failed transactions produce no effects. The account ID and limit can also be supplied through `ACCOUNT_ID` and `HISTORY_LIMIT`.

Inspect a Horizon ledger (latest when no sequence is given):

```bash
npm run run-example 53-ledger-inspection
```

Inspect a specific ledger sequence:

```bash
npm run run-example -- 53-ledger-inspection <ledger-sequence>
```

The ledger example displays sequence, close time, hash / previous hash, transaction and operation counts, protocol version, and base fee / reserve. Unavailable sequences (future or outside history retention) produce a clear error. The sequence can also be supplied through `LEDGER_SEQUENCE`.

Audit the account-level flags of a recently active account:

```bash
npm run run-example 56-account-flags-inspection
```

Audit a specific account by passing its ID as an additional command-line argument:

```bash
npm run run-example -- 56-account-flags-inspection <account-id>
```

This example is read-only. It explains each flag, reconstructs the raw flag bitmask, reports the master key weight, and highlights restrictive configurations such as `AUTH_IMMUTABLE` or a disabled master key. Accounts with no flags set are reported as using default, permissionless behaviour. The account ID can also be supplied through the `ACCOUNT_ID` environment variable.

Summarize recent SDEX trades for a recently traded asset pair:

```bash
npm run run-example 55-trade-history
```

Summarize trades for a specific pair by passing the base asset, counter asset, and result limit as additional command-line arguments:

```bash
npm run run-example -- 55-trade-history native USDC:<issuer-account-id> 25
```

Each side of the pair is given as `native` (or `XLM`) for the native asset, or as `CODE:ISSUER` for an issued asset; the same values can be supplied through the `BASE_ASSET`, `COUNTER_ASSET`, and `TRADE_LIMIT` environment variables. Prices are quoted as counter units per 1 base unit, so reversing the pair inverts every price. Leaving both assets blank makes the example discover a pair from the most recent trade on the connected network.

This example reports **completed** trades, which is the counterpart to orderbook depth: `server.orderbook(base, counter)` returns the bids and asks that are currently resting and may never execute, while `server.trades().forAssetPair(...)` returns executions that already settled on the ledger. Alongside each trade's timestamp, price, amounts, and operation and transaction references, the example reports total traded volume, an unweighted average price, and the volume-weighted average price (VWAP). A pair with no trades is reported as an empty history rather than an error, since it indicates the market has never executed rather than that the request failed.

Inspect Testnet vs Mainnet network configuration (Horizon, Soroban RPC, and passphrase):

```bash
npm run run-example 60-network-configuration
```

Select Mainnet explicitly via CLI or environment variable:

```bash
npm run run-example -- 60-network-configuration mainnet
STELLAR_NETWORK=mainnet npm run run-example 60-network-configuration
```

The example prints the selected Horizon and Soroban RPC endpoints, binds `TransactionBuilder` to the matching network passphrase, rejects mismatched endpoint/passphrase combinations, and shows why a transaction signed for one network cannot be submitted to another. It never submits Mainnet transactions.
Inspect an account's active SDEX offers:

```bash
npm run run-example 59-account-offer-inspection
```

Inspect offers for a specific account:

```bash
npm run run-example -- 59-account-offer-inspection <account-id>
```

This example is read-only. It lists offer IDs, selling/buying assets, amounts, prices (including rational representation), and approximate fill volume, and summarizes totals across active offers. Accounts with no offers produce a clear empty-state message. Leaving the account blank prefers an account that already has resting offers when Horizon has any. The account ID and limit can also be supplied through `ACCOUNT_ID` and `OFFER_LIMIT`.

Inspect recent payment history for an account:

```bash
npm run run-example 62-payment-history
```

Supply an account and custom history limit:

```bash
npm run run-example -- 62-payment-history <account-id> 25
```

The example uses Horizon payment records rather than generic operations. It identifies incoming, outgoing, self, and related records; formats native XLM and issued assets; and displays counterparties, transaction hashes, ledger sequences, and timestamps. The account and limit can also be supplied through `ACCOUNT_ID` and `PAYMENT_HISTORY_LIMIT`. Accounts with no payment records produce a clear empty result.

Discover issued Stellar assets:

```bash
npm run run-example 63-asset-discovery
```

Filter assets by code and set a result limit:

```bash
npm run run-example -- 63-asset-discovery USDC 25
```

The example displays the asset code, issuer, type, holder counts, balances, claimable-balance statistics, liquidity-pool holdings, and contract holdings where Horizon provides them. The same asset code can be used by several issuers, so an issued asset is identified by both code and issuer. Configuration is also available through `ASSET_CODE` and `ASSET_DISCOVERY_LIMIT`.

Browse Horizon liquidity pools:

```bash
npm run run-example 64-liquidity-pool-inspection
```

Inspect one specific pool:

```bash
npm run run-example -- 64-liquidity-pool-inspection <liquidity-pool-id>
```

The example displays both participating assets, reserve balances, total pool shares, fee basis points, participating-account counts, and ledger metadata. Liquidity pool IDs are deterministic identifiers derived from canonical pool parameters. Configuration is also available through `LIQUIDITY_POOL_ID` and `LIQUIDITY_POOL_LIMIT`.

Inspect active offers across the Stellar decentralized exchange:

```bash
npm run run-example 65-offer-book-inspection
```

Filter by selling asset, buying asset, and result limit:

```bash
npm run run-example -- 65-offer-book-inspection native USDC:<issuer-account-id> 25
```

The example displays offer IDs, sellers, selling and buying assets, remaining amounts, prices, approximate buying totals, and last-modified ledgers. It explains that offers are open seller-owned intentions, order books aggregate active market depth, trades are completed executions, and liquidity pools are AMM reserves. Configuration is also available through `SELLING_ASSET`, `BUYING_ASSET`, and `OFFER_BOOK_LIMIT`.

Run the ledger bounds example:

```bash
npm run run-example 32-ledger-bounds
```

Run the fee-bump replacement workflow:

```bash
npm run run-example 33-fee-bump-replacement
```

Run the fee-bump recovery workflow:

```bash
npm run run-example 96-fee-bump-recovery-workflow
```

Inspect a specific transaction by supplying its hash as an additional command-line argument:

```bash
npm run run-example -- 46-transaction-detail-inspection <transaction-hash>
```

You can also provide the hash through the `TRANSACTION_HASH` environment variable.

Stream live Horizon Testnet payment events:

```bash
npm run run-example 19-horizon-streaming
```

The streaming example listens from cursor `now`, prints formatted payment-like operations as they arrive, logs stream errors, and closes cleanly when you press Ctrl+C.

For quick sampling, set `STREAM_DURATION_SECONDS=10` or `STREAM_MAX_EVENTS=3`.

Run the resilient streaming example with explicit reconnect backoff:

```bash
npm run run-example 44-resilient-horizon-stream
```

The resilient stream tracks the last paging token, logs each reconnect attempt, and resumes from the saved cursor instead of replaying already-processed records.

Paginate multiple Horizon collections with shared metrics and duplicate prevention:

```bash
npm run run-example 157-horizon-pagination
```

Use `--json` or `JSON_OUTPUT=true` for structured output. Configure `PAGE_SIZE`, `MAX_RECORDS`, `REQUEST_TIMEOUT_MS`, and `HORIZON_URL` as needed.

Run a resilient Horizon stream with cursor resume and reconnect backoff:

```bash
npm run run-example 158-resilient-horizon-streaming
```

Filter streamed Horizon operations client-side while preserving the underlying cursor:

```bash
npm run run-example 159-horizon-stream-filtering
```

Demonstrate retry and rate-limit handling for Horizon requests:

```bash
npm run run-example 160-horizon-retry-rate-limit
```

All four examples support `--json` output and can be configured through environment variables such as `HORIZON_URL`, `JSON_OUTPUT`, and stream-specific settings documented in each example file.

Simulate a Soroban contract invocation without broadcasting:

```bash
npm run run-example 68-soroban-contract-simulation
```

Supply a custom contract ID and method via environment variables:

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 68-soroban-contract-simulation
```

The example connects to Soroban RPC, builds an invocation transaction, submits it for simulation, and displays estimated resource usage (CPU instructions, read/write bytes, ledger footprint) and the returned value. It then assembles the footprint-bearing transaction without submitting — demonstrating the exact preparation steps required before signing and broadcasting.

Inspect Soroban contract storage entries:

```bash
npm run run-example 69-soroban-contract-storage
```

Inspect storage for a specific contract:

```bash
CONTRACT_ID=<contract-id> npm run run-example 69-soroban-contract-storage
```

The example queries the contract's instance entry and a named persistent key, decodes and displays their values and live-until ledger sequences, demonstrates graceful handling of missing keys, and explains the difference between instance, persistent, and temporary storage durability — and how storage differs from contract events.

Invoke an authorized Soroban contract method:

```bash
npm run run-example 70-soroban-authorization
```

The example funds an ephemeral account, builds a contract invocation, simulates to obtain authorization entries, inspects and signs each entry with the authorized keypair, assembles the transaction, and submits it — explaining at each step how Soroban authorization differs from ordinary transaction signatures.

Demonstrate the Soroban storage update lifecycle:

```bash
npm run run-example 71-soroban-storage-update
```

Supply a custom contract and methods:

```bash
CONTRACT_ID=<id> CONTRACT_METHOD=increment CONTRACT_READ_METHOD=get npm run run-example 71-soroban-storage-update
```

Decode a Soroban authorization entry:

```bash
npm run run-example 100-authorization-entry-inspection
```

Decode an entry supplied by a dApp, as a wallet would:

```bash
AUTH_ENTRY_XDR=<base64> npm run run-example 100-authorization-entry-inspection
```

The example obtains authorization entries from simulation, distinguishes source-account credentials from address credentials, walks the invocation tree including nested sub-invocations, decodes each argument, and reports the nonce and signature expiration ledger relative to the current ledger — the fields a wallet must show a user before collecting a signature.

Analyse a simulation result in full:

```bash
npm run run-example 101-simulation-result-analysis
```

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 101-simulation-result-analysis
```

The example classifies the response as success, error or restore-required, reports the CPU/read/write resource budget and minimum resource fee, decodes the read-only and read-write footprint into readable ledger keys, decodes the return value and state changes, and decodes the diagnostic event log — the part that usually explains a failure the top-level error message does not.

Sweep contract storage across durability tiers:

```bash
npm run run-example 102-contract-storage-inspection
```

```bash
CONTRACT_ID=<contract-id> STORAGE_KEYS=COUNTER,Admin npm run run-example 102-contract-storage-inspection
```

The example probes each key in both persistent and temporary storage, prints raw `ScVal` XDR next to the decoded value, reports last-modified and live-until ledgers, and ends with a summary table — making it obvious when a value is missing simply because it lives in the other durability tier.

Inspect and extend a storage entry's TTL:

```bash
npm run run-example 103-storage-ttl-management
```

Submit the extension against a funded account:

```bash
EXTEND_TTL=true SECRET_KEY=<secret> EXTEND_TO=100000 npm run run-example 103-storage-ttl-management
```

The example reads the entry's `liveUntilLedgerSeq`, converts the remaining ledgers into an approximate duration, classifies the entry as healthy, expiring soon or expired, then builds an `ExtendFootprintTTL` transaction with the entry in its read-only footprint and simulates it to price the rent. It is read-only unless `EXTEND_TTL=true`, and it explains why an archived persistent entry needs `restoreFootprint` rather than an extension, while an expired temporary entry is gone for good.

The example reads the initial storage value, simulates and submits a state-modifying transaction, polls for on-chain confirmation, and re-reads the storage to display a before-and-after comparison.

Build a Soroban contract invocation with custom time bounds:

```bash
npm run run-example 82-transaction-time-bounds
```

Supply a custom contract and method:

```bash
CONTRACT_ID=<id> CONTRACT_METHOD=hello npm run run-example 82-transaction-time-bounds
```

The example computes and validates a time-bounds window, then simulates, signs, and submits a contract invocation within it; deliberately constructs an already-expired window to show how the network rejects a stale transaction with a clear, friendly explanation instead of a raw error; demonstrates graceful rejection of an invalid configuration; and explains why choosing a good time-bounds window matters for Soroban contract execution.
Run the offline transaction preparation workflow:

```bash
npm run run-example 80-offline-transaction-workflow
```

The interactive runner (`npm run run-example` with no example name) also prompts for a custom payment amount before running.

The example builds an unsigned payment transaction on an online machine, serializes it to XDR, simulates transferring that XDR to an air-gapped offline signer, signs it there, and returns the signed XDR. It also deliberately corrupts a copy of the signed XDR to demonstrate graceful error handling before reconstructing the real signed transaction and submitting it to the network — finishing with a short explainer on when and why offline (cold-storage/hardware-wallet) signing should be used.
Detect archived Soroban contract state and demonstrate restoration:

```bash
npm run run-example 104-contract-restoration
```

Inspect a specific contract:

```bash
npm run run-example -- 104-contract-restoration <contract-id>
```

The same contract ID can be supplied through `CONTRACT_ID`. For accessible contracts the example simulates restoration and reports the estimated fee and footprint without submitting an unnecessary transaction. When simulation detects archived entries (`isSimulationRestore`), it prepares, submits, and polls a `RestoreFootprint` transaction, then re-checks accessibility. The output explains the difference between proactive `extendFootprintTtl` and reactive `restoreFootprint`.
Convert JavaScript values to Soroban ScVal and back:

```bash
npm run run-example 106-scval-serialization
```

This offline example encodes booleans, integers, BigInts, strings, symbols, bytes, addresses, vectors, maps, and nested objects using `src/utils/scval-utils.ts`, prints raw base64 XDR for each value, compares originals with decoded round-trip results, and demonstrates graceful handling of unsupported JavaScript types.
Decode Soroban contract event topics and payloads:

```bash
npm run run-example 105-contract-event-decoding
```

Query a specific contract, start ledger, and limit:

```bash
npm run run-example -- 105-contract-event-decoding <contract-id> <start-ledger> 10
```

The same values can be supplied through `CONTRACT_ID`, `START_LEDGER`, and `EVENT_LIMIT`. For each event the example prints the contract ID, ledger sequence, transaction hash, every topic and the data payload with raw base64 XDR beside the decoded value. Unsupported ScVal types are reported without aborting the run.
Inspect a Soroban contract specification from on-chain WASM:

```bash
npm run run-example 107-contract-spec-introspection
```

Select a contract and function dynamically:

```bash
npm run run-example -- 107-contract-spec-introspection <contract-id> balance
```

The same values can be supplied through `CONTRACT_ID` and `CONTRACT_FUNCTION`. The example fetches WASM via Soroban RPC, parses ScSpec metadata with `spec-parser` utilities, lists functions, structs, enums, unions, and error enums, and shows how SDK tooling and explorers use the same metadata. Missing or empty specifications are reported gracefully.
Run a contract method discovered dynamically from its Soroban specification:

```bash
npm run run-example 108-dynamic-contract-invocation
```

The example retrieves deployed contract WASM through Soroban RPC, parses the embedded contract specification, lists methods, selects one at runtime, converts JavaScript values into the exact `ScVal` types declared by the specification, simulates the invocation, and decodes the returned value. Invalid arguments and simulation failures are reported clearly.

Prepare a Soroban transaction without signing or submitting it:

```bash
npm run run-example 109-soroban-transaction-preparation
```

The example builds and simulates a contract invocation, displays resource limits, Soroban fees, ledger footprint and authorization entries, applies the simulation with `rpc.assembleTransaction()`, verifies the prepared data, and prints the prepared transaction XDR. It also explains building, simulation, preparation, signing and submission as separate lifecycle stages.

Run the complete Soroban submission and confirmation lifecycle:

```bash
npm run run-example 110-soroban-transaction-submission
```

By default the example creates a temporary Testnet account and funds it through Friendbot. It builds, simulates, prepares, signs and submits the invocation, then polls until success, failure, timeout or unavailability. Configure polling with `POLL_INTERVAL_MS` and `POLL_TIMEOUT_MS`, or provide a funded account through `SOURCE_SECRET`. The secret is never printed.

Diagnose a failed Soroban transaction:

```bash
npm run run-example 111-soroban-transaction-error-diagnosis
```

Supply a specific failed transaction with `TRANSACTION_HASH=<transaction-hash>`. When no hash is supplied, the example searches recent Soroban RPC transaction history for a failed contract invocation. It distinguishes RPC, transaction, authorization, resource/fee, contract execution and state/archival failures, decodes available diagnostics and XDR, identifies the failed invocation where possible, and provides troubleshooting guidance. Missing diagnostic information is handled gracefully.

Inspect an arbitrary Soroban transaction by hash:

```bash
npm run run-example 188-soroban-transaction-inspection
```

Provide a transaction hash with `TRANSACTION_HASH=<hash>`, optionally set `POLL_INTERVAL_MS` and `POLL_TIMEOUT_MS`, and pass `--json` for machine-readable output. The example validates the hash, requests the transaction from Soroban RPC, handles not-found/pending/failed/success states, decodes any return value and event payloads, prints the raw XDR, and surfaces resource and fee information when the RPC response includes it.

Run the full Soroban transaction preflight workflow:

```bash
npm run run-example 81-transaction-preflight
```

Supply a custom contract ID and method via environment variables:

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 81-transaction-preflight
```

The example funds an ephemeral fee-payer account, builds a contract invocation transaction, and submits it for preflight simulation to extract the ledger footprint, authorization entries, and estimated resource fee. It then assembles the final transaction from that simulation data, signs and submits it, and polls until on-chain confirmation — while also explaining how a full preflight (simulate → assemble → sign → submit) differs from an ordinary read-only simulation that is never meant to be submitted, and reporting any preflight failures with clear, actionable guidance.
Compose a multi-contract transaction through an orchestrator invocation:

```bash
npm run run-example 83-multi-contract-transaction
```

Supply a custom orchestrator and downstream contract IDs:

```bash
CONTRACT_ID=<orchestrator-id> CONTRACT_ID_A=<contract-a-id> CONTRACT_ID_B=<contract-b-id> npm run run-example 83-multi-contract-transaction
```

Soroban only allows a single host-function (contract invocation) operation per transaction, so "multiple contract invocations in one transaction" is achieved by invoking one orchestrator/router contract whose method internally makes cross-contract calls into other contracts, rather than by adding several top-level `contract.call(...)` operations. The example builds that single orchestrator invocation with two downstream contract IDs as arguments, simulates it to display the combined resource footprint and authorization entries spanning every contract touched, signs and submits it, and explains why a failure anywhere in the call chain — including a downstream cross-contract call — rolls back the entire transaction atomically, and why execution order follows the orchestrator's own code path rather than the order arguments are listed.

Run the trustline management lifecycle example:

```bash
npm run run-example 93-trustline-management
```

Use a custom asset code:

```bash
npm run run-example -- 93-trustline-management MYTOKEN
```

The example creates two ephemeral Testnet accounts (a holder and a simulated issuer), then walks through the complete trustline lifecycle: creating a trustline for a custom asset with an initial limit, inspecting all trustline details (asset code, issuer, balance, limit, authorization status, and buying/selling liabilities), updating the trust limit, demonstrating invalid asset handling, and finally removing the trustline by setting the limit to zero — recovering the 0.5 XLM reserve subentry cost.

Each non-native Stellar asset requires an explicit opt-in from the receiving account before any payment of that asset can land. The changeTrust operation creates or updates a trustline when `limit > "0"` and removes it when `limit = "0"` (provided the balance is already zero). Each trustline consumes one account subentry, raising the minimum reserve by 0.5 XLM. The asset code can also be supplied through `ASSET_CODE`.

Stream real-time payment events for an account:

```bash
npm run run-example 92-account-payment-stream
```

Monitor a specific account with optional direction filtering:

```bash
npm run run-example -- 92-account-payment-stream <account-id>
ACCOUNT_ID=<account-id> PAYMENT_FILTER=incoming npm run run-example 92-account-payment-stream
```

The example connects to a Horizon server, resolves or discovers an account to monitor, opens a Server-Sent Events stream via `server.payments().forAccount(...).cursor('now').stream(...)`, and displays every new payment record in real time — including the transaction hash, payment type, source and destination accounts, asset information, amount, and timestamp. Each record is labelled as incoming, outgoing, self, or related relative to the monitored account.

The `PAYMENT_FILTER` variable accepts `all` (default), `incoming`, or `outgoing`. Stream errors are logged with a reconnection notice rather than aborting — the SDK reconnects automatically after 15 seconds. Setting `STREAM_MAX_EVENTS` or `STREAM_DURATION_SECONDS` limits the run time, which is useful in CI. Leaving `ACCOUNT_ID` blank makes the example discover a recently active account, so it runs without any setup. Press Ctrl+C to shut down cleanly.

_Note: You can configure custom environment variables in a local `.env` file, including `HORIZON_URL`, `SOROBAN_RPC_URL`, `NETWORK_PASSPHRASE`, and `TRANSACTION_HASH`._

Run the account reserve and spendable balance analysis example:

```bash
npm run run-example 140-account-reserve-analysis
```

Analyse reserves for a specific account:

```bash
npm run run-example -- 140-account-reserve-analysis <account-id>
```

Output as JSON:

```bash
OUTPUT_JSON=true npm run run-example 140-account-reserve-analysis
```

Run the sequence number management example:

```bash
npm run run-example 141-sequence-number-management
```

Run the batch transaction construction example:

```bash
npm run run-example 142-batch-transaction-construction
```

Run in dry-run mode (build and inspect without submitting):

```bash
DRY_RUN=true npm run run-example 142-batch-transaction-construction
```

Run the transaction time bounds example:

```bash
npm run run-example 143-transaction-time-bounds
```

## Envelope integrity and workflow replay

Run [the offline walkthrough](examples/envelope-workflows.md) with
`npm run run-example -- 450-envelope-workflows` for issues #668 and #709–#711.

## Automated Example Validation

The repository includes an automated validation framework that discovers runnable examples and validates them in isolated subprocesses.

### Architecture

- **Discovery:** `src/validation/discovery.ts` recursively finds files under `src/examples` that match the configured file pattern.
- **Configuration:** `src/validation/validation.config.json` defines discovery rules, timeout behaviour, and exclusions.
- **Execution:** `src/validation/executor.ts` runs each example in its own Node.js process and captures standard output, standard error, duration, and runtime failures.
- **Reporting:** `src/validation/reporter.ts` builds a reusable summary object and renders CI-friendly report output.
- **Entrypoint:** `src/validate-examples.ts` is the CLI command used locally and in GitHub Actions.

### Run Locally

Run validation with CI-safe exclusions applied:

```bash
npm run validate:examples
```

Run all discovered examples, including excluded examples:

```bash
npm run validate:examples:all
```

Target specific examples:

```bash
npm run validate:examples -- --only 01-create-account,02-payment
```

Target the four account and transaction examples:

```bash
npm run validate:examples -- --only 39-account-thresholds,41-sponsored-reserve-inspection,42-account-sequence-numbers,46-transaction-detail-inspection
```

Use a custom configuration file:

```bash
npm run validate:examples -- --config path/to/validation.config.json
```

### Exclusion Mechanism

Examples that require external credentials, user interaction, or unavailable services can be excluded through the validation configuration:

```json
{
  "exclusions": [
    {
      "match": "05-soroban-invoke",
      "reason": "Requires Soroban RPC availability and deployed contracts"
    },
    {
      "match": "18-*",
      "reason": "Requires external service behavior that is not deterministic in CI"
    }
  ]
}
```

The `match` property supports `*` wildcard patterns and is evaluated against the example name without the `.ts` extension.

### CI Integration

The CI workflow runs `npm run validate:examples` on every push and pull request. The step fails automatically when validation reports one or more failed examples.

### Adding New Examples

When a new file is added under `src/examples` and matches the configured file pattern, the validation framework discovers it automatically.

- If the example can run safely in CI, no additional validation registration is required.
- If the example cannot run reliably in CI, add an exclusion rule to `src/validation/validation.config.json` with a clear reason.

## Contributing

Contributions are welcome. To add or improve an example, read [CONTRIBUTING.md](./CONTRIBUTING.md) for the repository’s contribution guidance.

## Offline WASM Structure Analysis

The `stellar-api-inspector` CLI can inspect Soroban contract WASM artifacts without network access and without executing the module:

```bash
stellar-api-inspector wasm-memory src/contracts/sample/hello.wasm
stellar-api-inspector wasm-custom-sections src/contracts/sample/hello.wasm --json
stellar-api-inspector wasm-globals src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm
stellar-api-inspector wasm-instructions src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
stellar-api-inspector wasm-side-effects src/contracts/sample/hello.wasm
stellar-api-inspector wasm-side-effects src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
stellar-api-inspector wasm-side-effects src/contracts/sample/hello.wasm --csv
stellar-api-inspector wasm-side-effects src/contracts/sample/hello.wasm --dot
npx ts-node src/wasm-names.ts src/contracts/sample/hello.wasm
npx ts-node src/wasm-names.ts old.wasm new.wasm --json
```

`wasm-memory` reports imported and locally defined memories and tables, their indexes, element types, limits, and aggregate totals. `wasm-custom-sections` reports custom-section names, order, payload sizes, deterministic SHA-256 hashes, grouped sections, and largest sections. `wasm-globals` reports imported and locally defined globals, value types, mutability, and safely representable initialization expressions. `wasm-instructions` reports code-section function counts, instruction totals, instruction frequencies, category summaries, body sizes, and largest functions. Supplying a second WASM artifact enables deterministic comparison output for additions, removals, and structural changes.

`wasm-names` reads the standard `name` custom section offline and reports function and local name mappings alongside their numeric indexes, including absent or explicitly empty mappings, partial local-name coverage, and the functions with the most named locals. Supply two artifacts to compare added, removed, renamed, and changed function/local names. It parses module bytes only and never executes contract code; use `--json` for deterministic machine-readable output.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for details.

## Horizon Market and History Examples 120-123

Monitor a transaction through its Horizon lifecycle:

```bash
npm run run-example 120-transaction-lifecycle-monitor
```

Set `TRANSACTION_HASH`, `POLL_INTERVAL_MS`, `POLL_TIMEOUT_MS`, and `JSON_OUTPUT=true` to configure non-interactive monitoring. If no hash is supplied, the example uses the latest Horizon transaction so it remains directly runnable.

Paginate an account's historical operations:

```bash
npm run run-example 121-account-history-pagination
```

Use `ACCOUNT_ID`, `PAGE_SIZE`, `MAX_RECORDS`, `OPERATION_TYPE`, and `JSON_OUTPUT=true` to configure account-history traversal. The example follows Horizon pagination links, prevents duplicate records, and stops at the requested maximum.

Inspect current order-book depth:

```bash
npm run run-example 122-order-book-inspection
```

Use `SELLING_ASSET`, `BUYING_ASSET`, `ORDER_BOOK_DEPTH`, and `JSON_OUTPUT=true`. Assets use `native`/`XLM` or `CODE:ISSUER`. Without an explicit pair, the example derives a recently traded pair from Horizon.

Analyze historical trades:

```bash
npm run run-example 123-trade-history-analysis
```

Use `SELLING_ASSET`, `BUYING_ASSET`, `TRADE_HISTORY_LIMIT`, `TRADE_FROM_TIME`, `TRADE_TO_TIME`, and `JSON_OUTPUT=true`. Time filters accept ISO-8601 values or Unix timestamps in seconds. Empty markets are reported as a valid zero-trade result.
# 🎓 Stellar SDK Example Hub

[![CI Status](https://github.com/your-org/stellar-sdk-example-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/your-org/stellar-sdk-example-hub/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A curated repository of runnable TypeScript examples demonstrating key features of the Stellar and Soroban JavaScript/TypeScript SDK (`@stellar/stellar-sdk`).

Designed to help developers build, sign, submit, inspect, and troubleshoot operations on the Stellar network.

## Examples Roadmap & Catalog

[451–454 · Offline transaction tools](examples/transactions/transaction-tools.md)
covers pre-signing policy, atomic batches, submission recovery and signer readiness.

The repository currently includes the following runnable examples:

1. **`01-create-account`**: Keypair generation and Testnet funding through Friendbot.
2. **`02-payment`**: Building, signing, and submitting simple native XLM payments.
3. **`03-create-trustline`**: Setting up trustlines to receive non-native assets.
4. **`04-multisig`**: Multi-signature setup, changing thresholds, and gathering signatures.
5. **`05-soroban-invoke`**: Simulating and invoking smart contract methods.
6. **`07-claimable-balances`**: Creating a claimable balance and claiming it with predicates.
7. **`08-liquidity-pools`**: Liquidity pool identification, trustline setup, deposit, and withdrawal.
8. **`09-fee-bump`**: Wrapping a signed transaction in a sponsor-paid fee-bump transaction.
9. **`10-soroban-events`**: Subscribing to and decoding Soroban contract event streams.
10. **`11-sponsored-reserves`**: Demonstrating the sponsorship lifecycle with sponsored reserves and verification.
11. **`12-asset-issuance`**: Issuing a custom asset and locking the issuer account weight to zero.
12. **`13-soroban-deploy`**: Uploading and deploying a Soroban WASM smart contract.
13. **`14-time-locked-escrow`**: Demonstrating a transaction that is valid only within a defined time window.
14. **`15-account-merge`**: Merging an account into a destination account to recover its minimum reserve.
15. **`16-batched-operations`**: Bundling multiple payment operations into one atomic transaction.
16. **`17-offline-signing`**: Building unsigned transaction XDR, signing it offline, and verifying it.
17. **`18-soroban-errors`**: Intentionally triggering and parsing Soroban RPC and simulation errors.
18. **`189-soroban-transaction-polling`**: Polling Soroban transaction status with bounded exponential backoff, retries, timeout, and cancellation.
19. **`19-horizon-streaming`**: Subscribing to live Horizon Testnet payment events through Server-Sent Events.
20. **`20-sep10-authentication`**: SEP-10 challenge generation, signing, verification, and JWT issuance.
21. **`21-sep24-deposit-withdrawal`**: Running SEP-24 interactive deposit and withdrawal against a Testnet anchor.
22. **`22-advanced-multisig`**: Managing weighted signers, threshold tiers, signer rotation, and insufficient-signature failures.
23. **`22-manage-buy-offer`**: Creating, modifying, and deleting buy offers on the Stellar SDEX with `manageBuyOffer`.
24. **`23-soroban-upgrade`**: Deploying a Soroban contract, uploading upgraded WASM, executing an upgrade, and verifying persisted state.
25. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
26. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
27. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
28. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
29. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
30. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
31. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
32. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
33. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
34. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
35. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
36. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
37. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
38. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
39. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
40. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
41. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
42. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
43. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
44. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
45. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
46. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
47. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
48. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
49. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
50. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
51. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
52. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
53. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
54. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
55. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
56. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
57. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
58. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
59. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
60. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
61. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
62. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
63. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
64. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
65. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
66. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
67. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
68. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
69. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
70. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
71. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
72. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
73. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
74. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
75. **`148-result-code-decoder`**: Retrieving a transaction from Horizon and decoding transaction and operation result codes into categorized diagnostics, explanations, and troubleshooting suggestions.
76. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
77. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
78. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
79. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
80. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
81. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
82. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
83. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
84. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
85. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
86. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
87. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
88. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
89. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
90. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
91. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
92. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
93. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
94. **`62-payment-history`**: Retrieving recent account payment records, identifying incoming and outgoing transfers, and displaying amounts, assets, counterparties, ledgers, timestamps, and transaction hashes.
95. **`63-asset-discovery`**: Browsing Horizon asset records, filtering by asset code, distinguishing issuers, and displaying holder, balance, claimable-balance, liquidity-pool, and contract statistics.
96. **`64-liquidity-pool-inspection`**: Browsing available liquidity pools or inspecting a pool ID, including reserve assets, balances, pool shares, fees, and participating accounts.
97. **`65-offer-book-inspection`**: Inspecting active Stellar offers with selling and buying asset filters, seller details, prices, amounts, ledger references, and market summary statistics.
98. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
99. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
100. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
101. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signer hints, and XDR serialization round-trips.
102. **`150-mixed-operation-transaction`**: Building and inspecting one atomic transaction containing payment, Manage Data, and bump-sequence operations with operation-specific sources.
103. **`151-fee-bump-wrapping`**: Wrapping a base64 transaction envelope in a fee-bump, validating preserved inner fields and signatures, and inspecting the outer envelope.
104. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
105. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
106. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
107. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
108. **`100-authorization-entry-inspection`**: Decoding a `SorobanAuthorizationEntry` — distinguishing source-account from address credentials, walking the invocation tree including sub-invocations, decoding arguments, and reading the nonce and signature expiration ledger.
109. **`101-simulation-result-analysis`**: Interpreting every part of a `simulateTransaction` response — classifying success, error and restore-required outcomes, reading the resource budget and ledger footprint, decoding the return value, and decoding diagnostic events.
110. **`181-soroban-footprint-comparison`**: Comparing Soroban ledger footprints across multiple invocation variants, distinguishing read-only from read-write entries, spotting shared and divergent keys, flagging access-mode changes, and identifying the invocation with the smaller footprint.
111. **`102-contract-storage-inspection`**: Probing contract storage keys across persistent and temporary durability, displaying raw `ScVal` XDR alongside decoded values, and handling missing keys and decoding failures without aborting the sweep.
112. **`103-storage-ttl-management`**: Reading a storage entry's `liveUntilLedgerSeq`, classifying how much life it has left, and building, simulating and submitting an `ExtendFootprintTTL` transaction — plus when to restore an archived entry instead.
113. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
114. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
115. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
116. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
117. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
118. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
119. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
120. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
121. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
122. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
123. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
124. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
125. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
126. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
127. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
128. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
129. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
130. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
131. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
132. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
133. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
134. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
135. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
136. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
137. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
138. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
139. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
140. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
141. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
142. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
143. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
144. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
145. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
146. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
147. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
148. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
149. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
150. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
151. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
152. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
153. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
154. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
155. **`190-soroban-transaction-event-monitor`**: Monitoring a submitted Soroban transaction by polling for its terminal state, extracting and decoding emitted contract events and diagnostic events, grouping them by contract and event type, and preserving raw XDR alongside decoded values.
156. **`191-soroban-contract-deployment-inspection`**: Inspecting a deployed Soroban contract by verifying its existence on the network, retrieving instance and code ledger entries, extracting TTL, last-modified ledger, and code hash, classifying the contract as active, expiring soon, or expired, and producing a read-only deployment verification report.
157. **`192-soroban-contract-code-inspection`**: Inspecting Soroban contract code metadata, extracting the deployed code identifier, retrieving TTL and ledger information, and optionally comparing a supplied WASM hash against the on-chain code identifier.
158. **`244-wasm-memory` / `wasm-memory`**: Offline WebAssembly memory and table analysis for Soroban contract artifacts, including imported and locally defined resources, limits, aggregate statistics, and artifact comparisons.
159. **`245-wasm-custom-sections` / `wasm-custom-sections`**: Offline custom-section inspection with deterministic payload hashes, grouped metadata, total custom-section size, largest-section reporting, and artifact comparisons.
160. **`246-wasm-globals` / `wasm-globals`**: Offline global definition analysis covering imported and locally defined globals, value types, mutability, initialization expressions, aggregate statistics, and artifact comparisons.
161. **`247-wasm-instructions` / `wasm-instructions`**: Offline code-section instruction statistics covering function body sizes, instruction frequencies, category summaries, largest functions, and artifact comparisons.
162. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
163. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
164. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
165. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
166. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
167. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
168. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
169. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
170. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
171. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
172. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
173. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
174. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
175. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
176. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
177. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
178. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
179. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
180. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
181. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
182. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
183. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
184. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
185. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
186. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
187. **`140-account-reserve-analysis`**: Inspecting an account's total XLM balance, reserve requirements, subentries, liabilities, sponsorship relationships, and estimated spendable XLM.
188. **`141-sequence-number-management`**: Retrieving on-ledger sequence numbers, allocating sequences locally for multiple pending transactions, detecting stale sequences, and refreshing from Horizon.
189. **`142-batch-transaction-construction`**: Constructing, inspecting, and optionally submitting a batch of independent transactions from one account with correctly ordered sequential sequence numbers.
190. **`143-transaction-time-bounds`**: Constructing transactions with time bounds, evaluating validity status (not-yet-valid, valid, expired), observing txTOO_EARLY and txTOO_LATE rejections, and detecting invalid ranges.
191. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
192. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
193. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
194. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signatures, signer hints, and XDR serialization round-trips.
195. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
196. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
197. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
198. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
199. **`82-transaction-time-bounds`**: Building, simulating, signing, and submitting a Soroban contract invocation with custom time bounds, demonstrating expired and invalid time-bounds handling, and explaining best practices for choosing validity windows.
200. **`80-offline-transaction-workflow`**: Building an unsigned transaction, serializing it to XDR, signing it in a simulated offline (air-gapped) environment, gracefully handling corrupted XDR, and reconstructing and submitting the signed transaction.
201. **`104-contract-restoration`**: Detecting archived Soroban contract ledger entries, building and simulating a `RestoreFootprint` transaction, submitting restoration when required, and verifying the contract becomes accessible again — with guidance on TTL extension versus restoration.
202. **`106-scval-serialization`**: Converting JavaScript values to Soroban ScVal objects and back with reusable helpers, displaying raw XDR, and explaining common serialization pitfalls.
203. **`105-contract-event-decoding`**: Retrieving Soroban contract events and decoding indexed topics and data payloads into human-readable values, with raw base64 XDR shown alongside decoded output.
204. **`107-contract-spec-introspection`**: Retrieving on-chain WASM, parsing Soroban ScSpec metadata, and displaying functions, arguments, return types, user-defined types, and documentation with dynamic function selection.
205. **`108-dynamic-contract-invocation`**: Discovering contract methods from runtime ScSpec metadata, encoding JavaScript arguments into the required `ScVal` types, simulating a dynamically constructed invocation, and decoding its return value.
206. **`109-soroban-transaction-preparation`**: Building and simulating a Soroban invocation, extracting resource limits, fees, footprint and authorization data, applying the simulation result, and inspecting the prepared unsigned transaction XDR.
207. **`110-soroban-transaction-submission`**: Preparing, signing and submitting a Soroban transaction, polling pending status until a terminal result, and displaying the hash, ledger, return value, resource allocation, fees and events.
208. **`111-soroban-transaction-error-diagnosis`**: Retrieving failed Soroban transactions, decoding transaction and diagnostic XDR, identifying failed invocations, classifying failure categories, and displaying actionable troubleshooting guidance.
209. **`188-soroban-transaction-inspection`**: Querying a Soroban transaction by hash, classifying its status, decoding the result/return value and diagnostics, and producing a structured read-only inspection report with polling and JSON output support.
210. **`81-transaction-preflight`**: Running the full Soroban preflight workflow — simulating an invocation, extracting the footprint/authorization/resource-fee data, assembling, signing, submitting, and confirming the final transaction.
211. **`83-multi-contract-transaction`**: Composing a single orchestrator contract invocation that touches multiple downstream contracts, simulating and submitting it, and explaining atomicity and execution order across contracts within one Soroban host invocation.
212. **`93-trustline-management`**: Creating, inspecting, updating, and removing asset trustlines — demonstrating changeTrust operations, trust limit configuration, authorization status inspection, and the 0.5 XLM reserve cost of each subentry.
213. **`92-account-payment-stream`**: Subscribing to a Horizon account payment stream, displaying incoming and outgoing payments in real time, handling stream errors with automatic reconnection, and explaining when streaming should be preferred over polling.
214. **`126-claimable-balance-management`**: Discovering, inspecting, filtering, and claiming eligible Stellar claimable balances end-to-end.
215. **`128-account-authorization-flags`**: Inspecting and managing issuer authorization flags, with both allowTrust and setTrustLineFlags authorization workflows.
216. **`130-sponsored-reserve-management`**: Sponsoring a trustline and a data entry, inspecting reserve responsibility, and revoking one entry's sponsorship.
217. **`131-path-payment-route-inspection`**: Discovering and ranking strict-receive path payment routes without submitting a payment.
218. **`139-account-offer-inspection`**: Inspect an account's open SDEX offers, grouped by trading pair with summary statistics.
219. **`138-account-merge-preflight`**: Inspect a Stellar account to determine merge readiness and identify blocking ledger states.
220. **`132-fee-bump-inspection`**: Decode and inspect fee-bump and normal transaction envelopes offline.
221. **`136-transaction-fee-estimation`**: Estimate minimum transaction fees using Horizon network fee statistics across operation sizes.
222. **`120-transaction-lifecycle-monitor`**: Monitor a Horizon transaction until confirmation, failure, timeout, or temporary rate limiting, with ledger, fee, operation-count, and result information.
223. **`121-account-history-pagination`**: Traverse an account's Horizon operation history page by page with configurable page size, record limits, operation filtering, cursor-safe traversal, and duplicate prevention.
224. **`122-order-book-inspection`**: Inspect a Stellar trading pair's bids, asks, best prices, spread, midpoint, configurable depth, and summarized liquidity.
225. **`123-trade-history-analysis`**: Retrieve historical trades for a Stellar pair, filter by time, and calculate high, low, average price, traded volume, and trade count.
226. **`124-liquidity-pool-inspection`**: Retrieve and analyze an existing Stellar liquidity pool, its reserves, shares, and fees.
227. **`125-liquidity-pool-simulation`**: Simulate deposit and withdrawal operations on a liquidity pool to estimate share and asset changes.
228. **`127-trustline-management`**: Inspect, create, update, and remove asset trustlines for a Stellar account.
229. **`129-asset-clawback`**: Verify clawback configurations and simulate/execute asset recovery operations.
230. **`133-transaction-signature-verification`**: Decode a Stellar transaction envelope, extract signer hints, and cryptographically verify signatures against candidate public keys offline.
231. **`134-multisignature-threshold-inspection`**: Inspect an account's multisignature configuration (signers, weights, thresholds) and determine if a given transaction holds sufficient authorization.
232. **`135-transaction-preflight-validation`**: Run local and network-dependent preflight validation checks (sequence, fees, time bounds, signatures) on a transaction envelope prior to submission.
233. **`137-dynamic-fee-selection`**: Query Horizon fee statistics and dynamically calculate a transaction fee based on strategies like median, high priority, or custom multipliers, with safety caps.
234. **`157-horizon-pagination`**: Reusable pagination across Horizon transactions, operations, and payments with duplicate prevention, early termination, timeouts, and metrics.
235. **`158-resilient-horizon-streaming`**: Resilient Horizon streaming with cursor resume, duplicate/malformed event handling, exponential backoff reconnects, and stream statistics.
236. **`159-horizon-stream-filtering`**: Client-side AND/OR filtering pipeline for Horizon operation streams covering account, asset, operation type, success status, and amount ranges.
237. **`160-horizon-retry-rate-limit`**: Retry wrapper for transient Horizon failures and 429 rate limits with Retry-After parsing, exponential backoff, and request diagnostics.
238. **`177-soroban-event-decoding`**: Retrieve, filter, decode, and display Soroban contract events with topic and payload decoding, supporting configurable ledger ranges and event-type filtering.
239. **`178-soroban-contract-storage`**: Inspect Soroban contract storage entries across instance, persistent, and temporary durability tiers with decoded keys, values, and TTL information.
240. **`179-soroban-footprint-inspection`**: Extract and analyze the Soroban ledger footprint from a transaction simulation or envelope, distinguishing read-only from read-write entries and detecting duplicates.
241. **`180-soroban-resource-analysis`**: Analyze Soroban resource usage from simulation results with CPU instructions, memory, ledger read/write metrics, utilization percentages, and near-limit detection.
242. **`193-soroban-contract-interface`**: Inspecting deployed Soroban contract interfaces, exported functions, argument/return types, user-defined structs/enums/unions, and generating example call signatures.
243. **`194-soroban-contract-client-generator`**: Generating strongly typed TypeScript contract client wrappers, type definitions, method signatures, and ScVal conversion helpers from a Soroban contract specification.
244. **`195-soroban-interface-compatibility`**: Comparing two Soroban contract specifications to detect additions, removals, parameter/type changes, and classify breaking vs compatible modifications.
245. **`196-soroban-authorization-preparation`**: Preparing, inspecting, decoding, and round-trip verifying Soroban authorization entries and invocation trees without requesting secret keys or signing.
246. **`173-transaction-fee-estimation`**: Retrieving network fee information and comparing economy, standard, and priority fee strategies including fee-bump fees.
247. **`174-transaction-preflight-validation`**: Validating transaction structure, fee, sequence number, time bounds, and memo before signing, without ever submitting.
248. **`175-transaction-result-analysis`**: Decoding transaction and operation result codes into a structured diagnostic report with remediation hints.
249. **`176-soroban-contract-invocation`**: Preparing a Soroban contract invocation transaction with encoded ScVal arguments, envelope XDR, and transaction hash.
250. **`197-state-lifecycle`**: Offline Soroban contract-data entry lifecycle analysis: compare two or more ordered state snapshots, match entries by stable ledger-key identifiers, detect first-observed, persisting, modified, removed, and reappearing entries, track value, durability, lastModifiedLedgerSeq, and TTL changes, distinguish TTL increases and decreases, filter by contract ID, durability, or lifecycle transition type, and output JSON or human-readable reports.

251. **`116-soroban-token-contract`**: Inspect Soroban token metadata, balances, allowances, and optional total supply; construct and simulate a token transfer; and decode returned `ScVal` values.
252. **`117-soroban-auth-tree`**: Simulate Soroban authorization requirements and display readable root and nested invocation trees with signer, contract, function, argument, and signature information.
253. **`118-ledger-footprint-analysis`**: Simulate and compare Soroban ledger footprints, distinguish read-only and read-write entries, decode ledger keys, identify storage types, and display raw XDR.
254. **`119-soroban-resource-fee-analysis`**: Simulate and compare Soroban CPU, memory, ledger I/O, transaction resource limits, resource fees, inclusion fees, and total estimated transaction cost.
255. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences.
256. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema.
257. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema.
258. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline.

- **`227-state-normalize`**: Normalize supported Soroban state snapshots into a canonical, deterministic offline representation. Supports `-o/--output`, `--check`, and `--json`.
- **`228-state-validate`**: Validate canonical snapshot structure, keys, values, contract IDs, ledger/TTL relationships, duplicates, versions, and conflicting representations. Supports `--strict` and `--json`.
- **`229-state-stats`**: Calculate entry, durability, contract, ScVal, encoded-size, decoded-size, TTL, and top-N statistics offline. Supports contract/durability filters and `--json`.
- **`230-state-hotspots`**: Rank storage hotspots by encoded size, value size, decoded collection size, nesting depth, or TTL proximity. Supports thresholds, top-N, filters, and `--json`.

Examples:

```bash
stellar-api-inspector state-normalize snapshot.json -o normalized.json
stellar-api-inspector state-normalize snapshot.json --check
stellar-api-inspector state-validate snapshot.json --strict
stellar-api-inspector state-stats snapshot.json --top 10 --reference-ledger 123456
stellar-api-inspector state-hotspots snapshot.json --by size --top 10
stellar-api-inspector state-hotspots snapshot.json --by ttl --reference-ledger 123456 --top 10
```

Canonical snapshots use `{ "version": 1, "ledger": "<decimal string>", "entries": [...] }`. Ledger sequence fields are emitted as decimal strings to avoid JavaScript precision loss. Entries are deterministically ordered by normalized ledger key. The tools operate entirely offline and never modify input snapshots.

- **`227-state-normalize`**: Normalize supported Soroban state snapshots into a canonical, deterministic offline representation. Supports `-o/--output`, `--check`, and `--json`.
- **`228-state-validate`**: Validate canonical snapshot structure, keys, values, contract IDs, ledger/TTL relationships, duplicates, versions, and conflicting representations. Supports `--strict` and `--json`.
- **`229-state-stats`**: Calculate entry, durability, contract, ScVal, encoded-size, decoded-size, TTL, and top-N statistics offline. Supports contract/durability filters and `--json`.
- **`230-state-hotspots`**: Rank storage hotspots by encoded size, value size, decoded collection size, nesting depth, or TTL proximity. Supports thresholds, top-N, filters, and `--json`.

Examples:

```bash
stellar-api-inspector state-normalize snapshot.json -o normalized.json
stellar-api-inspector state-normalize snapshot.json --check
stellar-api-inspector state-validate snapshot.json --strict
stellar-api-inspector state-stats snapshot.json --top 10 --reference-ledger 123456
stellar-api-inspector state-hotspots snapshot.json --by size --top 10
stellar-api-inspector state-hotspots snapshot.json --by ttl --reference-ledger 123456 --top 10
```

Canonical snapshots use `{ "version": 1, "ledger": "<decimal string>", "entries": [...] }`. Ledger sequence fields are emitted as decimal strings to avoid JavaScript precision loss. Entries are deterministically ordered by normalized ledger key. The tools operate entirely offline and never modify input snapshots. 259. **`209-watch-events`**: Periodically monitors Soroban RPC for new contract events, decodes them in real-time, and avoids duplicate processing across polling cycles. 260. **`210-replay-events`**: Retrieves, decodes, and exports a chronological stream of Soroban events over a specific ledger range with JSON export support. 261. **`211-event-analytics`**: Analyzes historical Soroban event datasets to calculate aggregate usage statistics, top topics, and participating contract distributions. 262. **`212-event-validate`**: Verifies historical Soroban event payloads and structures against a provided schema, detailing missing fields, unexpected fields, and type mismatches. 263. **`224-state-deps`**: Offline state-dependency analysis tool that extracts observable references from a Soroban snapshot and builds an in-memory dependency graph. 264. **`201-scval`**: Interactive `ScVal` playground for encoding JSON to ScVal XDR and decoding base64 XDR back to human-readable JSON formats. 265. **`202-scval-validate`**: Validation checker verifying primitive and composite inputs structurally match an expected Soroban ScVal contract schema. 266. **`203-contract-args`**: Contract argument schema inspector to list callable functions, types, and generate example payload JSONs without modifying ledger state. 267. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences. 268. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema. 269. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema. 270. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline. 271. **`204-contract-template`**: Resolves a contract function's expected parameters and generates a reusable TypeScript invocation template and JSON argument placeholders. 272. **`205-build-args`**: Validates supplied JSON arguments against an expected interface and encodes them into the `ScVal[]` array required for invocation. 273. **`206-decode-return`**: Decodes a base64-encoded `ScVal` return value from a simulation or transaction result into human-readable JavaScript objects. 274. **`207-decode-event`**: Parses raw Soroban event JSON, independently decoding its indexed topics and event data payload into readable formats.

Analyze Soroban contract-data entry lifecycle across two ordered snapshots:

```bash
npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Analyze across three or more snapshots and emit JSON:

```bash
npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json snapshot-003.json
JSON_OUTPUT=true npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json snapshot-003.json
```

Filter by contract ID, durability, or lifecycle transition type:

```bash
CONTRACT_ID_FILTER=CCONTRACTID... DURABILITY_FILTER=persistent TRANSITION_FILTER=modified \
  npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Enable snapshot ordering validation (requires `ledger` metadata in each snapshot file):

```bash
VALIDATE_SNAPSHOT_ORDER=true npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Each snapshot file is a JSON array of entry objects, or an object with an optional `ledger` field and an `entries` array:

```json
{
  "ledger": 12500,
  "entries": [
    {
      "ledgerKey": "AAAAAA==",
      "contractId": "CCONTRACT...",
      "durability": "persistent",
      "lastModifiedLedgerSeq": 12345,
      "liveUntilLedgerSeq": 12999,
      "valueXdr": "AAAAB...",
      "valueDecoded": "counter=42"
    }
  ]
}
```

The analysis is completely offline. It matches entries across snapshots using stable `ledgerKey` identifiers and reports first-observed, persisting, modified, removed, and reappearing entries together with TTL increases, decreases, and unchanged TTLs. Raw `valueXdr` is preserved for all value changes. Partially decoded entries do not terminate the analysis. Results are deterministic for identical input snapshots.

## Installation

Ensure you have [Node.js](https://nodejs.org/) version 18.0.0 or later installed.

Clone the repository and install its dependencies:

```bash
git clone https://github.com/your-org/stellar-sdk-example-hub.git
cd stellar-sdk-example-hub
npm install
```

## Running Examples

The repository includes a central runner for selecting and executing examples.

### Interactive Mode

Run the interactive runner:

```bash
npm run dev
```

Select an example with the arrow keys, provide any requested parameters, and confirm execution.

The transaction-detail inspection example prompts for a transaction hash. Leaving the prompt blank causes it to inspect the latest transaction returned by the connected Horizon server.

### Direct Run

Run a specific example by passing its catalog name:

```bash
npm run run-example 01-create-account
```

Poll a Soroban transaction until it succeeds or fails:

```bash
npm run run-example -- 189-soroban-transaction-polling <transaction-hash>
```

Set `SOROBAN_RPC_URL`, `TRANSACTION_HASH`, and optionally `POLL_INTERVAL_MS`, `POLL_BACKOFF_MULTIPLIER`, `POLL_MAX_INTERVAL_MS`, `POLL_TIMEOUT_MS`, `POLL_RPC_RETRIES`, or `JSON_OUTPUT=true` to configure the workflow.

Run the account-threshold configuration example:

```bash
npm run run-example 39-account-thresholds
```

Run the sponsored reserve inspection example:

```bash
npm run run-example 41-sponsored-reserve-inspection
```

Run the account sequence-number management example:

```bash
npm run run-example 42-account-sequence-numbers
```

Inspect the latest transaction returned by Horizon:

```bash
npm run run-example 46-transaction-detail-inspection
```

Inspect Horizon effects for the latest transaction:

```bash
npm run run-example 45-horizon-effects
```

Decode transaction and operation result codes for a transaction hash:

```bash
npm run run-example -- 148-result-code-decoder <transaction-hash>
```

Print the same diagnostic report as JSON:

```bash
npm run run-example -- 148-result-code-decoder <transaction-hash> --json
```

The hash can also be supplied through `TRANSACTION_HASH`, the Horizon endpoint through `HORIZON_URL`, and JSON output through `JSON_OUTPUT=true`. Unknown result codes remain visible in the report with a generic explanation and protocol-documentation guidance.

Build and inspect a mixed-operation transaction in dry-run mode:

```bash
npm run run-example -- 150-mixed-operation-transaction <source-account>
```

The example loads the source account from Horizon, validates the serialized envelope locally, and does not submit it. Use `--json` for structured output. `SOURCE_ACCOUNT`, `HORIZON_URL`, `DRY_RUN`, and `JSON_OUTPUT` can also configure the run; submission is intentionally disabled because the generated operation-specific accounts are demonstration identities.

Wrap and validate a base64 inner transaction envelope as a fee bump:

```bash
npm run run-example -- 151-fee-bump-wrapping <inner-envelope-xdr> <fee-source-account> 500 --json
```

The example loads the fee-source account from Horizon, compares the inner source, sequence, operations, memo, time bounds, hash, and signatures before and after wrapping, and keeps submission disabled. Set `INNER_ENVELOPE_XDR`, `FEE_SOURCE_ACCOUNT`, `FEE_BUMP_BASE_FEE`, `HORIZON_URL`, and `JSON_OUTPUT` instead of passing arguments. Set `FEE_SOURCE_SECRET` only when demonstrating outer fee-bump signing; the secret is never printed.

Run account data entry management (create, update, remove):

```bash
npm run run-example 47-account-data-entries
```

Inspect decoded account data entries and Manage Data state:

```bash
npm run run-example 89-account-data-inspection
```

Query and inspect claimable balances with claimant-based Horizon filtering:

```bash
npm run run-example 88-claimable-balance-inspection
```

Run asset authorization flag and trustline authorization workflow:

```bash
npm run run-example 48-asset-authorization-flags
```

Inspect claimable balances and claimant predicates:

```bash
npm run run-example 49-claimable-balance-inspection
```

Inspect account data entries and decoded base64 values:

```bash
npm run run-example 89-account-data-inspection
```

Query and inspect claimable balances with claimant-based Horizon filtering:

```bash
npm run run-example 88-claimable-balance-inspection
```

Inspect every effect produced by a closed ledger:

```bash
npm run run-example 66-ledger-effects
```

Inspect a specific ledger and raise the result limit by passing them as additional command-line arguments:

```bash
npm run run-example -- 66-ledger-effects <ledger-sequence> 100
```

The same values can be supplied through the `LEDGER_SEQUENCE` and `EFFECT_LIMIT` environment variables, and the Horizon endpoint through `HORIZON_URL` (defaulting to `https://horizon-testnet.stellar.org`). Leaving the ledger sequence blank inspects the latest closed ledger, so the example runs without any setup.

This example is read-only. It prints the ledger header (close time, transaction counts, operation count), then every effect with its type, affected account, and ledger sequence, followed by a breakdown grouped by effect type and by category (account balances, trustlines, DEX activity, claimable balances, liquidity pools, sponsorship, smart contracts) and summary statistics: distinct effect types, accounts touched, operations and transactions involved, and effects per operation.

Effect records do not carry a ledger field of their own. The ledger sequence, the transaction's position within that ledger, and the operation's position within that transaction are all decoded from the effect ID, which is the operation's TOID (`ledgerSequence << 32 | transactionOrder << 12 | operationIndex`) followed by the effect index.

Ledger effects differ from transaction effects and account effects in scope, not in record shape. Ledger effects cover every transaction in one closed ledger — a complete, bounded slice of history that will never change. Transaction effects (`45-horizon-effects`) cover one submission across its operations, which is what you want after submitting. Account effects cover one participant across all of history, spanning many ledgers and growing as the account stays active. The same `account_credited` record, with the same ID, can be returned by all three endpoints.

Invalid ledger sequences are rejected before any request is made, and a ledger that Horizon does not have — not yet closed, never ingested, or pruned — is reported with the latest available sequence rather than as an opaque 404. A ledger that closed with no transactions, or whose transactions all failed, is reported as an empty result with an explanation rather than as an error.

Inspect the events emitted by a Soroban smart contract:

```bash
npm run run-example 67-soroban-contract-events
```

Query a specific contract, ledger range, and result limit by passing them as additional command-line arguments:

```bash
npm run run-example -- 67-soroban-contract-events <contract-id> <start-ledger> <end-ledger> 25
```

The same values can be supplied through the `CONTRACT_ID`, `START_LEDGER`, `END_LEDGER`, `EVENT_LIMIT`, and `EVENT_TYPE` environment variables, and the RPC endpoint through `SOROBAN_RPC_URL` (defaulting to `https://soroban-testnet.stellar.org`). Leaving the contract ID blank makes the example discover a recently active contract on the connected network, so it runs without any setup. Leaving the ledger range blank scans roughly the last 24 hours of ledgers.

This example is read-only. For each event it prints the emitting contract, the ledger sequence and close time, the transaction hash, every indexed topic with its XDR type (`scvSymbol`, `scvAddress`, `scvI128`, …), and the decoded data payload. It also aggregates the results by event name and event type, and flags events emitted by a sub-call that later failed.

Contract events are **not** Horizon events. Horizon operations and effects are derived from protocol-defined changes to classic ledger state and are retained for the instance's full history; Soroban contract events are application-defined values the contract author chose to publish, live in transaction meta rather than ledger state, and are retained by Soroban RPC only for a rolling window (commonly around 24 hours). Because of that window, activity older than the retention period cannot be recovered by widening the ledger range — long-term event history has to be ingested as it happens. Queries that predate the window are narrowed automatically, and a contract with no events in range is reported as an empty result rather than an error.

To generate events of your own, deploy a contract with `13-soroban-deploy` and invoke it with `05-soroban-invoke`, then pass the resulting contract ID to this example. Example `10-soroban-events` covers the same RPC method in a shorter, minimal form.
Discover an asset issuer and trustline/holder counts:

```bash
npm run run-example 50-asset-issuer-discovery
```

Look up a specific issued asset by code and issuer:

```bash
npm run run-example -- 50-asset-issuer-discovery <asset-code> <issuer-account-id>
```

An issued asset is uniquely identified by `asset_code` + `asset_issuer` — the code alone is not unique. Leaving both blank makes the example discover a recently indexed asset on the connected network. Unknown or unindexed assets are reported as an empty result rather than a crash.

Reconstruct a simple native XLM balance history from recent effects:

```bash
npm run run-example 52-account-balance-history
```

Inspect balance history for a specific account with a custom effect window:

```bash
npm run run-example -- 52-account-balance-history <account-id> 50
```

This example reconstructs chronological native XLM balance changes from `account_credited`, `account_debited`, and `account_created` effects. It is educational rather than a production ledger: history outside the retrieved window is inferred, and failed transactions produce no effects. The account ID and limit can also be supplied through `ACCOUNT_ID` and `HISTORY_LIMIT`.

Inspect a Horizon ledger (latest when no sequence is given):

```bash
npm run run-example 53-ledger-inspection
```

Inspect a specific ledger sequence:

```bash
npm run run-example -- 53-ledger-inspection <ledger-sequence>
```

The ledger example displays sequence, close time, hash / previous hash, transaction and operation counts, protocol version, and base fee / reserve. Unavailable sequences (future or outside history retention) produce a clear error. The sequence can also be supplied through `LEDGER_SEQUENCE`.

Audit the account-level flags of a recently active account:

```bash
npm run run-example 56-account-flags-inspection
```

Audit a specific account by passing its ID as an additional command-line argument:

```bash
npm run run-example -- 56-account-flags-inspection <account-id>
```

This example is read-only. It explains each flag, reconstructs the raw flag bitmask, reports the master key weight, and highlights restrictive configurations such as `AUTH_IMMUTABLE` or a disabled master key. Accounts with no flags set are reported as using default, permissionless behaviour. The account ID can also be supplied through the `ACCOUNT_ID` environment variable.

Summarize recent SDEX trades for a recently traded asset pair:

```bash
npm run run-example 55-trade-history
```

Summarize trades for a specific pair by passing the base asset, counter asset, and result limit as additional command-line arguments:

```bash
npm run run-example -- 55-trade-history native USDC:<issuer-account-id> 25
```

Each side of the pair is given as `native` (or `XLM`) for the native asset, or as `CODE:ISSUER` for an issued asset; the same values can be supplied through the `BASE_ASSET`, `COUNTER_ASSET`, and `TRADE_LIMIT` environment variables. Prices are quoted as counter units per 1 base unit, so reversing the pair inverts every price. Leaving both assets blank makes the example discover a pair from the most recent trade on the connected network.

This example reports **completed** trades, which is the counterpart to orderbook depth: `server.orderbook(base, counter)` returns the bids and asks that are currently resting and may never execute, while `server.trades().forAssetPair(...)` returns executions that already settled on the ledger. Alongside each trade's timestamp, price, amounts, and operation and transaction references, the example reports total traded volume, an unweighted average price, and the volume-weighted average price (VWAP). A pair with no trades is reported as an empty history rather than an error, since it indicates the market has never executed rather than that the request failed.

Inspect Testnet vs Mainnet network configuration (Horizon, Soroban RPC, and passphrase):

```bash
npm run run-example 60-network-configuration
```

Select Mainnet explicitly via CLI or environment variable:

```bash
npm run run-example -- 60-network-configuration mainnet
STELLAR_NETWORK=mainnet npm run run-example 60-network-configuration
```

The example prints the selected Horizon and Soroban RPC endpoints, binds `TransactionBuilder` to the matching network passphrase, rejects mismatched endpoint/passphrase combinations, and shows why a transaction signed for one network cannot be submitted to another. It never submits Mainnet transactions.
Inspect an account's active SDEX offers:

```bash
npm run run-example 59-account-offer-inspection
```

Inspect offers for a specific account:

```bash
npm run run-example -- 59-account-offer-inspection <account-id>
```

This example is read-only. It lists offer IDs, selling/buying assets, amounts, prices (including rational representation), and approximate fill volume, and summarizes totals across active offers. Accounts with no offers produce a clear empty-state message. Leaving the account blank prefers an account that already has resting offers when Horizon has any. The account ID and limit can also be supplied through `ACCOUNT_ID` and `OFFER_LIMIT`.

Inspect recent payment history for an account:

```bash
npm run run-example 62-payment-history
```

Supply an account and custom history limit:

```bash
npm run run-example -- 62-payment-history <account-id> 25
```

The example uses Horizon payment records rather than generic operations. It identifies incoming, outgoing, self, and related records; formats native XLM and issued assets; and displays counterparties, transaction hashes, ledger sequences, and timestamps. The account and limit can also be supplied through `ACCOUNT_ID` and `PAYMENT_HISTORY_LIMIT`. Accounts with no payment records produce a clear empty result.

Discover issued Stellar assets:

```bash
npm run run-example 63-asset-discovery
```

Filter assets by code and set a result limit:

```bash
npm run run-example -- 63-asset-discovery USDC 25
```

The example displays the asset code, issuer, type, holder counts, balances, claimable-balance statistics, liquidity-pool holdings, and contract holdings where Horizon provides them. The same asset code can be used by several issuers, so an issued asset is identified by both code and issuer. Configuration is also available through `ASSET_CODE` and `ASSET_DISCOVERY_LIMIT`.

Browse Horizon liquidity pools:

```bash
npm run run-example 64-liquidity-pool-inspection
```

Inspect one specific pool:

```bash
npm run run-example -- 64-liquidity-pool-inspection <liquidity-pool-id>
```

The example displays both participating assets, reserve balances, total pool shares, fee basis points, participating-account counts, and ledger metadata. Liquidity pool IDs are deterministic identifiers derived from canonical pool parameters. Configuration is also available through `LIQUIDITY_POOL_ID` and `LIQUIDITY_POOL_LIMIT`.

Inspect active offers across the Stellar decentralized exchange:

```bash
npm run run-example 65-offer-book-inspection
```

Filter by selling asset, buying asset, and result limit:

```bash
npm run run-example -- 65-offer-book-inspection native USDC:<issuer-account-id> 25
```

The example displays offer IDs, sellers, selling and buying assets, remaining amounts, prices, approximate buying totals, and last-modified ledgers. It explains that offers are open seller-owned intentions, order books aggregate active market depth, trades are completed executions, and liquidity pools are AMM reserves. Configuration is also available through `SELLING_ASSET`, `BUYING_ASSET`, and `OFFER_BOOK_LIMIT`.

Run the ledger bounds example:

```bash
npm run run-example 32-ledger-bounds
```

Run the fee-bump replacement workflow:

```bash
npm run run-example 33-fee-bump-replacement
```

Run the fee-bump recovery workflow:

```bash
npm run run-example 96-fee-bump-recovery-workflow
```

Inspect a specific transaction by supplying its hash as an additional command-line argument:

```bash
npm run run-example -- 46-transaction-detail-inspection <transaction-hash>
```

You can also provide the hash through the `TRANSACTION_HASH` environment variable.

Stream live Horizon Testnet payment events:

```bash
npm run run-example 19-horizon-streaming
```

The streaming example listens from cursor `now`, prints formatted payment-like operations as they arrive, logs stream errors, and closes cleanly when you press Ctrl+C.

For quick sampling, set `STREAM_DURATION_SECONDS=10` or `STREAM_MAX_EVENTS=3`.

Run the resilient streaming example with explicit reconnect backoff:

```bash
npm run run-example 44-resilient-horizon-stream
```

The resilient stream tracks the last paging token, logs each reconnect attempt, and resumes from the saved cursor instead of replaying already-processed records.

Paginate multiple Horizon collections with shared metrics and duplicate prevention:

```bash
npm run run-example 157-horizon-pagination
```

Use `--json` or `JSON_OUTPUT=true` for structured output. Configure `PAGE_SIZE`, `MAX_RECORDS`, `REQUEST_TIMEOUT_MS`, and `HORIZON_URL` as needed.

Run a resilient Horizon stream with cursor resume and reconnect backoff:

```bash
npm run run-example 158-resilient-horizon-streaming
```

Filter streamed Horizon operations client-side while preserving the underlying cursor:

```bash
npm run run-example 159-horizon-stream-filtering
```

Demonstrate retry and rate-limit handling for Horizon requests:

```bash
npm run run-example 160-horizon-retry-rate-limit
```

All four examples support `--json` output and can be configured through environment variables such as `HORIZON_URL`, `JSON_OUTPUT`, and stream-specific settings documented in each example file.

Simulate a Soroban contract invocation without broadcasting:

```bash
npm run run-example 68-soroban-contract-simulation
```

Supply a custom contract ID and method via environment variables:

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 68-soroban-contract-simulation
```

The example connects to Soroban RPC, builds an invocation transaction, submits it for simulation, and displays estimated resource usage (CPU instructions, read/write bytes, ledger footprint) and the returned value. It then assembles the footprint-bearing transaction without submitting — demonstrating the exact preparation steps required before signing and broadcasting.

Inspect Soroban contract storage entries:

```bash
npm run run-example 69-soroban-contract-storage
```

Inspect storage for a specific contract:

```bash
CONTRACT_ID=<contract-id> npm run run-example 69-soroban-contract-storage
```

The example queries the contract's instance entry and a named persistent key, decodes and displays their values and live-until ledger sequences, demonstrates graceful handling of missing keys, and explains the difference between instance, persistent, and temporary storage durability — and how storage differs from contract events.

Invoke an authorized Soroban contract method:

```bash
npm run run-example 70-soroban-authorization
```

The example funds an ephemeral account, builds a contract invocation, simulates to obtain authorization entries, inspects and signs each entry with the authorized keypair, assembles the transaction, and submits it — explaining at each step how Soroban authorization differs from ordinary transaction signatures.

Demonstrate the Soroban storage update lifecycle:

```bash
npm run run-example 71-soroban-storage-update
```

Supply a custom contract and methods:

```bash
CONTRACT_ID=<id> CONTRACT_METHOD=increment CONTRACT_READ_METHOD=get npm run run-example 71-soroban-storage-update
```

Decode a Soroban authorization entry:

```bash
npm run run-example 100-authorization-entry-inspection
```

Decode an entry supplied by a dApp, as a wallet would:

```bash
AUTH_ENTRY_XDR=<base64> npm run run-example 100-authorization-entry-inspection
```

The example obtains authorization entries from simulation, distinguishes source-account credentials from address credentials, walks the invocation tree including nested sub-invocations, decodes each argument, and reports the nonce and signature expiration ledger relative to the current ledger — the fields a wallet must show a user before collecting a signature.

Analyse a simulation result in full:

```bash
npm run run-example 101-simulation-result-analysis
```

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 101-simulation-result-analysis
```

The example classifies the response as success, error or restore-required, reports the CPU/read/write resource budget and minimum resource fee, decodes the read-only and read-write footprint into readable ledger keys, decodes the return value and state changes, and decodes the diagnostic event log — the part that usually explains a failure the top-level error message does not.

Sweep contract storage across durability tiers:

```bash
npm run run-example 102-contract-storage-inspection
```

```bash
CONTRACT_ID=<contract-id> STORAGE_KEYS=COUNTER,Admin npm run run-example 102-contract-storage-inspection
```

The example probes each key in both persistent and temporary storage, prints raw `ScVal` XDR next to the decoded value, reports last-modified and live-until ledgers, and ends with a summary table — making it obvious when a value is missing simply because it lives in the other durability tier.

Inspect and extend a storage entry's TTL:

```bash
npm run run-example 103-storage-ttl-management
```

Submit the extension against a funded account:

```bash
EXTEND_TTL=true SECRET_KEY=<secret> EXTEND_TO=100000 npm run run-example 103-storage-ttl-management
```

The example reads the entry's `liveUntilLedgerSeq`, converts the remaining ledgers into an approximate duration, classifies the entry as healthy, expiring soon or expired, then builds an `ExtendFootprintTTL` transaction with the entry in its read-only footprint and simulates it to price the rent. It is read-only unless `EXTEND_TTL=true`, and it explains why an archived persistent entry needs `restoreFootprint` rather than an extension, while an expired temporary entry is gone for good.

The example reads the initial storage value, simulates and submits a state-modifying transaction, polls for on-chain confirmation, and re-reads the storage to display a before-and-after comparison.

Build a Soroban contract invocation with custom time bounds:

```bash
npm run run-example 82-transaction-time-bounds
```

Supply a custom contract and method:

```bash
CONTRACT_ID=<id> CONTRACT_METHOD=hello npm run run-example 82-transaction-time-bounds
```

The example computes and validates a time-bounds window, then simulates, signs, and submits a contract invocation within it; deliberately constructs an already-expired window to show how the network rejects a stale transaction with a clear, friendly explanation instead of a raw error; demonstrates graceful rejection of an invalid configuration; and explains why choosing a good time-bounds window matters for Soroban contract execution.
Run the offline transaction preparation workflow:

```bash
npm run run-example 80-offline-transaction-workflow
```

The interactive runner (`npm run run-example` with no example name) also prompts for a custom payment amount before running.

The example builds an unsigned payment transaction on an online machine, serializes it to XDR, simulates transferring that XDR to an air-gapped offline signer, signs it there, and returns the signed XDR. It also deliberately corrupts a copy of the signed XDR to demonstrate graceful error handling before reconstructing the real signed transaction and submitting it to the network — finishing with a short explainer on when and why offline (cold-storage/hardware-wallet) signing should be used.
Detect archived Soroban contract state and demonstrate restoration:

```bash
npm run run-example 104-contract-restoration
```

Inspect a specific contract:

```bash
npm run run-example -- 104-contract-restoration <contract-id>
```

The same contract ID can be supplied through `CONTRACT_ID`. For accessible contracts the example simulates restoration and reports the estimated fee and footprint without submitting an unnecessary transaction. When simulation detects archived entries (`isSimulationRestore`), it prepares, submits, and polls a `RestoreFootprint` transaction, then re-checks accessibility. The output explains the difference between proactive `extendFootprintTtl` and reactive `restoreFootprint`.
Convert JavaScript values to Soroban ScVal and back:

```bash
npm run run-example 106-scval-serialization
```

This offline example encodes booleans, integers, BigInts, strings, symbols, bytes, addresses, vectors, maps, and nested objects using `src/utils/scval-utils.ts`, prints raw base64 XDR for each value, compares originals with decoded round-trip results, and demonstrates graceful handling of unsupported JavaScript types.
Decode Soroban contract event topics and payloads:

```bash
npm run run-example 105-contract-event-decoding
```

Query a specific contract, start ledger, and limit:

```bash
npm run run-example -- 105-contract-event-decoding <contract-id> <start-ledger> 10
```

The same values can be supplied through `CONTRACT_ID`, `START_LEDGER`, and `EVENT_LIMIT`. For each event the example prints the contract ID, ledger sequence, transaction hash, every topic and the data payload with raw base64 XDR beside the decoded value. Unsupported ScVal types are reported without aborting the run.
Inspect a Soroban contract specification from on-chain WASM:

```bash
npm run run-example 107-contract-spec-introspection
```

Select a contract and function dynamically:

```bash
npm run run-example -- 107-contract-spec-introspection <contract-id> balance
```

The same values can be supplied through `CONTRACT_ID` and `CONTRACT_FUNCTION`. The example fetches WASM via Soroban RPC, parses ScSpec metadata with `spec-parser` utilities, lists functions, structs, enums, unions, and error enums, and shows how SDK tooling and explorers use the same metadata. Missing or empty specifications are reported gracefully.
Run a contract method discovered dynamically from its Soroban specification:

```bash
npm run run-example 108-dynamic-contract-invocation
```

The example retrieves deployed contract WASM through Soroban RPC, parses the embedded contract specification, lists methods, selects one at runtime, converts JavaScript values into the exact `ScVal` types declared by the specification, simulates the invocation, and decodes the returned value. Invalid arguments and simulation failures are reported clearly.

Prepare a Soroban transaction without signing or submitting it:

```bash
npm run run-example 109-soroban-transaction-preparation
```

The example builds and simulates a contract invocation, displays resource limits, Soroban fees, ledger footprint and authorization entries, applies the simulation with `rpc.assembleTransaction()`, verifies the prepared data, and prints the prepared transaction XDR. It also explains building, simulation, preparation, signing and submission as separate lifecycle stages.

Run the complete Soroban submission and confirmation lifecycle:

```bash
npm run run-example 110-soroban-transaction-submission
```

By default the example creates a temporary Testnet account and funds it through Friendbot. It builds, simulates, prepares, signs and submits the invocation, then polls until success, failure, timeout or unavailability. Configure polling with `POLL_INTERVAL_MS` and `POLL_TIMEOUT_MS`, or provide a funded account through `SOURCE_SECRET`. The secret is never printed.

Diagnose a failed Soroban transaction:

```bash
npm run run-example 111-soroban-transaction-error-diagnosis
```

Supply a specific failed transaction with `TRANSACTION_HASH=<transaction-hash>`. When no hash is supplied, the example searches recent Soroban RPC transaction history for a failed contract invocation. It distinguishes RPC, transaction, authorization, resource/fee, contract execution and state/archival failures, decodes available diagnostics and XDR, identifies the failed invocation where possible, and provides troubleshooting guidance. Missing diagnostic information is handled gracefully.

Inspect an arbitrary Soroban transaction by hash:

```bash
npm run run-example 188-soroban-transaction-inspection
```

Provide a transaction hash with `TRANSACTION_HASH=<hash>`, optionally set `POLL_INTERVAL_MS` and `POLL_TIMEOUT_MS`, and pass `--json` for machine-readable output. The example validates the hash, requests the transaction from Soroban RPC, handles not-found/pending/failed/success states, decodes any return value and event payloads, prints the raw XDR, and surfaces resource and fee information when the RPC response includes it.

Run the full Soroban transaction preflight workflow:

```bash
npm run run-example 81-transaction-preflight
```

Supply a custom contract ID and method via environment variables:

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 81-transaction-preflight
```

The example funds an ephemeral fee-payer account, builds a contract invocation transaction, and submits it for preflight simulation to extract the ledger footprint, authorization entries, and estimated resource fee. It then assembles the final transaction from that simulation data, signs and submits it, and polls until on-chain confirmation — while also explaining how a full preflight (simulate → assemble → sign → submit) differs from an ordinary read-only simulation that is never meant to be submitted, and reporting any preflight failures with clear, actionable guidance.
Compose a multi-contract transaction through an orchestrator invocation:

```bash
npm run run-example 83-multi-contract-transaction
```

Supply a custom orchestrator and downstream contract IDs:

```bash
CONTRACT_ID=<orchestrator-id> CONTRACT_ID_A=<contract-a-id> CONTRACT_ID_B=<contract-b-id> npm run run-example 83-multi-contract-transaction
```

Soroban only allows a single host-function (contract invocation) operation per transaction, so "multiple contract invocations in one transaction" is achieved by invoking one orchestrator/router contract whose method internally makes cross-contract calls into other contracts, rather than by adding several top-level `contract.call(...)` operations. The example builds that single orchestrator invocation with two downstream contract IDs as arguments, simulates it to display the combined resource footprint and authorization entries spanning every contract touched, signs and submits it, and explains why a failure anywhere in the call chain — including a downstream cross-contract call — rolls back the entire transaction atomically, and why execution order follows the orchestrator's own code path rather than the order arguments are listed.

Run the trustline management lifecycle example:

```bash
npm run run-example 93-trustline-management
```

Use a custom asset code:

```bash
npm run run-example -- 93-trustline-management MYTOKEN
```

The example creates two ephemeral Testnet accounts (a holder and a simulated issuer), then walks through the complete trustline lifecycle: creating a trustline for a custom asset with an initial limit, inspecting all trustline details (asset code, issuer, balance, limit, authorization status, and buying/selling liabilities), updating the trust limit, demonstrating invalid asset handling, and finally removing the trustline by setting the limit to zero — recovering the 0.5 XLM reserve subentry cost.

Each non-native Stellar asset requires an explicit opt-in from the receiving account before any payment of that asset can land. The changeTrust operation creates or updates a trustline when `limit > "0"` and removes it when `limit = "0"` (provided the balance is already zero). Each trustline consumes one account subentry, raising the minimum reserve by 0.5 XLM. The asset code can also be supplied through `ASSET_CODE`.

Stream real-time payment events for an account:

```bash
npm run run-example 92-account-payment-stream
```

Monitor a specific account with optional direction filtering:

```bash
npm run run-example -- 92-account-payment-stream <account-id>
ACCOUNT_ID=<account-id> PAYMENT_FILTER=incoming npm run run-example 92-account-payment-stream
```

The example connects to a Horizon server, resolves or discovers an account to monitor, opens a Server-Sent Events stream via `server.payments().forAccount(...).cursor('now').stream(...)`, and displays every new payment record in real time — including the transaction hash, payment type, source and destination accounts, asset information, amount, and timestamp. Each record is labelled as incoming, outgoing, self, or related relative to the monitored account.

The `PAYMENT_FILTER` variable accepts `all` (default), `incoming`, or `outgoing`. Stream errors are logged with a reconnection notice rather than aborting — the SDK reconnects automatically after 15 seconds. Setting `STREAM_MAX_EVENTS` or `STREAM_DURATION_SECONDS` limits the run time, which is useful in CI. Leaving `ACCOUNT_ID` blank makes the example discover a recently active account, so it runs without any setup. Press Ctrl+C to shut down cleanly.

_Note: You can configure custom environment variables in a local `.env` file, including `HORIZON_URL`, `SOROBAN_RPC_URL`, `NETWORK_PASSPHRASE`, and `TRANSACTION_HASH`._

Run the account reserve and spendable balance analysis example:

```bash
npm run run-example 140-account-reserve-analysis
```

Analyse reserves for a specific account:

```bash
npm run run-example -- 140-account-reserve-analysis <account-id>
```

Output as JSON:

```bash
OUTPUT_JSON=true npm run run-example 140-account-reserve-analysis
```

Run the sequence number management example:

```bash
npm run run-example 141-sequence-number-management
```

Run the batch transaction construction example:

```bash
npm run run-example 142-batch-transaction-construction
```

Run in dry-run mode (build and inspect without submitting):

```bash
DRY_RUN=true npm run run-example 142-batch-transaction-construction
```

Run the transaction time bounds example:

```bash
npm run run-example 143-transaction-time-bounds
```

## Automated Example Validation

The repository includes an automated validation framework that discovers runnable examples and validates them in isolated subprocesses.

### Architecture

- **Discovery:** `src/validation/discovery.ts` recursively finds files under `src/examples` that match the configured file pattern.
- **Configuration:** `src/validation/validation.config.json` defines discovery rules, timeout behaviour, and exclusions.
- **Execution:** `src/validation/executor.ts` runs each example in its own Node.js process and captures standard output, standard error, duration, and runtime failures.
- **Reporting:** `src/validation/reporter.ts` builds a reusable summary object and renders CI-friendly report output.
- **Entrypoint:** `src/validate-examples.ts` is the CLI command used locally and in GitHub Actions.

### Run Locally

Run validation with CI-safe exclusions applied:

```bash
npm run validate:examples
```

Run all discovered examples, including excluded examples:

```bash
npm run validate:examples:all
```

Target specific examples:

## Usage
```bash
# Basic analysis
stellar-sdk-example-hub wasm-dominators contract.wasm

# JSON output
stellar-sdk-example-hub wasm-dominators contract.wasm --output json

# DOT graph output
stellar-sdk-example-hub wasm-dominators contract.wasm --output dot

# Comparison mode
stellar-sdk-example-hub wasm-dominators contract1.wasm --compare contract2.wasm
```

## Example Output
```json
{
  "functions": [
    {
      "index": 0,
      "name": "main",
      "cfg": {
        "blocks": [
          {
            "index": 0,
            "instructions": ["i32.const 42", "i32.store"],
            "dominators": [0],
            "immediateDominator": null,
            "depth": 0,
            "dominatedBlocks": 3
          }
        ],
        "edges": [
          {"from": 0, "to": 1, "type": "sequential"}
        ]
      },
      "metrics": {
        "maxDepth": 2,
        "entryCoverage": 1,
        "loopHeaders": [],
        "unreachableBlocks": []
      }
    }
  ]
}
```

## Development
The `match` property supports `*` wildcard patterns and is evaluated against the example name without the `.ts` extension.

### CI Integration

The CI workflow runs `npm run validate:examples` on every push and pull request. The step fails automatically when validation reports one or more failed examples.

### Adding New Examples

When a new file is added under `src/examples` and matches the configured file pattern, the validation framework discovers it automatically.

- If the example can run safely in CI, no additional validation registration is required.
- If the example cannot run reliably in CI, add an exclusion rule to `src/validation/validation.config.json` with a clear reason.

## Contributing

Contributions are welcome. To add or improve an example, read [CONTRIBUTING.md](./CONTRIBUTING.md) for the repository’s contribution guidance.

## Offline WASM Structure Analysis

The `stellar-api-inspector` CLI can inspect Soroban contract WASM artifacts without network access and without executing the module:

```bash
stellar-api-inspector wasm-memory src/contracts/sample/hello.wasm
stellar-api-inspector wasm-custom-sections src/contracts/sample/hello.wasm --json
stellar-api-inspector wasm-globals src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm
stellar-api-inspector wasm-instructions src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
```

`wasm-memory` reports imported and locally defined memories and tables, their indexes, element types, limits, and aggregate totals. `wasm-custom-sections` reports custom-section names, order, payload sizes, deterministic SHA-256 hashes, grouped sections, and largest sections. `wasm-globals` reports imported and locally defined globals, value types, mutability, and safely representable initialization expressions. `wasm-instructions` reports code-section function counts, instruction totals, instruction frequencies, category summaries, body sizes, and largest functions. Supplying a second WASM artifact enables deterministic comparison output for additions, removals, and structural changes.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for details.

## Horizon Market and History Examples 120-123

Monitor a transaction through its Horizon lifecycle:

```bash
npm run run-example 120-transaction-lifecycle-monitor
```

Set `TRANSACTION_HASH`, `POLL_INTERVAL_MS`, `POLL_TIMEOUT_MS`, and `JSON_OUTPUT=true` to configure non-interactive monitoring. If no hash is supplied, the example uses the latest Horizon transaction so it remains directly runnable.

Paginate an account's historical operations:

```bash
npm run run-example 121-account-history-pagination
```

Use `ACCOUNT_ID`, `PAGE_SIZE`, `MAX_RECORDS`, `OPERATION_TYPE`, and `JSON_OUTPUT=true` to configure account-history traversal. The example follows Horizon pagination links, prevents duplicate records, and stops at the requested maximum.

Inspect current order-book depth:

```bash
npm run run-example 122-order-book-inspection
```

Use `SELLING_ASSET`, `BUYING_ASSET`, `ORDER_BOOK_DEPTH`, and `JSON_OUTPUT=true`. Assets use `native`/`XLM` or `CODE:ISSUER`. Without an explicit pair, the example derives a recently traded pair from Horizon.

Analyze historical trades:

```bash
npm run run-example 123-trade-history-analysis
```

Use `SELLING_ASSET`, `BUYING_ASSET`, `TRADE_HISTORY_LIMIT`, `TRADE_FROM_TIME`, `TRADE_TO_TIME`, and `JSON_OUTPUT=true`. Time filters accept ISO-8601 values or Unix timestamps in seconds. Empty markets are reported as a valid zero-trade result.
# 🎓 Stellar SDK Example Hub

[![CI Status](https://github.com/your-org/stellar-sdk-example-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/your-org/stellar-sdk-example-hub/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A curated repository of runnable TypeScript examples demonstrating key features of the Stellar and Soroban JavaScript/TypeScript SDK (`@stellar/stellar-sdk`).

Designed to help developers build, sign, submit, inspect, and troubleshoot operations on the Stellar network.

## Examples Roadmap & Catalog

The repository currently includes the following runnable examples:

1. **`01-create-account`**: Keypair generation and Testnet funding through Friendbot.
2. **`02-payment`**: Building, signing, and submitting simple native XLM payments.
3. **`03-create-trustline`**: Setting up trustlines to receive non-native assets.
4. **`04-multisig`**: Multi-signature setup, changing thresholds, and gathering signatures.
5. **`05-soroban-invoke`**: Simulating and invoking smart contract methods.
6. **`07-claimable-balances`**: Creating a claimable balance and claiming it with predicates.
7. **`08-liquidity-pools`**: Liquidity pool identification, trustline setup, deposit, and withdrawal.
8. **`09-fee-bump`**: Wrapping a signed transaction in a sponsor-paid fee-bump transaction.
9. **`10-soroban-events`**: Subscribing to and decoding Soroban contract event streams.
10. **`11-sponsored-reserves`**: Demonstrating the sponsorship lifecycle with sponsored reserves and verification.
11. **`12-asset-issuance`**: Issuing a custom asset and locking the issuer account weight to zero.
12. **`13-soroban-deploy`**: Uploading and deploying a Soroban WASM smart contract.
13. **`14-time-locked-escrow`**: Demonstrating a transaction that is valid only within a defined time window.
14. **`15-account-merge`**: Merging an account into a destination account to recover its minimum reserve.
15. **`16-batched-operations`**: Bundling multiple payment operations into one atomic transaction.
16. **`17-offline-signing`**: Building unsigned transaction XDR, signing it offline, and verifying it.
17. **`18-soroban-errors`**: Intentionally triggering and parsing Soroban RPC and simulation errors.
18. **`189-soroban-transaction-polling`**: Polling Soroban transaction status with bounded exponential backoff, retries, timeout, and cancellation.
18. **`19-horizon-streaming`**: Subscribing to live Horizon Testnet payment events through Server-Sent Events.
19. **`20-sep10-authentication`**: SEP-10 challenge generation, signing, verification, and JWT issuance.
20. **`21-sep24-deposit-withdrawal`**: Running SEP-24 interactive deposit and withdrawal against a Testnet anchor.
21. **`22-advanced-multisig`**: Managing weighted signers, threshold tiers, signer rotation, and insufficient-signature failures.
22. **`22-manage-buy-offer`**: Creating, modifying, and deleting buy offers on the Stellar SDEX with `manageBuyOffer`.
23. **`23-soroban-upgrade`**: Deploying a Soroban contract, uploading upgraded WASM, executing an upgrade, and verifying persisted state.
24. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
25. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
26. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
27. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
28. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
29. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
30. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
31. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
32. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
33. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
34. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
35. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
36. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
37. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
38. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
39. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
40. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
41. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
42. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
43. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
44. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
45. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
46. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
47. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
48. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
49. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
50. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
51. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
52. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
53. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
54. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
55. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
56. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
57. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
58. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
59. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
60. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
61. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
62. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
63. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
64. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
65. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
66. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
67. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
68. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
69. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
70. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
71. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
72. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
73. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
74. **`148-result-code-decoder`**: Retrieving a transaction from Horizon and decoding transaction and operation result codes into categorized diagnostics, explanations, and troubleshooting suggestions.
74. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
75. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
76. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
77. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
78. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
79. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
80. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
81. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
82. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
83. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
84. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
85. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
86. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
87. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
88. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
89. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
90. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
91. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
92. **`62-payment-history`**: Retrieving recent account payment records, identifying incoming and outgoing transfers, and displaying amounts, assets, counterparties, ledgers, timestamps, and transaction hashes.
93. **`63-asset-discovery`**: Browsing Horizon asset records, filtering by asset code, distinguishing issuers, and displaying holder, balance, claimable-balance, liquidity-pool, and contract statistics.
94. **`64-liquidity-pool-inspection`**: Browsing available liquidity pools or inspecting a pool ID, including reserve assets, balances, pool shares, fees, and participating accounts.
95. **`65-offer-book-inspection`**: Inspecting active Stellar offers with selling and buying asset filters, seller details, prices, amounts, ledger references, and market summary statistics.
96. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
97. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
98. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
99. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signer hints, and XDR serialization round-trips.
100. **`150-mixed-operation-transaction`**: Building and inspecting one atomic transaction containing payment, Manage Data, and bump-sequence operations with operation-specific sources.
101. **`151-fee-bump-wrapping`**: Wrapping a base64 transaction envelope in a fee-bump, validating preserved inner fields and signatures, and inspecting the outer envelope.
96. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
97. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
98. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
99. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
100. **`100-authorization-entry-inspection`**: Decoding a `SorobanAuthorizationEntry` — distinguishing source-account from address credentials, walking the invocation tree including sub-invocations, decoding arguments, and reading the nonce and signature expiration ledger.
101. **`101-simulation-result-analysis`**: Interpreting every part of a `simulateTransaction` response — classifying success, error and restore-required outcomes, reading the resource budget and ledger footprint, decoding the return value, and decoding diagnostic events.
181. **`181-soroban-footprint-comparison`**: Comparing Soroban ledger footprints across multiple invocation variants, distinguishing read-only from read-write entries, spotting shared and divergent keys, flagging access-mode changes, and identifying the invocation with the smaller footprint.
185. **`185-soroban-ledger-entry-retrieval`**: Querying Soroban ledger entries via `getLedgerEntries`, validating and decoding raw `LedgerKey` XDR, supporting multiple common key types, and reporting entry metadata, TTL, missing/archived cases, and structured JSON output without mutating state.
**`186-soroban-rpc-diagnostics`**: Checking a Soroban RPC endpoint for health, network metadata, protocol version, latest ledger state, and stale-ledger diagnostics with configurable timeouts and JSON output.
**`187-soroban-rpc-pagination`**: Walking paginated Soroban RPC results with cursor propagation, page limits, empty-page handling, repeated-cursor detection, and resumable pagination metadata.

### Network health monitoring and Horizon/RPC availability

`319-network-health-monitoring` checks configured Horizon and Soroban RPC endpoints using read-only requests, measures response times, validates basic response shapes, and reports each endpoint as `healthy`, `degraded`, or `unhealthy`. It never constructs or submits a transaction.

```bash
npx ts-node src/examples/319-network-health-monitoring.ts --network testnet
npx ts-node src/examples/319-network-health-monitoring.ts --network mainnet --json
npx ts-node src/examples/319-network-health-monitoring.ts \
  --horizon-url https://horizon-testnet.stellar.org \
  --soroban-rpc-url https://soroban-testnet.stellar.org \
  --timeout 5000 --degraded-threshold 2000
```

Horizon is checked with a `GET /` request and validated against the root metadata shape (`network_passphrase`, version fields). Soroban RPC is checked with the read-only JSON-RPC `getHealth` method. Timeouts, transport failures, HTTP errors, malformed responses, and RPC-level errors are reported separately. URL credentials and query parameters are stripped before display.

Optional repeated checks are sequential (`--checks <n> --interval <ms>`), so a later request never overlaps an unfinished one. The process handles `SIGINT` by aborting before the next round. The default is a single finite check.

See [examples/network-health/README.md](./examples/network-health/README.md) for endpoint configuration, sample output, and limitations.
102. **`102-contract-storage-inspection`**: Probing contract storage keys across persistent and temporary durability, displaying raw `ScVal` XDR alongside decoded values, and handling missing keys and decoding failures without aborting the sweep.
103. **`103-storage-ttl-management`**: Reading a storage entry's `liveUntilLedgerSeq`, classifying how much life it has left, and building, simulating and submitting an `ExtendFootprintTTL` transaction — plus when to restore an archived entry instead.
23. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
24. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
25. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
26. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
27. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
28. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
29. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
30. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
31. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
32. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
33. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
34. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
35. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
36. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
37. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
35. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
35. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
36. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
37. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
38. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
39. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
35. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
36. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
35. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
36. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
37. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
38. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
39. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
40. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
41. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
42. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
43. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
44. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
45. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
46. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
47. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
48. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
49. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
50. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
51. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
52. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
53. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
54. **`190-soroban-transaction-event-monitor`**: Monitoring a submitted Soroban transaction by polling for its terminal state, extracting and decoding emitted contract events and diagnostic events, grouping them by contract and event type, and preserving raw XDR alongside decoded values.
54. **`191-soroban-contract-deployment-inspection`**: Inspecting a deployed Soroban contract by verifying its existence on the network, retrieving instance and code ledger entries, extracting TTL, last-modified ledger, and code hash, classifying the contract as active, expiring soon, or expired, and producing a read-only deployment verification report.
54. **`192-soroban-contract-code-inspection`**: Inspecting Soroban contract code metadata, extracting the deployed code identifier, retrieving TTL and ledger information, and optionally comparing a supplied WASM hash against the on-chain code identifier.
54. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
55. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
54. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
50. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
51. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
52. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
53. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
54. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
55. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
56. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
57. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
58. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
59. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
60. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
61. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
52. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
53. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
54. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
55. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
56. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
56. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
57. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
58. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
59. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
60. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
61. **`140-account-reserve-analysis`**: Inspecting an account's total XLM balance, reserve requirements, subentries, liabilities, sponsorship relationships, and estimated spendable XLM.
62. **`141-sequence-number-management`**: Retrieving on-ledger sequence numbers, allocating sequences locally for multiple pending transactions, detecting stale sequences, and refreshing from Horizon.
63. **`142-batch-transaction-construction`**: Constructing, inspecting, and optionally submitting a batch of independent transactions from one account with correctly ordered sequential sequence numbers.
64. **`143-transaction-time-bounds`**: Constructing transactions with time bounds, evaluating validity status (not-yet-valid, valid, expired), observing txTOO_EARLY and txTOO_LATE rejections, and detecting invalid ranges.
61. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
62. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
63. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
64. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signatures, signer hints, and XDR serialization round-trips.
61. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
62. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
63. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
64. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
65. **`82-transaction-time-bounds`**: Building, simulating, signing, and submitting a Soroban contract invocation with custom time bounds, demonstrating expired and invalid time-bounds handling, and explaining best practices for choosing validity windows.
65. **`80-offline-transaction-workflow`**: Building an unsigned transaction, serializing it to XDR, signing it in a simulated offline (air-gapped) environment, gracefully handling corrupted XDR, and reconstructing and submitting the signed transaction.
65. **`104-contract-restoration`**: Detecting archived Soroban contract ledger entries, building and simulating a `RestoreFootprint` transaction, submitting restoration when required, and verifying the contract becomes accessible again — with guidance on TTL extension versus restoration.
65. **`106-scval-serialization`**: Converting JavaScript values to Soroban ScVal objects and back with reusable helpers, displaying raw XDR, and explaining common serialization pitfalls.
65. **`105-contract-event-decoding`**: Retrieving Soroban contract events and decoding indexed topics and data payloads into human-readable values, with raw base64 XDR shown alongside decoded output.
65. **`107-contract-spec-introspection`**: Retrieving on-chain WASM, parsing Soroban ScSpec metadata, and displaying functions, arguments, return types, user-defined types, and documentation with dynamic function selection.
66. **`108-dynamic-contract-invocation`**: Discovering contract methods from runtime ScSpec metadata, encoding JavaScript arguments into the required `ScVal` types, simulating a dynamically constructed invocation, and decoding its return value.
67. **`109-soroban-transaction-preparation`**: Building and simulating a Soroban invocation, extracting resource limits, fees, footprint and authorization data, applying the simulation result, and inspecting the prepared unsigned transaction XDR.
68. **`110-soroban-transaction-submission`**: Preparing, signing and submitting a Soroban transaction, polling pending status until a terminal result, and displaying the hash, ledger, return value, resource allocation, fees and events.
69. **`111-soroban-transaction-error-diagnosis`**: Retrieving failed Soroban transactions, decoding transaction and diagnostic XDR, identifying failed invocations, classifying failure categories, and displaying actionable troubleshooting guidance.
70. **`188-soroban-transaction-inspection`**: Querying a Soroban transaction by hash, classifying its status, decoding the result/return value and diagnostics, and producing a structured read-only inspection report with polling and JSON output support.
65. **`81-transaction-preflight`**: Running the full Soroban preflight workflow — simulating an invocation, extracting the footprint/authorization/resource-fee data, assembling, signing, submitting, and confirming the final transaction.
65. **`83-multi-contract-transaction`**: Composing a single orchestrator contract invocation that touches multiple downstream contracts, simulating and submitting it, and explaining atomicity and execution order across contracts within one Soroban host invocation.
66. **`93-trustline-management`**: Creating, inspecting, updating, and removing asset trustlines — demonstrating changeTrust operations, trust limit configuration, authorization status inspection, and the 0.5 XLM reserve cost of each subentry.
67. **`92-account-payment-stream`**: Subscribing to a Horizon account payment stream, displaying incoming and outgoing payments in real time, handling stream errors with automatic reconnection, and explaining when streaming should be preferred over polling.
68. **`126-claimable-balance-management`**: Discovering, inspecting, filtering, and claiming eligible Stellar claimable balances end-to-end.
69. **`128-account-authorization-flags`**: Inspecting and managing issuer authorization flags, with both allowTrust and setTrustLineFlags authorization workflows.
70. **`130-sponsored-reserve-management`**: Sponsoring a trustline and a data entry, inspecting reserve responsibility, and revoking one entry's sponsorship.
71. **`131-path-payment-route-inspection`**: Discovering and ranking strict-receive path payment routes without submitting a payment.
68. **`139-account-offer-inspection`**: Inspect an account's open SDEX offers, grouped by trading pair with summary statistics.
69. **`138-account-merge-preflight`**: Inspect a Stellar account to determine merge readiness and identify blocking ledger states.
70. **`132-fee-bump-inspection`**: Decode and inspect fee-bump and normal transaction envelopes offline.
71.  **`136-transaction-fee-estimation`**: Estimate minimum transaction fees using Horizon network fee statistics across operation sizes.
72. **`120-transaction-lifecycle-monitor`**: Monitor a Horizon transaction until confirmation, failure, timeout, or temporary rate limiting, with ledger, fee, operation-count, and result information.
73. **`121-account-history-pagination`**: Traverse an account's Horizon operation history page by page with configurable page size, record limits, operation filtering, cursor-safe traversal, and duplicate prevention.
74. **`122-order-book-inspection`**: Inspect a Stellar trading pair's bids, asks, best prices, spread, midpoint, configurable depth, and summarized liquidity.
75. **`123-trade-history-analysis`**: Retrieve historical trades for a Stellar pair, filter by time, and calculate high, low, average price, traded volume, and trade count.
72. **`124-liquidity-pool-inspection`**: Retrieve and analyze an existing Stellar liquidity pool, its reserves, shares, and fees.
73. **`125-liquidity-pool-simulation`**: Simulate deposit and withdrawal operations on a liquidity pool to estimate share and asset changes.
74. **`127-trustline-management`**: Inspect, create, update, and remove asset trustlines for a Stellar account.
75. **`129-asset-clawback`**: Verify clawback configurations and simulate/execute asset recovery operations.
76. **`133-transaction-signature-verification`**: Decode a Stellar transaction envelope, extract signer hints, and cryptographically verify signatures against candidate public keys offline.
77. **`134-multisignature-threshold-inspection`**: Inspect an account's multisignature configuration (signers, weights, thresholds) and determine if a given transaction holds sufficient authorization.
78. **`135-transaction-preflight-validation`**: Run local and network-dependent preflight validation checks (sequence, fees, time bounds, signatures) on a transaction envelope prior to submission.
79. **`137-dynamic-fee-selection`**: Query Horizon fee statistics and dynamically calculate a transaction fee based on strategies like median, high priority, or custom multipliers, with safety caps.
80. **`157-horizon-pagination`**: Reusable pagination across Horizon transactions, operations, and payments with duplicate prevention, early termination, timeouts, and metrics.
81. **`158-resilient-horizon-streaming`**: Resilient Horizon streaming with cursor resume, duplicate/malformed event handling, exponential backoff reconnects, and stream statistics.
82. **`159-horizon-stream-filtering`**: Client-side AND/OR filtering pipeline for Horizon operation streams covering account, asset, operation type, success status, and amount ranges.
83. **`160-horizon-retry-rate-limit`**: Retry wrapper for transient Horizon failures and 429 rate limits with Retry-After parsing, exponential backoff, and request diagnostics.
84. **`177-soroban-event-decoding`**: Retrieve, filter, decode, and display Soroban contract events with topic and payload decoding, supporting configurable ledger ranges and event-type filtering.
85. **`178-soroban-contract-storage`**: Inspect Soroban contract storage entries across instance, persistent, and temporary durability tiers with decoded keys, values, and TTL information.
86. **`179-soroban-footprint-inspection`**: Extract and analyze the Soroban ledger footprint from a transaction simulation or envelope, distinguishing read-only from read-write entries and detecting duplicates.
87. **`180-soroban-resource-analysis`**: Analyze Soroban resource usage from simulation results with CPU instructions, memory, ledger read/write metrics, utilization percentages, and near-limit detection.
84. **`193-soroban-contract-interface`**: Inspecting deployed Soroban contract interfaces, exported functions, argument/return types, user-defined structs/enums/unions, and generating example call signatures.
85. **`194-soroban-contract-client-generator`**: Generating strongly typed TypeScript contract client wrappers, type definitions, method signatures, and ScVal conversion helpers from a Soroban contract specification.
86. **`195-soroban-interface-compatibility`**: Comparing two Soroban contract specifications to detect additions, removals, parameter/type changes, and classify breaking vs compatible modifications.
87. **`196-soroban-authorization-preparation`**: Preparing, inspecting, decoding, and round-trip verifying Soroban authorization entries and invocation trees without requesting secret keys or signing.
88. **`173-transaction-fee-estimation`**: Retrieving network fee information and comparing economy, standard, and priority fee strategies including fee-bump fees.
89. **`174-transaction-preflight-validation`**: Validating transaction structure, fee, sequence number, time bounds, and memo before signing, without ever submitting.
90. **`175-transaction-result-analysis`**: Decoding transaction and operation result codes into a structured diagnostic report with remediation hints.
91. **`176-soroban-contract-invocation`**: Preparing a Soroban contract invocation transaction with encoded ScVal arguments, envelope XDR, and transaction hash.
92. **`197-state-lifecycle`**: Offline Soroban contract-data entry lifecycle analysis: compare two or more ordered state snapshots, match entries by stable ledger-key identifiers, detect first-observed, persisting, modified, removed, and reappearing entries, track value, durability, lastModifiedLedgerSeq, and TTL changes, distinguish TTL increases and decreases, filter by contract ID, durability, or lifecycle transition type, and output JSON or human-readable reports.

84. **`116-soroban-token-contract`**: Inspect Soroban token metadata, balances, allowances, and optional total supply; construct and simulate a token transfer; and decode returned `ScVal` values.
85. **`117-soroban-auth-tree`**: Simulate Soroban authorization requirements and display readable root and nested invocation trees with signer, contract, function, argument, and signature information.
86. **`118-ledger-footprint-analysis`**: Simulate and compare Soroban ledger footprints, distinguish read-only and read-write entries, decode ledger keys, identify storage types, and display raw XDR.
87. **`119-soroban-resource-fee-analysis`**: Simulate and compare Soroban CPU, memory, ledger I/O, transaction resource limits, resource fees, inclusion fees, and total estimated transaction cost.
102. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences.
103. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema.
104. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema.
105. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline.
106. **`209-watch-events`**: Periodically monitors Soroban RPC for new contract events, decodes them in real-time, and avoids duplicate processing across polling cycles.
107. **`210-replay-events`**: Retrieves, decodes, and exports a chronological stream of Soroban events over a specific ledger range with JSON export support.
108. **`211-event-analytics`**: Analyzes historical Soroban event datasets to calculate aggregate usage statistics, top topics, and participating contract distributions.
109. **`212-event-validate`**: Verifies historical Soroban event payloads and structures against a provided schema, detailing missing fields, unexpected fields, and type mismatches.
110. **`224-state-deps`**: Offline state-dependency analysis tool that extracts observable references from a Soroban snapshot and builds an in-memory dependency graph.
111. **`201-scval`**: Interactive `ScVal` playground for encoding JSON to ScVal XDR and decoding base64 XDR back to human-readable JSON formats.
112. **`202-scval-validate`**: Validation checker verifying primitive and composite inputs structurally match an expected Soroban ScVal contract schema.
113. **`203-contract-args`**: Contract argument schema inspector to list callable functions, types, and generate example payload JSONs without modifying ledger state.
102. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences.
103. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema.
104. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema.
105. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline.
114. **`204-contract-template`**: Resolves a contract function's expected parameters and generates a reusable TypeScript invocation template and JSON argument placeholders.
115. **`205-build-args`**: Validates supplied JSON arguments against an expected interface and encodes them into the `ScVal[]` array required for invocation.
116. **`206-decode-return`**: Decodes a base64-encoded `ScVal` return value from a simulation or transaction result into human-readable JavaScript objects.
117. **`207-decode-event`**: Parses raw Soroban event JSON, independently decoding its indexed topics and event data payload into readable formats.

19. **`19-horizon-streaming`**: Subscribing to live Horizon Testnet payment events through Server-Sent Events.
20. **`20-sep10-authentication`**: SEP-10 challenge generation, signing, verification, and JWT issuance.
21. **`21-sep24-deposit-withdrawal`**: Running SEP-24 interactive deposit and withdrawal against a Testnet anchor.
22. **`22-advanced-multisig`**: Managing weighted signers, threshold tiers, signer rotation, and insufficient-signature failures.
23. **`22-manage-buy-offer`**: Creating, modifying, and deleting buy offers on the Stellar SDEX with `manageBuyOffer`.
24. **`23-soroban-upgrade`**: Deploying a Soroban contract, uploading upgraded WASM, executing an upgrade, and verifying persisted state.
25. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
26. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
27. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
28. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
29. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
30. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
31. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
32. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
33. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
34. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
35. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
36. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
37. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
38. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
39. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
40. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
41. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
42. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
43. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
44. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
45. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
46. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
47. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
48. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
49. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
50. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
51. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
52. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
53. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
54. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
55. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
56. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
57. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
58. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
59. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
60. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
61. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
62. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
63. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
64. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
65. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
66. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
67. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
68. **`217-wasm-roundtrip`**: Parse a Soroban contract WASM artifact, re-encode it, and verify structural integrity across the round trip — distinguishing byte-identical, structurally-equivalent, structurally-changed, and failed outcomes.
69. **`218-wasm-dominators`**: Construct per-function control-flow graphs and compute dominator trees for a Soroban contract WASM artifact — reporting immediate dominators, dominator depth, subtree sizes, loop-header dominators, unreachable blocks, DOT graph export, and two-artifact comparison mode.
68. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
69. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
70. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
71. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
72. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
73. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
74. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
75. **`148-result-code-decoder`**: Retrieving a transaction from Horizon and decoding transaction and operation result codes into categorized diagnostics, explanations, and troubleshooting suggestions.
76. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
77. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
78. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
79. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
80. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
81. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
82. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
83. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
84. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
85. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
86. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
87. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
88. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
89. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
90. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
91. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
92. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
93. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
94. **`62-payment-history`**: Retrieving recent account payment records, identifying incoming and outgoing transfers, and displaying amounts, assets, counterparties, ledgers, timestamps, and transaction hashes.
95. **`63-asset-discovery`**: Browsing Horizon asset records, filtering by asset code, distinguishing issuers, and displaying holder, balance, claimable-balance, liquidity-pool, and contract statistics.
96. **`64-liquidity-pool-inspection`**: Browsing available liquidity pools or inspecting a pool ID, including reserve assets, balances, pool shares, fees, and participating accounts.
97. **`65-offer-book-inspection`**: Inspecting active Stellar offers with selling and buying asset filters, seller details, prices, amounts, ledger references, and market summary statistics.
98. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
99. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
100. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
101. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signer hints, and XDR serialization round-trips.
102. **`150-mixed-operation-transaction`**: Building and inspecting one atomic transaction containing payment, Manage Data, and bump-sequence operations with operation-specific sources.
103. **`151-fee-bump-wrapping`**: Wrapping a base64 transaction envelope in a fee-bump, validating preserved inner fields and signatures, and inspecting the outer envelope.
104. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
105. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
106. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
107. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
108. **`100-authorization-entry-inspection`**: Decoding a `SorobanAuthorizationEntry` — distinguishing source-account from address credentials, walking the invocation tree including sub-invocations, decoding arguments, and reading the nonce and signature expiration ledger.
109. **`101-simulation-result-analysis`**: Interpreting every part of a `simulateTransaction` response — classifying success, error and restore-required outcomes, reading the resource budget and ledger footprint, decoding the return value, and decoding diagnostic events.
110. **`181-soroban-footprint-comparison`**: Comparing Soroban ledger footprints across multiple invocation variants, distinguishing read-only from read-write entries, spotting shared and divergent keys, flagging access-mode changes, and identifying the invocation with the smaller footprint.
111. **`102-contract-storage-inspection`**: Probing contract storage keys across persistent and temporary durability, displaying raw `ScVal` XDR alongside decoded values, and handling missing keys and decoding failures without aborting the sweep.
112. **`103-storage-ttl-management`**: Reading a storage entry's `liveUntilLedgerSeq`, classifying how much life it has left, and building, simulating and submitting an `ExtendFootprintTTL` transaction — plus when to restore an archived entry instead.
113. **`23-manage-data-entries`**: Creating, updating, querying, and removing account data entries with `manageData`.
114. **`24-create-passive-sell-offer`**: Creating a passive sell offer on the SDEX for resting liquidity provision.
115. **`24-cross-contract-invoke`**: Demonstrating cross-contract invocation, authorization, and returned values.
116. **`25-account-flags`**: Viewing and modifying issuer account authorization flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, and `AUTH_IMMUTABLE`).
117. **`26-sponsored-claimable-balance`**: Creating a sponsored claimable balance and claiming it from the recipient account.
118. **`27-manage-sell-offer`**: Creating, updating, and removing sell offers directly on the SDEX.
119. **`28-trustline-authorization`**: Authorizing, deauthorizing, and reauthorizing an asset trustline.
120. **`29-account-home-domain`**: Setting, inspecting, updating, and removing an account home domain.
121. **`29-inflation-destination`**: Setting, inspecting, and removing an account inflation destination.
122. **`30-end-sponsoring-reserves`**: Completing the lifecycle of sponsored reserves and inspecting the resulting account state.
123. **`30-horizon-pagination`**: Retrieving and traversing paginated Horizon records safely across multiple pages.
124. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
125. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
126. **`96-fee-bump-recovery-workflow`**: Recover a low-fee transaction by submitting a higher-fee fee-bump replacement.
127. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
128. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
129. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
130. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
131. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
132. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
133. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
134. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
135. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
136. **`32-ledger-bounds`**: Building transactions with ledger bounds, querying the current ledger sequence, and demonstrating out-of-range rejections.
137. **`33-fee-bump-replacement`**: Wrapping a signed inner transaction in a fee-bump envelope with a higher fee and a separate fee-source account.
138. **`37-strict-send-path-payment`**: Executing a strict-send path payment and observing the amount received.
139. **`36-strict-receive-path-payment`**: Executing a strict-receive path payment with a fixed destination amount and a maximum source spend.
140. **`35-revoke-sponsorship`**: Revoking sponsorship from a sponsored data entry and observing reserve responsibility shift back to the owner.
141. **`38-account-signer-management`**: Managing account signers and weights for multi-party authorization.
142. **`39-account-thresholds`**: Configuring and verifying low, medium, and high account thresholds while restoring the original account configuration.
143. **`41-sponsored-reserve-inspection`**: Inspecting sponsored and sponsoring ledger entries, identifying sponsorship relationships, and calculating reserve impact.
144. **`42-account-sequence-numbers`**: Retrieving, consuming, and correctly managing account sequence numbers across ordered transactions.
145. **`44-resilient-horizon-stream`**: Consuming a Horizon payment stream with cursor resume, controlled reconnection backoff, and graceful shutdown.
146. **`45-horizon-effects`**: Querying Horizon transaction effects, interpreting common effect types, and comparing operation intent to ledger state changes.
147. **`46-transaction-detail-inspection`**: Retrieving a Horizon transaction by hash and inspecting its metadata, result status, memo, envelope, and XDR information.
148. **`47-account-data-entries`**: Creating, reading, updating, and removing account data entries while explaining reserve implications.
149. **`48-asset-authorization-flags`**: Configuring issuer authorization flags and observing trustline authorization and revocation behavior.
150. **`49-claimable-balance-inspection`**: Inspecting claimable balances, claimants, and predicates with claimant-based Horizon filtering.
151. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
152. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
153. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
154. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
155. **`190-soroban-transaction-event-monitor`**: Monitoring a submitted Soroban transaction by polling for its terminal state, extracting and decoding emitted contract events and diagnostic events, grouping them by contract and event type, and preserving raw XDR alongside decoded values.
156. **`191-soroban-contract-deployment-inspection`**: Inspecting a deployed Soroban contract by verifying its existence on the network, retrieving instance and code ledger entries, extracting TTL, last-modified ledger, and code hash, classifying the contract as active, expiring soon, or expired, and producing a read-only deployment verification report.
157. **`192-soroban-contract-code-inspection`**: Inspecting Soroban contract code metadata, extracting the deployed code identifier, retrieving TTL and ledger information, and optionally comparing a supplied WASM hash against the on-chain code identifier.
158. **`244-wasm-memory` / `wasm-memory`**: Offline WebAssembly memory and table analysis for Soroban contract artifacts, including imported and locally defined resources, limits, aggregate statistics, and artifact comparisons.
159. **`245-wasm-custom-sections` / `wasm-custom-sections`**: Offline custom-section inspection with deterministic payload hashes, grouped metadata, total custom-section size, largest-section reporting, and artifact comparisons.
160. **`246-wasm-globals` / `wasm-globals`**: Offline global definition analysis covering imported and locally defined globals, value types, mutability, initialization expressions, aggregate statistics, and artifact comparisons.
161. **`247-wasm-instructions` / `wasm-instructions`**: Offline code-section instruction statistics covering function body sizes, instruction frequencies, category summaries, largest functions, and artifact comparisons.
162. **`219-wasm-recursion` / `wasm-recursion`**: Offline WASM call-graph recursion and cycle analysis — detecting direct self-recursion, mutual recursion, and multi-function strongly connected components; reporting shortest cycle lengths, most-connected recursive functions, conservative indirect-call resolution, DOT graph export, and two-artifact comparison mode.
163. **`66-ledger-effects`**: Retrieving every effect produced by one closed ledger, grouping them by effect type and category, and summarizing the state changes a ledger introduced.
163. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
164. **`67-soroban-contract-events`**: Querying Soroban contract events over a ledger range, decoding event topics and data payloads, and reporting the ledger and transaction that produced each event.
165. **`50-asset-issuer-discovery`**: Querying Horizon for an issued asset by code and issuer, displaying trustline/holder counts and authorization flags.
166. **`51-failed-transaction-analysis`**: Inspecting failed transaction result codes and operation errors with human-readable diagnostics.
167. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
168. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
169. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
170. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
171. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
172. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
173. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
174. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
175. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
176. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
177. **`52-account-balance-history`**: Reconstructing a simple native XLM balance history from recent Horizon effects with transaction and ledger references.
178. **`53-ledger-inspection`**: Retrieving and inspecting a Horizon ledger's sequence, close time, transaction/operation counts, protocol version, and base fee.
179. **`54-fee-stats`**: Inspecting network fee statistics, fee percentiles, capacity usage, and recommended fee values.
180. **`55-trade-history`**: Retrieving completed SDEX trades for an asset pair, displaying prices, amounts, and transaction references, and calculating traded volume and average price.
181. **`60-network-configuration`**: Selecting Testnet vs Mainnet Horizon / Soroban RPC endpoints, binding `TransactionBuilder` to the correct network passphrase, detecting mismatched configuration, and explaining why a transaction signed for one network cannot be submitted to another.
182. **`56-account-flags-inspection`**: Inspecting Horizon account flags (`auth_required`, `auth_revocable`, `auth_immutable`, `auth_clawback_enabled`), master key state, and restrictive configurations during an account audit.
183. **`57-account-reserve-calculator`**: Calculating account minimum reserve requirements and available XLM balance from ledger entry breakdowns.
184. **`58-account-relationship-discovery`**: Discovering and grouping account relationships including signers, asset issuers, sponsorships, and counterparties.
185. **`59-account-offer-inspection`**: Inspecting an account's active SDEX offers, selling/buying assets, prices, amounts, and approximate fill volumes.
186. **`61-horizon-resource-filtering`**: Building filtered Horizon queries across transactions, operations, payments, and effects with cursor-based pagination.
187. **`140-account-reserve-analysis`**: Inspecting an account's total XLM balance, reserve requirements, subentries, liabilities, sponsorship relationships, and estimated spendable XLM.
188. **`141-sequence-number-management`**: Retrieving on-ledger sequence numbers, allocating sequences locally for multiple pending transactions, detecting stale sequences, and refreshing from Horizon.
189. **`142-batch-transaction-construction`**: Constructing, inspecting, and optionally submitting a batch of independent transactions from one account with correctly ordered sequential sequence numbers.
190. **`143-transaction-time-bounds`**: Constructing transactions with time bounds, evaluating validity status (not-yet-valid, valid, expired), observing txTOO_EARLY and txTOO_LATE rejections, and detecting invalid ranges.
191. **`84-muxed-account-handling`**: Creating, parsing, and validating muxed accounts and extracting base account IDs and muxed identifiers.
192. **`85-transaction-fee-estimation`**: Estimating transaction fees from network fee statistics across low, recommended, and high priority levels.
193. **`86-transaction-memo-handling`**: Building and decoding MEMO_TEXT, MEMO_ID, MEMO_HASH, and MEMO_RETURN memos with size and privacy guidance.
194. **`87-transaction-envelope-inspection`**: Inspecting transaction envelopes, signatures, signer hints, and XDR serialization round-trips.
195. **`68-soroban-contract-simulation`**: Simulating a Soroban contract invocation, inspecting resource estimates and returned values, and assembling the footprint-bearing transaction without broadcasting.
196. **`69-soroban-contract-storage`**: Retrieving and inspecting Soroban contract storage entries via `getLedgerEntries`, decoding keys and values, and explaining instance, persistent, and temporary storage durability.
197. **`70-soroban-authorization`**: Invoking an authorized Soroban contract method, obtaining and signing authorization entries from simulation, and explaining how authorization differs from transaction signatures.
198. **`71-soroban-storage-update`**: Demonstrating the complete lifecycle of a Soroban storage update — reading initial state, simulating and submitting the modifying transaction, polling for confirmation, and verifying the updated value.
199. **`82-transaction-time-bounds`**: Building, simulating, signing, and submitting a Soroban contract invocation with custom time bounds, demonstrating expired and invalid time-bounds handling, and explaining best practices for choosing validity windows.
200. **`80-offline-transaction-workflow`**: Building an unsigned transaction, serializing it to XDR, signing it in a simulated offline (air-gapped) environment, gracefully handling corrupted XDR, and reconstructing and submitting the signed transaction.
201. **`104-contract-restoration`**: Detecting archived Soroban contract ledger entries, building and simulating a `RestoreFootprint` transaction, submitting restoration when required, and verifying the contract becomes accessible again — with guidance on TTL extension versus restoration.
202. **`106-scval-serialization`**: Converting JavaScript values to Soroban ScVal objects and back with reusable helpers, displaying raw XDR, and explaining common serialization pitfalls.
203. **`105-contract-event-decoding`**: Retrieving Soroban contract events and decoding indexed topics and data payloads into human-readable values, with raw base64 XDR shown alongside decoded output.
204. **`107-contract-spec-introspection`**: Retrieving on-chain WASM, parsing Soroban ScSpec metadata, and displaying functions, arguments, return types, user-defined types, and documentation with dynamic function selection.
205. **`108-dynamic-contract-invocation`**: Discovering contract methods from runtime ScSpec metadata, encoding JavaScript arguments into the required `ScVal` types, simulating a dynamically constructed invocation, and decoding its return value.
206. **`109-soroban-transaction-preparation`**: Building and simulating a Soroban invocation, extracting resource limits, fees, footprint and authorization data, applying the simulation result, and inspecting the prepared unsigned transaction XDR.
207. **`110-soroban-transaction-submission`**: Preparing, signing and submitting a Soroban transaction, polling pending status until a terminal result, and displaying the hash, ledger, return value, resource allocation, fees and events.
208. **`111-soroban-transaction-error-diagnosis`**: Retrieving failed Soroban transactions, decoding transaction and diagnostic XDR, identifying failed invocations, classifying failure categories, and displaying actionable troubleshooting guidance.
209. **`188-soroban-transaction-inspection`**: Querying a Soroban transaction by hash, classifying its status, decoding the result/return value and diagnostics, and producing a structured read-only inspection report with polling and JSON output support.
210. **`81-transaction-preflight`**: Running the full Soroban preflight workflow — simulating an invocation, extracting the footprint/authorization/resource-fee data, assembling, signing, submitting, and confirming the final transaction.
211. **`83-multi-contract-transaction`**: Composing a single orchestrator contract invocation that touches multiple downstream contracts, simulating and submitting it, and explaining atomicity and execution order across contracts within one Soroban host invocation.
212. **`93-trustline-management`**: Creating, inspecting, updating, and removing asset trustlines — demonstrating changeTrust operations, trust limit configuration, authorization status inspection, and the 0.5 XLM reserve cost of each subentry.
213. **`92-account-payment-stream`**: Subscribing to a Horizon account payment stream, displaying incoming and outgoing payments in real time, handling stream errors with automatic reconnection, and explaining when streaming should be preferred over polling.
214. **`126-claimable-balance-management`**: Discovering, inspecting, filtering, and claiming eligible Stellar claimable balances end-to-end.
215. **`128-account-authorization-flags`**: Inspecting and managing issuer authorization flags, with both allowTrust and setTrustLineFlags authorization workflows.
216. **`130-sponsored-reserve-management`**: Sponsoring a trustline and a data entry, inspecting reserve responsibility, and revoking one entry's sponsorship.
217. **`131-path-payment-route-inspection`**: Discovering and ranking strict-receive path payment routes without submitting a payment.
218. **`139-account-offer-inspection`**: Inspect an account's open SDEX offers, grouped by trading pair with summary statistics.
219. **`138-account-merge-preflight`**: Inspect a Stellar account to determine merge readiness and identify blocking ledger states.
220. **`132-fee-bump-inspection`**: Decode and inspect fee-bump and normal transaction envelopes offline.
221. **`136-transaction-fee-estimation`**: Estimate minimum transaction fees using Horizon network fee statistics across operation sizes.
222. **`120-transaction-lifecycle-monitor`**: Monitor a Horizon transaction until confirmation, failure, timeout, or temporary rate limiting, with ledger, fee, operation-count, and result information.
223. **`121-account-history-pagination`**: Traverse an account's Horizon operation history page by page with configurable page size, record limits, operation filtering, cursor-safe traversal, and duplicate prevention.
224. **`122-order-book-inspection`**: Inspect a Stellar trading pair's bids, asks, best prices, spread, midpoint, configurable depth, and summarized liquidity.
225. **`123-trade-history-analysis`**: Retrieve historical trades for a Stellar pair, filter by time, and calculate high, low, average price, traded volume, and trade count.
226. **`124-liquidity-pool-inspection`**: Retrieve and analyze an existing Stellar liquidity pool, its reserves, shares, and fees.
227. **`125-liquidity-pool-simulation`**: Simulate deposit and withdrawal operations on a liquidity pool to estimate share and asset changes.
228. **`127-trustline-management`**: Inspect, create, update, and remove asset trustlines for a Stellar account.
229. **`129-asset-clawback`**: Verify clawback configurations and simulate/execute asset recovery operations.
230. **`133-transaction-signature-verification`**: Decode a Stellar transaction envelope, extract signer hints, and cryptographically verify signatures against candidate public keys offline.
231. **`134-multisignature-threshold-inspection`**: Inspect an account's multisignature configuration (signers, weights, thresholds) and determine if a given transaction holds sufficient authorization.
232. **`135-transaction-preflight-validation`**: Run local and network-dependent preflight validation checks (sequence, fees, time bounds, signatures) on a transaction envelope prior to submission.
233. **`137-dynamic-fee-selection`**: Query Horizon fee statistics and dynamically calculate a transaction fee based on strategies like median, high priority, or custom multipliers, with safety caps.
234. **`157-horizon-pagination`**: Reusable pagination across Horizon transactions, operations, and payments with duplicate prevention, early termination, timeouts, and metrics.
235. **`158-resilient-horizon-streaming`**: Resilient Horizon streaming with cursor resume, duplicate/malformed event handling, exponential backoff reconnects, and stream statistics.
236. **`159-horizon-stream-filtering`**: Client-side AND/OR filtering pipeline for Horizon operation streams covering account, asset, operation type, success status, and amount ranges.
237. **`160-horizon-retry-rate-limit`**: Retry wrapper for transient Horizon failures and 429 rate limits with Retry-After parsing, exponential backoff, and request diagnostics.
238. **`177-soroban-event-decoding`**: Retrieve, filter, decode, and display Soroban contract events with topic and payload decoding, supporting configurable ledger ranges and event-type filtering.
239. **`178-soroban-contract-storage`**: Inspect Soroban contract storage entries across instance, persistent, and temporary durability tiers with decoded keys, values, and TTL information.
240. **`179-soroban-footprint-inspection`**: Extract and analyze the Soroban ledger footprint from a transaction simulation or envelope, distinguishing read-only from read-write entries and detecting duplicates.
241. **`180-soroban-resource-analysis`**: Analyze Soroban resource usage from simulation results with CPU instructions, memory, ledger read/write metrics, utilization percentages, and near-limit detection.
242. **`193-soroban-contract-interface`**: Inspecting deployed Soroban contract interfaces, exported functions, argument/return types, user-defined structs/enums/unions, and generating example call signatures.
243. **`194-soroban-contract-client-generator`**: Generating strongly typed TypeScript contract client wrappers, type definitions, method signatures, and ScVal conversion helpers from a Soroban contract specification.
244. **`195-soroban-interface-compatibility`**: Comparing two Soroban contract specifications to detect additions, removals, parameter/type changes, and classify breaking vs compatible modifications.
245. **`196-soroban-authorization-preparation`**: Preparing, inspecting, decoding, and round-trip verifying Soroban authorization entries and invocation trees without requesting secret keys or signing.
246. **`173-transaction-fee-estimation`**: Retrieving network fee information and comparing economy, standard, and priority fee strategies including fee-bump fees.
247. **`174-transaction-preflight-validation`**: Validating transaction structure, fee, sequence number, time bounds, and memo before signing, without ever submitting.
248. **`175-transaction-result-analysis`**: Decoding transaction and operation result codes into a structured diagnostic report with remediation hints.
249. **`176-soroban-contract-invocation`**: Preparing a Soroban contract invocation transaction with encoded ScVal arguments, envelope XDR, and transaction hash.
250. **`197-state-lifecycle`**: Offline Soroban contract-data entry lifecycle analysis: compare two or more ordered state snapshots, match entries by stable ledger-key identifiers, detect first-observed, persisting, modified, removed, and reappearing entries, track value, durability, lastModifiedLedgerSeq, and TTL changes, distinguish TTL increases and decreases, filter by contract ID, durability, or lifecycle transition type, and output JSON or human-readable reports.

- **`197-soroban-authorization-signature-inspection`**: Decode authorization-entry XDR, credentials, invocation trees, and signature structure without private keys, signing, or submission.
- **`198-soroban-ttl`**: Read-only TTL analysis for the contract instance plus optional supplied storage keys.
- **`199-soroban-state-report`**: Consolidated state footprint and TTL-risk report with grouping, filters, limits, raw-value preservation, and JSON output.
- **`200-decode-ledger-key`**: Offline base64 ledger-key XDR decoder supporting Soroban contract-data, contract-code, and TTL keys.

```bash
npm run run-example 197-soroban-authorization-signature-inspection
stellar-api-inspector auth-signature <authorizationEntryXdr> --json
stellar-api-inspector soroban-ttl <contractId> --key symbol:counter --warning-ledgers 500
stellar-api-inspector soroban-state-report <contractId> --key symbol:counter --warning-ledgers 1000 --json
stellar-api-inspector decode-ledger-key <ledgerKeyXdr> --compact
```

The TTL/report commands always inspect the contract instance and additionally inspect supplied persistent/temporary storage keys. They are descriptive and read-only.

251. **`116-soroban-token-contract`**: Inspect Soroban token metadata, balances, allowances, and optional total supply; construct and simulate a token transfer; and decode returned `ScVal` values.
252. **`117-soroban-auth-tree`**: Simulate Soroban authorization requirements and display readable root and nested invocation trees with signer, contract, function, argument, and signature information.
253. **`118-ledger-footprint-analysis`**: Simulate and compare Soroban ledger footprints, distinguish read-only and read-write entries, decode ledger keys, identify storage types, and display raw XDR.
254. **`119-soroban-resource-fee-analysis`**: Simulate and compare Soroban CPU, memory, ledger I/O, transaction resource limits, resource fees, inclusion fees, and total estimated transaction cost.
255. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences.
256. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema.
257. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema.
258. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline.

- **`221-state-structure`**: Analyze decoded Soroban state recursively, including vector/map sizes, empty collections, nesting depth, thresholds, map key/value type combinations, and recurring structural patterns.
- **`222-state-schema`**: Infer a descriptive, non-authoritative schema from observed state values, nested structures, optional fields, and conflicting type observations.
- **`223-state-check`**: Check snapshots for duplicate keys, conflicting representations, undecodable values, and TTL/ledger-sequence inconsistencies.
- **`226-state-merge`**: Merge two or more snapshots offline with identical-entry deduplication, conflict detection, `error`/`first`/`latest` strategies, filtering, deterministic ordering, and optional output files.

```bash
stellar-api-inspector state-structure snapshot.json --depth-threshold 5 --collection-threshold 20
stellar-api-inspector state-schema snapshot.json --max-depth 8 --json
stellar-api-inspector state-check snapshot.json --strictness strict
stellar-api-inspector state-merge before.json after.json -o merged.json
stellar-api-inspector state-merge a.json b.json c.json --conflict latest -o merged.json --json
```

These commands operate entirely offline and never mutate supplied snapshots. Schema output is inferred from observed data and is not authoritative contract metadata. 259. **`209-watch-events`**: Periodically monitors Soroban RPC for new contract events, decodes them in real-time, and avoids duplicate processing across polling cycles. 260. **`210-replay-events`**: Retrieves, decodes, and exports a chronological stream of Soroban events over a specific ledger range with JSON export support. 261. **`211-event-analytics`**: Analyzes historical Soroban event datasets to calculate aggregate usage statistics, top topics, and participating contract distributions. 262. **`212-event-validate`**: Verifies historical Soroban event payloads and structures against a provided schema, detailing missing fields, unexpected fields, and type mismatches. 263. **`224-state-deps`**: Offline state-dependency analysis tool that extracts observable references from a Soroban snapshot and builds an in-memory dependency graph. 264. **`201-scval`**: Interactive `ScVal` playground for encoding JSON to ScVal XDR and decoding base64 XDR back to human-readable JSON formats. 265. **`202-scval-validate`**: Validation checker verifying primitive and composite inputs structurally match an expected Soroban ScVal contract schema. 266. **`203-contract-args`**: Contract argument schema inspector to list callable functions, types, and generate example payload JSONs without modifying ledger state. 267. **`213-event-schema-diff`**: Compare two Soroban event schema definitions and output structural differences. 268. **`214-event-types`**: Generate strongly typed TypeScript interfaces and ScVal decoding helpers from a Soroban event schema. 269. **`215-event-compat`**: Verify if a collection of actual Soroban events can be decoded and represented against an expected schema. 270. **`216-state-diff`**: Compare two Soroban contract state snapshots to find added, removed, modified, and TTL-adjusted ledger entries offline. 271. **`204-contract-template`**: Resolves a contract function's expected parameters and generates a reusable TypeScript invocation template and JSON argument placeholders. 272. **`205-build-args`**: Validates supplied JSON arguments against an expected interface and encodes them into the `ScVal[]` array required for invocation. 273. **`206-decode-return`**: Decodes a base64-encoded `ScVal` return value from a simulation or transaction result into human-readable JavaScript objects. 274. **`207-decode-event`**: Parses raw Soroban event JSON, independently decoding its indexed topics and event data payload into readable formats.

Analyze Soroban contract-data entry lifecycle across two ordered snapshots:

```bash
npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Analyze across three or more snapshots and emit JSON:

```bash
npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json snapshot-003.json
JSON_OUTPUT=true npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json snapshot-003.json
```

Filter by contract ID, durability, or lifecycle transition type:

```bash
CONTRACT_ID_FILTER=CCONTRACTID... DURABILITY_FILTER=persistent TRANSITION_FILTER=modified \
  npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Enable snapshot ordering validation (requires `ledger` metadata in each snapshot file):

```bash
VALIDATE_SNAPSHOT_ORDER=true npm run run-example -- 197-state-lifecycle snapshot-001.json snapshot-002.json
```

Each snapshot file is a JSON array of entry objects, or an object with an optional `ledger` field and an `entries` array:

```json
{
  "ledger": 12500,
  "entries": [
    {
      "ledgerKey": "AAAAAA==",
      "contractId": "CCONTRACT...",
      "durability": "persistent",
      "lastModifiedLedgerSeq": 12345,
      "liveUntilLedgerSeq": 12999,
      "valueXdr": "AAAAB...",
      "valueDecoded": "counter=42"
    }
  ]
}
```

The analysis is completely offline. It matches entries across snapshots using stable `ledgerKey` identifiers and reports first-observed, persisting, modified, removed, and reappearing entries together with TTL increases, decreases, and unchanged TTLs. Raw `valueXdr` is preserved for all value changes. Partially decoded entries do not terminate the analysis. Results are deterministic for identical input snapshots.

## Installation

Ensure you have [Node.js](https://nodejs.org/) version 18.0.0 or later installed.

Clone the repository and install its dependencies:

```bash
git clone https://github.com/your-org/stellar-sdk-example-hub.git
cd stellar-sdk-example-hub
npm install
```

## Running Examples

The repository includes a central runner for selecting and executing examples.

### Interactive Mode

Run the interactive runner:

```bash
npm run dev
```

Select an example with the arrow keys, provide any requested parameters, and confirm execution.

The transaction-detail inspection example prompts for a transaction hash. Leaving the prompt blank causes it to inspect the latest transaction returned by the connected Horizon server.

### Direct Run

Run a specific example by passing its catalog name:

```bash
npm run run-example 01-create-account
```

Poll a Soroban transaction until it succeeds or fails:

```bash
npm run run-example -- 189-soroban-transaction-polling <transaction-hash>
```

Set `SOROBAN_RPC_URL`, `TRANSACTION_HASH`, and optionally `POLL_INTERVAL_MS`, `POLL_BACKOFF_MULTIPLIER`, `POLL_MAX_INTERVAL_MS`, `POLL_TIMEOUT_MS`, `POLL_RPC_RETRIES`, or `JSON_OUTPUT=true` to configure the workflow.

Run the account-threshold configuration example:

```bash
npm run run-example 39-account-thresholds
```

Run the sponsored reserve inspection example:

```bash
npm run run-example 41-sponsored-reserve-inspection
```

Run the account sequence-number management example:

```bash
npm run run-example 42-account-sequence-numbers
```

Inspect the latest transaction returned by Horizon:

```bash
npm run run-example 46-transaction-detail-inspection
```

Inspect Horizon effects for the latest transaction:

```bash
npm run run-example 45-horizon-effects
```

Decode transaction and operation result codes for a transaction hash:

```bash
npm run run-example -- 148-result-code-decoder <transaction-hash>
```

Print the same diagnostic report as JSON:

```bash
npm run run-example -- 148-result-code-decoder <transaction-hash> --json
```

The hash can also be supplied through `TRANSACTION_HASH`, the Horizon endpoint through `HORIZON_URL`, and JSON output through `JSON_OUTPUT=true`. Unknown result codes remain visible in the report with a generic explanation and protocol-documentation guidance.

Build and inspect a mixed-operation transaction in dry-run mode:

```bash
npm run run-example -- 150-mixed-operation-transaction <source-account>
```

The example loads the source account from Horizon, validates the serialized envelope locally, and does not submit it. Use `--json` for structured output. `SOURCE_ACCOUNT`, `HORIZON_URL`, `DRY_RUN`, and `JSON_OUTPUT` can also configure the run; submission is intentionally disabled because the generated operation-specific accounts are demonstration identities.

Wrap and validate a base64 inner transaction envelope as a fee bump:

```bash
npm run run-example -- 151-fee-bump-wrapping <inner-envelope-xdr> <fee-source-account> 500 --json
```

The example loads the fee-source account from Horizon, compares the inner source, sequence, operations, memo, time bounds, hash, and signatures before and after wrapping, and keeps submission disabled. Set `INNER_ENVELOPE_XDR`, `FEE_SOURCE_ACCOUNT`, `FEE_BUMP_BASE_FEE`, `HORIZON_URL`, and `JSON_OUTPUT` instead of passing arguments. Set `FEE_SOURCE_SECRET` only when demonstrating outer fee-bump signing; the secret is never printed.

Run account data entry management (create, update, remove):

```bash
npm run run-example 47-account-data-entries
```

Inspect decoded account data entries and Manage Data state:

```bash
npm run run-example 89-account-data-inspection
```

Query and inspect claimable balances with claimant-based Horizon filtering:

```bash
npm run run-example 88-claimable-balance-inspection
```

Run asset authorization flag and trustline authorization workflow:

```bash
npm run run-example 48-asset-authorization-flags
```

Inspect claimable balances and claimant predicates:

```bash
npm run run-example 49-claimable-balance-inspection
```

Inspect account data entries and decoded base64 values:

```bash
npm run run-example 89-account-data-inspection
```

Query and inspect claimable balances with claimant-based Horizon filtering:

```bash
npm run run-example 88-claimable-balance-inspection
```

Inspect every effect produced by a closed ledger:

```bash
npm run run-example 66-ledger-effects
```

Inspect a specific ledger and raise the result limit by passing them as additional command-line arguments:

```bash
npm run run-example -- 66-ledger-effects <ledger-sequence> 100
```

The same values can be supplied through the `LEDGER_SEQUENCE` and `EFFECT_LIMIT` environment variables, and the Horizon endpoint through `HORIZON_URL` (defaulting to `https://horizon-testnet.stellar.org`). Leaving the ledger sequence blank inspects the latest closed ledger, so the example runs without any setup.

This example is read-only. It prints the ledger header (close time, transaction counts, operation count), then every effect with its type, affected account, and ledger sequence, followed by a breakdown grouped by effect type and by category (account balances, trustlines, DEX activity, claimable balances, liquidity pools, sponsorship, smart contracts) and summary statistics: distinct effect types, accounts touched, operations and transactions involved, and effects per operation.

Effect records do not carry a ledger field of their own. The ledger sequence, the transaction's position within that ledger, and the operation's position within that transaction are all decoded from the effect ID, which is the operation's TOID (`ledgerSequence << 32 | transactionOrder << 12 | operationIndex`) followed by the effect index.

Ledger effects differ from transaction effects and account effects in scope, not in record shape. Ledger effects cover every transaction in one closed ledger — a complete, bounded slice of history that will never change. Transaction effects (`45-horizon-effects`) cover one submission across its operations, which is what you want after submitting. Account effects cover one participant across all of history, spanning many ledgers and growing as the account stays active. The same `account_credited` record, with the same ID, can be returned by all three endpoints.

Invalid ledger sequences are rejected before any request is made, and a ledger that Horizon does not have — not yet closed, never ingested, or pruned — is reported with the latest available sequence rather than as an opaque 404. A ledger that closed with no transactions, or whose transactions all failed, is reported as an empty result with an explanation rather than as an error.

Inspect the events emitted by a Soroban smart contract:

```bash
npm run run-example 67-soroban-contract-events
```

Query a specific contract, ledger range, and result limit by passing them as additional command-line arguments:

```bash
npm run run-example -- 67-soroban-contract-events <contract-id> <start-ledger> <end-ledger> 25
```

The same values can be supplied through the `CONTRACT_ID`, `START_LEDGER`, `END_LEDGER`, `EVENT_LIMIT`, and `EVENT_TYPE` environment variables, and the RPC endpoint through `SOROBAN_RPC_URL` (defaulting to `https://soroban-testnet.stellar.org`). Leaving the contract ID blank makes the example discover a recently active contract on the connected network, so it runs without any setup. Leaving the ledger range blank scans roughly the last 24 hours of ledgers.

This example is read-only. For each event it prints the emitting contract, the ledger sequence and close time, the transaction hash, every indexed topic with its XDR type (`scvSymbol`, `scvAddress`, `scvI128`, …), and the decoded data payload. It also aggregates the results by event name and event type, and flags events emitted by a sub-call that later failed.

Contract events are **not** Horizon events. Horizon operations and effects are derived from protocol-defined changes to classic ledger state and are retained for the instance's full history; Soroban contract events are application-defined values the contract author chose to publish, live in transaction meta rather than ledger state, and are retained by Soroban RPC only for a rolling window (commonly around 24 hours). Because of that window, activity older than the retention period cannot be recovered by widening the ledger range — long-term event history has to be ingested as it happens. Queries that predate the window are narrowed automatically, and a contract with no events in range is reported as an empty result rather than an error.

To generate events of your own, deploy a contract with `13-soroban-deploy` and invoke it with `05-soroban-invoke`, then pass the resulting contract ID to this example. Example `10-soroban-events` covers the same RPC method in a shorter, minimal form.
Discover an asset issuer and trustline/holder counts:

```bash
npm run run-example 50-asset-issuer-discovery
```

Look up a specific issued asset by code and issuer:

```bash
npm run run-example -- 50-asset-issuer-discovery <asset-code> <issuer-account-id>
```

An issued asset is uniquely identified by `asset_code` + `asset_issuer` — the code alone is not unique. Leaving both blank makes the example discover a recently indexed asset on the connected network. Unknown or unindexed assets are reported as an empty result rather than a crash.

Reconstruct a simple native XLM balance history from recent effects:

```bash
npm run run-example 52-account-balance-history
```

Inspect balance history for a specific account with a custom effect window:

```bash
npm run run-example -- 52-account-balance-history <account-id> 50
```

This example reconstructs chronological native XLM balance changes from `account_credited`, `account_debited`, and `account_created` effects. It is educational rather than a production ledger: history outside the retrieved window is inferred, and failed transactions produce no effects. The account ID and limit can also be supplied through `ACCOUNT_ID` and `HISTORY_LIMIT`.

Inspect a Horizon ledger (latest when no sequence is given):

```bash
npm run run-example 53-ledger-inspection
```

Inspect a specific ledger sequence:

```bash
npm run run-example -- 53-ledger-inspection <ledger-sequence>
```

The ledger example displays sequence, close time, hash / previous hash, transaction and operation counts, protocol version, and base fee / reserve. Unavailable sequences (future or outside history retention) produce a clear error. The sequence can also be supplied through `LEDGER_SEQUENCE`.

Audit the account-level flags of a recently active account:

```bash
npm run run-example 56-account-flags-inspection
```

Audit a specific account by passing its ID as an additional command-line argument:

```bash
npm run run-example -- 56-account-flags-inspection <account-id>
```

This example is read-only. It explains each flag, reconstructs the raw flag bitmask, reports the master key weight, and highlights restrictive configurations such as `AUTH_IMMUTABLE` or a disabled master key. Accounts with no flags set are reported as using default, permissionless behaviour. The account ID can also be supplied through the `ACCOUNT_ID` environment variable.

Summarize recent SDEX trades for a recently traded asset pair:

```bash
npm run run-example 55-trade-history
```

Summarize trades for a specific pair by passing the base asset, counter asset, and result limit as additional command-line arguments:

```bash
npm run run-example -- 55-trade-history native USDC:<issuer-account-id> 25
```

Each side of the pair is given as `native` (or `XLM`) for the native asset, or as `CODE:ISSUER` for an issued asset; the same values can be supplied through the `BASE_ASSET`, `COUNTER_ASSET`, and `TRADE_LIMIT` environment variables. Prices are quoted as counter units per 1 base unit, so reversing the pair inverts every price. Leaving both assets blank makes the example discover a pair from the most recent trade on the connected network.

This example reports **completed** trades, which is the counterpart to orderbook depth: `server.orderbook(base, counter)` returns the bids and asks that are currently resting and may never execute, while `server.trades().forAssetPair(...)` returns executions that already settled on the ledger. Alongside each trade's timestamp, price, amounts, and operation and transaction references, the example reports total traded volume, an unweighted average price, and the volume-weighted average price (VWAP). A pair with no trades is reported as an empty history rather than an error, since it indicates the market has never executed rather than that the request failed.

Inspect Testnet vs Mainnet network configuration (Horizon, Soroban RPC, and passphrase):

```bash
npm run run-example 60-network-configuration
```

Select Mainnet explicitly via CLI or environment variable:

```bash
npm run run-example -- 60-network-configuration mainnet
STELLAR_NETWORK=mainnet npm run run-example 60-network-configuration
```

The example prints the selected Horizon and Soroban RPC endpoints, binds `TransactionBuilder` to the matching network passphrase, rejects mismatched endpoint/passphrase combinations, and shows why a transaction signed for one network cannot be submitted to another. It never submits Mainnet transactions.
Inspect an account's active SDEX offers:

```bash
npm run run-example 59-account-offer-inspection
```

Inspect offers for a specific account:

```bash
npm run run-example -- 59-account-offer-inspection <account-id>
```

This example is read-only. It lists offer IDs, selling/buying assets, amounts, prices (including rational representation), and approximate fill volume, and summarizes totals across active offers. Accounts with no offers produce a clear empty-state message. Leaving the account blank prefers an account that already has resting offers when Horizon has any. The account ID and limit can also be supplied through `ACCOUNT_ID` and `OFFER_LIMIT`.

Inspect recent payment history for an account:

```bash
npm run run-example 62-payment-history
```

Supply an account and custom history limit:

```bash
npm run run-example -- 62-payment-history <account-id> 25
```

The example uses Horizon payment records rather than generic operations. It identifies incoming, outgoing, self, and related records; formats native XLM and issued assets; and displays counterparties, transaction hashes, ledger sequences, and timestamps. The account and limit can also be supplied through `ACCOUNT_ID` and `PAYMENT_HISTORY_LIMIT`. Accounts with no payment records produce a clear empty result.

Discover issued Stellar assets:

```bash
npm run run-example 63-asset-discovery
```

Filter assets by code and set a result limit:

```bash
npm run run-example -- 63-asset-discovery USDC 25
```

The example displays the asset code, issuer, type, holder counts, balances, claimable-balance statistics, liquidity-pool holdings, and contract holdings where Horizon provides them. The same asset code can be used by several issuers, so an issued asset is identified by both code and issuer. Configuration is also available through `ASSET_CODE` and `ASSET_DISCOVERY_LIMIT`.

Browse Horizon liquidity pools:

```bash
npm run run-example 64-liquidity-pool-inspection
```

Inspect one specific pool:

```bash
npm run run-example -- 64-liquidity-pool-inspection <liquidity-pool-id>
```

The example displays both participating assets, reserve balances, total pool shares, fee basis points, participating-account counts, and ledger metadata. Liquidity pool IDs are deterministic identifiers derived from canonical pool parameters. Configuration is also available through `LIQUIDITY_POOL_ID` and `LIQUIDITY_POOL_LIMIT`.

Inspect active offers across the Stellar decentralized exchange:

```bash
npm run run-example 65-offer-book-inspection
```

Filter by selling asset, buying asset, and result limit:

```bash
npm run run-example -- 65-offer-book-inspection native USDC:<issuer-account-id> 25
```

The example displays offer IDs, sellers, selling and buying assets, remaining amounts, prices, approximate buying totals, and last-modified ledgers. It explains that offers are open seller-owned intentions, order books aggregate active market depth, trades are completed executions, and liquidity pools are AMM reserves. Configuration is also available through `SELLING_ASSET`, `BUYING_ASSET`, and `OFFER_BOOK_LIMIT`.

Run the ledger bounds example:

```bash
npm run run-example 32-ledger-bounds
```

Run the fee-bump replacement workflow:

```bash
npm run run-example 33-fee-bump-replacement
```

Run the fee-bump recovery workflow:

```bash
npm run run-example 96-fee-bump-recovery-workflow
```

Inspect a specific transaction by supplying its hash as an additional command-line argument:

```bash
npm run run-example -- 46-transaction-detail-inspection <transaction-hash>
```

You can also provide the hash through the `TRANSACTION_HASH` environment variable.

Stream live Horizon Testnet payment events:

```bash
npm run run-example 19-horizon-streaming
```

The streaming example listens from cursor `now`, prints formatted payment-like operations as they arrive, logs stream errors, and closes cleanly when you press Ctrl+C.

For quick sampling, set `STREAM_DURATION_SECONDS=10` or `STREAM_MAX_EVENTS=3`.

Run the resilient streaming example with explicit reconnect backoff:

```bash
npm run run-example 44-resilient-horizon-stream
```

The resilient stream tracks the last paging token, logs each reconnect attempt, and resumes from the saved cursor instead of replaying already-processed records.

Paginate multiple Horizon collections with shared metrics and duplicate prevention:

```bash
npm run run-example 157-horizon-pagination
```

Use `--json` or `JSON_OUTPUT=true` for structured output. Configure `PAGE_SIZE`, `MAX_RECORDS`, `REQUEST_TIMEOUT_MS`, and `HORIZON_URL` as needed.

Run a resilient Horizon stream with cursor resume and reconnect backoff:

```bash
npm run run-example 158-resilient-horizon-streaming
```

Filter streamed Horizon operations client-side while preserving the underlying cursor:

```bash
npm run run-example 159-horizon-stream-filtering
```

Demonstrate retry and rate-limit handling for Horizon requests:

```bash
npm run run-example 160-horizon-retry-rate-limit
```

All four examples support `--json` output and can be configured through environment variables such as `HORIZON_URL`, `JSON_OUTPUT`, and stream-specific settings documented in each example file.

Simulate a Soroban contract invocation without broadcasting:

```bash
npm run run-example 68-soroban-contract-simulation
```

Supply a custom contract ID and method via environment variables:

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 68-soroban-contract-simulation
```

The example connects to Soroban RPC, builds an invocation transaction, submits it for simulation, and displays estimated resource usage (CPU instructions, read/write bytes, ledger footprint) and the returned value. It then assembles the footprint-bearing transaction without submitting — demonstrating the exact preparation steps required before signing and broadcasting.

Inspect Soroban contract storage entries:

```bash
npm run run-example 69-soroban-contract-storage
```

Inspect storage for a specific contract:

```bash
CONTRACT_ID=<contract-id> npm run run-example 69-soroban-contract-storage
```

The example queries the contract's instance entry and a named persistent key, decodes and displays their values and live-until ledger sequences, demonstrates graceful handling of missing keys, and explains the difference between instance, persistent, and temporary storage durability — and how storage differs from contract events.

Invoke an authorized Soroban contract method:

```bash
npm run run-example 70-soroban-authorization
```

The example funds an ephemeral account, builds a contract invocation, simulates to obtain authorization entries, inspects and signs each entry with the authorized keypair, assembles the transaction, and submits it — explaining at each step how Soroban authorization differs from ordinary transaction signatures.

Demonstrate the Soroban storage update lifecycle:

```bash
npm run run-example 71-soroban-storage-update
```

Supply a custom contract and methods:

```bash
CONTRACT_ID=<id> CONTRACT_METHOD=increment CONTRACT_READ_METHOD=get npm run run-example 71-soroban-storage-update
```

Decode a Soroban authorization entry:

```bash
npm run run-example 100-authorization-entry-inspection
```

Decode an entry supplied by a dApp, as a wallet would:

```bash
AUTH_ENTRY_XDR=<base64> npm run run-example 100-authorization-entry-inspection
```

The example obtains authorization entries from simulation, distinguishes source-account credentials from address credentials, walks the invocation tree including nested sub-invocations, decodes each argument, and reports the nonce and signature expiration ledger relative to the current ledger — the fields a wallet must show a user before collecting a signature.

Analyse a simulation result in full:

```bash
npm run run-example 101-simulation-result-analysis
```

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 101-simulation-result-analysis
```

The example classifies the response as success, error or restore-required, reports the CPU/read/write resource budget and minimum resource fee, decodes the read-only and read-write footprint into readable ledger keys, decodes the return value and state changes, and decodes the diagnostic event log — the part that usually explains a failure the top-level error message does not.

Sweep contract storage across durability tiers:

```bash
npm run run-example 102-contract-storage-inspection
```

```bash
CONTRACT_ID=<contract-id> STORAGE_KEYS=COUNTER,Admin npm run run-example 102-contract-storage-inspection
```

The example probes each key in both persistent and temporary storage, prints raw `ScVal` XDR next to the decoded value, reports last-modified and live-until ledgers, and ends with a summary table — making it obvious when a value is missing simply because it lives in the other durability tier.

Inspect and extend a storage entry's TTL:

```bash
npm run run-example 103-storage-ttl-management
```

Submit the extension against a funded account:

```bash
EXTEND_TTL=true SECRET_KEY=<secret> EXTEND_TO=100000 npm run run-example 103-storage-ttl-management
```

The example reads the entry's `liveUntilLedgerSeq`, converts the remaining ledgers into an approximate duration, classifies the entry as healthy, expiring soon or expired, then builds an `ExtendFootprintTTL` transaction with the entry in its read-only footprint and simulates it to price the rent. It is read-only unless `EXTEND_TTL=true`, and it explains why an archived persistent entry needs `restoreFootprint` rather than an extension, while an expired temporary entry is gone for good.

The example reads the initial storage value, simulates and submits a state-modifying transaction, polls for on-chain confirmation, and re-reads the storage to display a before-and-after comparison.

Build a Soroban contract invocation with custom time bounds:

```bash
npm run run-example 82-transaction-time-bounds
```

Supply a custom contract and method:

```bash
CONTRACT_ID=<id> CONTRACT_METHOD=hello npm run run-example 82-transaction-time-bounds
```

The example computes and validates a time-bounds window, then simulates, signs, and submits a contract invocation within it; deliberately constructs an already-expired window to show how the network rejects a stale transaction with a clear, friendly explanation instead of a raw error; demonstrates graceful rejection of an invalid configuration; and explains why choosing a good time-bounds window matters for Soroban contract execution.
Run the offline transaction preparation workflow:

```bash
npm run run-example 80-offline-transaction-workflow
```

The interactive runner (`npm run run-example` with no example name) also prompts for a custom payment amount before running.

The example builds an unsigned payment transaction on an online machine, serializes it to XDR, simulates transferring that XDR to an air-gapped offline signer, signs it there, and returns the signed XDR. It also deliberately corrupts a copy of the signed XDR to demonstrate graceful error handling before reconstructing the real signed transaction and submitting it to the network — finishing with a short explainer on when and why offline (cold-storage/hardware-wallet) signing should be used.
Detect archived Soroban contract state and demonstrate restoration:

```bash
npm run run-example 104-contract-restoration
```

Inspect a specific contract:

```bash
npm run run-example -- 104-contract-restoration <contract-id>
```

The same contract ID can be supplied through `CONTRACT_ID`. For accessible contracts the example simulates restoration and reports the estimated fee and footprint without submitting an unnecessary transaction. When simulation detects archived entries (`isSimulationRestore`), it prepares, submits, and polls a `RestoreFootprint` transaction, then re-checks accessibility. The output explains the difference between proactive `extendFootprintTtl` and reactive `restoreFootprint`.
Convert JavaScript values to Soroban ScVal and back:

```bash
npm run run-example 106-scval-serialization
```

This offline example encodes booleans, integers, BigInts, strings, symbols, bytes, addresses, vectors, maps, and nested objects using `src/utils/scval-utils.ts`, prints raw base64 XDR for each value, compares originals with decoded round-trip results, and demonstrates graceful handling of unsupported JavaScript types.
Decode Soroban contract event topics and payloads:

```bash
npm run run-example 105-contract-event-decoding
```

Query a specific contract, start ledger, and limit:

```bash
npm run run-example -- 105-contract-event-decoding <contract-id> <start-ledger> 10
```

The same values can be supplied through `CONTRACT_ID`, `START_LEDGER`, and `EVENT_LIMIT`. For each event the example prints the contract ID, ledger sequence, transaction hash, every topic and the data payload with raw base64 XDR beside the decoded value. Unsupported ScVal types are reported without aborting the run.
Inspect a Soroban contract specification from on-chain WASM:

```bash
npm run run-example 107-contract-spec-introspection
```

Select a contract and function dynamically:

```bash
npm run run-example -- 107-contract-spec-introspection <contract-id> balance
```

The same values can be supplied through `CONTRACT_ID` and `CONTRACT_FUNCTION`. The example fetches WASM via Soroban RPC, parses ScSpec metadata with `spec-parser` utilities, lists functions, structs, enums, unions, and error enums, and shows how SDK tooling and explorers use the same metadata. Missing or empty specifications are reported gracefully.
Run a contract method discovered dynamically from its Soroban specification:

```bash
npm run run-example 108-dynamic-contract-invocation
```

The example retrieves deployed contract WASM through Soroban RPC, parses the embedded contract specification, lists methods, selects one at runtime, converts JavaScript values into the exact `ScVal` types declared by the specification, simulates the invocation, and decodes the returned value. Invalid arguments and simulation failures are reported clearly.

Prepare a Soroban transaction without signing or submitting it:

```bash
npm run run-example 109-soroban-transaction-preparation
```

The example builds and simulates a contract invocation, displays resource limits, Soroban fees, ledger footprint and authorization entries, applies the simulation with `rpc.assembleTransaction()`, verifies the prepared data, and prints the prepared transaction XDR. It also explains building, simulation, preparation, signing and submission as separate lifecycle stages.

Run the complete Soroban submission and confirmation lifecycle:

```bash
npm run run-example 110-soroban-transaction-submission
```

By default the example creates a temporary Testnet account and funds it through Friendbot. It builds, simulates, prepares, signs and submits the invocation, then polls until success, failure, timeout or unavailability. Configure polling with `POLL_INTERVAL_MS` and `POLL_TIMEOUT_MS`, or provide a funded account through `SOURCE_SECRET`. The secret is never printed.

Diagnose a failed Soroban transaction:

```bash
npm run run-example 111-soroban-transaction-error-diagnosis
```

Supply a specific failed transaction with `TRANSACTION_HASH=<transaction-hash>`. When no hash is supplied, the example searches recent Soroban RPC transaction history for a failed contract invocation. It distinguishes RPC, transaction, authorization, resource/fee, contract execution and state/archival failures, decodes available diagnostics and XDR, identifies the failed invocation where possible, and provides troubleshooting guidance. Missing diagnostic information is handled gracefully.

Inspect an arbitrary Soroban transaction by hash:

```bash
npm run run-example 188-soroban-transaction-inspection
```

Provide a transaction hash with `TRANSACTION_HASH=<hash>`, optionally set `POLL_INTERVAL_MS` and `POLL_TIMEOUT_MS`, and pass `--json` for machine-readable output. The example validates the hash, requests the transaction from Soroban RPC, handles not-found/pending/failed/success states, decodes any return value and event payloads, prints the raw XDR, and surfaces resource and fee information when the RPC response includes it.

Run the full Soroban transaction preflight workflow:

```bash
npm run run-example 81-transaction-preflight
```

Supply a custom contract ID and method via environment variables:

```bash
CONTRACT_ID=<contract-id> CONTRACT_METHOD=<method> npm run run-example 81-transaction-preflight
```

The example funds an ephemeral fee-payer account, builds a contract invocation transaction, and submits it for preflight simulation to extract the ledger footprint, authorization entries, and estimated resource fee. It then assembles the final transaction from that simulation data, signs and submits it, and polls until on-chain confirmation — while also explaining how a full preflight (simulate → assemble → sign → submit) differs from an ordinary read-only simulation that is never meant to be submitted, and reporting any preflight failures with clear, actionable guidance.
Compose a multi-contract transaction through an orchestrator invocation:

```bash
npm run run-example 83-multi-contract-transaction
```

Supply a custom orchestrator and downstream contract IDs:

```bash
CONTRACT_ID=<orchestrator-id> CONTRACT_ID_A=<contract-a-id> CONTRACT_ID_B=<contract-b-id> npm run run-example 83-multi-contract-transaction
```

Soroban only allows a single host-function (contract invocation) operation per transaction, so "multiple contract invocations in one transaction" is achieved by invoking one orchestrator/router contract whose method internally makes cross-contract calls into other contracts, rather than by adding several top-level `contract.call(...)` operations. The example builds that single orchestrator invocation with two downstream contract IDs as arguments, simulates it to display the combined resource footprint and authorization entries spanning every contract touched, signs and submits it, and explains why a failure anywhere in the call chain — including a downstream cross-contract call — rolls back the entire transaction atomically, and why execution order follows the orchestrator's own code path rather than the order arguments are listed.

Run the trustline management lifecycle example:

```bash
npm run run-example 93-trustline-management
```

Use a custom asset code:

```bash
npm run run-example -- 93-trustline-management MYTOKEN
```

The example creates two ephemeral Testnet accounts (a holder and a simulated issuer), then walks through the complete trustline lifecycle: creating a trustline for a custom asset with an initial limit, inspecting all trustline details (asset code, issuer, balance, limit, authorization status, and buying/selling liabilities), updating the trust limit, demonstrating invalid asset handling, and finally removing the trustline by setting the limit to zero — recovering the 0.5 XLM reserve subentry cost.

Each non-native Stellar asset requires an explicit opt-in from the receiving account before any payment of that asset can land. The changeTrust operation creates or updates a trustline when `limit > "0"` and removes it when `limit = "0"` (provided the balance is already zero). Each trustline consumes one account subentry, raising the minimum reserve by 0.5 XLM. The asset code can also be supplied through `ASSET_CODE`.

Stream real-time payment events for an account:

```bash
npm run run-example 92-account-payment-stream
```

Monitor a specific account with optional direction filtering:

```bash
npm run run-example -- 92-account-payment-stream <account-id>
ACCOUNT_ID=<account-id> PAYMENT_FILTER=incoming npm run run-example 92-account-payment-stream
```

The example connects to a Horizon server, resolves or discovers an account to monitor, opens a Server-Sent Events stream via `server.payments().forAccount(...).cursor('now').stream(...)`, and displays every new payment record in real time — including the transaction hash, payment type, source and destination accounts, asset information, amount, and timestamp. Each record is labelled as incoming, outgoing, self, or related relative to the monitored account.

The `PAYMENT_FILTER` variable accepts `all` (default), `incoming`, or `outgoing`. Stream errors are logged with a reconnection notice rather than aborting — the SDK reconnects automatically after 15 seconds. Setting `STREAM_MAX_EVENTS` or `STREAM_DURATION_SECONDS` limits the run time, which is useful in CI. Leaving `ACCOUNT_ID` blank makes the example discover a recently active account, so it runs without any setup. Press Ctrl+C to shut down cleanly.

_Note: You can configure custom environment variables in a local `.env` file, including `HORIZON_URL`, `SOROBAN_RPC_URL`, `NETWORK_PASSPHRASE`, and `TRANSACTION_HASH`._

Run the account reserve and spendable balance analysis example:

```bash
npm run run-example 140-account-reserve-analysis
```

Analyse reserves for a specific account:

```bash
npm run run-example -- 140-account-reserve-analysis <account-id>
```

Output as JSON:

```bash
OUTPUT_JSON=true npm run run-example 140-account-reserve-analysis
```

Run the sequence number management example:

```bash
npm run run-example 141-sequence-number-management
```

Run the batch transaction construction example:

```bash
npm run run-example 142-batch-transaction-construction
```

Run in dry-run mode (build and inspect without submitting):

```bash
DRY_RUN=true npm run run-example 142-batch-transaction-construction
```

Run the transaction time bounds example:

```bash
npm run run-example 143-transaction-time-bounds
```

## Automated Example Validation

The repository includes an automated validation framework that discovers runnable examples and validates them in isolated subprocesses.

### Architecture

- **Discovery:** `src/validation/discovery.ts` recursively finds files under `src/examples` that match the configured file pattern.
- **Configuration:** `src/validation/validation.config.json` defines discovery rules, timeout behaviour, and exclusions.
- **Execution:** `src/validation/executor.ts` runs each example in its own Node.js process and captures standard output, standard error, duration, and runtime failures.
- **Reporting:** `src/validation/reporter.ts` builds a reusable summary object and renders CI-friendly report output.
- **Entrypoint:** `src/validate-examples.ts` is the CLI command used locally and in GitHub Actions.

### Run Locally

Run validation with CI-safe exclusions applied:

```bash
npm run validate:examples
```

Run all discovered examples, including excluded examples:

```bash
npm run validate:examples:all
```

Target specific examples:

```bash
npm run validate:examples -- --only 01-create-account,02-payment
```

Target the four account and transaction examples:

```bash
npm run validate:examples -- --only 39-account-thresholds,41-sponsored-reserve-inspection,42-account-sequence-numbers,46-transaction-detail-inspection
```

Use a custom configuration file:

```bash
npm run validate:examples -- --config path/to/validation.config.json
```

### Exclusion Mechanism

Examples that require external credentials, user interaction, or unavailable services can be excluded through the validation configuration:

```json
{
  "exclusions": [
    {
      "match": "05-soroban-invoke",
      "reason": "Requires Soroban RPC availability and deployed contracts"
    },
    {
      "match": "18-*",
      "reason": "Requires external service behavior that is not deterministic in CI"
    }
  ]
}
```

The `match` property supports `*` wildcard patterns and is evaluated against the example name without the `.ts` extension.

### CI Integration

The CI workflow runs `npm run validate:examples` on every push and pull request. The step fails automatically when validation reports one or more failed examples.

### Adding New Examples

When a new file is added under `src/examples` and matches the configured file pattern, the validation framework discovers it automatically.

- If the example can run safely in CI, no additional validation registration is required.
- If the example cannot run reliably in CI, add an exclusion rule to `src/validation/validation.config.json` with a clear reason.

## Contributing

Contributions are welcome. To add or improve an example, read [CONTRIBUTING.md](./CONTRIBUTING.md) for the repository’s contribution guidance.

## Offline WASM Structure Analysis

The `stellar-api-inspector` CLI can inspect Soroban contract WASM artifacts without network access and without executing the module:

```bash
stellar-api-inspector wasm-memory src/contracts/sample/hello.wasm
stellar-api-inspector wasm-custom-sections src/contracts/sample/hello.wasm --json
stellar-api-inspector wasm-globals src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm
stellar-api-inspector wasm-instructions src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
stellar-api-inspector wasm-complexity src/contracts/sample/hello.wasm --threshold 100
stellar-api-inspector wasm-complexity old.wasm new.wasm --branch-threshold 10 --json
stellar-api-inspector wasm-float-ops src/contracts/sample/hello.wasm
stellar-api-inspector wasm-float-ops src/contracts/sample/hello.wasm --json
stellar-api-inspector wasm-float-ops src/contracts/sample/hello.wasm --csv
stellar-api-inspector wasm-float-ops src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
stellar-api-inspector wasm-recursion src/contracts/sample/hello.wasm
stellar-api-inspector wasm-recursion src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
stellar-api-inspector wasm-recursion src/contracts/sample/hello.wasm --dot
stellar-api-inspector wasm-recursion src/contracts/sample/hello.wasm --max-cycles 10
```

`wasm-memory` reports imported and locally defined memories and tables, their indexes, element types, limits, and aggregate totals. `wasm-custom-sections` reports custom-section names, order, payload sizes, deterministic SHA-256 hashes, grouped sections, and largest sections. `wasm-globals` reports imported and locally defined globals, value types, mutability, and safely representable initialization expressions. `wasm-instructions` reports code-section function counts, instruction totals, instruction frequencies, category summaries, body sizes, and largest functions. `wasm-recursion` builds a normalised function call graph from statically resolvable call sites, runs Tarjan's SCC algorithm to identify strongly connected components, classifies each SCC as direct self-recursion, mutual recursion (two functions), multi-function cycle, or non-recursive, reports shortest cycle lengths and most-connected recursive functions, resolves `call_indirect` candidates conservatively from element sections (unresolved sites are never treated as definite recursion), optionally generates DOT output for recursive components, and supports two-artifact comparison mode that detects newly introduced recursion, removed recursion, and changed component membership. Supplying a second WASM artifact enables deterministic comparison output for additions, removals, and structural changes.

### Cycle-detection model and static-analysis limitations

The `wasm-recursion` analysis constructs the call graph from statically resolvable `call` and `call_indirect` instructions only. No WASM code is executed.

- **Direct calls** (`call <funcIdx>`) are resolved exactly: a directed edge is added from the calling function to the called function.
- **Indirect calls** (`call_indirect`) are resolved *conservatively* using the first active element segment that initialises the referenced table. All function indices found in that segment are treated as candidate callees. Sites with no element-section candidates are recorded as unresolved and are **not** treated as definite recursion.
- **Strongly connected components** are computed with Tarjan's algorithm on the direct-call adjacency graph. An SCC containing two or more nodes, or a single node with a self-edge, is classified as recursive.
- **Cycle enumeration** (controlled by `--max-cycles`) uses a bounded variant of Johnson's algorithm. The limit prevents unbounded resource consumption on dense graphs; set `--max-cycles 0` to skip enumeration entirely.
- Imported functions have no bodies in the code section; only outgoing calls *to* them are recorded.

- **`249-wasm-return-provenance` / `wasm-return-provenance`**: Offline return-value provenance analysis for Soroban contract WASM artifacts — traces every return value of every function backward through supported instructions and control-flow paths without executing any code, classifying results as parameter-derived, constant-derived, state-derived (mutable globals), memory-derived, call-derived, or unknown; supports JSON output, DOT provenance-graph export, and two-artifact comparison mode.

```bash
stellar-api-inspector wasm-return-provenance src/contracts/sample/hello.wasm
stellar-api-inspector wasm-return-provenance src/contracts/sample/hello.wasm --json
stellar-api-inspector wasm-return-provenance src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm
stellar-api-inspector wasm-return-provenance src/contracts/sample/hello.wasm --dot=provenance.dot
```

`wasm-return-provenance` reports imported and defined function counts, total return sites, single/multi-source breakdowns, per-category result counts (parameter, constant, global, memory, call, unknown), deepest provenance chain, and per-function return-site details with instruction offsets. Supplying a second WASM artifact enables deterministic comparison output identifying newly state-derived or parameter-derived return values, call-dependency changes, and added or removed functions.

`wasm-float-ops` inventories every floating-point instruction in the code section without executing any WASM code. It classifies each instruction into one of the following categories:

| Category | Examples |
|---|---|
| **arithmetic** | `f32.add`, `f32.sub`, `f32.mul`, `f32.div`, `f32.sqrt`, `f64.add`, … |
| **comparison** | `f32.eq`, `f32.lt`, `f32.ge`, `f64.eq`, `f64.lt`, `f64.ge`, … |
| **conversion** | `f32.convert_i32_s`, `i32.trunc_f32_s`, `f64.promote_f32`, `f32.demote_f64`, … |
| **rounding** | `f32.ceil`, `f32.floor`, `f32.trunc`, `f32.nearest`, `f64.ceil`, … |
| **minmax** | `f32.min`, `f32.max`, `f64.min`, `f64.max` |
| **absolute_sign** | `f32.abs`, `f32.neg`, `f32.copysign`, `f64.abs`, `f64.neg`, `f64.copysign` |
| **reinterpretation** | `i32.reinterpret_f32`, `f32.reinterpret_i32`, `i64.reinterpret_f64`, `f64.reinterpret_i64` |
| **constant** | `f32.const`, `f64.const` |

Every finding includes the function index, basic-block index, and instruction index, allowing precise location of each float operation within the artifact. Per-function statistics distinguish f32 from f64 usage, detect mixed-precision functions, identify functions that round-trip between integers and floating-point values, and compute float density (fraction of instructions that are floating-point). Module-level statistics report totals per category and per precision, identify the function with the highest float density, and flag when float usage is concentrated in a small subset of functions.

Optional `--csv` output emits one row per floating-point instruction with columns: `functionIndex,blockIndex,instructionIndex,opcode,valueType,category`. Optional `--json` output includes the full normalized instruction inventory alongside all statistics. Supplying a second WASM artifact switches to comparison mode, which reports added and removed opcodes, new f32 or f64 usage, functions that newly use or lost floating-point instructions, and per-precision and total instruction deltas.

Unknown or unsupported opcodes are silently treated as non-float instructions and do not abort the analysis. No WASM instructions are ever executed.

### WASM unreachable-path analysis

`wasm-unreachable` reconstructs a structured control-flow graph for every WASM function, computes reachable blocks from the function entry, and reports unreachable blocks, instructions, and contiguous ranges. It parses the code section only; the module is never instantiated or executed.

```bash
wasm-unreachable src/contracts/sample/hello.wasm
wasm-unreachable src/contracts/sample/hello.wasm --json
wasm-unreachable src/contracts/sample/hello.wasm --csv
wasm-unreachable src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
# The same analysis is available through the bundled inspector:
stellar-api-inspector wasm-unreachable src/contracts/sample/hello.wasm --json
```

Structured `block`, `loop`, `if`/`else`, `try`/`catch`, `br`, `br_if`, `br_table`, `return`, `unreachable`, and function-level `end` constructs are translated into a block CFG. Branch depths are resolved against the structured label stack. When a block is proven unreachable, the analyzer records the most specific statically determinable reason:

| Reason | Meaning |
|---|---|
| **unconditional-branch** | Code follows an unconditional `br` or `br_table`. |
| **return** | Code follows a `return` or tail call. |
| **unreachable-trap** | Code follows an `unreachable` instruction. |
| **structured-termination** | A merge/continuation block is unreachable because every incoming structured path terminates. |
| **other** | Unreachable, but the terminating source is not more precisely classified. |

Each function summary reports total/reachable/unreachable blocks and instructions, unreachable-code density, the largest unreachable region, and whether the function is reachable from module entry points. Module entry points are exported functions (or the start function) when present; when a module has no exports, all defined functions are treated as roots. This conservative rule avoids claiming a function is entirely unreachable merely because export metadata is absent.

Optional `--csv` output emits one row per unreachable range with columns `functionIndex,blockIndex,startInstructionIndex,endInstructionIndex,startOffset,endOffset,instructionCount,reason`. `--json` emits normalized unreachable block, instruction, and range records with aggregate statistics. Supplying a second artifact enables comparison mode, reporting newly unreachable regions, regions that became reachable, changed range boundaries, and functions with newly introduced unreachable code.

#### Reachability model and limitations

- The analyzer models only intraprocedural structured control flow. `call_indirect`, table dispatch, and dynamic exception dispatch are not followed.
- `if` and `br_if` conditions are not evaluated. Both outcomes are considered possible, so a conditional branch never makes its fall-through statically unreachable.
- `try`/`catch` uses conservative exception edges: a `throw` may reach enclosing catch blocks, but the precise thrown tag is not tracked.
- Legacy exception opcodes are supported; newer `try_table` and exotic proposal instructions produce a warning and stop scanning that function rather than guessing their layout.
- Malformed control-flow structures (for example, `else` without `if` or an out-of-range branch depth) produce diagnostics and never crash the analyzer.
- Results are deterministic for a given artifact: blocks, ranges, and instructions are emitted in stable function/block/instruction order.
- The analysis works completely offline and never executes contract code.
### WASM memory-alias analysis

`wasm-memory-alias` reconstructs conservative effective-address expressions for supported WASM loads and stores and classifies pairs of accesses as `must-alias`, `may-alias`, `no-alias`, or `unknown`. It parses the code section only; the module is never instantiated, linked, or executed.

```bash
wasm-memory-alias src/contracts/sample/hello.wasm
wasm-memory-alias src/contracts/sample/hello.wasm --json
wasm-memory-alias src/contracts/sample/hello.wasm --csv
wasm-memory-alias src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
# The same analysis is available through the bundled inspector:
stellar-api-inspector wasm-memory-alias src/contracts/sample/hello.wasm --json
```

Each memory access records its function index, basic-block index, instruction index, byte offset, access type (`load`/`store`), access width, alignment, static memarg offset, memory index, loop context, and an address classification:

| Address class | Meaning |
|---|---|
| **exact** | The dynamic address is a statically known `i32.const` value plus the static memarg offset. |
| **range** | The dynamic address is bounded by a mask or remainder operation, giving a finite numeric range. |
| **symbolic** | The address is a known base symbol (`local:N` or `global:N`) plus a known addend. |
| **unknown** | The address cannot be reconstructed from the supported static patterns. |

Pair classification uses access widths, so partially overlapping byte ranges are distinguished from identical ranges. The analyzer also reports read/read, read/write, and write/write relationships, potential read/write conflicts, per-function statistics, alias relationships grouped by function pair and by 512-byte memory region, and the functions with the largest aliasing access sets.

Optional filters:

```bash
wasm-memory-alias contract.wasm --function 3
wasm-memory-alias contract.wasm --type store
wasm-memory-alias contract.wasm --min-address 0 --max-address 4096
wasm-memory-alias contract.wasm --alias may-alias
wasm-memory-alias contract.wasm --max-pairs 50000
```

`--json` emits normalized access and pair records plus aggregate statistics. `--csv` emits one row per analyzed pair with columns `functionA,blockA,instructionA,accessTypeA,functionB,blockB,instructionB,accessTypeB,memoryIndex,alias,relationship,sameBlock,sameFunction,overlappingBytes,potentialConflict,addressA,addressB,widthA,widthB`. Supplying a second artifact enables comparison mode, which reports added and removed alias relationships, changed classifications, and newly introduced potential read/write conflicts.

#### Alias model and conservative assumptions

- Address reconstruction is a small block-local abstract interpretation. A block starts with an empty abstract stack, so block parameters, values produced by calls, and values carried across block boundaries are not assumed.
- Unknown instructions make the remainder of the current block unknown instead of guessing a stack shape. Values produced by calls are treated as unknown.
- Pairs are compared within a function. Cross-function accesses are not related because each function has its own call context and no interprocedural value model is applied.
- Symbolic addresses are compared only when they share the same base symbol. Different symbolic bases are reported as `unknown` because the runtime values may be equal.
- Exact and range-bounded accesses are compared using their absolute byte intervals. Disjoint intervals are `no-alias`; identical ranges with the same width are `must-alias`; other overlaps are `may-alias`.
- Accesses inside loops are flagged. Non-exact relationships inside loops are treated conservatively as `may-alias` or `unknown`; exact constants and disjoint bounded ranges remain safe to compare.
- Read/write conflicts are reported whenever the analysis can establish a possible overlap, including `unknown` relationships where overlap cannot be excluded.
- Pair comparison is limited by `--max-pairs` (default 200,000) to avoid uncontrolled quadratic growth on very large access sets. Truncation is deterministic and reported in `pairComparisonsTruncated`.
- Results are deterministic for a given artifact and options. The analysis works completely offline and never executes contract code.
### WASM numeric conversion analysis

`wasm-numeric-conversions` inventories instructions that convert values between integer widths, floating-point precisions, signed and unsigned interpretations, and bit patterns. It parses the code section only; it never instantiates, links, or executes the module.

```bash
wasm-numeric-conversions src/contracts/sample/hello.wasm
wasm-numeric-conversions src/contracts/sample/hello.wasm --json
wasm-numeric-conversions src/contracts/sample/hello.wasm --csv
wasm-numeric-conversions src/contracts/sample-v1/upgradeable_v1.wasm src/contracts/sample-v2/upgradeable_v2.wasm --json
# The same analysis is available through the bundled inspector:
stellar-api-inspector wasm-numeric-conversions src/contracts/sample/hello.wasm --json
```

Supported instructions are classified into these categories:

| Category | Instructions |
|---|---|
| **integer-extension** | `i64.extend_i32_s`, `i64.extend_i32_u` |
| **integer-truncation** | `i32.wrap_i64` |
| **sign-extension** | `i32.extend8_s`, `i32.extend16_s`, `i64.extend8_s`, `i64.extend16_s`, `i64.extend32_s` |
| **int-to-float** | `f32.convert_i32_s`, `f32.convert_i64_u`, `f64.convert_i32_s`, `f64.convert_i64_u`, … |
| **float-to-int** | `i32.trunc_f32_s`, `i32.trunc_f64_u`, `i64.trunc_f32_s`, `i64.trunc_f64_u`, … |
| **float-widening** | `f64.promote_f32` |
| **float-narrowing** | `f32.demote_f64` |
| **reinterpretation** | `i32.reinterpret_f32`, `i64.reinterpret_f64`, `f32.reinterpret_i32`, `f64.reinterpret_i64` |
| **saturating-conversion** | `i32.trunc_sat_f32_s`, `i32.trunc_sat_f64_u`, `i64.trunc_sat_f32_s`, `i64.trunc_sat_f64_u`, … |

Every record includes the function index, block index, instruction index, byte offset within the function body, opcode, source and destination numeric types, signedness on each side, and severity-neutral diagnostics (`lossy`, `representation-change`, `widening`, `reinterpretation`). Trapping float-to-integer instructions are distinguished from the non-trapping `trunc_sat` family. The analyzer reports narrowing, widening, high-order-bit-discard, precision-loss, signedness-sensitive, trapping, and saturating counts; flags conversion chains such as widen → narrow, narrow → widen, repeated signed/unsigned conversions, and integer → float → integer round trips; and lists the functions with the highest conversion density.

Chains are reported only when the relationship is statically safe: consecutive conversion instructions in the same block whose destination type matches the next instruction's source type. The analyzer never claims a concrete runtime value will lose precision; diagnostics describe structural possibility only. Optional `--csv` output emits one row per conversion with columns `functionIndex,blockIndex,instructionIndex,instructionOffset,opcode,sourceType,destinationType,category,sourceSignedness,destinationSignedness,widening,narrowing,mayDiscardHighOrderBits,mayLosePrecision,trapping,saturating,diagnostics`. Supplying a second artifact enables comparison mode, reporting added and removed conversions, changed opcodes/source types/destination types/categories, newly introduced narrowing or precision-loss conversions, and newly introduced suspicious chains.

#### Static-analysis limitations

- The analyzer performs a linear scan of each function body. It does not reconstruct a full control-flow graph or a validated operand-stack type state, so a "conversion chain" is limited to directly adjacent, type-compatible conversion instructions.
- Local, global, memory, parameter, and constant values are not evaluated. The analyzer cannot prove that a narrowing conversion actually receives an out-of-range value at runtime.
- Saturating instructions are recognized from the `0xfc` prefix sub-opcodes. SIMD and atomic prefixes are not scanned; the function is reported with a warning instead of being misinterpreted.
- Results are deterministic for a given artifact: records and aggregates are emitted in stable function/block/instruction order with sorted category and pattern lists.

### WASM function complexity scoring

`wasm-complexity` reads and validates the binary structure and code section; it never
instantiates or executes the module and does not use the network. Defined functions are
reported in ascending function-index order. The deterministic structural score is:

```text
instruction count
+ 2 × control-flow instructions (block, loop, if, else, end)
+ 3 × branch instructions (br, br_if, br_table, return, br_on_null, br_on_non_null)
+ 2 × call instructions (direct, indirect, reference, and tail calls)
+ 2 × linear-memory operations (loads, stores, size/grow, memory.init, memory.copy, and memory.fill)
+ 1 × local accesses (local.get, local.set, local.tee)
```

The score describes static instruction composition, not runtime cost. Code-body byte size
includes the local declarations and instruction expression. Configure highlighting with
`--threshold` (or `--score-threshold`), `--instruction-threshold`,
`--body-size-threshold`, `--control-flow-threshold`, `--branch-threshold`,
`--call-threshold`, `--memory-threshold`, and `--local-access-threshold`. A function is
highlighted when a metric is greater than or equal to its threshold. Supply a second file
positionally, or with `--compare`, to obtain per-function and aggregate deltas. Functions
whose score is unchanged but whose component metrics changed are reported separately.
Comparison identity is deliberately separate from body content: functions are matched
first by a unique export name, then by an unchanged body fingerprint combined with the
function type, then by function type only when exactly one unmatched function exists on
each side for that type. This keeps insertions, removals, and reordering from being
reported as false modifications when unchanged bodies can be identified, while still
tracking an unambiguous changed unexported function. Ambiguous changed unexported groups
are conservatively reported as added/removed rather than guessed as modified. `--json`
contains the same deterministic ordering, reports, highlights, scoring weights, and
comparison data as console output. Unsupported instruction proposals produce a
validation error instead of being misinterpreted. Aggregate statistics use iterative
reductions rather than argument-list expansion, and comparison grouping uses map buckets
with append-only arrays, so large modules and duplicate-heavy function sets do not incur
argument-stack failures or quadratic array-copy growth.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for details.

## Horizon Market and History Examples 120-123

Monitor a transaction through its Horizon lifecycle:

```bash
npm run run-example 120-transaction-lifecycle-monitor
```

Set `TRANSACTION_HASH`, `POLL_INTERVAL_MS`, `POLL_TIMEOUT_MS`, and `JSON_OUTPUT=true` to configure non-interactive monitoring. If no hash is supplied, the example uses the latest Horizon transaction so it remains directly runnable.

Paginate an account's historical operations:

```bash
npm run run-example 121-account-history-pagination
```

Use `ACCOUNT_ID`, `PAGE_SIZE`, `MAX_RECORDS`, `OPERATION_TYPE`, and `JSON_OUTPUT=true` to configure account-history traversal. The example follows Horizon pagination links, prevents duplicate records, and stops at the requested maximum.

Inspect current order-book depth:

```bash
# Run tests
npm test

# Build project
npm run build

# Add test fixtures
cp test/fixtures/template.wasm test/fixtures/new-test.wasm
```
### Reliable lifecycle examples — issues #405–#408

- [254: Soroban event filtering and checkpointed repeated queries](src/examples/254-contract-event-checkpointing.ts)
- [255: Asset trustline inspection, creation, update and safe removal](src/examples/255-asset-trustline-lifecycle.ts)
- [256: Path discovery and bounded unsigned payment preparation](src/examples/256-path-payment-preparation.ts)
- [257: Transaction history pagination and durable resumption](src/examples/257-transaction-history-checkpointing.ts)
- [263: Soroban event replay and checkpoint recovery](src/examples/263-soroban-event-replay-checkpoint.ts): resumable, deduplicated replay with retention-gap reporting ([guide](examples/soroban/event-replay-checkpoint.md))

See [setup, environment variables, sample output, checkpoint recovery and manual Testnet steps](examples/reliable-lifecycle-workflows.md).

## SEP-7 URI Security Inspector

`262-sep7-uri-security-inspector` parses a SEP-7 `web+stellar:pay` or `web+stellar:tx` request and reports every problem it finds, with a severity, before a wallet acts on it. It works offline and never signs, submits or opens the callback. See [examples/sep-7](examples/sep-7/README.md) for usage, checks and limitations.

## SEP-11 Txrep Transaction Representation

[SEP-11](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0011.md) is the active Stellar Txrep specification: a human-readable representation of transaction-envelope XDR. It does **not** define an HTTP signing-service API, endpoint, method, request headers, or JSON response. A provider's signing API must be documented and treated as provider-specific; do not infer it from SEP-11.

Run the offline example with the lockfile-pinned `@stellar/stellar-sdk` 13.3.0:

```bash
npm run run-example 261-sep11-txrep-transaction-representation
npm test -- --runInBand tests/sep11-txrep-transaction-representation.test.ts
```

The example uses deterministic local test keys to build one unsigned Testnet native-XLM payment, encodes and parses a documented Txrep subset, and checks that reconstruction produces the same envelope XDR. Expected output includes `Original and reconstructed envelope match: true`, one `1.2500000 XLM` payment, and no signatures. It performs no HTTP requests, signing, credential use, or network submission.

The parser intentionally supports only classic V1 envelopes containing exactly one native payment, no memo, no operation-specific source, zero time bounds, extension version 0, and no signatures. It is not a general Txrep implementation; unsupported fields and transaction shapes are rejected. The serialized asset uses the specification's normalized Testnet name, `TestXLM`. Inspect all transaction fields before any separate signing step, and do not treat valid Txrep or XDR as proof that signatures are authorized or the transaction is safe.

## Issuer identity, withdrawal risk, sequence reconciliation, and authorization impact — issues #615–#618

These four read-only examples inspect Horizon state. They never sign or submit a
transaction, and they do not treat published metadata or projected impact as
independently verified facts.

- **`262-issuer-identity-audit`** retrieves an issuer account, discovers its
  `home_domain`, fetches `https://<domain>/.well-known/stellar.toml` with
  timeout, response-size, HTTPS, and same-host redirect checks, then validates
  organization metadata, public-key formats, service endpoints, and
  `[[CURRENCIES]]` declarations.

  ```bash
  npm run run-example -- 262-issuer-identity-audit
  ```

  Configure `ASSET_CODE`, `ASSET_ISSUER`, `HORIZON_URL`, `TOML_TIMEOUT_MS`,
  `TOML_MAX_BYTES`, and `JSON_OUTPUT=true` as needed. A valid document is an
  issuer’s published claim, not proof of legal identity or asset safety.

- **`263-liquidity-pool-withdrawal-risk`** retrieves a liquidity pool, reports
  reserve composition and imbalance, and estimates withdrawal payouts with
  decimal-safe integer arithmetic. An optional provider account supplies the
  available pool-share balance, and an optional snapshot file enables reserve
  comparison.

  ```bash
  LIQUIDITY_POOL_ID=<64-hex-id> WITHDRAWAL_SHARES=10 npm run run-example 263-liquidity-pool-withdrawal-risk
  ```

  Other settings include `ACCOUNT_ID`, `AVAILABLE_POOL_SHARES`,
  `IMBALANCE_THRESHOLD_PERCENT`, `PREVIOUS_POOL_SNAPSHOT_FILE`, and
  `JSON_OUTPUT=true`. Estimates use the retrieved snapshot and can change before
  execution.

- **`264-sequence-reconciliation`** compares the latest Horizon account sequence
  with locally tracked transaction allocations, detects duplicates, gaps, stale
  state, and unresolved submissions, and produces recovery guidance. It checks
  transaction status before recommending any retry and never automatically
  resubmits or discards a record.

  ```bash
  ACCOUNT_ID=<G...> SEQUENCE_QUEUE_FILE=./sequence-queue.json npm run run-example 264-sequence-reconciliation
  ```

  Set `CHECK_PENDING_STATUSES=true` to query unresolved hashes and
  `JSON_OUTPUT=true` for JSON. The JSON file adapter is a demonstration;
  production systems need durable, concurrency-safe allocation shared by every
  worker.

- **`265-authorization-revocation-impact`** inspects issuer authorization flags,
  paginates every trustline for an asset, summarizes authorization states and
  balances, and projects the accounts affected by a proposed `revoke`,
  `authorize`, or `maintain_liabilities` change. Optional historical operations
  show earlier authorization changes.

  ```bash
  ASSET_CODE=USDC ASSET_ISSUER=<G...> PROPOSED_AUTHORIZATION_CHANGE=revoke npm run run-example 265-authorization-revocation-impact
  ```

  Configure `TARGET_ACCOUNTS`, `MAX_TRUSTLINES`,
  `INCLUDE_AUTHORIZATION_HISTORY=true`, `AUTHORIZATION_HISTORY_LIMIT`, and
  `JSON_OUTPUT=true`. Revocation is not clawback: revoking authorization does
  not automatically remove an existing asset balance, and projected impact is an
  estimate based on retrieved state.

## Asset Trustline Exposure & Issuer Risk Report (`262-asset-trustline-exposure`)

Read-only audit of an account's issued-asset trustlines, authorization states, duplicate asset codes across distinct issuers, and public issuer flags.

```bash
npm run run-example -- 262-asset-trustline-exposure
npm test -- --runInBand tests/asset-trustline-exposure.test.ts
```

> **Note:** This report is informational only and does not establish market value, liquidity, redemption rights, or issuer solvency.

## Network Configuration & Endpoint Compatibility (`263-network-endpoint-compatibility`)

Validates Stellar network configuration, checks Horizon and Soroban RPC reachability and passphrase consistency, and redacts embedded URL credentials/tokens.

```bash
npm run run-example -- 263-network-endpoint-compatibility
npm test -- --runInBand tests/network-endpoint-compatibility.test.ts
```

> **Note:** Endpoint reachability alone does not prove network identity or compatibility with every SDK operation.

## Transaction Operation Inspection & XDR Summaries (`264-transaction-operation-inspector`)

Parses base64 Stellar transaction envelopes without mutating them, summarizes operations (explicitly flagging unsupported operation types), and evaluates rule-based review warnings using exact stroop precision.

```bash
npm run run-example -- 264-transaction-operation-inspector
npm test -- --runInBand tests/transaction-operation-inspector.test.ts
```

> **Note:** Syntactic inspection and review warnings do not replace signature verification or application-specific authorization checks.

## Account Sponsorship Reconciliation & Reserve Audit (`265-sponsorship-reserve-audit`)

Read-only reconciliation of Stellar account sponsorship fields (`num_sponsoring`, `num_sponsored`, `sponsor`) and reserve estimation with explicit assumptions and unresolved-check reporting.

```bash
npm run run-example -- 265-sponsorship-reserve-audit
npm test -- --runInBand tests/sponsorship-reserve-audit.test.ts
```

> **Note:** This audit does not modify sponsorship relationships or guarantee transaction affordability.
## Soroban contract invocation toolkit

Four standalone, read-only TypeScript examples (each with its own `package.json`, README and offline tests) cover preparing a Soroban call, understanding its result, diagnosing failures, and verifying the code that runs:

- [Argument encoder and validator](examples/soroban/argument-encoding/README.md): validate inputs and encode them as `ScVal`/XDR, optionally guided by a contract specification.
- [Return value decoder and type validator](examples/soroban/return-value-decoding/README.md): decode `ScVal` return values with exact big integers and check them against the expected type.
- [Invocation error classification](examples/soroban/invocation-error-analysis/README.md): identify the failing stage, classify the error and get safe recovery guidance (never auto-retries).
- [WASM provenance verification](examples/soroban/wasm-provenance-verification/README.md): hash a built contract, compare with a trusted checksum and the deployed executable.
- [Transaction workflow recovery](examples/transaction-workflow-recovery/README.md): checkpoint, detect interrupted stages, reconcile with the network, and decide safe recovery steps (ISSUE-471).
- [Transaction workflow observability](examples/transaction-workflow-observability/README.md): lifecycle events, stage metrics, error classes, Prometheus/JSON/dashboard exports (ISSUE-472).
- [Transaction workflow SLA monitor](examples/transaction-workflow-sla-monitor/README.md): versioned stage SLAs, breach detection, notifications and compliance analytics (ISSUE-473).
- [Transaction audit log integrity](examples/transaction-audit-integrity/README.md): append-only hash-chained audit log, tamper detection and external checkpoints (ISSUE-474).

## SEP-10 Challenge Transaction Security Validator (`266-sep10-challenge-validator`)

Validates SEP-10 challenge transaction XDR structure, sequence number (`0`), time bounds, `manageData` operations, and server signature against an independently trusted server signing key without signing or submitting.

```bash
npm run run-example -- 266-sep10-challenge-validator
npm test -- --runInBand tests/sep10-challenge-validator.test.ts
```

## SEP-38 Quote Expiration & Exchange Rate Auditor (`267-sep38-quote-auditor`)

Audits SEP-38 anchor quotes for schema validity, expiration thresholds, decimal-safe effective exchange rates, fee breakdowns, and directional multi-quote comparisons.

```bash
npm run run-example -- 267-sep38-quote-auditor
npm test -- --runInBand tests/sep38-quote-auditor.test.ts
```

## SEP-24 Deposit & Withdrawal Transaction Reconciliation (`268-sep24-transaction-reconciliation`)

Reconciles SEP-24 interactive deposit and withdrawal records against on-chain Stellar payment records, tracking anchor completion separately from on-chain verification.

```bash
npm run run-example -- 268-sep24-transaction-reconciliation
npm test -- --runInBand tests/sep24-transaction-reconciliation.test.ts
```

## SEP-12 KYC Status & Customer Verification Auditor (`269-sep12-kyc-auditor`)

Audits SEP-12 customer-level and field-level verification statuses, required/conditional fields, and status inconsistencies while redacting sensitive customer identifiers.

```bash
npm run run-example -- 269-sep12-kyc-auditor
npm test -- --runInBand tests/sep12-kyc-auditor.test.ts
```

## Transaction Envelope Lifecycle Coordinator (`270-transaction-envelope-lifecycle-coordinator`)

Demonstrates an offline-first transaction envelope handoff with an explicit signer-weight policy, transaction-hash integrity checks, unique authorized signer collection, and guarded submission states. The demo uses a local submission adapter; connect that adapter to Horizon to broadcast.

```bash
npm run run-example 270-transaction-envelope-lifecycle-coordinator
npm test -- --runInBand tests/transaction-envelope-lifecycle-coordinator.test.ts
```

## Horizon and Soroban RPC Cross-Service Data Consistency Auditor (`320-horizon-soroban-data-consistency-auditor`)

Compares network passphrases and latest ledger sequences reported by Horizon and Soroban RPC. When both report the same sequence, it also compares ledger hashes; sequence lag is reported separately using a configurable tolerance. All requests are read-only.

```bash
npm run run-example 320-horizon-soroban-data-consistency-auditor
npm test -- --runInBand tests/horizon-soroban-data-consistency-auditor.test.ts
```

Set `HORIZON_URL`, `SOROBAN_RPC_URL`, `STELLAR_NETWORK_PASSPHRASE`, `MAX_LEDGER_LAG`, and `REQUEST_TIMEOUT_MS` to override the Testnet defaults. Use `JSON_OUTPUT=true` for a structured report.

## Soroban Deployment Verification & Configuration Audit (`281-soroban-deployment-verification`)

Audits an existing Soroban deployment against a local manifest and reports whether the on-chain configuration still matches it. The example is read-only: it calls only `getNetwork`, `getLatestLedger` and `getLedgerEntries`.

It checks, independently:

- contract availability on the expected network (instance ledger entry),
- the network passphrase reported by the Soroban RPC endpoint,
- the executable type (Wasm vs a protocol built-in such as the Stellar Asset Contract),
- the Wasm hash where applicable, compared against the manifest expectation,
- the exported contract interface read from the deployed `contractspecv0` specification.

A matching contract address alone is never treated as proof of equivalence, and incomplete data (missing code entry, unpublished specification, unreachable RPC) is reported as **inconclusive** rather than as a pass.

Audit the bundled Testnet sample (a built-in executable):

```bash
npm run run-example 281-soroban-deployment-verification
```

Audit your own deployment and emit JSON:

```bash
MANIFEST_FILE=./manifests/testnet.json JSON_OUTPUT=true \
  npm run run-example 281-soroban-deployment-verification
```

`MANIFEST_ENV` selects a bundled sample manifest, while `CONTRACT_ID` and `SOROBAN_RPC_URL` override a loaded manifest before validation. See the [example README](src/examples/281-soroban-deployment-verification/README.md) for the manifest schema, output fields, failure classification and limitations.

```bash
npm test -- --runInBand tests/soroban-deployment-verification.test.ts
```
