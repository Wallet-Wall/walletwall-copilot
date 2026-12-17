/**
 * Constants built into the reference verifier. Pure data.
 *
 * VECTOR_FILE_SHA512 pins `conformance/wwip-vectors-0.1.json` (section 15.3, class V2): the `vectors` command and the
 * conformance harness refuse a vector file with any other SHA-512 before parsing it. Regenerating the vectors changes
 * this value in the same commit, in review.
 */

import type { VerifierInfo } from "./objects.ts";

export const VERIFIER: VerifierInfo = { name: "walletwall-evidence-verify", version: "0.1.0", reportedBuild: null };

export const VECTOR_FILE_SHA512 = "5aaa92fcfd83f390c14c226c0e150bc24d54ecc40ccb3942e5887c6ff15778f6b1ebae34abc8016aab05821b220cd13eafc7816eb0da66eae30ee6617afa860a";
