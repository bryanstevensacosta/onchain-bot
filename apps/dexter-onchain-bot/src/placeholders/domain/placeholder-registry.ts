/**
 * Placeholder whitelist per template command (todo 4,
 * dexter-message-templates). Pure domain data — no Nest, no I/O.
 *
 * Base keys mirror `ResolvedToken` 1:1; derived keys are computed by
 * `TemplateRenderer` on read; `timeframe` exists ONLY for `c`/`cc`.
 * Todos 6 (API validation), 7 (preview) and 10-11 (handlers) consume
 * `PLACEHOLDERS_BY_COMMAND` as the closed vocabulary.
 */
export type TemplateCommand = 'ca' | 'x' | 'z' | 'c' | 'cc' | 'bare';

/** Alias kept for the plan contract (`Record<Command, string[]>`). */
export type Command = TemplateCommand;

export const TEMPLATE_COMMANDS: readonly TemplateCommand[] = [
  'ca',
  'x',
  'z',
  'c',
  'cc',
  'bare',
];

/** The 22 `ResolvedToken` fields addressable as `{{key}}`. */
export const BASE_TOKEN_PLACEHOLDERS: readonly string[] = [
  'symbol',
  'name',
  'chain',
  'address',
  'priceUsd',
  'priceChange24h',
  'marketCapUsd',
  'fdvUsd',
  'liquidityUsd',
  'lockedLiquidityPercent',
  'burnedPercent',
  'volume24hUsd',
  'holders',
  'top10HolderPercent',
  'top20HolderPercent',
  'totalSupply',
  'circulatingSupply',
  'maxSupply',
  'devPctSupply',
  'devWallets',
  'poolAddress',
  'source',
];

/** Renderer-computed keys (MarkdownV2-safe by construction). */
export const DERIVED_PLACEHOLDERS: readonly string[] = [
  'chainDisplay',
  'scanLinks',
  'dexscreenerUrl',
  'geckoterminalUrl',
  'tradeHint',
  'devLine',
  'launchpadText',
  'launchpadTextLink',
  'launchpadIcon',
  'launchpadIconLink',
  'botStartUrl',
  'chainName',
  'venue',
  'venueTech',
  'venueLine',
  'fdvAth',
  'fdvAthAgo',
  'alternatives',
  // Plan todo 62: `xN` multiplier value (round of fdvUsd÷liquidityUsd;
  // brackets are template-author-composed) — pure renderer
  // computation, never a snapshot/market-data field.
  'liquidityRatio',
  // Plan todo 63: `age` — best-pair age rendered from the snapshot's
  // top-level ISO `pairCreatedAt` (best-liquidity PAIR proxy, never
  // token deploy age; absent/unparseable renders `""`). Pure renderer
  // computation reusing the shared compact-age formatter.
  'age',
  // Plan todo 71 (owner decision 2026-10-19): `venueSuffix` — the
  // venue-line resolution as a SUFFIX (`" @ X"` / `""`), so
  // `{{chainName}} {{chainName}}{{venueSuffix}}` never leaves the
  // empty-line hole of a standalone ` @ {{venueLine}}` collapse
  // (mirror of `venueLine`; `""` = silence).
  'venueSuffix',
  // Plan todo 73: `venueSuffixShort` — the SHORT venue as a suffix
  // (`" @ " + texts.venue`: origin name when a launchpad origin is
  // known, else the DEX display), always escaped once; `""` = silence
  // (`texts.venue === ''`). `venueSuffix` (venueLine-based) stays
  // byte-identical — this is the opt-in `Solana @ Pump` variant.
  'venueSuffixShort',
  // Plan todo 71: `honeypotLine` — Rick-parity 🍯 SIM/T row (suffix
  // mechanics: value = `"\n🍯 " + core`, `""` = silence; never a raw
  // snapshot field — pure renderer computation over the validated
  // `ResolvedToken.honeypot`). One derived key on EVERY command
  // (coupled variants — NOT two sim/taxes placeholders).
  'honeypotLine',
  // Rick compact card (plan dexter-rick-compact-card, 2026-10-22):
  // `headerIcon` — the launchpad icon-link when a launchpad resolves,
  // else the `chainDisplay` value. Keeps the Solana launchpad icon and
  // gains the chain emoji on BSC, with no conditional in the body.
  'headerIcon',
  // Rick title status emoji (docs: pricebot#scan-icons, "🆕 - token age
  // under 15 minutes"). SEPARATE key so a body composes
  // `{{newTokenIcon}}{{headerIcon}}` → `🆕💊`; `headerIcon` stays
  // byte-identical. Age is the SAME best-liquidity PAIR proxy
  // `pairCreatedAt` `age` reads (never token deploy age — a migration
  // under-reports, so an old token can look "new"; documented caveat),
  // computed per render. `""` = silence on absent/empty/unparseable or
  // a FUTURE timestamp (never claim an age) and at/after exactly 15
  // minutes; `"🆕"` only for `0 <= now - at < 15m`. Raw emoji, no
  // escaping, no surrounding whitespace.
  'newTokenIcon',
  // Launchpad (bonding-curve) layout (2026-10-30): the SHORTER card
  // Rick renders while a token is still on a launchpad bonding curve
  // (docs: "Tokens still on a launchpad bonding curve use a shorter
  // layout"). Every key SILENCES off-curve, so an existing body that
  // does not use them stays byte-identical, and ONE body can serve
  // both layouts. Fed by the frozen wire `bondingCurve` object.
  //
  // `curveRow` — `"\n⏳ "` + optional progress + `"@ "` + launchpad
  // display name (`launchpadName` override honored, falling back to
  // `bondingCurve.launchpadId` when the snapshot launchpad is null).
  'curveRow',
  // `quoteSuffix` — `"/" + quoteSymbol` (e.g. `/Bitcoin`) on curve,
  // `""` off curve / without a symbol.
  'quoteSuffix',
  // `fdvChangeBracket` — the FDV/change bracket a header composes as
  // `*{{fdvChangeBracket}}${{symbol}}{{quoteSuffix}}*`; the KEY emits
  // the V2 escapes (`\[…\] `), so a body must not add literal
  // brackets. Off curve only (on curve the headline DROPS it) and
  // owns its trailing separating space (suffix-key precedent:
  // `venueSuffix`); `""` when both values are unknown.
  'fdvChangeBracket',
  // `usdRow` / `liqRow` — the 💰 USD and 💦 Liq lines, each a NEW line
  // (`"\n💰 USD: "` / `"\n💦 Liq: "`) with the number inside a V2
  // code span (zero backslashes in the row); BOTH silence on curve
  // (the launchpad layout has no USD or Liq row).
  'usdRow',
  'liqRow',
  // `market5mRow` — mirror of `market1hRow` on the 5-minute window
  // (`5M:` replaces `1H:`); same SILENCE rule and monospace
  // composition, fed by `volume5mUsd`/`priceChange5m`/`txns5mBuys`/
  // `txns5mSells`. LOWERS A NEW LINE (`"\n📈 5M: …"`), the mechanics of
  // `usdRow`/`liqRow`/`curveRow`: append it to the END of the body's
  // previous line — `""` is silence, so a body-side `\n` would leave a
  // blank line instead.
  'market5mRow',
  // `marketRow` — the layout switch for the window row: the `market5mRow`
  // row on curve, the `market1hRow` row off curve (bare row bytes
  // identical to that key), always lowered as a NEW line like
  // `market5mRow` so one body serves both layouts.
  'marketRow',
  // D4: `liquidityUsdSide` — display-only one-side liquidity
  // (`liquidityUsd / 2`, money-compact, `N/A` on absent/non-finite).
  // The CORE `liquidityUsd` keeps meaning total — never overridden.
  'liquidityUsdSide',
  // D2/D3: `liquidityFlags` — Rick-parity badges for the Liq row:
  // `⚠️` when the one-side liquidity is below
  // `LOW_LIQUIDITY_SIDE_USD` (display heuristic, not a claim) and
  // `🔒` when `lockedLiquidityPercent + burnedPercent >= 50` (at
  // least one measured). Raw emoji, one leading space when non-empty.
  'liquidityFlags',
  // D9: `honeypotBlock` — the SAME 🍯 core as `honeypotLine` but
  // lowered after a BLANK line (`"\n\n🍯 " + core`); `""` = silence.
  // `honeypotLine` stays byte-identical (existing templates).
  'honeypotBlock',
  // P1-2: `ageSuffix` — ``" ⋅ Age: `7d`"`` when `age` resolves,
  // `""` otherwise (never leaves a dangling `⋅ Age:` behind).
  'ageSuffix',
  // D8/P1-3: `nameLink` — `[Name](botStartUrl)` when a deep-link
  // resolves, `Name` otherwise (never `[Name]()`); reuses the
  // `name` resolution (N/A default + `(unverified)` provenance).
  // PLAIN text (owner correction 2026-10-26): `**Name**` leaked
  // literally because MarkdownV2 bold is single `*`.
  'nameLink',
  // Rick 1-hour window row (Rick parity, 2026-10-26): ONE composed
  // derived key so a card carries the whole row or nothing —
  // `📈 1H: 159 ⋅ 1.7% 🅑 3 Ⓢ 5` (1h volume, 1h change, buys,
  // sells; `📉` only on a negative change). Fed by the four optional
  // snapshot fields `volume1hUsd`/`priceChange1h`/`txns1hBuys`/
  // `txns1hSells`; `""` (silence) when ANY is missing/non-finite —
  // never a half-empty row, never `N/A`.
  'market1hRow',
  // TH holders top-5 row (plan dexter-rick-compact-card §10.7):
  // `holderTopRow` — ONE composed derived key so the card carries the
  // whole holder block or nothing. Value lowers a BLANK line
  // (`"\n\n👥 TH: " + payload`): per-holder percentages at 1 decimal
  // (trailing zero kept) joined by `⋅`, then an integer top-10
  // bracket. `""` = silence on ANY gap (absent/malformed, empty or
  // >5 entries, non-finite/out-of-range values, `sum > top10 + ε`) —
  // never `N/A`, never a half row. The non-increasing ORDER rule is
  // the CLIENT boundary's job (§10.7).
  'holderTopRow',
  // Staleness indicator (plan dexter-rick-compact-card §10.20.7 T4,
  // owner-approved cheap option): `staleBadge` — `""` on a FRESH serve,
  // otherwise `" 🕰️ stale " + compact age`. The plumbing already
  // existed (`ResolvedToken.stale` / `staleAsOf` / `staleAgeMs`); this
  // key is the missing RENDER, so a 40-minute replay can never look
  // like a live card again. Owns its leading space (suffix-key
  // precedent: `ageSuffix`/`venueSuffix`), no backticks, no escaping
  // needed (`stale` + digits + `m/h/d` carry no V2 specials).
  'staleBadge',
];

/** Chart timeframe — valid ONLY inside `c`/`cc` bodies. */
export const TIMEFRAME_PLACEHOLDER = 'timeframe';

const CHART_COMMANDS: readonly TemplateCommand[] = ['c', 'cc'];

const buildPlaceholders = (command: TemplateCommand): string[] => {
  const keys = [...BASE_TOKEN_PLACEHOLDERS, ...DERIVED_PLACEHOLDERS];
  if ((CHART_COMMANDS as readonly string[]).includes(command)) {
    keys.push(TIMEFRAME_PLACEHOLDER);
  }
  return keys;
};

export const PLACEHOLDERS_BY_COMMAND: Record<TemplateCommand, string[]> = {
  ca: buildPlaceholders('ca'),
  x: buildPlaceholders('x'),
  z: buildPlaceholders('z'),
  c: buildPlaceholders('c'),
  cc: buildPlaceholders('cc'),
  bare: buildPlaceholders('bare'),
};

export function placeholdersFor(command: TemplateCommand): string[] {
  const known = PLACEHOLDERS_BY_COMMAND[command];
  if (!known) {
    throw new Error(
      `Unknown template command: ${String(command)} (valid: ${TEMPLATE_COMMANDS.join(', ')})`,
    );
  }
  // Catalog contract (plan todo 15): alphabetical by key, locale-free
  // byte/codepoint order (`<`/`>`, NOT `localeCompare` — locale collation
  // varies by Node/ICU version, byte order is deterministic everywhere).
  // Sort level: HERE (registry accessor, lowest point covering all six
  // commands) rather than the controller response build — the controller
  // maps this function, so the catalog inherits the order, and `valid`
  // lists in 400s stay consistent with the catalog (single source of
  // truth; frontend never sorts). Order-freedom finding: no consumer
  // depends on declaration order — `isKnownPlaceholder`/renderer/
  // template validation gate on membership (`.includes`), and
  // `placeholdersUsed` follows body order, not registry order — but the
  // canonical `PLACEHOLDERS_BY_COMMAND` arrays still keep declaration
  // order untouched (sorted COPY only).
  return [...known].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function isKnownPlaceholder(
  command: TemplateCommand,
  key: string,
): boolean {
  return placeholdersFor(command).includes(key);
}
