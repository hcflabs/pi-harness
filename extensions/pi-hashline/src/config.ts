import { createConfigStore, field, parsers } from "@hcflabs/pi-config-store";

/** Package-owned settings. */
export interface HashlineConfig {
	/** Offer anchored read, replace, insert, and undo. */
	enabled: boolean;
	/** Context lines in a post-edit diff, 0 to 10. */
	diffContextLines: number;
}

export const DEFAULT_CONFIG: HashlineConfig = { enabled: true, diffContextLines: 1 };

/** Create the config store for this package. */
export function createHashlineConfigStore() {
	return createConfigStore({
		extensionId: "pi-hashline",
		fields: {
			enabled: field(parsers.boolean(), DEFAULT_CONFIG.enabled),
			diffContextLines: field(parsers.integer({ min: 0, max: 10 }), DEFAULT_CONFIG.diffContextLines),
		},
	});
}
