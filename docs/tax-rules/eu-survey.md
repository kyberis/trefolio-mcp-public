# EU-24 capital-gains survey for trade-history calculators (excl. PT, ES, NL)

Prepared 2026-12-20. Scope: individual residents, private (non-business) investors, listed shares/ETFs and crypto, tax year 2025 (2026 where published).

**Source labels used below**
- **[P]** = read directly on a primary official source (law text / tax-authority page or PDF fetched in full).
- **[O]** = official-domain source, but seen only as a search-result snippet, not the full page.
- **UNVERIFIED** = from law-firm / press / commercial sites, or from background knowledge. Must be checked against an official source before coding.

This is an orientative survey, not tax advice.

---

## 1. Summary table

| Country | Listed securities 2025 (2026) | Allowance / exemption | Cost method | Crypto | Fit for trade-history input | Complexity (1-5) |
|---|---|---|---|---|---|---|
| **DE** Germany | Flat 25% Abgeltungsteuer + 5.5% Soli on the tax (= 26.375%) + church tax if applicable [P §32d; Soli UNVERIFIED in this pass] | Sparer-Pauschbetrag 1,000 / 2,000 (joint) [P] | FIFO (§20(4) S.7) [P] | §23 private sale: tax-free after >1 year; otherwise personal progressive rate; Freigrenze total §23 gains < 1,000 EUR (from 2024) [P text; year O/UNVERIFIED]; FIFO per wallet [O/UNVERIFIED] | Excellent. Realized gains. Crypto is not withheld by anyone, so it drives demand | 3 |
| **FR** France | PFU 12.8% IR + 18.6% PS = 31.4% for 2025 gains (CSG up 1.4 pts from 2025 revenus du patrimoine) [P]; barème option | None for securities | Weighted average cost (PMP) [O] | PFU 31.4% [P]; exempt if annual gross fiat disposals <= 305 EUR [P]; crypto-to-crypto deferred [P]; global-portfolio formula [O] | Good for securities. Crypto needs the total portfolio market value at each fiat sale, so it needs a price feed | 3 (securities 2, crypto 4) |
| **IT** Italy | 26% imposta sostitutiva (redditi diversi) [O]; 12.5% on white-list govvies (UNVERIFIED) | None | Weighted average cost [O] | 26% in 2025, 33% from 1 Jan 2026 (EMT 26%); 2,000 EUR franchigia abolished from 2025 [UNVERIFIED]; LIFO for self-filers / weighted avg. for intermediaries per Circ. 30/E 2023 [O] | Good for foreign-broker users (regime dichiarativo, Quadro RT/W). Domestic brokers withhold (regime amministrato). ETF gains = redditi di capitale, not offsettable with losses [UNVERIFIED] | 4 |
| **BE** Belgium | 2025: no general CGT for normal private management (UNVERIFIED). From 1 Jan 2026: 10% on realized gains on financial assets incl. crypto [O] | 10,000 EUR/yr (indexed), carry-forward of unused part (figures conflict: 1,000/yr up to 15,000 vs 5,000 max) [O, conflicting] | FIFO [O bill text] | In scope of the new 10% tax [O]; separate 33% speculative regime may still apply to speculative trading (UNVERIFIED) | Medium. Brand-new regime, first declaration 2027. Pre-2026 holdings use the 31/12/2025 value as basis, so it needs year-end prices | 3 (rules still settling) |
| **IE** Ireland | CGT 33% to 6 Oct 2026, 31% from 7 Oct 2026 [P] | 1,270 EUR/yr [P] | FIFO + 4-week rule for shares (s.581) [O] | CGT at the same rate, per disposal [O]; identification rule for crypto not stated by Revenue (UNVERIFIED) | Good for shares and crypto. EU ETFs fall under exit tax (41% to 2025, 38% from 2026) + 8-year deemed disposal [O], which is not a trade-history computation | 3 |
| **AT** Austria | 27.5% special rate (§27a(1)) [P]; option for regular rate [P] | None | Moving average per depot (§27a(4) Z3) [P] | 27.5% for "Neuvermögen" (acquired after 28.02.2021) [O]; crypto-to-crypto not a realization [O]; moving average per wallet (§27a(4) Z3a) [P] | Good for foreign-broker users. Domestic banks withhold KESt. ETF deemed income (AGE/OeKB) is extra complexity | 3 |
| **PL** Poland | 19% (PIT-38) [O/UNVERIFIED] | None | FIFO per securities account (art. 24 ust. 10) [UNVERIFIED, secondary] | 19% separate basket; unused costs carried forward; crypto-to-crypto neutral [UNVERIFIED] | Very good. Realized gains, simple flat rate, large retail base using foreign brokers. PLN conversion at NBP rate of the prior business day (UNVERIFIED) | 2 |
| **FI** Finland | 30% up to 30,000 EUR capital income, 34% above [O] | Gains exempt if total sale prices in the year <= 1,000 EUR [O] | FIFO [O]; deemed acquisition cost 20% (<10 y) / 40% (>=10 y) if better [O] | Same rules [O] | Good. Calculator must compare actual vs deemed cost per sale | 2 |
| **SE** Sweden | 30% on gains; losses 70% deductible (listed shares offset rules differ) [O] | None | Average method (genomsnittsmetoden), alt. 20% schablon for listed [O] | 30%, average method; schablon not for crypto (UNVERIFIED) [O for the rest] | Medium. Most retail uses ISK (deemed-return wealth-type tax), which shrinks demand | 2 |
| **DK** Denmark | Aktieindkomst 27% up to 67,500 DKK (2025), 42% above [O]; 2026 threshold 79,400 (UNVERIFIED) | None | Average method (UNVERIFIED) | Taxed as personal income at marginal rate (UNVERIFIED) | Weak-medium. Many ETFs are taxed mark-to-market (lagerbeskatning) as kapitalindkomst (UNVERIFIED) | 4 |
| **CZ** Czechia | Progressive personal income 15% / 23% (UNVERIFIED) | Exempt after 3-year holding (time test), or if annual gross proceeds <= 100,000 CZK; 40M CZK cap from 2025 [UNVERIFIED, secondary + KDP doc on financnisprava] | FIFO or average (UNVERIFIED) | Same 3-year and 100k CZK tests from 2025 (crypto from 15 Feb 2025) [UNVERIFIED] | Medium-good. Needs holding-period logic per lot | 3 |
| **HU** Hungary | 15% PIT on árfolyamnyereség (+ possibly 13% szocho capped) (UNVERIFIED) | TBSZ long-term accounts exempt (UNVERIFIED) | FIFO (UNVERIFIED) | 15% PIT on annual net crypto result; loss offset via adókiegyenlítés against the current and 2 prior years [O] | Medium | 3 |
| **RO** Romania | 2025: 1% / 3% withheld by resident broker (>=1y / <1y); 10% on annual net gain via non-resident broker. 2026: 3% / 6% resident, 16% non-resident (Law 239/2025) [O ANAF local office + secondary] | None | Weighted average (UNVERIFIED) | 10% (2025), 16% (2026) [UNVERIFIED secondary]; 200 RON per-transaction / 600 RON annual de minimis (UNVERIFIED) | Medium. Self-declared only for foreign brokers; input needs broker residency | 3 |
| **LU** Luxembourg | Speculative if sold <= 6 months: taxed at progressive rate; > 6 months and stake <= 10%: exempt [UNVERIFIED, guichet.lu snippet garbled] | 500 EUR Freigrenze on speculative gains (UNVERIFIED) | UNVERIFIED | Same 6-month rule (UNVERIFIED) | Weak. Most retail gains are exempt | 2 |
| **GR** Greece | Listed shares via a market exempt if stake <= 0.5%; 15% otherwise (UNVERIFIED, secondary) | - | - | No dedicated regime yet; bill with 15% or 10% + 500 EUR exemption reported in 2026 (UNVERIFIED, press) | Weak now. Re-check after the crypto law passes | - |
| **SK** Slovakia | 19% / 25% personal income; securities exempt after 1-year holding up to a limit (UNVERIFIED) | UNVERIFIED | UNVERIFIED | 7% special rate on crypto held >1 year, from 2025? (UNVERIFIED) | Unknown | - |
| **SI** Slovenia | 25% decreasing with holding period to 0% after 15-20 years (UNVERIFIED) | - | FIFO (UNVERIFIED) | Crypto historically untaxed for individuals; 2025 law proposed (UNVERIFIED) | Medium (holding-period logic) | - |
| **HR** Croatia | 12% (from 2024); exempt after 2-year holding (UNVERIFIED) | - | FIFO (UNVERIFIED) | Same (UNVERIFIED) | Medium | - |
| **BG** Bulgaria | Exempt on EU-regulated markets; 10% otherwise (UNVERIFIED) | - | Weighted average (UNVERIFIED) | 10% (UNVERIFIED) | Weak (most gains exempt) | - |
| **EE** Estonia | Flat income tax (22% from 2025; 24% planned 2026, then reversed?) (UNVERIFIED); investment account deferral | - | Weighted average (UNVERIFIED) | Same (UNVERIFIED) | Weak-medium | - |
| **LV** Latvia | 25.5% capital income from 2025? (UNVERIFIED); investment account | - | FIFO (UNVERIFIED) | Same (UNVERIFIED) | Medium, small market | - |
| **LT** Lithuania | 15% / 20% / 32% progressive capital income; small exemptions (UNVERIFIED) | UNVERIFIED | FIFO (UNVERIFIED) | Same (UNVERIFIED) | Medium, small market | - |
| **CY** Cyprus | No CGT on listed shares (UNVERIFIED) | - | - | Crypto 8% from 2026 (UNVERIFIED) | Weak, except crypto from 2026 | - |
| **MT** Malta | Listed MSE shares exempt; foreign shares possibly in CGT scope (UNVERIFIED) | - | - | Generally untaxed for non-traders (UNVERIFIED) | Weak | - |

Note: the 9 countries SK, SI, HR, BG, EE, LV, LT, CY, MT were **not researched from official sources** in this pass. Their rows are only pointers.

---

## 2. Detailed notes for the six priority countries

### Germany (DE)
- **Rate.** "Die Einkommensteuer für Einkünfte aus Kapitalvermögen ... beträgt 25 Prozent" (§32d(1) EStG) [P]. Günstigerprüfung on application (§32d(6)) [P]. Solidarity surcharge 5.5% of the income tax, so effectively 26.375%. Church tax (8/9%) reduces the base by formula. The Soli figure was not re-fetched here (UNVERIFIED in this pass).
- **Allowance.** Sparer-Pauschbetrag 1,000 EUR, 2,000 EUR for jointly assessed spouses (§20(9)) [P].
- **Cost method.** FIFO for securities in collective custody: "dass die zuerst angeschafften Wertpapiere zuerst veräußert wurden" (§20(4) S.7) [P].
- **Loss offset (§20(6)).** No offset against other income types; carry-forward unlimited within capital income [P]. Share-sale losses only against share-sale gains (S.4) [P]. The BVerfG held this incompatible with Art. 3 GG, but it applies until new rules, at the latest 31.12.2027 [P footnote]. The current text has no 20,000 EUR cap for derivative (Termingeschäfte) losses [P, consistent with its repeal; repeal act UNVERIFIED]. Model separate loss pots: shares vs others (Verlustverrechnungstöpfe).
- **ETFs.** Investmentsteuergesetz: Vorabpauschale and Teilfreistellung (30% for equity funds) (UNVERIFIED in this pass). Trade-history input is enough for the sale gain; Vorabpauschale needs fund prices at year start/end plus the Basiszins.
- **Crypto (§23(1) Nr.2 EStG).** Taxable only if sold within one year of acquisition [P]. The 10-year extension for income-generating assets does not apply to crypto per BMF (UNVERIFIED). Total private-sale gains are tax-free if "weniger als 1 000 Euro" in the calendar year (§23(3) S.5) [P]. This is a Freigrenze (exceed it and the whole amount is taxed) and applies from VZ 2024; it was 600 EUR before [O/secondary]. Losses from §23 only offset §23 gains in the same year, with carry-back one year or carry-forward under §10d (§23(3) S.7-8) [P]. Taxed at the personal progressive rate (14-45% + Soli), so the estimate needs the user's marginal rate. The BMF letter of 06.03.2025 (replacing 10.05.2022) allows FIFO, applied per wallet [O landing page; detail secondary]. Crypto-to-crypto swaps are a disposal (UNVERIFIED).
- **Sources:** https://www.gesetze-im-internet.de/estg/__20.html · https://www.gesetze-im-internet.de/estg/__23.html · https://www.gesetze-im-internet.de/estg/__32d.html · https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2025-03-06-einzelfragen-kryptowerte.html

### France (FR)
- **Rate.** PFU 12.8% IR [P] plus social levies 18.6% [P], so 31.4%. The DGFiP 2026 brochure (revenus 2025) says the CSG rises from 9.2% to 10.6% on revenus du patrimoine "à compter des revenus 2025 déclarés en 2026". Revenus fonciers, real-estate gains, assurance-vie and PEL stay at 9.2% (LFSS 2026 art. 12) [P]. **Securities and crypto gains realised in 2025 → 31.4%.** Gains up to 2024 → 30%.
- **Barème option.** Global and annual (case 2OP). LF 2026 art. 126 removes its irrevocability for RCM/PVCM [P]. Crypto has its own separate option, box 3CN [P].
- **Holding-period allowances** (50% / 65%; enhanced 50 / 65 / 85%) apply only to securities acquired before 1.1.2018 and only under the barème option [P].
- **Cost method.** Weighted average acquisition price (prix moyen pondéré, CGI art. 150-0 D) [O impots.gouv/BOFiP snippet].
- **Losses.** Securities losses offset only same-type gains, in the same year or the following 10 years; never against global income [P].
- **Crypto (CGI art. 150 VH bis).** Rate 31.4% [P impots.gouv crypto page]. Exempt if total gross disposal prices in the year (excluding deferred swaps) <= 305 EUR [P]. Crypto-to-crypto without soulte is deferred (sursis) [P]. Losses only against same-year crypto gains, no carry-forward [P]. The gain per fiat disposal = price − (total acquisition price × price / global portfolio value at that moment) [O notice 2086 / BOFiP]. **This requires the market value of all crypto holdings at every taxable sale.** Trade history alone is not enough, so a price feed is required. Form 2086. Foreign accounts on 3916-bis.
- **Sources:** https://www.impots.gouv.fr/particulier/les-cessions-mobilieres · https://www.impots.gouv.fr/particulier/questions/comment-declarer-les-plus-ou-moins-values-sur-cessions-dactifs-numeriques · https://www.impots.gouv.fr/www2/fichiers/documentation/brochure/ir_2026/pdf_som/nouveautes.pdf · notice 2086: https://www.impots.gouv.fr/sites/default/files/formulaires/2086/2026/2086_5515.pdf · BOFiP BOI-RPPM-PVBMI-20-10-40

### Italy (IT)
- **Rate.** 26% imposta sostitutiva on redditi diversi di natura finanziaria (art. 67 c.1 c-bis..c-quinquies TUIR) from 1 July 2014 [O infoprecompilata Quadro T]. Qualified holdings are taxed differently (Circ. 19/E 2014 [O]). 12.5% on gains from Italian/white-list government bonds (UNVERIFIED).
- **Cost method.** Weighted average cost (costo medio ponderato) for units/securities (Circ. 19/E 2014) [O].
- **Losses.** Minusvalenze carried forward to the 4th following tax year, if declared in the year they arose (art. 68 c.5 TUIR) [O]. ETF/fund gains are redditi di capitale and cannot absorb minusvalenze, while ETF losses are redditi diversi (UNVERIFIED, very important for correctness).
- **Regimes.** Regime amministrato (Italian broker withholds) vs dichiarativo (foreign broker, the user files Quadro RT + RW/IVAFE). Only the dichiarativo users need us.
- **Crypto (art. 67 c.1 c-sexies, from 2023).** 26% for 2025, with the 2,000 EUR franchigia abolished from 2025 (UNVERIFIED, press). 33% on gains realised from 1 Jan 2026 (Legge di Bilancio 2025), euro-denominated EMTs stay at 26% (UNVERIFIED, press). Agenzia Circ. 30/E of 27.10.2023 gives LIFO for self-filers holding same-denomination crypto, and weighted average for intermediaries [O]. Crypto-to-crypto swap not taxable (UNVERIFIED). Whether crypto losses can offset other redditi diversi is UNVERIFIED.
- **Sources:** https://infoprecompilata.agenziaentrate.gov.it/portale/web/guest/quadro-t · https://infoprecompilata.agenziaentrate.gov.it/portale/semplificata-mod-plusvalenze-natura-finanziaria · https://www.agenziaentrate.gov.it/portale/documents/20143/5589638/Circolare+criptoattivita+del+27+ottobre+2023.pdf · Circ. 19/E 2014 (agenziaentrate.gov.it)

### Belgium (BE)
- **2025.** No general tax on capital gains from normal management of private assets. Speculative gains are taxed at 33% and abnormal management can be taxed as professional income. TOB (stock-exchange tax) and Reynders tax on bond funds exist (all UNVERIFIED in this pass).
- **From 1 Jan 2026 (new solidarity contribution on financial-asset gains).** Law adopted April 2026 (date 6 April 2026, published 21 April 2026 per KPMG, UNVERIFIED). SPF Finances page [O snippet; fetch blocked by captcha]: 10% on realised gains on shares, bonds, funds/ETFs, crypto, insurance products, etc. First 10,000 EUR exempt per person (indexed, for tax year 2027). The unused exemption carries forward, but the official snippets differ: "max 5,000" (SPF snippet) vs "1,000 per year up to 15,000" (parliamentary docs). Leave UNVERIFIED.
- **Basis.** Assets held before 2026 take their value at 31.12.2025 as acquisition value [O SPF snippet]. Whether the historical cost may be used when higher is unclear (conflicting parliamentary texts), so UNVERIFIED.
- **Cost method.** FIFO: "le premier actif financier acquis est censé être le premier actif cédé" [O bill 56K1244].
- **Losses.** Offset only within the same category and the same taxable period (bill) [O].
- **Withholding.** Belgian banks withhold unless the investor opts out to use the exemption (parliamentary doc) [O]. Foreign-broker and crypto users must self-declare, which is our niche.
- **Fit.** Good mid-term. Needs 31/12/2025 prices per holding. Rules are brand new, so expect circulars and corrections. First declarations are in 2027 (income 2026), so building in early-mid 2027 is well timed.
- **Sources:** https://fin.belgium.be/fr/particuliers/declaration-impot/revenus/taxe-plus-values (captcha) · https://www.lachambre.be/FLWB/PDF/56/1244/56K1244001.pdf · .../56K1244006.pdf

### Ireland (IE)
- **CGT rate.** "Rates for most gains changed on 7 October 2026 to 31%". 33% applied until 6 October 2026 [P revenue.ie]. A 2026 calculator must split by disposal date.
- **Exemption.** 1,270 EUR per person per year [P].
- **Identification.** FIFO, but shares sold within 4 weeks of a purchase are matched to that purchase. Losses on such repurchases can only offset gains on the reacquired shares (s.581 TCA) [O revenue.ie]. A worked-examples manual exists: TDM 19-04-06a.
- **Losses.** Carried forward indefinitely, no carry-back (UNVERIFIED in this pass).
- **Funds/ETFs.** EU-domiciled ETFs (UCITS) are not under CGT. They fall under exit tax: 41% to 31.12.2025, 38% from 1.1.2026, plus deemed disposal every 8 years; losses cannot be used [O revenue.ie Part 27 / life-assurance page]. US-listed ETFs: treatment UNVERIFIED (often CGT/income). This is a major product caveat.
- **Crypto.** CGT per disposal at the normal rate (TDM 02-01-03) [O]. The manual says no special rules; a specific identification rule for crypto is not stated (FIFO by s.580 analogy is UNVERIFIED).
- **Payment.** Two periods: gains Jan-Nov paid by 15 Dec; December gains paid by 31 Jan [P manual text].
- **Sources:** https://www.revenue.ie/en/gains-gifts-and-inheritance/transfering-an-asset/how-to-calculate-cgt.aspx · https://www.revenue.ie/en/gains-gifts-and-inheritance/transfering-an-asset/selling-or-disposing-of-shares.aspx · https://www.revenue.ie/en/tax-professionals/tdm/income-tax-capital-gains-tax-corporation-tax/part-02/02-01-03.pdf · https://www.revenue.ie/en/tax-professionals/documents/notes-for-guidance/tca/part27.pdf

### Austria (AT)
- **Rate.** "in allen anderen Fällen einem besonderen Steuersatz von 27,5%" (§27a(1) Z2 EStG); 25% for bank deposits [P]. Regelbesteuerungsoption only for all special-rate income together (§27a(5)) [P].
- **Cost method.** Moving average in EUR for same-ISIN securities in one depot (§27a(4) Z3) [P]. Crypto: moving average in EUR per address/wallet (§27a(4) Z3a + KryptowährungsVO §2) [P/O]. Ancillary acquisition costs are not deductible for private investors (UNVERIFIED).
- **Losses.** Horizontal offset within capital income only, with restrictions (§27(8)), first against 27.5% income. No carry-forward. No offset against other income types [O findok EStR]. Domestic banks net losses inside the depot (KESt-Verlustausgleich); the rest goes through the E1kv form.
- **Old holdings.** Shares bought before 2011 (Altbestand) are exempt (UNVERIFIED in this pass).
- **Crypto.** Neuvermögen = acquired after 28.02.2021; taxed from 1.3.2022 at 27.5% [O BMF]. Altvermögen: under the old §31 rules, tax-free after 1 year (UNVERIFIED). Crypto-to-crypto is not a realization and the cost carries over (§27b(3) Z2) [O BMF]. KESt withholding by domestic crypto providers since 2023 [O].
- **ETFs.** Annual deemed distributions (ausschüttungsgleiche Erträge) raise the basis; needs OeKB data (UNVERIFIED). Trade history alone under-states the basis.
- **Sources:** https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004570&Paragraf=27a · https://www.bmf.gv.at/themen/steuern/sparen-veranlagen/steuerliche-behandlung-von-kryptowaehrungen.html · https://findok.bmf.gv.at (EStR 2000 Rz 6229ff)

---

## 3. Other researched countries (brief)

- **Poland.** 19% on capital gains (PIT-38). FIFO per account where specific identification is impossible (art. 24 ust. 10 ustawy o PIT). Losses deductible over 5 years, max 50% per year. Crypto: separate basket; acquisition costs reported yearly and unused costs carried forward; swaps neutral. All UNVERIFIED from secondary sources (sii.org.pl, MF archive leaflet 2014 [O]); podatki.gov.pl only confirmed the PIT-38 filing. The 2019+ one-off loss deduction up to 5M PLN is UNVERIFIED. Source: https://podatki.gov.pl/pit/rozliczenie-ze-sprzedazy-kryptowalut
- **Finland.** 30% / 34% above 30,000 EUR [O vero.fi]. 1,000 EUR small-disposal exemption on total sale prices [O]. Deemed acquisition cost 20% / 40% [O]. FIFO, and the tax office offers a FIFO calculator [O]. Source: https://www.vero.fi/henkiloasiakkaat/omaisuus/sijoitukset/kryptovarat/
- **Sweden.** 30% on gains, losses 70% [O Skatteverket crypto page]. Average method (IL 48:7, 52:3) [O]. Schablon 20% alternative for listed shares [O]. ISK accounts dominate. Sources: https://skatteverket.se/krypto · https://www.skatteverket.se/privat/skatter/vardepapper/deklareraaktierochovrigavardepapper/omkostnadsbelopp.4.12815e4f14a62bc048fa7bc.html
- **Denmark.** Aktieindkomst 27% / 42%, threshold 67,500 DKK (2025) [O ft.dk/skat docs]. Other items UNVERIFIED.
- **Czechia.** 3-year time test; 100,000 CZK gross-proceeds test; 40M CZK cap from 2025; crypto under the same tests from 15.2.2025 (UNVERIFIED, mainly secondary + a KDP coordination-committee document hosted on financnisprava.gov.cz).
- **Hungary.** Crypto 15% PIT; adókiegyenlítés against losses of the current and 2 prior years, if declared [O nav.gov.hu: https://nav.gov.hu/ado/szja/a-kriptougyletek-jovedelmenek-adozasa].
- **Romania.** 2026 rates 3% / 6% (resident broker, withheld) and 16% (non-resident broker, self-declared); crypto 16% (Law 239/2025, MO 1160/15.12.2025). 2025: 1% / 3% resident, 10% non-resident and crypto [O ANAF local communiqué + secondary].
- **Luxembourg, Greece.** See table; both mostly exempt for retail. Greek crypto law pending (press, UNVERIFIED).

---

## 4. Recommended build order

Ranking criteria: (a) retail/crypto population, (b) a realized-gains system computable from trade history, (c) simple, stable rules, and (d) whether domestic brokers already withhold, which reduces demand.

| Phase | Country | Why |
|---|---|---|
| **2** | **Germany** | Largest EU retail and crypto base. Rules are realized-gains, flat 26.375%, statutory FIFO, stable. The crypto §23 product (1-year exemption, 1,000 EUR Freigrenze, FIFO per wallet) has no withholding at all, so demand is strongest. Securities matter for foreign-broker users (IBKR etc.). Add a Vorabpauschale later. |
| **2b** | **France (securities first, crypto second)** | Second-largest market. Securities are easy: PMP, flat 31.4%. Crypto is high demand but needs a portfolio-valuation price feed for the 150 VH bis formula. Ship securities first, then crypto once a price service exists. |
| **3** | **Poland** | Large and fast-growing retail base on foreign brokers, flat 19%, FIFO, simple. Needs official verification first (UNVERIFIED today) and NBP FX rates. |
| **3** | **Italy** | Large market. 26% / 33% crypto. Demand is limited to dichiarativo users (foreign brokers, crypto). Complexity: ETF income-vs-diversi split, LIFO crypto, 4-year loss buckets. |
| **3** | **Austria** | Simple flat rate and moving average, fully statutory. But domestic withholding reduces demand, ETF AGE data is needed, and the market is small. Reuses DE language/UI. |
| **4** | **Belgium** | New 2026 regime; first filing in 2027. Wait for SPF FAQs and circulars (exemption carry-forward, historical-cost option). Needs 31/12/2025 prices. |
| **4** | **Ireland** | English-speaking, simple CGT. But ETF exit tax / deemed disposal dominates retail ETF holdings, and the market is small. Good for a "shares + crypto" product. |
| **4** | **Finland, Czechia** | Small but clean realized-gains systems; holding-period and deemed-cost logic. |
| **Later / skip** | SE, DK (wealth / mark-to-market dominated), RO, HU (withholding / tax-favoured accounts), LU, GR, BG, CY, MT (mostly exempt), SK, SI, HR, EE, LV, LT (small; not yet verified) | Low fit or low demand. |

## 5. Open verification items before coding

1. DE: Soli 5.5% (SolZG §4); the effective-from year of the 1,000 EUR Freigrenze (§52(31) EStG); BMF 06.03.2025 Rz on FIFO/wallet (letter PDF); InvStG Vorabpauschale / Teilfreistellung.
2. FR: BOFiP text for PMP; whether 18.6% also applies to crypto gains for 2025 (the crypto page says 31.4% today without stating the year).
3. IT: art. 68 TUIR text; ETF loss-offset limitation; 2025 crypto rate and franchigia; whether the 33% law is final.
4. BE: final law text in the Moniteur belge (exemption carry-forward, historical-cost option, crypto category, withholding opt-out).
5. IE: crypto identification rules; US-listed ETF treatment; loss carry-forward.
6. AT: Altbestand dates; crypto Altvermögen treatment.
7. PL, CZ, and all 9 unresearched countries: entire rule set.
