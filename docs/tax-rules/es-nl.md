# Rule sheet: Spain (IRPF, savings base) and Netherlands (Box 3) for orientative capital-gains tools

Prepared 2026-12-20. Scope: individual residents, private investors (no economic activity), stocks/ETFs and crypto.

Status legend:
- **VERIFIED**: read in a primary official source during this session; a short quote (<15 words) is given.
- **VERIFIED (derived)**: arithmetic or direct consequence of verified text; the derivation is shown.
- **UNVERIFIED**: not confirmed in a primary source this session. Do not hard-code without review.

Primary sources used (all fetched 2026-12-20):
- BOE consolidated Ley 35/2006 (LIRPF), open-data API `https://www.boe.es/datosabiertos/api/legislacion-consolidada/id/BOE-A-2006-20764/texto/bloque/<aNN>`; consolidation metadata `fecha_actualizacion` = 2026-11-25. Human URL: https://www.boe.es/buscar/act.php?id=BOE-A-2006-20764
- AEAT Manual práctico de Renta 2025 (sede.agenciatributaria.gob.es, `.../manuales-practicos/irpf-2025/...`), pages listed per rule.
- AEAT Renta WEB help 2025 (crypto section): https://sede.agenciatributaria.gob.es/Sede/Ayuda/25Presentacion/100/7_6_6_2/ganancias_perdidas_monedas_virtuales.html
- Orden HAC/277/2026, de 25 de marzo (Modelo 100, ejercicio 2025), BOE-A-2026-7041: https://www.boe.es/boe/dias/2026/03/27/pdfs/BOE-A-2026-7041.pdf
- Wet IB 2001 (BWBR0011353), official XML of consolidated versions from the BWB repository (same text as wetten.overheid.nl, which blocked automated access):
  - 2024: `https://repository.officiele-overheidspublicaties.nl/bwb/BWBR0011353/2024-04-30_0/xml/BWBR0011353_2024-04-30_0.xml`
  - 2025: `.../2025-04-25_0/xml/BWBR0011353_2025-04-25_0.xml`
  - 2026 (latest, valid from 2026-02-21): `.../2026-02-21_0/xml/BWBR0011353_2026-02-21_0.xml`
  - Human URL: https://wetten.overheid.nl/BWBR0011353/
- Belastingdienst box 3 pages (2024, 2025, 2026 calculation; heffingsvrij vermogen; werkelijk rendement; rekenvoorbeelden), news 17-12-2026.
- Eerste Kamer dossier 36.748 and news 15-12-2026.
- Hoge Raad ECLI:NL:HR:2021:1963 and ECLI:NL:HR:2024:705 (data.rechtspraak.nl).

Not reachable this session: the DGT consultas database (petete.tributos.hacienda.gob.es returned HTTP 502 on every search). Every DGT V-number below is therefore **UNVERIFIED**. The AEAT Manual and Renta WEB help are official administrative guidance and are used as the primary source for crypto rules instead.

---

## PART A. SPAIN (IRPF, territorio común, base imponible del ahorro)

### A1. Savings-base tax scale (state art. 66.1 + autonomic art. 76 LIRPF)

The savings scale has two halves: a state half (art. 66.1) and an autonomic half (art. 76). Both are fixed by state law, so the combined scale is the same in every common-territory region. Each half is half of the combined rate.

| Base liquidable del ahorro (EUR) | State art. 66.1 | Autonomic art. 76 | **Combined** 2024 | **Combined** 2025 | **Combined** 2026 |
|---|---|---|---|---|---|
| 0 to 6,000 | 9.5% | 9.5% | **19%** | **19%** | **19%** |
| 6,000 to 50,000 | 10.5% | 10.5% | **21%** | **21%** | **21%** |
| 50,000 to 200,000 | 11.5% | 11.5% | **23%** | **23%** | **23%** |
| 200,000 to 300,000 | 13.5% | 13.5% | **27%** | **27%** | **27%** |
| over 300,000 | 14% (2024) / 15% (2025+) | 14% (2024) / 15% (2025+) | **28%** | **30%** | **30%** |

Cumulative combined tax at each threshold: 6,000 → 1,140; 50,000 → 10,380; 200,000 → 44,880; 300,000 → 71,880. These match the cumulative column of art. 66.2, the non-resident scale, which is identical to the combined scale.

- **2024 = 19/21/23/27/28. VERIFIED.** Art. 66.1 and 76, wording by Ley 31/2022 (BOE-A-2022-22128), in force from 2023-01-01. The state top bracket reads "300.000,00 35.940 En adelante 14" (art. 66.1). Art. 66.2 cumulative column: "300.000,00 71.880 En adelante 28".
- **2025 = top bracket 30%. VERIFIED.** Ley 7/2024, disposición final 7.1 and 7.2 (BOE-A-2024-26694): "con efectos desde el 1 de enero de 2025". State top bracket "En adelante 15". Art. 76 top bracket also "En adelante 15".
- **2026 = same as 2025. VERIFIED, as of the BOE consolidation dated 2026-11-25.** The API lists no version of arts. 66 or 76 after 2024-12-22. Risk: a late-December 2026 law could still change this. Re-check before release.
- **Mechanics. VERIFIED.** The scale applies to the part of the base liquidable del ahorro that exceeds the remaining mínimo personal y familiar. Art. 66.1: "exceda, en su caso, del importe del mínimo personal y familiar". **Tool simplification:** assume the mínimo is fully absorbed by the general base, so the whole savings base is taxed. Say so in the output as an assumption.
- **Implementation:** `ES_SAVINGS_SCALE[year] = [[6000,0.19],[50000,0.21],[200000,0.23],[300000,0.27],[Infinity, year>=2025?0.30:0.28]]`, applied progressively to the savings base. This replaces PT's flat 28%.

### A2. Cost-basis method: FIFO

- **Securities. VERIFIED.** Art. 37.2 LIRPF: "cuando existan valores homogéneos se considerará que los transmitidos ... son aquéllos que adquirió en primer lugar". It applies to art. 37.1 a), b) and c) (listed securities, unlisted securities, and IIC/fund units).
- **Crypto. VERIFIED (AEAT Manual 2025 and Renta WEB help).** Manual, "Compra y venta de monedas virtuales": "las que se transmiten son las adquiridas en primer lugar (criterio FIFO)". The same rule applies to crypto-to-crypto swaps.
  - URL: https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c11-ganancias-perdidas-patrimoniales/monedas-virtuales/compra-venta-monedas-virtuales-tributacion-inversor.html
- **FIFO is global across exchanges and brokers, not per account.** VERIFIED for crypto. Renta WEB help: "aunque las adquisiciones y transmisiones se hubiesen realizado en diferentes casas de cambio". For securities across brokers, a global FIFO per homogeneous security (same ISIN) is the standard reading of art. 37.2, but no DGT consulta was checked: UNVERIFIED.
- **DGT consultas commonly cited for crypto FIFO and permuta (V0999-18, V1149-18, V1604-18, V0590-18, V2005-22, V0525-25 and others): UNVERIFIED.** The DGT database was down. Cite the AEAT Manual instead.
- **Homogeneity key:** securities by ISIN (same issuer and class). VERIFIED in substance: the AEAT manual (33.5 section) defines homogeneous as "de la misma entidad y clase". Crypto by token (same protocol). VERIFIED: "tienen su origen en un mismo protocolo informático".
- **Implementation:** this is identical to PT `fifoMatch`, keyed by asset id (ISIN or crypto symbol).

### A3. Costs and fees

- **Acquisition value = price + inherent expenses and taxes paid by the buyer. VERIFIED.** Art. 35.1: "los gastos y tributos inherentes a la adquisición, excluidos los intereses".
- **Transfer value = price − expenses and taxes paid by the seller. VERIFIED.** Art. 35.2: "se deducirán los gastos y tributos ... en cuanto resulten satisfechos por el transmitente".
- **Listed securities:** the transfer value is the market quote on the date of sale, or the agreed price if higher. VERIFIED. Art. 37.1.a: "por el precio pactado cuando sea superior a la cotización". Tool: use the trade price.
- **Crypto:** the same fee treatment applies. VERIFIED. Renta WEB help: "Los gastos ... serán computables para determinar los respectivos valores de adquisición y de transmisión". For a sale for fiat, the transfer value is the amount obtained "salvo que sea inferior a su valor normal de mercado" (Manual).
- **Implementation:** identical to PT (`buy.amount = qty*price + fees`, `sell.amount = qty*price - fees`).
- **FX:** the euro acquisition value uses the exchange rate "vigente en la fecha de adquisición" (Manual, crypto page). VERIFIED for crypto, and it implies per-leg conversion as in PT. The law does not prescribe ECB rates. Using the ECB reference rate is reasonable but UNVERIFIED as AEAT-mandated.

### A4. Anti-wash rule (recompra), art. 33.5 e), f), g) LIRPF

**Law text. VERIFIED** (art. 33.5, version in force since 2015-01-01):
- (f) Listed securities and units (MiFID regulated markets): the loss is not computed if the taxpayer "hubiera adquirido valores homogéneos dentro de los dos meses anteriores o posteriores".
- (g) Unlisted: the same rule with a window of "en el año anterior o posterior".
- For (f) and (g), deferral and release: "se integrarán a medida que se transmitan los valores o participaciones que permanezcan".
- (e) Other assets (not securities): the loss is not computed if the transferor "vuelva a adquirirlos dentro del año siguiente". It is integrated when that asset is later transferred.

**Mechanics. VERIFIED (AEAT Manual 2025, "Pérdidas patrimoniales que no se computan fiscalmente como tales").**
- URL: https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c11-ganancias-perdidas-patrimoniales/ganancias-perdidas-patrimoniales-que-no-bi/perdidas-patrimoniales-que-no-se-tales.html
1. Only **losses** are affected. Gains are never deferred.
2. A repurchase exists when homogeneous securities are acquired within 2 months before or after the sale **and remain in the estate after the sale**.
3. If **no** homogeneous securities remain after the sale, the loss is fully integrable. Manual: "la pérdida patrimonial podrá imputarse íntegramente".
4. If homogeneous securities remain:
   - remaining ≥ number bought in the prior 2 months → the repurchased number is all of those bought in the prior 2 months;
   - remaining < number bought in the prior 2 months → the repurchased number equals the number remaining.
5. Exception: no deferral "si solo hubo una operación de compra ... y al inicio de ese periodo no se poseían valores homogéneos". In that case FIFO consumes those very shares.
6. Purchases in the 2 months **after** the sale also count as repurchase.
7. The deferred loss is integrated in later years "a medida que se vayan transmitiendo, de forma definitiva, los valores que se consideran recomprados". A transfer is definitive "cuando, en los dos meses anteriores o posteriores a ella, no se adquieran nuevamente valores homogéneos".
8. FIFO (art. 37.2) identifies the shares sold.
9. The loss must still be declared and quantified in the year it arises, but it is not integrated (Manual).
10. Reporting: if a repurchase after year-end disqualifies a loss already declared, the taxpayer files a complementary return (art. 73.2 RIRPF). The Modelo 100 2025 lists the cause "Adquisición de ... valores o participaciones homogéneos que impidan computar la pérdida" (BOE-A-2026-7041, form page with complementary-return causes). VERIFIED.

**Window definition. UNVERIFIED** in the sources read. "Dos meses" is calendar months date-to-date (Código Civil art. 5 convention). Recommended implementation: window = [saleDate − 2 calendar months, saleDate + 2 calendar months], inclusive.

**ETFs.** Art. 33.5 f) covers "valores o participaciones admitidos a negociación", so listed ETF units are in scope by the text of the law. VERIFIED by law text. No DGT consulta was checked.

**Recommended algorithm** (this follows the AEAT steps above; the pro-rata split of a partly deferred loss is an INTERPRETATION, not quoted text). For each FIFO disposal group of a sale S of asset A with net loss L < 0 and quantity q:
1. `Bprev` = units of A bought in (S − 2m, S). Exclude units that this same sale S consumes via FIFO.
2. `Bpost` = units of A bought in (S, S + 2m].
3. `remainingAfterSale` = units held immediately after S.
4. `R = min(q, Bpost + min(Bprev, remainingAfterSale))`.
5. Deferred loss = L × R / q. Integrated now = L − deferred.
6. Tag the R repurchased units (lots) with their share of the deferred loss. When those lots are later sold (FIFO) in a sale with no new homogeneous buy within ±2 months, release the deferred amount in that sale's tax year.
7. Output the deferred loss separately (`loss_deferred_eur`, `deferred_until_sale_of_lot`) and never drop it silently.

Note: a lookahead to S + 2 months means a sale in Nov/Dec depends on trades in the next year. The tool should state "result may change if you buy the same asset before <date>".

**Does it apply to crypto? OPEN.**
- Art. 33.5 f) and g) speak of "valores o participaciones". Crypto are not securities, so (f) and (g) do not apply by their text. VERIFIED (law text).
- Art. 33.5 e) (other assets, 1-year repurchase **after** the sale, "debe adquirirse el mismo elemento patrimonial transmitido" per the Manual) **could** apply to fungible crypto. The AEAT crypto pages do not mention it. No DGT consulta was verified. Third-party sources (non-official) say Renta WEB has a crypto "recompra" field with a 12-month window: UNVERIFIED.
- **Recommendation:** for crypto, do not defer by default. Emit a warning when a crypto loss is followed by a purchase of the same token within 12 months, and offer an opt-in flag `es_crypto_antiwash_12m`. See Open questions.

### A5. Crypto-to-crypto swaps (permuta)

- **Taxable permuta. VERIFIED** (AEAT Manual 2025, crypto page). The swap "constituye ... una permuta" and gives rise to a ganancia o pérdida patrimonial. The swap is the taxable event even with no fiat involved.
- **Valuation. VERIFIED.** Art. 37.1.h: gain = transfer value − acquisition value of the token given. Transfer value = "el mayor de los dos siguientes": market value of the token given, or market value of the token received.
- **New cost basis of the received token = the transfer value used. VERIFIED.** Manual: "el valor de adquisición de las monedas virtuales obtenidas mediante permuta será el valor ... como valor de transmisión".
- **Market value** = arm's-length price at the time of the swap ("precio acordado para su venta entre sujetos independientes"). VERIFIED. Which price feed is acceptable is UNVERIFIED (see Open questions).
- **Stablecoins:** a crypto → USDT/USDC swap is a crypto-to-crypto permuta under the same rule. Renta WEB lists "tether" and "USD coin" as virtual currencies in the 2025 form, box 1800. VERIFIED that the form lists them; treatment as permuta follows.
- **Implementation:** a swap trade becomes two legs:
  - a sell of token X with proceeds = max(mv_given, mv_received) − fees;
  - a buy of token Y with cost = the same value + fees attributable to the acquisition (if any).
  - The input schema needs a `swap` side or paired trades with an `eur_value`/market-value field.

### A6. Integration and loss compensation (art. 49 LIRPF)

**VERIFIED** (art. 49 text, AEAT Manual 2025 chapter 12):
1. Bucket G/L: all savings-base gains and losses from transfers (stocks, ETFs, funds, crypto, any holding period) net **exclusively among themselves** in the year (art. 49.1.b).
2. Bucket RCM: rendimientos del capital mobiliario in the savings base (dividends, interest and so on) net among themselves (art. 49.1.a).
3. A negative bucket offsets the other bucket's positive balance of the **same year** up to **25%** of that positive balance. Art. 49: "con el límite del 25 por ciento de dicho saldo positivo".
4. A remaining negative balance carries forward **4 years** "en el mismo orden". It must be used "en la cuantía máxima que permita cada uno de los ejercicios siguientes" (art. 49.2). No skipping.
5. Order in a later year (Manual, chapter 12):
   - (i) Current-year cross-offset (25%).
   - (ii) Prior-year G/L losses vs the remaining current G/L positive, without limit. Prior-year RCM negatives vs the remaining current RCM positive.
   - (iii) Leftover prior RCM negatives vs the remaining G/L positive, jointly capped with step (i) at 25% of the current-year G/L positive balance, and vice versa.
6. Carryforward years: a 2021 balance can be applied in 2022 to 2025. VERIFIED (derived): the 2025 manual lists "2021, 2022, 2023 y 2024" as still pending on 1 Jan 2025, so 2021 balances expire after 2025.
- Pages: https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c12-integracion-compensacion-rentas/reglas-integracion-compensacion-rentas/integracion-compensacion-rentas-base-imponible-ahorro.html and the `.../c12-integracion-compensacion-rentas/caso-practico.html` page.
- **Tool scope:** a trades-only tool knows the G/L bucket only. Accept optional inputs `rcm_net_eur` (dividends and interest, net) and `carryforward` (an array of {year, type: "gl"|"rcm", amount}) to apply rules 3 to 5. Without them, report "net G/L" and the estimate on max(net G/L, 0), and report a negative net as "loss to carry forward (4 years)".

### A7. Modelo 100 (Renta 2025) boxes

Source: Orden HAC/277/2026, BOE-A-2026-7041, Anexo I. Box numbers were extracted from the PDF text layer, which flattens the layout, so labels are matched to numbers only where the form's formulas make the link explicit.

Shares admitted to trading ("Ganancias y pérdidas patrimoniales derivadas de transmisiones de acciones negociadas"), boxes **0326 to 0340**:
- **0339** = "Suma de ganancias ... acciones negociadas (suma de las casillas [0336])". VERIFIED.
- **0340** = "Suma de pérdidas ... acciones negociadas (suma de las casillas [0338])". VERIFIED.
- Per-row fields 0326 to 0338 (issuer, values, gain or loss imputable to 2025): numbers VERIFIED as present; exact label-to-number mapping UNVERIFIED.

Crypto ("Ganancias y pérdidas patrimoniales derivadas de la transmisión o permuta de monedas virtuales por particulares"), boxes **1800 to 1814**:
- **1800** = denomination of the virtual currency. VERIFIED.
- **1803** = type of consideration received (fiat or other crypto). Likely, not confirmed: matched from the flattened PDF text layer, where the "Clave tipo de contraprestación" label appears beside 1803.
- **1804** = transfer value, **1806** = acquisition value. VERIFIED (derived) from the form formula "diferencia ([1804] − [1806])".
- **1813** = sum of losses (sum of [1808]), **1814** = sum of gains (sum of [1812]). VERIFIED.
- The form requires one row per sale per currency. Renta WEB: "se calcularán de manera independiente para cada operación de venta de cada tipo de moneda".

Investment funds / IIC ("transmisiones o reembolsos de acciones o participaciones de instituciones de inversión colectiva o SOCIMI"): **0324** = sum of gains (sum of [0320]), **0325** = sum of losses (sum of [0322]). VERIFIED.
- **Whether listed ETFs go in the IIC block (0320 to 0325) or the shares block (0326 to 0340): UNVERIFIED.** Do not assert it in the tool output.

Carryforward window: Renta WEB help 8.1.4 refers to box **0460** for pending savings-base negatives. VERIFIED as a reference only.

Years 2024 and 2026: the 2024 box numbers were not checked (UNVERIFIED). The 2026 form is not yet published (expected around March 2027).

Recommendation: label output sections with the form headings (verified) and give box numbers only for 2025, marked "Modelo 100 ejercicio 2025".

### A8. Regional differences (flag only)

País Vasco (Álava, Bizkaia, Gipuzkoa) and Navarra have their own IRPF under the Concierto and Convenio Económico. Their savings rates, loss-offset rules and forms differ from common territory. **Do not implement.** The tool must state that it covers "territorio común" only. Specific foral values: UNVERIFIED (not researched). Note also that autonomous communities of common territory **cannot** change the savings scale, which is fixed in art. 76 LIRPF. VERIFIED: art. 76 sets the autonomic savings scale in state law.

### A9. Other Spain items a developer will hit

- **Imputation date:** the year of the transfer (art. 14). For crypto, the Manual says it occurs at delivery ("se proceda a la entrega"). Trade date vs settlement date for securities: UNVERIFIED. Use the trade date.
- **Holding period:** irrelevant in Spain. There is no short- or long-term distinction, and all transfer gains go to the savings base. VERIFIED: chapter 12, "cualquiera que haya sido su periodo de permanencia".
- **Spanish investment funds (non-listed IIC)** have a "traspaso" rollover regime (tax deferral on fund-to-fund switches) and 19% withholding. Out of scope; flag if the input contains fund ISINs.
- **Crypto lost on a bankrupt exchange** is not a transfer loss. It goes to the general base via the credit rules of art. 14.2.k. VERIFIED (Manual crypto page, section c). Out of scope; flag.

### A10. Spain worked examples

**ES-1 (OFFICIAL, AEAT Manual 2025, chapter 11 "Caso práctico", item 3): anti-wash.**
- Sell 1,000 T.S.A. (listed) on 16-07-2025 for 12,000 net of costs. Bought 25-05-2015 for 16,800 including costs. Bought 1,000 homogeneous shares on 16-08-2025 for 16,500.
- Expected: loss = 12,000 − 16,800 = **−4,800**, **not integrable in 2025** (repurchase within 2 months). It is integrated when the shares bought on 16-08-2025 are transferred.
- Tool output: `gain_eur=-4800, loss_deferred_eur=-4800, integrated_eur=0`. Those 1,000 new units carry the deferred −4,800, and their FIFO cost stays 16,500.

**ES-2 (OFFICIAL, AEAT Manual 2025, chapter 12 "Caso práctico"): savings-base compensation.**
- Inputs, 2025: G/L gains 5,600, losses 1,600, RCM −800. Pending: G/L 2021 −700, G/L 2022 −2,100, RCM 2021 −500.
- Steps:
  - Net G/L = 4,000.
  - Current RCM −800 offsets it (cap 25% × 4,000 = 1,000).
  - Prior G/L −700 and −2,100 fully offset.
  - Prior RCM 2021: only 200 fits (joint cap 1,000 − 800).
  - Total compensation 3,800.
- Expected: **base imponible del ahorro = 200**.
- VERIFIED (derived): the remaining 300 of RCM 2021 expires, because 2025 is its 4th year.
- Tax (2025 scale): 200 × 19% = **38.00**.

**ES-3 (CONSTRUCTED): progressive scale, 2024 vs 2025.**
- Savings base 60,000: 6,000×19% + 44,000×21% + 10,000×23% = 1,140 + 9,240 + 2,300 = **12,680.00** (same in 2024, 2025 and 2026).
- Savings base 350,000: 2024 = 71,880 + 50,000×28% = **85,880.00**. 2025 and 2026 = 71,880 + 50,000×30% = **86,880.00**.

**ES-4 (CONSTRUCTED): crypto swap plus later sale.**
- 2025-01-10: buy 1 BTC for 40,000 EUR + 40 fee → cost 40,040.
- 2025-06-01: swap 1 BTC → 15 ETH. Market value BTC given = 60,000. Market value ETH received = 15 × 3,900 = 58,500. No fee.
  - Transfer value = max(60,000, 58,500) = 60,000. **Gain = 60,000 − 40,040 = 19,960.**
  - ETH cost basis = 60,000 (4,000 per ETH).
- 2025-11-20: sell 5 ETH for 3,000 each with a 15 fee → proceeds 14,985. FIFO cost 5 × 4,000 = 20,000. **Loss = −5,015.**
- Net G/L 2025 = 14,945. Tax = 1,140 + 8,945×21% = 1,140 + 1,878.45 = **3,018.45**.
- Crypto 33.5.e: if the user rebuys ETH before 2026-11-20, show a warning only (see A4).
- Modelo 100: two rows in 1800 to 1814 (BTC with consideration type "other virtual currency", ETH with consideration "fiat").

---

## PART B. NETHERLANDS (Box 3, inkomen uit sparen en beleggen)

Key point: in 2024 to 2026 the Netherlands does **not** tax realised capital gains of private investors. Box 3 taxes a deemed (forfaitair) return on the net assets at **1 January**. An optional counter-evidence route taxes the **actual** return if it is lower. The actual return includes unrealised value changes. Trades with FIFO matching are **not** the tax base.

### B1. Forfaitair regime (Overbruggingswetgeving), 2024 to 2026

Formula (art. 5.2 Wet IB 2001). VERIFIED: "het product van het effectieve rendementspercentage ... en de grondslag sparen en beleggen".
1. `rendement = pb × bank + po × other − pd × max(debts − drempel, 0)`. If negative, set to 0. Art. 5.2 lid 2: "wordt het rendement op nihil gesteld".
2. `rendementsgrondslag = bank + other − max(debts − drempel, 0)` (art. 5.3).
3. `grondslag = max(rendementsgrondslag − heffingvrij vermogen, 0)` (art. 5.2 lid 1).
4. `voordeel = rendement × grondslag / rendementsgrondslag`, using the effective rate × grondslag.
5. `tax = 36% × voordeel` (art. 2.13). Persoonsgebonden aftrek is ignored.
- All values are taken at the peildatum of 1 January.
- With a fiscal partner, the HVV and drempel double, and the grondslag can be allocated freely between partners (art. 5.2 lid 5, art. 5.3 lid 3).

| Parameter | 2024 | 2025 | 2026 |
|---|---|---|---|
| Bank balances (banktegoeden) | **1.44%** final | **1.37%** final | **1.28%** provisional |
| Other assets (overige bezittingen: shares, ETFs, bonds, **crypto**, 2nd home) | **6.04%** final | **5.88%** final | **6.00%** final (set in advance) |
| Debts (schulden) | **2.61%** final | **2.70%** final | **2.70%** provisional |
| Heffingvrij vermogen (per person; ×2 with partner) | **€57,000** | **€57,684** | **€59,357** |
| Schuldendrempel (debt threshold; per person; ×2 with partner) | **€3,700** | **€3,800** | **€3,800** |
| Tax rate (art. 2.13) | **36%** | **36%** | **36%** |

Verification:
- **2024:**
  - 6.04%, €3,700 and €57,000: Wet IB 2001 version 2024-04-30 (art. 5.2: "6,04% van de waarde van de overige bezittingen"; art. 5.3: "meer bedraagt dan € 3.700"; art. 5.5: "bedraagt € 57.000").
  - Bank 1.44% and debts 2.61%, final: Stcrt. 2025, 8295, retroactive to 2024-01-01. The text appears in the 2025-04-25 version: "1,44% van de waarde van de banktegoeden ... 2,61%".
  - Belastingdienst 2024 page lists 1.44 / 6.04 / 2.61. VERIFIED.
- **2025:**
  - 5.88%, €3,800 and €57,684: version 2025-04-25 ("5,88% van de waarde van de overige bezittingen"; "€ 57.684").
  - Bank 1.37% and debts 2.70%, final: Stcrt. 2026, 3708, which states that the change "werkt terug tot en met 01-01-2025" and replaces "1,44% ... door 1,37% en ... 2,61% ... door 2,70%".
  - Belastingdienst 2025 page matches. VERIFIED.
- **2026:**
  - 6%, €59,357 and €3,800: version 2026-02-21 (art. 5.5: "bedraagt € 59.357"; art. 5.3: "€ 3.800" and "€ 7.600" for partners).
  - Belastingdienst 2026 page: "De percentages voor banktegoeden en schulden zijn nog voorlopig." The same page says the "other assets" rate is already fixed and the bank and debt rates are set early 2027. The provisional 1.28% and 2.70% come from that page. The legal text for 2026 still carries the 2025 bank and debt figures as placeholders until the 2027 regeling. VERIFIED.
  - The Belastingplan 2026 bill had proposed 7.78% and HVV €51,396. **Not enacted**: the 2026 law text says 6% and €59,357. VERIFIED.
- **Crypto = "beleggingen en andere bezittingen" (6.04% / 5.88% / 6.00%).** VERIFIED: the Belastingdienst list for each year includes "cryptovaluta". Legal basis: art. 5.3 lid 2 (overige vermogensrechten). Crypto is never "banktegoeden".
- **Securities valuation:** listed securities are valued at the closing price of the last trading day of the previous year. VERIFIED: art. 5.21, "slotnotering ... laatste beursdag van het voorafgaande kalenderjaar". Crypto valuation is "waarde in het economische verkeer" on 1 January. No official price source is prescribed (UNVERIFIED which feed).
- **Anti-arbitrage (peildatumarbitrage).** Art. 5.24 ignores moves from bank to other assets (or debt changes) around 1 January within a 3-month window, unless there are business reasons. VERIFIED. Flag it only.
- **Rounding of the share ("aandeel in de rendementsgrondslag").** The law sets no rounding. The Belastingdienst examples **truncate** to 2 decimals of a percent: 271,116 / 328,800 = 82.456% is shown as "82,45%", and 269,443 / 328,800 = 81.947% as "81,94%". The pages' instructions say "Rond af op 2 decimalen" (2025, 2026) or "3 decimalen" (2024). Recommendation: truncate to 4 decimals of the fraction to reproduce official examples. Differences are a few euros.

### B2. Hoge Raad rulings and tegenbewijsregeling (actual-return counter-evidence)

- **HR 24-12-2021, ECLI:NL:HR:2021:1963 ("Kerstarrest").** VERIFIED: "Vermogensrendementsheffing over 2017 en 2018 strijdig met art. 1 EP". Remedy: rechtsherstel (legal redress) on the basis of actual return.
- **HR 6-6-2024, ECLI:NL:HR:2024:705.** VERIFIED: "Vermogensrendementsheffing ook onder de Herstelwet strijdig" with the ECHR. **The actual return includes unrealised gains and losses.** Para 5.4.8: "behoren ook tot het werkelijke rendement indien ... nog niet ... gerealiseerd".
- **Wet tegenbewijsregeling box 3** (Kamerstuk 36706; Stb. 2025, 195 and 196; in force 19-07-2025; **effect from 1-1-2023**) inserted art. 5.25 to 5.31. VERIFIED from the BWB metadata on art. 5.25 ("2025 195 18-07-2025 ... 19-07-2025 01-01-2023"). Rules:
  - **Art. 5.25 lid 1:** if the taxpayer shows "dat het werkelijke rendement ... lager is dan het voordeel uit sparen en beleggen", then the taxable box 3 income = the actual return. VERIFIED. **The comparison is against the voordeel**, i.e. the deemed return **after** the HVV share (B1 step 4), not against the gross deemed rendement.
  - **Art. 5.25 lid 2:** the actual return is "ten minste op nihil gesteld" (at least zero). VERIFIED. No loss carryforward: the Belastingdienst says "U mag een negatief rendement in het ene jaar niet met een ander jaar verrekenen".
  - **No heffingvrij vermogen on the actual-return route.** VERIFIED (Belastingdienst, "Wat is mijn werkelijk rendement?"): "Bij het werkelijk rendement is er geen vrijstelling. Dat heeft de Hoge Raad bepaald."
  - **Art. 5.26:** actual return = regular benefits (interest, dividends, rent and so on, art. 5.27) + "de vermogensaanwas" (value growth). VERIFIED.
  - **Art. 5.28:** vermogensaanwas = value at year end − value at year start − deposits (stortingen) + withdrawals (onttrekkingen). VERIFIED: "verminderd met de stortingen en vermeerderd met de onttrekkingen". For an investment pot: `R = dividends + V_31dec − V_1jan − purchases + sales`.
  - **Costs are not deductible:** "aan- of verkoopkosten van aandelen ... niet aftrekbaar". The exceptions are interest paid on box 3 debts and improvements to a 2nd home. VERIFIED (Belastingdienst).
  - **From 2026, art. 5.26 lid 3/4 changes** (Stb. 2025, 444) and a self-use addition for a 2nd home (5.06% of WOZ value, pro rata days) apply. VERIFIED (Belastingdienst). Not relevant for securities and crypto.
  - **How to claim:** from 2025 in the tax return. For 2024 and earlier, use the form "Opgaaf werkelijk rendement" (art. 5.25 lid 6 to 8). VERIFIED (Belastingdienst).
- **Years 2017 to 2022:** handled via the HR jurisprudence and rechtsherstel. The statutory regime of art. 5.25 runs from 2023. Exact 2017 to 2022 procedures: UNVERIFIED in detail, and out of scope.

### B3. New Box 3 regime (Wet werkelijk rendement box 3)

**Status. VERIFIED, as of 17-12-2026:**
- The Tweede Kamer passed the Wet werkelijk rendement box 3 (36.748) on 12-02-2026.
- The Eerste Kamer adopted it, together with the "Novelle uitbreiding vermogenswinstbelasting box 3" (37.053), on **15-12-2026** (Eerste Kamer news 20261215: "Daarmee zijn beide wetten aanvaard").
- **Start date: 1 January 2029, not 2028.** Belastingdienst news 17-12-2026: "De geplande invoeringsdatum van de nieuwe wetgeving is 1 januari 2029". Until then the current regime, including counter-evidence, continues for 2027 and 2028.
  - Older Belastingdienst pages still say "waarschijnlijk per 1 januari 2028", which is outdated.

**Content. VERIFIED, Belastingdienst comparison table, 17-12-2026:**
- Hybrid system: "vastgoed en beleggingen vermogenswinstbelasting" (taxed on realisation), "overige vermogensbestanddelen vermogensaanwasbelasting" (taxed annually on value growth).
- Rate: 35.5% up to €60,000 of return per person, 38.5% above that.
- Allowance: heffingsvrij rendement of €1,800 per person.
- Losses: unlimited carryforward, with a €500 loss threshold.
- The novelle extends vermogenswinstbelasting to "alle financiële instrumenten (waaronder aandelen en verhandelbare schuldinstrumenten zoals obligaties en opties)" (Eerste Kamer).

**Crypto under the 2029 regime: UNVERIFIED.** Crypto is not named as a financial instrument in the sources read. It may fall under vermogensaanwas (annual mark-to-market). Re-check once the Staatsblad text is published.

Out of scope for 2024 to 2026 tools. A future NL realised-gains tool (2029+) could reuse FIFO or another cost method, but the cost method is UNVERIFIED.

### B4. Crypto in Box 3

- Crypto = "beleggingen en andere bezittingen" (overige bezittingen), deemed 6.04% / 5.88% / 6.00% for 2024 / 2025 / 2026. VERIFIED (Belastingdienst lists "cryptovaluta").
- Crypto-to-crypto swaps and sales are **not** taxable events in box 3 for 2024 to 2026. Only the 1-January value matters (forfaitair), or the annual value change (tegenbewijs). VERIFIED (derived) from art. 5.2 and 5.28 above.
- For the counter-evidence route, the Belastingdienst crypto example gives: value 31 Dec − value 1 Jan − purchases + sales. VERIFIED (see NL-3).

### B5. Box 2 (aanmerkelijk belang)

Holding of 5% or more in a company. **Out of scope**; flag only. Rates were not researched (UNVERIFIED).

### B6. Conclusion: what a Dutch tool needs as input and what it can compute reliably

**Inputs for the forfaitair estimate (required), per tax year:**
- `bank_balance_1jan_eur`
- `other_assets_1jan_eur`: securities valued at the previous year's last closing price, plus crypto, 2nd home WOZ and other assets
- `debts_1jan_eur`
- `has_fiscal_partner`: boolean, plus the partner's balances if the household is computed jointly, and an optional grondslag split
- `tax_year` in {2024, 2025, 2026}

A trade history **can derive** `other_assets_1jan` only if the tool also gets prices at 31 Dec of the previous year (closing quotes for securities; a market price for crypto). Then holdings at 1 Jan = net quantity from trades dated on or before 31 Dec. Bank balances and debts cannot be derived from trades.

**Inputs for the tegenbewijs comparison (optional):**
- Values at 1 Jan and 31 Dec per pot (bank, investments, crypto).
- Purchases (stortingen) and sales (onttrekkingen) during the year, in EUR at transaction time. These can be derived from trades.
- Interest and dividends received; interest paid on box 3 debts.

**Reliably computable:**
1. Forfaitair voordeel and 36% tax for 2024 and 2025 (all parameters final).
2. 2026 as **provisional** (bank and debt percentages are final only in early 2027).
3. Actual return per art. 5.28 (`R = income + V_end − V_start − purchases + sales`, floored at 0 in total).
4. The comparison actual < voordeel, choosing the lower.

**Not reliably computable:** peildatumarbitrage (art. 5.24); partner allocation optimisation beyond a simple split; 2nd-home WOZ and self-use add-back; persoonsgebonden aftrek; 2017 to 2022 rechtsherstel; Box 2.

**Do not** port the PT/ES FIFO "per-sale gain" output as the NL tax base. FIFO per-sale detail may be shown as informational only.

### B7. Netherlands worked examples

**NL-1 (OFFICIAL, Belastingdienst "berekening box 3-inkomen 2025", mixed assets, no partner).**
- Inputs: bank 150,000; investments 75,000 + 2nd home 200,000 = other 275,000; debt 100,000.
- Rendement: 150,000×1.37% = 2,055; 275,000×5.88% = 16,170; debt (100,000 − 3,800)×2.70% = 2,597. Rendement = **15,628** (unrounded 15,627.60).
- Rendementsgrondslag = 425,000 − 96,200 = 328,800. Grondslag = 328,800 − 57,684 = 271,116.
- Share = 82.45% (truncated). Voordeel = **12,885**. Tax = 36% × 12,885 = **€4,638** (official). Unrounded: 4,638.58.

**NL-2 (OFFICIAL, Belastingdienst "rekenvoorbeelden werkelijk rendement", 2025, savings + investments, no partner).**
- Inputs: bank 100,000 with 1,200 interest; investments 150,000 on 1 Jan, 160,000 on 31 Dec; purchases 1,200; sales 3,000; dividends 500.
- Fictief voordeel (official): **€7,838**. Our formula gives 1,370 + 8,820 = 10,190 × 76.92% (192,316 / 250,000, truncated) = 7,838.15. ✔
- Werkelijk rendement = 1,200 + (500 + 160,000 − 150,000 − 1,200 + 3,000) = **13,500**.
- 13,500 > 7,838, so counter-evidence does not help. Tax = 36% × 7,838 = **2,821.68**.

**NL-3 (OFFICIAL, same page, crypto only).**
- Inputs: crypto worth 80,000 on 1 Jan and 90,000 on 31 Dec 2025; purchases 5,000; sales 17,000.
- Werkelijk rendement = 90,000 − 80,000 − 5,000 + 17,000 = **22,000**. Official.
- The page states the fictief voordeel as **€1,238**. **Our formula gives €1,312**: 80,000 × 5.88% = 4,704; × (22,316 / 80,000 = 27.89% truncated) = 1,311.95. The official page shows no derivation for its figure. Treat it as an inconsistency on the official page (see Open questions).
- Either way, the actual return is higher, so tax is on the forfaitair: 36% × 1,312 = **472.30** by our formula.

**NL-4 (CONSTRUCTED, 2026 provisional, same assets as NL-1).**
- Rendement: 150,000×1.28% = 1,920; 275,000×6.00% = 16,500; debt 96,200×2.70% = 2,597.40. Rendement = 15,822.60.
- Grondslag = 328,800 − 59,357 = 269,443. Share = 81.94% (truncated).
- Voordeel = 12,965.04. Tax = **4,667.41** (provisional).
- The Belastingdienst 2026 page rounds the debt figure to 2,598 and shows 15,822.
- Constructed companion figure: 150,000 savings only, single, 2026 gives 1,920 × 60.42% = 1,160.06 voordeel and 417.62 tax.
- The page's fiscal-partner savings example (€1,920 × 10.42% = €200) is consistent with truncation: joint HVV 118,714, grondslag 31,286, half each 15,643, and 15,643 / 150,000 = 10.428% truncated to 10.42%.

---

## C. Open questions and risks

1. **DGT consultas not verified.** The petete database returned HTTP 502 all session. V-numbers for crypto FIFO, permuta, global FIFO across exchanges and anti-wash must be checked before they are cited in user-facing text. The AEAT Manual already supports FIFO and permuta.
2. **Crypto anti-wash (art. 33.5.e)** is unresolved in the official sources read. Decide on the product behaviour: warning only (recommended) or opt-in deferral with a 12-month window after the sale.
3. **Anti-wash pro-rata algorithm:** the AEAT manual gives counting rules but not a formula for partial deferral. The A4 algorithm is an interpretation. Have it reviewed by a Spanish asesor fiscal, especially:
   - the Nov/Dec lookahead into the next year;
   - several buys in the window;
   - the "definitive transfer" release rule.
4. **2-month window boundary:** calendar months date-to-date vs 60 days. Not confirmed.
5. **Listed ETFs in Modelo 100:** whether they go in the IIC block (0320 to 0325) or the shares block (0326 to 0340) is not confirmed. Per-row box mapping beyond the sum boxes is not confirmed. The 2024 box numbers were not checked.
6. **Spain 2026 scale:** unchanged as of the BOE consolidation of 2026-11-25. A Ley de Presupuestos or RDL published in late December could still alter it. Re-check in January 2027.
7. **FX source:** Spain and the Netherlands do not mandate ECB rates. ECB is defensible but not official guidance. For crypto, the market-value source for swaps (Spain) and 1-Jan values (Netherlands) is not prescribed.
8. **Mínimo personal y familiar** interaction with the savings base is ignored, so the tool can overstate tax for low-income users. Disclose it.
9. **NL 2026 bank and debt percentages are provisional** (final early 2027). Version the rules (for example `NL-2026.1-provisional`).
10. **Belastingdienst example inconsistencies:** NL-3's €1,238 vs a computed €1,312; rounding instructions (2 vs 3 decimals, while the examples truncate). Our computations follow the statute. State that the rounding convention may differ by a few euros.
11. **NL counter-evidence needs 31-Dec values and cash flows.** A trades-only input cannot give interest, dividends or bank balances. The tool must ask for them or present the counter-evidence result as partial.
12. **NL 2029 regime:** crypto classification (gains on realisation vs annual value growth) and the cost-basis method are unknown until the Staatsblad text is read. Belastingdienst pages that still say "2028" are outdated; the latest official statement says 2029.
13. **Foral Spain (País Vasco, Navarra)** and **NL Box 2** are out of scope. The tools must refuse or warn.
14. **Spanish non-listed funds (traspasos)** and **crypto losses from exchange insolvency** (general base, art. 14.2.k) are out of scope. Detect them and warn.
