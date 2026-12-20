import type { DomainManifest } from "@trefolio/domain-sdk";
import { taxPtManifest } from "@trefolio/domain-tax-pt";
import { taxEsManifest } from "@trefolio/domain-tax-es";
import { taxNlManifest } from "@trefolio/domain-tax-nl";
import { taxDeManifest } from "@trefolio/domain-tax-de";
import { whatIfManifest } from "@trefolio/domain-what-if";

/** The only list of domain agents. Adding an agent = one line here. */
export const domains: DomainManifest[] = [taxPtManifest, taxEsManifest, taxNlManifest, taxDeManifest, whatIfManifest];
