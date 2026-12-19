import type { DomainManifest } from "@trefolio/domain-sdk";
import { taxPtManifest } from "@trefolio/domain-tax-pt";

/** The only list of domain agents. Adding an agent = one line here. */
export const domains: DomainManifest[] = [taxPtManifest];
